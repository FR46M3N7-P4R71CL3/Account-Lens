/*
 * Content script for drive.google.com. Resolves a Drive/Docs file ID to its
 * OWNER (name, email, gaia ID, photo) via the same internal API the Drive web
 * app uses: /drive/v2internal/files/{id}. Auth mirrors people-pa — the Drive web
 * API key (origin-locked to drive.google.com) + a SAPISIDHASH computed from the
 * SAPISID cookie. Must run from the drive.google.com origin for the key + hash to
 * validate.
 *
 * IIFE-wrapped so the popup can re-inject on demand.
 */
(() => {
  const KEY = "AIzaSyD_InbmSFufIEps5UAt2NmB_3LvBH3Sz_8";
  const HOSTS = ["https://www.googleapis.com", "https://clients6.google.com"];
  const FIELDS =
    "id,title,mimeType,shared,modifiedDate,createdDate," +
    "owners(id,displayName,emailAddress,permissionId,picture/url)," +
    "lastModifyingUser(id,displayName,emailAddress,picture/url)";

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
    if (!sapisid) throw new Error("SAPISID cookie not found — log in to Google Drive first.");
    const ts = Math.floor(Date.now() / 1000).toString();
    return `SAPISIDHASH ${ts}_${await sha1Hex(`${ts} ${sapisid} ${origin}`)}`;
  }
  const pickPhoto = (u) => (u && u.url ? u.url.split("=")[0] : null);

  async function ownerLookup(fileId) {
    const origin = window.location.origin; // https://drive.google.com
    const auth = await sapisidhash(origin);
    const path =
      `/drive/v2internal/files/${encodeURIComponent(fileId)}` +
      `?supportsAllDrives=true&fields=${encodeURIComponent(FIELDS)}`;

    let lastErr = "no hosts tried";
    for (const host of HOSTS) {
      try {
        const r = await fetch(host + path, {
          method: "GET",
          credentials: "include",
          headers: { "X-Goog-Api-Key": KEY, Authorization: auth },
        });
        const text = await r.text();
        if (!r.ok) { lastErr = `HTTP ${r.status}: ${text.slice(0, 120)}`; continue; }
        const data = JSON.parse(text.replace(/^[^\[{]+/, ""));
        const owner = (data.owners && data.owners[0]) || data.lastModifyingUser || {};
        return {
          fileTitle: data.title || null,
          mimeType: data.mimeType || null,
          shared: !!data.shared,
          modified: data.modifiedDate || null,
          name: owner.displayName || null,
          email: owner.emailAddress || null,
          gaiaId: owner.id || null,
          photo: pickPhoto(owner.picture),
        };
      } catch (e) {
        lastErr = e.message;
      }
    }
    throw new Error(lastErr);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== "drive-owner-v2") return;
    ownerLookup(msg.fileId)
      .then((x) => sendResponse({ ok: true, ...x }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true; // async reply
  });
})();
