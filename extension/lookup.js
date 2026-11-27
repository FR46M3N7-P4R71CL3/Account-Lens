/*
 * Content script — runs inside photos.google.com so the origin-locked API key
 * and the SAPISIDHASH origin both validate. Performs the People API lookup with
 * the wide `max_details` field mask and returns a structured profile object.
 *
 * Wrapped in an IIFE so the popup can re-inject this file on demand
 * (chrome.scripting.executeScript) without top-level `const` redeclaration
 * errors — needed when the Photos tab predates an extension install/reload.
 */

(() => {
// Message types. The suffix is bumped whenever this script's behaviour changes
// so a stale copy ignores it — popup.js must send exactly the same string.
const MSG = "people-lookup-v3";
const PING = "lens-ping-v1";

// Injection guard (R_tabcode bug 8). A tab still loading when the popup calls
// executeScript later also gets the manifest copy at document_idle; the IIFE
// stops redeclaration errors but NOT a second onMessage listener, so every
// lookup would run twice. Both copies share this isolated world's `window`.
// The key embeds MSG, so a newer generation injected next to an older copy
// still registers; `alive()` lets a fresh copy replace one orphaned by an
// extension reload (its chrome.runtime.id goes undefined) instead of deferring
// to a listener that can no longer answer.
const GUARD = "__glens_" + MSG;
try { if (window[GUARD]?.alive?.()) return; } catch {}
{
  const rt = chrome.runtime;
  window[GUARD] = { alive: () => { try { return !!rt?.id; } catch { return false; } } };
}

const PEOPLE_HOST = "people-pa.clients6.google.com";
const PHOTOS_KEY = "AIzaSyAa2odBewW-sPJu3jMORr0aNedh3YlkiQc";

function getCookie(name) {
  const m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : null;
}

// Errors carry a coarse `kind` so the popup can tell "sign in" from "retry"
// without pattern-matching message text. Absent = unclassified.
function kindError(message, kind) {
  const e = new Error(message);
  e.kind = kind;
  return e;
}

async function sha1Hex(str) {
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const sapisidCookie = () => getCookie("SAPISID") || getCookie("__Secure-3PAPISID");

async function sapisidhash(origin) {
  const sapisid = sapisidCookie();
  if (!sapisid) throw kindError("SAPISID cookie not found — log in to Google Photos first.", "signedout");
  const ts = Math.floor(Date.now() / 1000).toString();
  return `SAPISIDHASH ${ts}_${await sha1Hex(`${ts} ${sapisid} ${origin}`)}`;
}

function buildParams(email) {
  const p = new URLSearchParams();
  p.append("id", email);
  p.append("type", "EMAIL");
  p.append("match_type", "EXACT");
  ["DYNAMITE_ADDITIONAL_DATA", "DYNAMITE_ORGANIZATION_INFO"].forEach((v) =>
    p.append("extension_set.extension_names", v)
  );
  [
    "person.metadata.best_display_name",
    "person.photo",
    "person.cover_photo",
    "person.interaction_settings",
    "person.legacy_fields",
    "person.metadata",
    "person.in_app_reachability",
    "person.name",
    "person.read_only_profile_info",
    "person.sort_keys",
    "person.email",
  ].forEach((v) => p.append("request_mask.include_field.paths", v));
  [
    "AFFINITY", "PROFILE", "DOMAIN_PROFILE", "ACCOUNT", "EXTERNAL_ACCOUNT",
    "CIRCLE", "DOMAIN_CONTACT", "DEVICE_CONTACT", "GOOGLE_GROUP", "CONTACT",
  ].forEach((v) => p.append("request_mask.include_container", v));
  p.append("core_id_params.enable_private_names", "true");
  return p;
}

// Google default avatars are the letter/monogram images under /a/default-user.
function looksDefaultAvatar(url) {
  return !!url && /\/a\/default-user|\/a\/default/.test(url);
}

function parsePerson(pd) {
  const pick = (arr, container) =>
    (arr || []).find((x) => x?.metadata?.container === container) || (arr || [])[0];

  const photo = pick(pd.photo, "PROFILE");
  const cover = pick(pd.coverPhoto, "PROFILE");
  const ext = pd.extendedData || {};
  const dyn = ext.dynamiteExtendedData || {};
  const gplus = ext.gplusExtendedData || {};

  const userTypes = [
    ...new Set((pd.readOnlyProfileInfo || []).flatMap((r) => r.ownerUserType || [])),
  ];
  const apps = [...new Set((pd.inAppReachability || []).map((a) => a.appType))];
  const emails = [...new Set((pd.email || []).map((e) => e.value).filter(Boolean))];

  let lastUpdated = null;
  const srcMicros = pd.metadata?.identityInfo?.sourceIds?.[0]?.lastUpdatedMicros;
  if (srcMicros) lastUpdated = new Date(Number(String(srcMicros).slice(0, 13))).toISOString();

  // Cover photo URLs carry a size suffix (…=s1234); strip the last =segment.
  let coverUrl = cover?.imageUrl || cover?.url || null;
  if (coverUrl && coverUrl.includes("=")) coverUrl = coverUrl.split("=").slice(0, -1).join("=");

  const customerId =
    dyn.organizationInfo?.customerInfo?.customerId?.customerId || null;

  return {
    gaiaId: pd.personId,
    emails,
    photoUrl: photo?.url || null,
    photoIsDefault: looksDefaultAvatar(photo?.url),
    coverUrl,
    userTypes,
    lastUpdated,
    apps,
    presence: dyn.presence || null,
    entityType: dyn.entityType || null,
    dndState: dyn.dndState || null,
    customerId,
    isEnterprise: !!gplus.isEnterpriseUser,
  };
}

// Which signed-in account this tab is using. Omitting it makes Google assume
// account 0, which 401s when the tab is actually on a different account.
// The URL is the tab's own statement of its account, so it always wins:
//   ?authuser=N   — most Google apps
//   /u/N/         — Photos at the root; Drive nests it as /drive/u/N/
function authUserFromUrl(href) {
  let u;
  try { u = new URL(href); } catch { return null; }
  const q = u.searchParams.get("authuser");
  if (q && /^\d{1,2}$/.test(q)) return q;
  const m = u.pathname.match(/\/u\/(\d{1,2})(?=\/|$)/);
  return m ? m[1] : null;
}
// Markup fallback, deliberately narrow (R_tabcode bug 3): only a JSON-style
// "authuser":N key inside inline <script> text. The old scan also took the
// first bare /u/N/ anywhere in the serialised DOM, which the account switcher's
// links to OTHER accounts can supply. [I] whether a given app inlines this key.
// Cached once the document has parsed — inline scripts don't change after
// that, and serialising the whole page on every lookup was wasteful.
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
  if (document.readyState !== "loading") markupAu = found;
  return found;
}
function authUserInfo() {
  const url = authUserFromUrl(location.href);
  if (url != null) return { authuser: url, from: "url" };
  const mk = authUserFromMarkup();
  return mk != null ? { authuser: mk, from: "markup" } : { authuser: null, from: null };
}
const authUser = () => authUserInfo().authuser;
// Same fallback as PeopleStack: sweep the local account slots on 401/403 rather
// than failing because the tab URL didn't name an account.
function authUserCandidates(first = authUser()) {
  const list = first ? [first] : [];
  for (let i = 0; i <= 4; i++) if (!list.includes(String(i))) list.push(String(i));
  return list;
}

// A 200 is not always JSON: a same-origin sign-in redirect or a consent /
// "verify it's you" interstitial comes back as an HTML page, and the old bare
// JSON.parse surfaced that as a raw "Unexpected token '<'" (R_tabcode bug 16).
function parseJsonBody(text, what) {
  const raw = String(text ?? "");
  const interstitial = () => kindError(
    `${what} returned a web page instead of data — this tab looks signed out or is showing ` +
    `a Google sign-in/consent interstitial. Open the tab, finish signing in, reload it, then retry.`,
    "interstitial"
  );
  if (/^\s*</.test(raw)) throw interstitial();
  try {
    // Strip the XSSI guard ()]}' and anything else ahead of the JSON.
    return JSON.parse(raw.replace(/^[^\{\[]+/, ""));
  } catch {
    throw interstitial();
  }
}

async function peopleLookup(email) {
  const origin = window.location.origin;
  let resp, text, usedAu = null;
  const tried = [];
  const derived = authUser();
  const candidates = authUserCandidates(derived);
  for (const au of candidates) {
    const headers = {
      "X-Goog-Api-Key": PHOTOS_KEY,
      Authorization: await sapisidhash(origin),
      "X-Goog-AuthUser": String(au),
    };
    resp = await fetch(
      `https://${PEOPLE_HOST}/v2/people/lookup?${buildParams(email)}`,
      { method: "GET", credentials: "include", headers }
    );
    text = await resp.text();
    tried.push(`${au}:${resp.status}`);
    if (resp.ok) { usedAu = String(au); break; }
    if (resp.status !== 401 && resp.status !== 403) break;
  }

  if (!resp.ok) {
    const auth = resp.status === 401 || resp.status === 403;
    throw kindError(
      auth
        ? `People API HTTP ${resp.status} — rejected on every local account (tried ${tried.join(", ")}). ` +
          `Make sure this Photos tab is signed in, then reload it.`
        : `People API HTTP ${resp.status}: ${text.slice(0, 200)}`,
      auth ? "auth" : "http"
    );
  }

  // Which account slot actually answered (R_tabcode bug 2). The sweep stops at
  // the first 200, which may not be the account the tab shows — results can
  // depend on the searcher (CONTACT / DOMAIN_CONTACT containers), so the popup
  // gets to know. Kept OUT of `result`, which is exported verbatim as `profile`.
  const meta = {
    authUser: usedAu,
    authUserDerived: derived,
    swept: usedAu !== candidates[0],
    tried,
  };

  const json = parseJsonBody(text, "People API");
  const people = (json && json.people) || {};
  const pd = Object.values(people)[0];
  if (!pd || !pd.personId) return { result: { found: false }, ...meta };

  return { result: { found: true, ...parsePerson(pd) }, ...meta };
}

// Health ping (reply shape: see pingTab() in popup.js). Synchronous and cheap —
// the popup races it against a short timeout to spot frozen/stale tabs.
function ping() {
  let v = null;
  try { v = chrome.runtime.getManifest().version; } catch {}
  const au = authUserInfo();
  return {
    ok: true,
    kind: "photos",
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
  peopleLookup(msg.email)
    .then((r) => sendResponse({ ok: true, ...r }))
    .catch((e) => sendResponse({ ok: false, error: e.message, errorKind: e.kind || null }));
  return true; // async reply
});
})();
