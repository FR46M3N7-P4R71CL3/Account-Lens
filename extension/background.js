/*
 * Service worker — fetches Maps activity (stats + individual reviews). These
 * endpoints are cross-origin to photos.google.com and would be CORS-blocked from
 * the content script, so they run here where host_permissions grant a CORS
 * bypass. Cookies are included automatically; the endpoint needs no SAPISIDHASH.
 *
 * The response is Google's index-addressed protobuf-as-JSON. The deep index
 * paths (e.g. data[45][0][i][2][2][15][0][0]) are ported from GHunt and are
 * brittle by nature — every access is guarded so a layout change yields a
 * missing field, never a thrown error.
 */

const MAS = "https://www.google.com/locationhistory/preview/mas?authuser=0&hl=en&gl=us&pb=";

// ---- pb templates (from GHunt config.py). Only the gaia id / page token vary;
// the rest is inert viewport/session padding the endpoint expects. ----

function statsPb(g) {
  return (
    `!1s${g}` +
    "!2m3!1sYE3rYc2rEsqOlwSHx534DA!7e81!15i14416!6m2!4b1!7b1!9m0!16m4!1i100!4b1!5b1" +
    "!6BQ0FFU0JrVm5TVWxEenc9PQ!17m28!1m6!1m2!1i0!2i0!2m2!1i458!2i736!1m6!1m2!1i1868" +
    "!2i0!2m2!1i1918!2i736!1m6!1m2!1i0!2i0!2m2!1i1918!2i20!1m6!1m2!1i0!2i716!2m2!1i1918" +
    "!2i736!18m12!1m3!1d806313.5865720833!2d150.19484835!3d-34.53825215!2m3!1f0!2f0!3f0" +
    "!3m2!1i1918!2i736!4f13.1"
  );
}

// Verified against a live capture (2026): this template returns the review list
// at data[45], photos at data[22], and stats at data[16] in one call. The token
// after !2m3!1s… is a client event id ("ei"), not account-bound. A page token,
// when the response provides one at data[45][1], is inserted as !3s<token>.
// Split around the page-size field (…!41m14!1i<N>…). N=10 is what the live page
// requests for first paint; we request more so accounts with >10 contributions
// come back in a single call. The token after !2m3!1s… is a client event id.
const REVIEWS_HEAD_A =
  "!2m3!1skn5natqnEo2v4-EP0fq1gQY!7e81!15i14414!6m2!4b1!7b1!10m5!1b1!5b1!9m1!1e3!11b1" +
  "!14m60!1m49!1m5!1m4!1e1!1e3!1e2!1e4!3m5!2m4!3m3!1m2!1i260!2i365!4m1!3i10!10b1!11m33" +
  "!1m3!1e1!2b0!3e3!1m3!1e2!2b1!3e2!1m3!1e2!2b0!3e3!1m3!1e8!2b0!3e3!1m3!1e10!2b0!3e3" +
  "!1m3!1e10!2b1!3e2!1m3!1e10!2b0!3e4!1m3!1e9!2b1!3e2!2b1!2m5!1e1!1e4!1e5!1e3!1e2!3b1" +
  "!4b1!5m1!1e1!17m28!1m6!1m2!1i0!2i0!2m2!1i530!2i768!1m6!1m2!1i974!2i0!2m2!1i1024!2i768" +
  "!1m6!1m2!1i0!2i0!2m2!1i1024!2i20!1m6!1m2!1i0!2i748!2m2!1i1024!2i768!41m14!1i";
const REVIEWS_HEAD_B = "!2m9!2b1!3b1!5b1!7b1!12m4!1b1!2b1!4m1!1e1";
const REVIEWS_TAIL = "!7m2!1m1!1e1";

function reviewsPb(g, token, count) {
  const page = token ? `!3s${token}` : "";
  return `!1s${g}${REVIEWS_HEAD_A}${count}${REVIEWS_HEAD_B}${page}${REVIEWS_TAIL}`;
}

// ---- helpers ----

