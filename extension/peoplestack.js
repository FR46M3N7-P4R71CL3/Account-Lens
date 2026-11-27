/*
 * Content script for meet.google.com. Google Meet's "add people" box resolves an
 * email to a display name + photo via PeopleStack — and crucially it RETURNS THE
 * NAME, which the People API (people-pa) blanks out. Endpoint + key + request
 * shape were captured from a live Meet session. Auth is the origin-locked API key
 * + cookies + a SAPISIDHASH Authorization header, so this only works from the
 * meet.google.com origin. (The Authorization header was NOT required in a July
 * 2026 capture but is now — see the note above sapisidhash().)
 *
 * IIFE-wrapped so the popup can re-inject on demand without redeclaration errors.
 */
(() => {
  // Message types. Suffix bumped whenever behaviour changes;
  // popup.js must send exactly the same string.
  const MSG = "peoplestack-lookup-v4";
  const PING = "lens-ping-v1";

  // Injection guard (R_tabcode bug 8): a manifest copy landing after an
  // executeScript copy would otherwise register a second listener and run every
  // sweep twice. Keyed on MSG so a newer generation still registers beside an
  // older copy; `alive()` lets a fresh copy replace one orphaned by an
  // extension reload instead of deferring to a listener that can't answer.
  const GUARD = "__glens_" + MSG;
  try { if (window[GUARD]?.alive?.()) return; } catch {}
  {
    const rt = chrome.runtime;
    window[GUARD] = { alive: () => { try { return !!rt?.id; } catch { return false; } } };
  }

  const KEY = "AIzaSyCG_6Rm6c7ucLr2NwAq33-vluCp2VfSkf0";

  function kindError(message, kind) {
    const e = new Error(message);
    e.kind = kind;
    return e;
  }

  // Which signed-in account this tab belongs to. With several accounts logged in,
  // omitting this makes Google assume account 0 — a different session than the
  // tab is actually using — which comes back as HTTP 401. Google's own page sends
  // it (the reference capture was on authuser=2).
  // The URL is the tab's own statement of its account, so it always wins.
  function authUserFromUrl(href) {
    let u;
    try { u = new URL(href); } catch { return null; }
    const q = u.searchParams.get("authuser");
    if (q && /^\d{1,2}$/.test(q)) return q;
    const m = u.pathname.match(/\/u\/(\d{1,2})(?=\/|$)/);
    return m ? m[1] : null;
  }
  // Meet often carries no account in the URL. Markup fallback, deliberately
  // narrow (R_tabcode bug 3): only a JSON-style "authuser":N key in inline
  // <script> text — the old scan also took the first bare /u/N/ anywhere in the
  // DOM, which account-switcher links to OTHER accounts can supply. [I] whether
  // Meet inlines this key; the sweep below is what makes multi-account work.
  let markupAu;
  function authUserFromMarkup() {
    if (markupAu !== undefined) return markupAu;
    let found = null;
    try {
      for (const sc of document.scripts) {
        if (sc.src) continue;
        const m = (sc.textContent || "").match(/["']authuser["']\s*:\s*["']?(\d{1,2})\b/);
        if (m) { found = m[1]; break; }
      }
    } catch {}
    if (document.readyState !== "loading") markupAu = found; // cache once parsed
    return found;
  }
  function authUserInfo() {
    const url = authUserFromUrl(location.href);
    if (url != null) return { authuser: url, from: "url" };
    const mk = authUserFromMarkup();
    return mk != null ? { authuser: mk, from: "markup" } : { authuser: null, from: null };
  }
  const authUser = () => authUserInfo().authuser;

  // If the account can't be determined (or the guess is wrong) Google answers 401
  // against account 0. Rather than fail, try the handful of local account slots —
  // all of them the user's own, already-authenticated sessions.
  // `null` = send no x-goog-authuser at all, which is precisely what Meet does.
  // Try that first; only sweep explicit account slots if it's rejected.
  function authUserCandidates() {
    const list = [null];
    const first = authUser();
    if (first) list.push(first);
    for (let i = 0; i <= 4; i++) if (!list.includes(String(i))) list.push(String(i));
    return list;
  }
  const ENDPOINT = // not "URL": that would shadow the URL constructor used above
    "https://peoplestack-pa.clients6.google.com/$rpc/peoplestack.PeopleStackAutocompleteService/Lookup";

  // PeopleStack now requires a SAPISIDHASH Authorization header. A July capture
  // of this service carried none (key + cookies were enough); an August capture
  // of the sibling Autocomplete RPC preflights
  //   access-control-request-headers: authorization,content-type,x-goog-api-key,x-user-agent
  // i.e. Google tightened it. Omitting it is what produced HTTP 401 on every
  // account — the key never rotated.
  function getCookie(name) {
    const m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
    return m ? decodeURIComponent(m[1]) : null;
  }
  async function sha1Hex(str) {
    const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(str));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  const sapisidCookie = () => getCookie("SAPISID") || getCookie("__Secure-3PAPISID");
  async function sapisidhash(origin) {
    const sapisid = sapisidCookie();
    if (!sapisid) throw kindError("SAPISID cookie not found — sign in on this Meet tab.", "signedout");
    const ts = Math.floor(Date.now() / 1000).toString();
    return `SAPISIDHASH ${ts}_${await sha1Hex(`${ts} ${sapisid} ${origin}`)}`;
  }

  // The response is deeply nested json+protobuf. Rather than hard-code brittle
  // indices, pull the three fields by shape:
  //   gaia  = a 21-digit numeric string
  //   photo = a googleusercontent URL
  //   name  = an array shaped [name, "", …, <int>, <int>] (the display-name tuple)
  function extract(resp) {
    let name = null, photo = null, gaia = null;
    (function rec(o) {
      if (typeof o === "string") {
        if (!gaia && /^\d{18,25}$/.test(o)) gaia = o; // gaia ids are not always 21 digits
        if (!photo && /googleusercontent\.com/.test(o)) photo = o.split("=")[0];
      } else if (Array.isArray(o)) {
        if (
          !name &&
          o.length >= 5 &&
          typeof o[0] === "string" && o[0] &&
          o[1] === "" &&
          typeof o[3] === "number" &&
          !o[0].includes("@") && !o[0].startsWith("http")
        ) {
          name = o[0];
        }
        o.forEach(rec);
      }
    })(resp);
    return { name, photo, gaia };
  }

  async function attempt(email, au) {
    // Exactly the four headers Meet's own preflight declares. Sending extras that
    // aren't in the server's Access-Control-Allow-Headers can fail CORS outright,
    // so x-goog-authuser is only added on a retry (au != null).
    const headers = {
      authorization: await sapisidhash(window.location.origin),
      "content-type": "application/json+protobuf",
      "x-goog-api-key": KEY,
      "x-user-agent": "grpc-web-javascript/0.1",
    };
    if (au != null) headers["x-goog-authuser"] = String(au);
    const r = await fetch(ENDPOINT, {
      method: "POST",
      credentials: "include",
      headers,
      body: JSON.stringify([272, [1, 2], [[email]]]),
    });
    if (!r.ok) return { status: r.status };
    // A 200 can be an HTML sign-in/consent interstitial; r.json() on that threw
    // a raw SyntaxError (same class as R_tabcode bug 16).
    const text = await r.text();
    let json;
    try {
      if (/^\s*</.test(text)) throw 0;
      json = JSON.parse(text.replace(/^[^\{\[]+/, ""));
    } catch {
      throw kindError(
        "PeopleStack returned a web page instead of data — this Meet tab looks signed out or is " +
        "showing a Google sign-in/consent interstitial. Finish signing in, reload it, then retry.",
        "interstitial"
      );
    }
    return { status: 200, data: extract(json) };
  }

  async function lookup(email) {
    const tried = [];
    for (const au of authUserCandidates()) {
      const res = await attempt(email, au);
      tried.push(`${au === null ? "default" : au}:${res.status}`);
      if (res.status === 200) {
        // `searched` + `matched` separate "Google answered: no such person"
        // from "never got to ask" (R_tabcode bug 13). Previously a no-match was
        // ok:true with gaia:null and the popup rendered it as "not attempted".
        const d = res.data;
        return {
          searched: true,
          matched: !!(d.gaia || d.name || d.photo),
          ...d,
          authUser: au,
          tried,
        };
      }
      if (res.status !== 401 && res.status !== 403) {
        throw kindError(`PeopleStack HTTP ${res.status}`, "http");
      }
    }
    throw kindError(
      `PeopleStack rejected every local account (tried ${tried.join(", ")}). ` +
      `Make sure you're signed in on this Meet tab, then reload it.`,
      "auth"
    );
  }

  // Health ping (reply shape: see pingTab() in popup.js). Synchronous and cheap.
  function ping() {
    let v = null;
    try { v = chrome.runtime.getManifest().version; } catch {}
    const au = authUserInfo();
    return {
      ok: true,
      kind: "meet",
      v,
      loadedAt: Math.round(performance.timeOrigin),
      wasDiscarded: !!document.wasDiscarded,
      readyState: document.readyState,
      url: location.href,
      authuser: au.authuser,
      authuserFrom: au.from,
      signedIn: !!sapisidCookie(),
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === PING) {
      try { sendResponse(ping()); } catch (e) { sendResponse({ ok: false, error: e.message }); }
      return; // answered synchronously
    }
    if (msg?.type !== MSG) return;
    lookup(msg.email)
      .then((x) => sendResponse({ ok: true, ...x }))
      .catch((e) => sendResponse({ ok: false, searched: false, error: e.message, errorKind: e.kind || null }));
    return true; // async reply
  });
})();
