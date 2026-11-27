/*
 * Content script for profile.google.com — the "My Profile" surface.
 *
 * This is the ONLY part of the extension that WRITES anything, and it can only
 * ever act on the currently signed-in account (the endpoint is scoped to the
 * session; there is no way to target another user).
 *
 * Endpoints are Google's boq `batchexecute` RPCs, captured from a live session:
 *   KlDNHe  → read the contributions profile (name, photo, gaia, owner token)
 *   FdzGQ   → read settings values by key
 *   O9pmcd  → write the profile-visibility setting
 *   gfAVec  → write the contributions display name
 *
 * batchexecute POSTs require the page's XSRF token (`SNlM0e`) and build label
 * (`cfb2h`). Content scripts run in an isolated world and cannot read the page's
 * JS globals, but those values are embedded as text in the served HTML, so they
 * are recovered by matching against the document markup. Since 5.0 they are
 * also re-read from a fresh same-origin fetch of this page before every write
 * (and on reads when the page copy is missing), so a tab left open for hours
 * no longer writes with an expired token (see freshTokens()).
 *
 * IIFE-wrapped so the popup can re-inject on demand.
 */
(() => {
  // Message types. Suffix bumped whenever behaviour changes;
  // popup.js must send exactly the same strings. v4: the visibility write now
  // refuses unless the account check below passes. All three move together
  // because the injection guard is keyed on MSG_GET — bumping only the write
  // would let a stale v3 copy's guard make the new copy return early, so the
  // new message would never get a listener.
  const MSG_GET = "profile-get-v4";
  const MSG_SET_VIS = "profile-set-visibility-v4";
  const MSG_SET_NAME = "profile-set-name-v4";
  const PING = "lens-ping-v1";

  // Injection guard (R_tabcode bug 8). This matters most HERE: without it a
  // manifest copy landing after an executeScript copy registers a second
  // listener, and one visibility toggle fires TWO O9pmcd writes with
  // interleaved before/after diffs. Keyed on the message generation so a newer
  // copy still registers beside an older one; `alive()` lets a fresh copy
  // replace one orphaned by an extension reload.
  const GUARD = "__glens_" + MSG_GET;
  try { if (window[GUARD]?.alive?.()) return; } catch {}
  {
    const rt = chrome.runtime;
    window[GUARD] = { alive: () => { try { return !!rt?.id; } catch { return false; } } };
  }

  const EP = "https://profile.google.com/_/KnowledgeUgcContributionsCreatorChannel/data/batchexecute";
  const SOURCE_PATH = "/ghwfd52n";
  const VISIBILITY_KEY = 1; // settings key observed for the profile-visibility switch

  let reqid = Math.floor(Math.random() * 90000) + 10000;

  // Pure: pull a "name":"value" pair out of served HTML text.
  function extractValue(html, name) {
    const m = String(html || "").match(new RegExp('"' + name + '":"([^"]+)"'));
    return m ? m[1] : null;
  }
  function pageValue(name) {
    return extractValue(document.documentElement.innerHTML, name);
  }

  // ---- token freshness (spec WP6) -----------------------------------------
  // `at` (SNlM0e, the XSRF token) and `bl` (cfb2h, build label) are baked into
  // the HTML when the page loads; Google doesn't document how long `at` lives
  // [I], and a tab left open for hours is exactly what helper tabs are. So
  // before a write, re-fetch THIS page from its own origin (same-origin,
  // credentials included — the same request a reload makes, so the write never
  // leaves this origin or this session) and regex the tokens out of the fresh
  // HTML. Any failure falls back to the values scraped from the live page.
  let fresh = null; // { at, bl, fetchedAt } from the last successful refresh
  async function freshTokens() {
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 8000) : null;
    try {
      const url = location.href.split("#")[0];
      const r = await fetch(url, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        signal: ctl?.signal,
      });
      // A redirect off this origin (e.g. to a sign-in page) means these would
      // not be this session's tokens for this endpoint.
      const finalOrigin = (() => { try { return new URL(r.url || url).origin; } catch { return null; } })();
      if (!r.ok || finalOrigin !== location.origin) return null;
      const html = await r.text();
      const at = extractValue(html, "SNlM0e");
      if (!at) return null;
      fresh = { at, bl: extractValue(html, "cfb2h"), fetchedAt: Date.now() };
      return fresh;
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  // Current best tokens: last refresh, else the live page markup.
  function tokens() {
    if (fresh?.at) return { at: fresh.at, bl: fresh.bl || pageValue("cfb2h"), source: "fetch" };
    return { at: pageValue("SNlM0e"), bl: pageValue("cfb2h"), source: "page" };
  }
  // Writes always refresh first. Reads only when the page copy is missing.
  async function ensureTokens({ forWrite = false } = {}) {
    if (forWrite || !tokens().at) await freshTokens();
    return tokens();
  }

  // Pull one RPC's payload out of the length-prefixed, XSSI-guarded envelope.
  function extract(text, rpcid) {
    const clean = text.replace(/^\)\]\}'/, "");
    for (const line of clean.split("\n")) {
      const t = line.trim();
      if (!t.startsWith("[")) continue;
      let arr;
      try { arr = JSON.parse(t); } catch { continue; }
      for (const e of arr) {
        if (Array.isArray(e) && e[0] === "wrb.fr" && e[1] === rpcid) {
          if (e[2] == null) return null;          // empty payload = accepted, no body
          try { return JSON.parse(e[2]); } catch { return null; }
        }
      }
    }
    return undefined; // rpc not present at all
  }

  // Errors from rpc() say whether the request could have reached Google:
  //   e.sent === false → nothing was sent (no token)
  //   e.status         → Google answered with this HTTP status
  // writeOutcome() turns that into the "did the write happen" answer.
  function rpcError(message, extra) {
    return Object.assign(new Error(message), extra);
  }
  async function rpc(rpcid, payload) {
    const { at, bl } = tokens();
    if (!at) {
      throw rpcError("Security token not found — reload profile.google.com and wait for it to finish loading.",
        { sent: false });
    }

    const q = new URLSearchParams({
      rpcids: rpcid, "source-path": SOURCE_PATH, hl: "en",
      _reqid: String((reqid += 100000)), rt: "c",
    });
    if (bl) q.set("bl", bl);

    const body = new URLSearchParams({
      "f.req": JSON.stringify([[[rpcid, JSON.stringify(payload), null, "generic"]]]),
      at,
    });

    let r;
    try {
      r = await fetch(`${EP}?${q}`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: body.toString(),
      });
    } catch (e) {
      // The request may or may not have reached Google — unknown, not "no".
      throw rpcError(`Network error talking to Google (${e.message})`, { sent: null });
    }
    if (!r.ok) throw rpcError(`HTTP ${r.status} from Google`, { status: r.status });
    const out = extract(await r.text(), rpcid);
    if (out === undefined) throw rpcError(`Google returned no data for ${rpcid}`, { status: r.status });
    return out;
  }

  // Did a failed write call modify anything? false only when we KNOW it
  // didn't: nothing was sent, or batchexecute rejected it with a 4xx (bad/
  // expired XSRF token, malformed request) before acting. A 5xx, a network
  // drop, or a 200 without the rpc envelope is genuinely ambiguous → null, and
  // the popup must neither claim "Nothing was modified" nor retry the write on
  // another tab (R_tabcode bug 6).
  function writeOutcome(e) {
    if (e?.sent === false) return false;
    if (typeof e?.status === "number" && e.status >= 400 && e.status < 500) return false;
    return null;
  }

  const buildTag = () => [[8, 3, tokens().bl || "", 169]];

  // --- empirical state detection -------------------------------------------
  // We know the WRITE is correct (byte-identical to what Google's own page
  // sends), but not which response field holds the resulting state. So instead
  // of guessing a key, snapshot the profile before and after the write and
  // report exactly what changed. The discovered path is then reusable for
  // plain reads.
  function flatten(v, path = "", out = {}) {
    if (Array.isArray(v)) v.forEach((x, i) => flatten(x, `${path}[${i}]`, out));
    else if (v && typeof v === "object") Object.entries(v).forEach(([k, x]) => flatten(x, `${path}.${k}`, out));
    else out[path] = v;
    return out;
  }
  function diffPaths(a, b) {
    const fa = flatten(a), fb = flatten(b);
    const changes = [];
    for (const k of new Set([...Object.keys(fa), ...Object.keys(fb)])) {
      if (fa[k] !== fb[k]) changes.push({ path: k, from: fa[k] ?? null, to: fb[k] ?? null });
    }
    return changes;
  }
  const readPath = (root, path) => {
    try {
      return path.replace(/^\./, "").split(/[.[\]]+/).filter(Boolean)
        .reduce((o, k) => (o == null ? o : o[isNaN(k) ? k : Number(k)]), root) ?? null;
    } catch { return null; }
  };

  async function rawProfile() { return rpc("KlDNHe", [buildTag(), 1]); }

  // The page itself renders the switch in the correct position in real time, so
  // its DOM is the authoritative live state — far better than inferring it from a
  // lagging public endpoint. Read every switch-like control with its label; the
  // popup picks the relevant one.
  function readUiToggles() {
    const out = [];
    const nodes = document.querySelectorAll('[role="switch"], [role="checkbox"], input[type="checkbox"]');
    for (const el of nodes) {
      const ac = el.getAttribute("aria-checked");
      const checked =
        ac === "true" ? true :
        ac === "false" ? false :
        el.tagName === "INPUT" ? !!el.checked : null;
      if (checked === null) continue;
      const label = (
        el.getAttribute("aria-label") ||
        el.closest("[aria-label]")?.getAttribute("aria-label") ||
        el.closest("li,div,section")?.innerText ||
        ""
      ).replace(/\s+/g, " ").trim().slice(0, 120);
      out.push({ checked, label });
    }
    return out;
  }

  function shape(d, statePath) {
    const contrib = d?.[4];
    return {
      accountName: d?.[0] ?? null,
      accountPhoto: (d?.[1] || "").split("=")[0] || null,
      gaiaId: d?.[3] ?? null,
      ownerToken: contrib?.[0]?.[0] ?? null,
      // The separate name/photo shown ON contributions (may be a pseudonym).
      contribName: contrib?.[2]?.[2]?.[1] ?? null,
      contribPhoto: (contrib?.[2]?.[3]?.[1] || "").split("=")[0] || null,
      visibility: statePath ? readPath(d, statePath) : null,
      uiToggles: readUiToggles(),
    };
  }

  async function getProfile(statePath) {
    const t = await ensureTokens();
    return { ...shape(await rawProfile(), statePath), tokenSource: t.source };
  }

  // One write at a time per tab. The popup already debounces (profileBusy),
  // but a second popup window or a retry must not overlap an in-flight write.
  let writing = false;

  // Never throws: the response must always say whether the WRITE happened,
  // separately from whether the read-back worked (R_tabcode bug 6). Shape:
  //   { ok, wrote: true|false|null, readBack: bool, requested, ack, … }
  // ok:true  ⇔ Google accepted the write (wrote:true), even if read-back failed.
  // ok:false ⇔ wrote is false (definitely nothing changed) or null (unknown).
  async function setVisibility(value, statePath, expectGaia) {
    // The 0/1 mapping is hardcoded in the popup (1 = hidden, confirmed); this
    // only ever forwards one of those two values, never derives one.
    if (value !== 0 && value !== 1) {
      return { ok: false, wrote: false, readBack: false, requested: value, error: "Invalid visibility value." };
    }
    // The popup names the account its view was read from (expectGaia). Without
    // it there is nothing to check the write against, so refuse rather than
    // write to whoever this tab's session happens to be now (review F1).
    if (expectGaia == null || expectGaia === "") {
      return { ok: false, wrote: false, readBack: false, requested: value,
        error: "Missing account check — press 👤 to re-read your profile, then retry." };
    }
    if (writing) {
      return { ok: false, wrote: false, readBack: false, requested: value,
        error: "A change is already in progress in this tab." };
    }
    writing = true;
    let wrote = false;
    try {
      const t = await ensureTokens({ forWrite: true });

      let before;
      try { before = await rawProfile(); } catch (e) {
        return { ok: false, wrote: false, readBack: false, requested: value, tokenSource: t.source,
          error: `Couldn't read your profile before changing it — ${e.message}` };
      }
      // Account check (review F1): the user confirmed a change to the account
      // the popup showed. If this tab's session now answers as a different
      // account (signed out / switched accounts in this tab since the read),
      // refuse — nothing has been sent yet, so wrote:false is provably true.
      if (String(before?.[3] ?? "") !== String(expectGaia)) {
        return { ok: false, wrote: false, readBack: false, requested: value, tokenSource: t.source,
          gaiaMismatch: true,
          error: "This profile.google.com tab is now signed in as a different account than the one shown here. " +
            "Press 👤 to re-read your profile, then retry." };
      }

      // Google acknowledges the two directions differently: setting 1 returns
      // [[null,true,1]], setting 0 returns []. Either way, a non-throwing call is
      // the same acknowledgement Google's own settings page acts on.
      let ack;
      try {
        ack = await rpc("O9pmcd", [SOURCE_PATH.slice(1), [null, value]]);
        wrote = true;
      } catch (e) {
        wrote = writeOutcome(e);
        return { ok: false, wrote, readBack: false, requested: value, tokenSource: t.source, error: e.message };
      }

      const base = { ok: true, wrote: true, requested: value, ack: JSON.stringify(ack), tokenSource: t.source };
      let after;
      try { after = await rawProfile(); } catch (e) {
        // The write landed; only the confirmation read failed. Report that as
        // such — not as a failure that invites a retry on another tab.
        return { ...base, readBack: false, readBackError: e.message,
          changes: [], candidates: [], statePath: statePath || null, profile: null };
      }
      // Photo/name URLs carry rotating tokens — ignore them as state candidates.
      const changes = diffPaths(before, after)
        .filter((c) => !/googleusercontent|^\.?\[1\]$/.test(String(c.from) + String(c.to) + c.path));
      const boolish = (x) => x === true || x === false || x === 0 || x === 1;
      const candidates = changes.filter((c) => boolish(c.from) && boolish(c.to));
      return {
        ...base,
        readBack: true,
        changes,
        candidates,
        statePath: candidates.length === 1 ? candidates[0].path : statePath || null,
        profile: shape(after, candidates.length === 1 ? candidates[0].path : statePath),
      };
    } catch (e) {
      // Unexpected — still report what we know about the write. Once the write
      // landed this is a read-back problem, never a write failure.
      if (wrote === true) {
        return { ok: true, wrote: true, readBack: false, readBackError: e.message, requested: value,
          changes: [], candidates: [], statePath: statePath || null, profile: null };
      }
      return { ok: false, wrote, readBack: false, requested: value, error: e.message };
    } finally {
      writing = false;
    }
  }

  async function setContribName(ownerToken, name) {
    if (!ownerToken) {
      throw rpcError("Missing owner token — reload the profile page.", { sent: false });
    }
    if (writing) throw rpcError("A change is already in progress in this tab.", { sent: false });
    writing = true;
    try {
      await ensureTokens({ forWrite: true });
      const d = await rpc("gfAVec", [buildTag(), [ownerToken], null, [name]]);
      return { wrote: true, name: d?.[1]?.[0] ?? name, photo: (d?.[1]?.[1] || "").split("=")[0] || null };
    } finally {
      writing = false;
    }
  }

  // Health ping (reply shape: see pingTab() in popup.js). Synchronous and cheap
  // — it never fetches; `hasAt` reflects the best token currently held.
  function authUserFromUrl(href) {
    let u;
    try { u = new URL(href); } catch { return null; }
    const q = u.searchParams.get("authuser");
    if (q && /^\d{1,2}$/.test(q)) return q;
    const m = u.pathname.match(/\/u\/(\d{1,2})(?=\/|$)/);
    return m ? m[1] : null;
  }
  function ping() {
    let v = null;
    try { v = chrome.runtime.getManifest().version; } catch {}
    const t = tokens();
    const au = authUserFromUrl(location.href);
    return {
      ok: true,
      kind: "profile",
      v,
      loadedAt: Math.round(performance.timeOrigin),
      wasDiscarded: !!document.wasDiscarded,
      readyState: document.readyState,
      url: location.href,
      // profile.js sends no authuser of its own (requests are session-scoped);
      // this is only what the URL says, for the popup's tab picker.
      authuser: au,
      authuserFrom: au != null ? "url" : null,
      signedIn: !!t.at,
      hasAt: !!t.at,
      tokenSource: t.at ? t.source : null,
      tokensFetchedAt: fresh?.fetchedAt ?? null,
    };
  }

  chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    if (msg?.type === PING) {
      try { sendResponse(ping()); } catch (e) { sendResponse({ ok: false, error: e.message }); }
      return; // answered synchronously
    }
    if (msg?.type === MSG_SET_VIS) {
      // setVisibility() returns its own ok/wrote; it never rejects.
      setVisibility(msg.value, msg.statePath, msg.expectGaia)
        .then((r) => sendResponse(r))
        .catch((e) => sendResponse({ ok: false, wrote: null, readBack: false, error: e.message }));
      return true;
    }
    let job, isWrite = false;
    if (msg?.type === MSG_GET) job = getProfile(msg.statePath);
    else if (msg?.type === MSG_SET_NAME) { job = setContribName(msg.ownerToken, msg.name); isWrite = true; }
    else return;
    job.then((r) => sendResponse({ ok: true, ...r }))
       .catch((e) => sendResponse(isWrite
         ? { ok: false, wrote: writeOutcome(e), error: e.message }
         : { ok: false, error: e.message }));
    return true;
  });
})();