/*
 * The Maps endpoints serve full public data with NO cookies (verified against
 * both the stats and reviews payloads). Fetching anonymously is strictly better
 * for looking someone up:
 *   - it returns exactly what a stranger sees, instead of anything your own
 *     session might additionally expose (e.g. your own hidden contributions),
 *   - and the request isn't attributable to your Google account.
 * `anonymous` is therefore the default; My Profile opts out so you can still see
 * your own contributions while hidden.
 * `fresh` defeats HTTP caching — required for the visibility probe, where a
 * cached body would report a stale public/hidden state.
 */
async function fetchMas(pb, opts = {}) {
  const url = MAS + pb + (opts.fresh ? `&_=${Date.now()}` : "");
  const r = await fetch(url, {
    credentials: opts.anonymous === false ? "include" : "omit",
    cache: opts.fresh ? "no-store" : "default",
  });
  if (r.url.includes("/sorry/")) return { blocked: true };
  const text = await r.text();
  try {
    return { data: JSON.parse(text.replace(/^[^\[{]+/, "")) }; // strip XSSI guard
  } catch {
    return { data: null };
  }
}

// ---- stats ----

// Local Guide level lives at data[16][8][1]: [points, level, …, nextText, [levelLabels…]]
function parseLevel(data) {
  const L = data?.[16]?.[8]?.[1];
  if (!Array.isArray(L)) return null;
  const level = L[1] ?? null;
  return {
    points: L[0] ?? null,
    level,
    label: L[12]?.[1] || (level != null ? `Local Guide Level ${level}` : null),
    next: L[11] || null,
  };
}

async function mapsStats(gaiaId, opts = {}) {
  const res = await fetchMas(statsPb(gaiaId), opts);
  if (res.blocked) return { blocked: true };
  const data = res.data;
  const name = data?.[16]?.[0] || null; // contributor display name
  const level = parseLevel(data);
  if (!data?.[16]?.[8]) return { stats: null, name, level };
  const stats = {};
  for (const sec of data[16][8][0]) stats[sec[6]] = sec[7];
  return { stats, name, level };
}

// ---- visibility probe -------------------------------------------------------
// Google exposes no readable flag for "hide my profile" (verified: it appears in
// neither FdzGQ keys 0-40 nor KlDNHe, across two known-different states). So
// instead of reading the setting, observe its EFFECT: fetch the public
// contributions endpoint with credentials omitted — i.e. exactly what a stranger
// sees. Data back = publicly visible; nothing = hidden.
async function visibilityProbe(gaiaId) {
  // anonymous + cache-busted: a cached body would report a stale state, which is
  // exactly how a just-made-public profile kept reading as private.
  const res = await fetchMas(statsPb(gaiaId), { anonymous: true, fresh: true });
  if (res.blocked) return { blocked: true };
  const data = res.data;
  if (!data) return { visible: null, reason: "response not parseable" };

  const name = data?.[16]?.[0] || null;
  const statRows = data?.[16]?.[8]?.[0];
  const total = Array.isArray(statRows)
    ? statRows.reduce((a, row) => a + (Number(row?.[7]) || 0), 0)
    : 0;
  // A hidden profile still answers, but with no identity and no contributions.
  const visible = !!name || total > 0;
  return { visible, name, total };
}

// ---- public Google Calendar check (keyless: the public ICS URL 200s only if shared) ----
async function calendarCheck(email) {
  const ics = `https://calendar.google.com/calendar/ical/${encodeURIComponent(email)}/public/basic.ics`;
  try {
    const r = await fetch(ics, { credentials: "omit" });
    if (!r.ok) return { public: false };
    const text = await r.text();
    if (!/BEGIN:VCALENDAR/.test(text)) return { public: false };
    const blocks = text.split("BEGIN:VEVENT").slice(1);
    const events = blocks.slice(0, 8).map((b) => {
      const unfold = b.replace(/\r?\n[ \t]/g, ""); // undo ICS line folding
      const summary = (unfold.match(/\nSUMMARY:(.*)/) || [])[1]?.trim() || "(no title)";
      const start = (unfold.match(/\nDTSTART[^:]*:([0-9TZ]+)/) || [])[1] || null;
      return { summary, start };
    });
    return { public: true, ics, count: blocks.length, events };
  } catch {
    return { public: false };
  }
}

// Harvest uploaded-photo URLs (gps-cs / gps-cs-s) from the photos section (data[22]).
// This response only carries a preview; the full set lives at contrib/<gaia>/photos.
function harvestPhotos(data) {
  const seen = new Set();
  const out = [];
  (function rec(o) {
    if (typeof o === "string") {
      if (/googleusercontent\.com\/gps-cs/.test(o)) {
        const url = o.split("=")[0];
        if (!seen.has(url)) { seen.add(url); out.push({ url }); }
      }
    } else if (Array.isArray(o)) {
      o.forEach(rec);
    }
  })(data?.[22] ?? []);
  return out;
}

// ---- reviews (paginated) ----

function parseReviewsPage(data) {
  if (!data?.[45]) return { private: true, reviews: [], token: null };
  const arr = data[45][0];
  if (!arr) return { reviews: [], token: null };

  const reviews = [];
  for (const rd of arr) {
    try {
      const body = rd?.[2]?.[2];
      const loc = rd?.[4];
      const micros = rd?.[2]?.[1]?.[3];
      const r = {
        id: rd?.[2]?.[0] ?? null,
        date: micros ? new Date(micros / 1000).toISOString() : null,
        rating: body?.[0]?.[0] ?? null,
        comment: body && body.length > 15 && body[15] ? body[15][0][0] : null,
        lang: body?.[14]?.[0] ?? null, // review language code, e.g. "en"
        place: loc?.[2] ?? null,
        address: loc?.[3] ?? null,
        placeId: rd?.[1]?.[0]?.[1] ?? null, // "ChIJ…" Google Maps place id
        types: Array.isArray(loc?.[8]) ? loc[8].filter(Boolean) : [],
        lat: loc?.[0]?.[2] ?? null,
        lng: loc?.[0]?.[3] ?? null,
      };
      reviews.push(r);
    } catch {
      /* skip malformed entry */
    }
  }

  let token = null;
  if (data[45].length >= 2 && data[45][1]) token = String(data[45][1]).replace(/=+$/, "");
  return { reviews, token };
}

async function mapsReviews(gaiaId, maxPages = 3, pageSize = 50, opts = {}) {
  const all = [];
  const seen = new Set();
  let token = null;
  let lastToken = null;
  let isPrivate = false;
  let name = null;
  let photos = [];

  for (let page = 0; page < maxPages; page++) {
    const res = await fetchMas(reviewsPb(gaiaId, token, pageSize), opts);
    if (res.blocked) return { blocked: true, reviews: all, photos, name };
    if (!res.data) break;

    if (page === 0) {
      name = res.data?.[16]?.[0] || null;
      photos = harvestPhotos(res.data);
    }

    const parsed = parseReviewsPage(res.data);
    if (parsed.private) {
      isPrivate = true;
      break;
    }

    // Dedup — page-2 pb position isn't capture-verified, so guard against a
    // request that silently re-returns page 1 (would otherwise duplicate/loop).
    let added = 0;
    for (const r of parsed.reviews) {
      const key = r.id || JSON.stringify([r.place, r.date]);
      if (seen.has(key)) continue;
      seen.add(key);
      all.push(r);
      added++;
    }

    if (!added) break; // no new rows -> stop
    if (!parsed.token || parsed.token === lastToken) break; // no/repeat token -> stop
    lastToken = parsed.token;
    token = parsed.token;
  }
  return { reviews: all, photos, name, private: isPrivate };
}

// ---- message router ----

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  let job;
  const opts = { anonymous: msg?.anonymous !== false };
  if (msg?.type === "maps-stats") job = mapsStats(msg.gaiaId, opts);
  else if (msg?.type === "maps-reviews") job = mapsReviews(msg.gaiaId, msg.maxPages, msg.pageSize, opts);
  else if (msg?.type === "calendar-check") job = calendarCheck(msg.email);
  else if (msg?.type === "visibility-probe") job = visibilityProbe(msg.gaiaId);
  else return;

  job
    .then((r) => sendResponse({ ok: true, ...r }))
    .catch((e) => sendResponse({ ok: false, error: e.message }));
  return true; // async reply
});
