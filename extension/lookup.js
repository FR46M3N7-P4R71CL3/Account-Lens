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
const PEOPLE_HOST = "people-pa.clients6.google.com";
const PHOTOS_KEY = "AIzaSyAa2odBewW-sPJu3jMORr0aNedh3YlkiQc";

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
  if (!sapisid) throw new Error("SAPISID cookie not found — log in to Google Photos first.");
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
function authUser() {
  const q = new URLSearchParams(location.search).get("authuser");
  if (q && /^\d+$/.test(q)) return q;
  const m = location.pathname.match(/^\/u\/(\d+)\b/);
  if (m) return m[1];
  const h = document.documentElement.innerHTML;
  const inline = h.match(/[",]authuser[":\s]+(\d+)/) || h.match(/\/u\/(\d+)\//);
  return inline ? inline[1] : null;
}

function authUserCandidates() {
  const first = authUser();
  const list = first ? [first] : [];
  for (let i = 0; i <= 4; i++) if (!list.includes(String(i))) list.push(String(i));
  return list;
}

async function peopleLookup(email) {
  const origin = window.location.origin;
  let resp, text, tried = [];
  for (const au of authUserCandidates()) {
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
    if (resp.ok) break;
    if (resp.status !== 401 && resp.status !== 403) break;
  }

  if (!resp.ok) {
    throw new Error(
      resp.status === 401 || resp.status === 403
        ? `People API HTTP ${resp.status} — rejected on every local account (tried ${tried.join(", ")}). ` +
          `Make sure this Photos tab is signed in, then reload it.`
        : `People API HTTP ${resp.status}: ${text.slice(0, 200)}`
    );
  }

  const json = JSON.parse(text.replace(/^[^\{\[]+/, ""));
  const people = json.people || {};
  const pd = Object.values(people)[0];
  if (!pd || !pd.personId) return { found: false };

  return { found: true, ...parsePerson(pd) };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "people-lookup-v2") return;
  peopleLookup(msg.email)
    .then((r) => sendResponse({ ok: true, result: r }))
    .catch((e) => sendResponse({ ok: false, error: e.message }));
  return true; // async reply
});
})();
