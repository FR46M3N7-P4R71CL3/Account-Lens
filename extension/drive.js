/*
 * Content script for drive.google.com. Resolves a Drive/Docs file ID to its
 * OWNER (name, email, gaia ID, photo) via the same internal API the Drive web
 * app uses: /drive/v2internal/files/{id}. Auth mirrors people-pa — the Drive web
 * API key (origin-locked to drive.google.com) + a SAPISIDHASH computed from the
 * SAPISID cookie. Must run from the drive.google.com origin for the key + hash to
 * validate.
 *
 * Host is unverified against a live capture; both known hosts are tried, but
 * the second only when the first isn't serving this API at all (see tryHost).
 * IIFE-wrapped so the popup can re-inject on demand.
 */
(() => {
  // Message types. Suffix bumped whenever behaviour changes;
  // popup.js must send exactly the same string.
  const MSG = "drive-owner-v3";
  const PING = "lens-ping-v1";

  // Injection guard (R_tabcode bug 8): stops a manifest copy that lands after an
  // executeScript copy from registering a second listener. Keyed on MSG so a
  // newer generation still registers beside an older copy; `alive()` lets a
  // fresh copy replace one orphaned by an extension reload.
  const GUARD = "__glens_" + MSG;
  try { if (window[GUARD]?.alive?.()) return; } catch {}
  {
    const rt = chrome.runtime;
    window[GUARD] = { alive: () => { try { return !!rt?.id; } catch { return false; } } };
  }

  const KEY = "AIzaSyD_InbmSFufIEps5UAt2NmB_3LvBH3Sz_8"; // drive.google.com web key
  const HOSTS = ["https://www.googleapis.com", "https://clients6.google.com"];
  const FIELDS =
    "id,title,mimeType,shared,modifiedDate,createdDate," +
    "owners(id,displayName,emailAddress,permissionId,picture/url)," +
    "lastModifyingUser(id,displayName,emailAddress,picture/url)";

  function kindError(message, kind) {
    const e = new Error(message);
    e.kind = kind;
    return e;
  }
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
    if (!sapisid) throw kindError("SAPISID cookie not found — log in to Google Drive first.", "signedout");
    const ts = Math.floor(Date.now() / 1000).toString();
    return `SAPISIDHASH ${ts}_${await sha1Hex(`${ts} ${sapisid} ${origin}`)}`;
  }
  const pickPhoto = (u) => (u && u.url ? u.url.split("=")[0] : null);

  // Which signed-in account this Drive tab shows (R_tabcode bug 4: drive.js
  // used to send none, so a tab on /drive/u/1/ queried as account 0). Same rule
  // as lookup.js — the URL wins:
  //   /drive/u/N/…  — Drive's own form (the /u/N/ segment is not at the root)
  //   ?authuser=N   — links opened from other Google apps
  function authUserFromUrl(href) {
    let u;
    try { u = new URL(href); } catch { return null; }
    const q = u.searchParams.get("authuser");
    if (q && /^\d{1,2}$/.test(q)) return q;
    const m = u.pathname.match(/\/u\/(\d{1,2})(?=\/|$)/);
    return m ? m[1] : null;
  }
  // Narrow markup fallback (R_tabcode bug 3): only a JSON-style "authuser":N
  // key in inline <script> text, never a bare /u/N/ (account-switcher links
  // point at OTHER accounts). [I] whether Drive inlines this key.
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
  // As lookup.js: the tab's own account first, then sweep the local slots on
  // 401/403 (all the user's own sessions). A non-auth status never sweeps.
  function authUserCandidates(first = authUser()) {
    const list = first ? [first] : [];
    for (let i = 0; i <= 4; i++) if (!list.includes(String(i))) list.push(String(i));
    return list;
  }

  // The v2internal host is UNVERIFIED, so both are kept — but host
  // 2 must only stand in when host 1 plainly isn't serving this API. Before,
  // ANY non-OK status moved on, so a real 403 (no access) or 404 (no such
  // file) from host 1 was replaced by host 2's unrelated error (R_tabcode bug 4).
  // "Host-style" = the request never reached a Drive backend:
  //   - network/CORS failure before any HTTP response from this host
  //   - 404 whose body is not a JSON API error (a front-end "URL not found"
  //     page; Drive's real not-found is a JSON error with reason notFound)
  //   - [I] a JSON error saying the API isn't enabled/served for this key here
  const HOST_REASONS = /^(accessNotConfigured|SERVICE_DISABLED|API_KEY_SERVICE_BLOCKED)$/;
  function apiError(text) {
    try {
      const j = JSON.parse(String(text).replace(/^[^\{\[]+/, ""));
      return j && typeof j.error === "object" ? j.error : null;
    } catch { return null; }
  }
  function isHostStyle(status, text) {
    const err = apiError(text);
    if (status === 404 && !err) return true;
    const reasons = [
      ...((err && Array.isArray(err.errors)) ? err.errors.map((x) => x?.reason) : []),
      ...((err && Array.isArray(err.details)) ? err.details.map((x) => x?.reason) : []),
    ];
    return reasons.some((r) => HOST_REASONS.test(String(r || "")));
  }
  function errSnippet(status, text) {
    const err = apiError(text);
    const msg = (err && (err.message || err.status)) || String(text || "").replace(/\s+/g, " ").slice(0, 120);
    return `HTTP ${status}: ${msg}`;
  }

  // One host: sweep account slots. Returns { ok, data, au } on success, or
  // { ok:false, hostStyle, error, kind } describing why this host gave up.
  async function tryHost(host, path, origin, candidates, tried) {
    let gotResponse = false;
    let last = null;
    for (const au of candidates) {
      let r, text;
      try {
        r = await fetch(host + path, {
          method: "GET",
          credentials: "include",
          headers: {
            "X-Goog-Api-Key": KEY,
            Authorization: await sapisidhash(origin),
            "X-Goog-AuthUser": String(au),
          },
        });
        text = await r.text();
      } catch (e) {
        if (e && e.kind) throw e; // signed out — no host will do better
        tried.push(`${host.replace(/^https:\/\//, "")} ${au}:neterr`);
        // Unreachable before anything answered = the host itself is the
        // problem. Mid-sweep it's a per-slot failure; report the real status.
        if (!gotResponse) return { ok: false, hostStyle: true, error: `${host}: ${e.message}`, kind: "network" };
        break;
      }
      gotResponse = true;
      tried.push(`${host.replace(/^https:\/\//, "")} ${au}:${r.status}`);
      if (r.ok) {
        if (/^\s*</.test(text)) {
          return { ok: false, hostStyle: false, kind: "interstitial", error:
            "Drive returned a web page instead of data — this Drive tab looks signed out or is showing " +
            "a Google sign-in/consent interstitial. Finish signing in, reload it, then retry." };
        }
        let data;
        try { data = JSON.parse(text.replace(/^[^\[{]+/, "")); } catch {
          return { ok: false, hostStyle: false, kind: "interstitial", error:
            "Drive returned something that isn't JSON — reload the Drive tab, make sure you're signed in, then retry." };
        }
        return { ok: true, data: data || {}, au: String(au) };
      }
      if (r.status === 401 || r.status === 403) {
        if (isHostStyle(r.status, text)) {
          return { ok: false, hostStyle: true, kind: "http", error: errSnippet(r.status, text) };
        }
        last = { ok: false, hostStyle: false, kind: "auth", error: errSnippet(r.status, text) };
        continue; // auth failure: next account slot
      }
      return { ok: false, hostStyle: isHostStyle(r.status, text), kind: "http", error: errSnippet(r.status, text) };
    }
    return last || { ok: false, hostStyle: false, kind: "auth", error: "rejected on every local account" };
  }

  async function ownerLookup(fileId) {
    const origin = window.location.origin; // https://drive.google.com
    if (!sapisidCookie()) await sapisidhash(origin); // throws the signed-out error up front
    const path =
      `/drive/v2internal/files/${encodeURIComponent(fileId)}` +
      `?supportsAllDrives=true&fields=${encodeURIComponent(FIELDS)}`;

    const derived = authUser();
    const candidates = authUserCandidates(derived);
    const tried = [];
    const hostErrs = [];
    for (const host of HOSTS) {
      const res = await tryHost(host, path, origin, candidates, tried);
      if (res.ok) {
        const data = res.data;
        const owner = (Array.isArray(data.owners) && data.owners[0]) || data.lastModifyingUser || {};
        return {
          fileTitle: data.title || null,
          mimeType: data.mimeType || null,
          shared: !!data.shared,
          modified: data.modifiedDate || null,
          name: owner.displayName || null,
          email: owner.emailAddress || null,
          gaiaId: owner.id || null,
          photo: pickPhoto(owner.picture),
          // Which host and account slot answered — the host is unverified, so
          // surfacing the one that worked is how it eventually gets pinned.
          host,
          authUser: res.au,
          authUserDerived: derived,
          swept: res.au !== candidates[0],
          tried,
        };
      }
      if (!res.hostStyle) {
        // A real answer from a Drive backend (403 no access, 404 no such file,
        // 401 on every slot, interstitial). Host 2 can't improve on it.
        const msg = res.kind === "auth"
          ? `Drive ${res.error} — rejected on every local account (tried ${tried.join(", ")}). ` +
            `Make sure this Drive tab is signed in to an account that can see the file, then reload it.`
          : (res.kind === "interstitial" ? res.error : `Drive ${res.error}`);
        throw kindError(msg, res.kind);
      }
      hostErrs.push(res.error);
    }
    throw kindError(`Drive API unreachable on both hosts (${hostErrs.join(" | ")}).`, "network");
  }

  // Health ping (reply shape: see pingTab() in popup.js). Synchronous and cheap.
  function ping() {
    let v = null;
    try { v = chrome.runtime.getManifest().version; } catch {}
    const au = authUserInfo();
    return {
      ok: true,
      kind: "drive",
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
    ownerLookup(msg.fileId)
      .then((x) => sendResponse({ ok: true, ...x }))
      .catch((e) => sendResponse({ ok: false, error: e.message, errorKind: e.kind || null }));
    return true; // async reply
  });
})();
