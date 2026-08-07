/*
 * Content script for meet.google.com. Google Meet's "add people" box resolves an
 * email to a display name + photo via PeopleStack — and crucially it RETURNS THE
 * NAME, which the People API (people-pa) blanks out. Auth is the origin-locked API
 * key + cookies + a SAPISIDHASH Authorization header, so this only works from the
 * meet.google.com origin.
 *
 * IIFE-wrapped so the popup can re-inject on demand without redeclaration errors.
 */
(() => {
  const KEY = "AIzaSyCG_6Rm6c7ucLr2NwAq33-vluCp2VfSkf0";

  // Which signed-in account this tab belongs to. With several accounts logged in,
  // omitting this makes Google assume account 0 — a different session than the
  // tab is actually using — which comes back as HTTP 401. Google's own page sends
  // it (the reference capture was on authuser=2).
  function authUser() {
    const q = new URLSearchParams(location.search).get("authuser");
    if (q && /^\d+$/.test(q)) return q;
    const m = location.pathname.match(/^\/u\/(\d+)\b/);
    if (m) return m[1];
    const h = document.documentElement.innerHTML;
    const inline = h.match(/[",]authuser[":\s]+(\d+)/) || h.match(/\/u\/(\d+)\//);
    return inline ? inline[1] : null;
  }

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
  const URL =
    "https://peoplestack-pa.clients6.google.com/$rpc/peoplestack.PeopleStackAutocompleteService/Lookup";

  function getCookie(name) {
    const m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
    return m ? decodeURIComponent(m[1]) : null;
  }
  async function sha1Hex(str) {
    const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(str));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  async function sapisidhash(origin) {
    const sapisid = getCookie("SAPISID") || getCookie("__Secure-3PAPISID");
    if (!sapisid) throw new Error("SAPISID cookie not found — sign in on this Meet tab.");
    const ts = Math.floor(Date.now() / 1000).toString();
    return `SAPISIDHASH ${ts}_${await sha1Hex(`${ts} ${sapisid} ${origin}`)}`;
  }

  // The response is deeply nested json+protobuf. Rather than hard-code brittle
  // indices, pull the three fields by shape :)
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
    const r = await fetch(URL, {
      method: "POST",
      credentials: "include",
      headers,
      body: JSON.stringify([272, [1, 2], [[email]]]),
    });
    if (!r.ok) return { status: r.status };
    return { status: 200, data: extract(await r.json()) };
  }

  async function lookup(email) {
    const tried = [];
    for (const au of authUserCandidates()) {
      const res = await attempt(email, au);
      tried.push(`${au === null ? "default" : au}:${res.status}`);
      if (res.status === 200) return { ...res.data, authUser: au };
      if (res.status !== 401 && res.status !== 403) {
        throw new Error(`PeopleStack HTTP ${res.status}`);
      }
    }
    throw new Error(
      `PeopleStack rejected every local account (tried ${tried.join(", ")}). ` +
      `Make sure you're signed in on this Meet tab, then reload it.`
    );
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== "peoplestack-lookup-v3") return;
    lookup(msg.email)
      .then((x) => sendResponse({ ok: true, ...x }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true; // async reply
  });
})();
