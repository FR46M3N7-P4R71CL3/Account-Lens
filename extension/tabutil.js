// Helper-tab health — PURE functions only (no chrome.*, no DOM), so they can be
// unit-tested in node. Loaded by popup.html before popup.js; everything here is
// a plain global there. popup.js does the I/O (query, ping, inject, reload) and
// hands the results to these functions to decide what to use and what to say.
//
// Facts these rules rest on (verified in real Chrome 156 by the tab-health
// research, R_tabhealth.md):
//  - A discarded tab reports discarded:true / status "unloaded"; messaging it
//    fails and executeScript on it fails with "Cannot access contents of the
//    page…" — the SAME text as a real site-access block, so state must be
//    checked before that error is interpreted.
//  - A frozen tab (e.g. in a collapsed tab group) never answers a message and
//    never errors — callers must time out. tab.frozen exists from Chrome 132; it
//    is read as a field (query({frozen}) throws on older Chrome).
//  - performance.timeOrigin (the ping's loadedAt) is when the page was loaded and
//    changes on every reload — the only honest "how old is this tab's page".

const HELPERS = {
  photos: {
    kind: "photos", match: "https://photos.google.com/*", url: "https://photos.google.com",
    host: "photos.google.com", label: "Google Photos", file: "lookup.js",
    gives: "email lookups",
  },
  meet: {
    kind: "meet", match: "https://meet.google.com/*", url: "https://meet.google.com",
    host: "meet.google.com", label: "Google Meet", file: "peoplestack.js",
    gives: "display names",
  },
  drive: {
    kind: "drive", match: "https://drive.google.com/*", url: "https://drive.google.com",
    host: "drive.google.com", label: "Google Drive", file: "drive.js",
    gives: "Drive / Docs links",
  },
  profile: {
    kind: "profile", match: "https://profile.google.com/*", url: "https://profile.google.com",
    host: "profile.google.com", label: "profile.google.com", file: "profile.js",
    gives: "👤 My Profile",
  },
};
const HELPER_KINDS = ["photos", "meet", "drive", "profile"];

// "Cannot access contents of the page…" from executeScript usually means Chrome
// is withholding site access — but a discarded tab and a Chrome
// error page produce it too, so it is only trusted after the tab state is ruled
// out (classifyTab checks discarded / error-page first).
const SITE_ACCESS_RE = /Cannot access contents|must request permission|Missing host permission/i;
const ERROR_PAGE_RE = /chrome-error:|showing error page/i;

// A profile page older than this is flagged stale. Google doesn't document the
// lifetime of the page's `at` token [I]; profile.js now refreshes tokens from
// its own origin before a write, so this mainly guards the DOM switch reading,
// which can be out of date if the setting was changed elsewhere.
const PROFILE_MAX_AGE_MS = 12 * 3600e3;

// Lower = better. ok/stale/signedout are USABLE (signedout is still tried so
// the content script can return its own precise "sign in" error). discarded /
// error-page are recoverable by a reload; loading by waiting. frozen and
// unresponsive need the user (Show / Reload) — sending to them just hangs.
const TAB_RANK = {
  ok: 0, stale: 1, signedout: 2, loading: 3, discarded: 4, "error-page": 5,
  noaccess: 6, frozen: 7, unresponsive: 8, incognito: 9,
};
const USABLE_STATES = new Set(["ok", "stale", "signedout"]);
const isUsable = (state) => USABLE_STATES.has(state);

// classifyTab(tab, ping, opts) → { state, why, loadedAt }
//   ping: undefined/null (not pinged — e.g. we refused to wake a discarded
//         tab), { timeout:true }, { error:"…" }, or the lens-ping-v1 reply.
//   opts: { version, now, lastWriteAt (profile), maxAgeMs }
// Checked in this order so the most actionable explanation wins.
function classifyTab(tab, ping, opts = {}) {
  const loadedAt = typeof ping?.loadedAt === "number" ? ping.loadedAt : null;
  const out = (state, why = null) => ({ state, why, loadedAt });
  if (!tab) return out("missing");
  // Separate cookie jar ⇒ a different (or no) sign-in. Never used.
  if (tab.incognito) return out("incognito");
  if (tab.discarded || tab.status === "unloaded") return out("discarded");
  if (tab.frozen) return out("frozen");
  if (tab.status === "loading") return out("loading");
  if (/^chrome-error:/.test(tab.url || "")) return out("error-page");
  if (!ping) return out("unresponsive", "noping");
  if (ping.timeout) return out("unresponsive", "timeout");
  if (ping.error || !ping.ok) {
    const msg = String(ping.error || "");
    if (ERROR_PAGE_RE.test(msg)) return out("error-page");
    if (SITE_ACCESS_RE.test(msg)) return out("noaccess");
    return out("unresponsive", "noanswer");
  }
  // For profile, signedIn means "the page carries an `at` token".
  if (ping.signedIn === false) return out("signedout");
  if (opts.version && ping.v && ping.v !== opts.version) return out("stale", "version");
  const isProfile = ping.kind === "profile" || opts.kind === "profile";
  if (isProfile && loadedAt !== null) {
    // The page DOM shows the switch as it was at load time; anything written
    // from here afterwards is not reflected until it reloads (bug 7).
    if (opts.lastWriteAt && loadedAt <= opts.lastWriteAt) return out("stale", "beforeWrite");
    const now = opts.now ?? Date.now();
    if (now - loadedAt > (opts.maxAgeMs ?? PROFILE_MAX_AGE_MS)) return out("stale", "old");
  }
  // Restored after a discard. Conservative: the reload that follows a discard
  // may be served from cache [I], so inline markup (authuser, tokens) can be
  // older than loadedAt suggests. A single Reload clears the flag.
  if (ping.wasDiscarded) return out("stale", "restored");
  return out("ok");
}

function pingOf(pings, id) {
  if (!pings) return undefined;
  return pings instanceof Map ? pings.get(id) : pings[id];
}

// rankTabs(tabs, pings, opts) → [{ tab, ping, state, why, loadedAt }] best first,
// incognito tabs removed. Order: health → matching authuser (when the caller
// knows which account it wants) → most recently viewed (lastAccessed; for a
// never-focused background tab that is its creation time) → lower id.
function rankTabs(tabs, pings, opts = {}) {
  const want = opts.authuser != null ? String(opts.authuser) : null;
  return (tabs || [])
    .map((tab) => ({ tab, ping: pingOf(pings, tab.id), ...classifyTab(tab, pingOf(pings, tab.id), opts) }))
    .filter((x) => x.state !== "incognito")
    .sort((a, b) =>
      (TAB_RANK[a.state] ?? 99) - (TAB_RANK[b.state] ?? 99) ||
      (want !== null ? (String(b.ping?.authuser) === want) - (String(a.ping?.authuser) === want) : 0) ||
      (b.tab.lastAccessed || 0) - (a.tab.lastAccessed || 0) ||
      a.tab.id - b.tab.id);
}
function pickTab(tabs, pings, opts = {}) {
  return rankTabs(tabs, pings, opts)[0] || null;
}

// Which helper hosts a target needs, in the order they are used.
// target: a parseTarget() result, or "profile" for the 👤 view.
// A Drive link resolves to an owner email, which then needs the email path.
function needsFor(target) {
  const mode = typeof target === "string" ? target : target?.mode;
  if (mode === "email") return ["photos", "meet"];
  if (mode === "drive") return ["drive", "photos", "meet"];
  if (mode === "profile") return ["profile"];
  if (mode === "gaia") return []; // Maps path is tab-free
  return HELPER_KINDS.slice();
}

// Duplicates: >1 tab for the same host in the normal cookie store. Keep the
// pickTab winner; never close the user's active tab or one playing audio (a
// live Meet call). ranked = rankTabs() output for ONE host.
function findExtras(ranked) {
  const list = (ranked || []).filter((x) => !x.tab.incognito);
  if (list.length < 2) return { keep: list[0] || null, close: [], spared: [] };
  const [keep, ...rest] = list;
  const close = [], spared = [];
  for (const x of rest) (x.tab.active || x.tab.audible ? spared : close).push(x);
  return { keep, close, spared };
}

// "3 h", "12 min", "2 d" — coarse on purpose; this is a staleness hint.
function fmtAge(ms) {
  if (typeof ms !== "number" || !isFinite(ms)) return "";
  if (ms < 60e3) return "just now";
  if (ms < 3600e3) return `${Math.floor(ms / 60e3)} min`;
  if (ms < 48 * 3600e3) return `${Math.floor(ms / 3600e3)} h`;
  return `${Math.floor(ms / 86400e3)} d`;
}
function loadedAgo(loadedAt, now = Date.now()) {
  if (typeof loadedAt !== "number") return "";
  const a = fmtAge(now - loadedAt);
  return a === "just now" ? "loaded just now" : `loaded ${a} ago`;
}

// Explanation of a non-ok state: `text` is short (the banner is 336 px wide and
// shares a fixed-height popup with the result card), `tip` is the longer
// explanation used in tooltips and error messages, `acts` = buttons that fix it.
function tabProblem(state, why) {
  switch (state) {
    case "discarded": return { text: "asleep", tip: "Chrome unloaded it to save memory", acts: ["reload"] };
    case "frozen": return { text: "paused by Chrome", tip: "Chrome froze it (e.g. it's in a collapsed tab group), so it can't answer until it is shown", acts: ["show", "reload"] };
    case "unresponsive": return { text: "not responding", tip: "it didn't answer the extension in time", acts: ["show", "reload"] };
    case "loading": return { text: "still loading", tip: "it hasn't finished loading yet", acts: [] };
    case "error-page": return { text: "showing an error page", tip: "it is showing a Chrome error page (offline?)", acts: ["reload"] };
    case "noaccess": return { text: "blocked by Site access", tip: "chrome://extensions → Google Account Lens → Details → Site access → On all sites", acts: [] };
    case "signedout": return { text: "not signed in", tip: "sign in to Google in that tab", acts: ["reload"] };
    // A tab this extension opened (Open all) that redirected off its host —
    // signed out, so the app sent it to a sign-in / product page. It is kept on
    // purpose so the user can sign in there; it must not be re-created.
    case "parked": return { text: "opened — sign in there", tip: "the pinned tab opened for it went to a sign-in or product page; sign in to Google in that tab (or close it)", acts: ["show"] };
    case "stale": return {
      text: why === "version" ? "running an old script"
        : why === "beforeWrite" ? "loaded before your last change"
        : why === "old" ? "loaded long ago"
        : why === "restored" ? "restored after sleeping"
        : "out of date",
      tip: why === "version" ? "it is running an older copy of the extension's script"
        : why === "beforeWrite" ? "its page still shows the setting as it was before your last change here"
        : why === "old" ? "its page state may be out of date"
        : why === "restored" ? "Chrome reloaded it after unloading it; reload once to be safe"
        : "its page state may be out of date",
      acts: ["reload"],
    };
    default: return { text: "", tip: "", acts: [] };
  }
}

// What the #warn banner should say, as data. survey: { kind: rankTabs(...) },
// incog: { kind: number of incognito tabs ignored }. kinds: hosts to report on.
// parked: { kind: { tabId, host, state? } } — tabs WE opened that are off the
// host: waiting for a sign-in (state "parked", the default) or still
// redirecting ("loading"). Such a host is a problem, never "missing": calling
// it missing made every Open all click add another dead pinned tab (review:
// Open all pile-up).
function warnModel(survey, kinds = HELPER_KINDS, incog = {}, parked = {}) {
  const missing = [], problems = [], dups = [];
  for (const k of kinds) {
    const ranked = survey?.[k] || [];
    if (!ranked.length && parked?.[k]) {
      problems.push({ kind: k, state: parked[k].state || "parked", why: parked[k].host || null, tabId: parked[k].tabId, loadedAt: null });
      continue;
    }
    if (!ranked.length) { missing.push({ kind: k, incognito: incog[k] || 0 }); continue; }
    const best = ranked[0];
    if (best.state !== "ok") problems.push({ kind: k, state: best.state, why: best.why, tabId: best.tab.id, loadedAt: best.loadedAt });
    if (ranked.length > 1) {
      const ex = findExtras(ranked);
      dups.push({ kind: k, count: ranked.length, keepId: ex.keep.tab.id, closeIds: ex.close.map((x) => x.tab.id), spared: ex.spared.length });
    }
  }
  return { missing, problems, dups };
}

if (typeof module === "object" && module.exports) {
  module.exports = {
    HELPERS, HELPER_KINDS, SITE_ACCESS_RE, ERROR_PAGE_RE, PROFILE_MAX_AGE_MS, TAB_RANK,
    isUsable, classifyTab, rankTabs, pickTab, needsFor, findExtras, fmtAge, loadedAgo,
    tabProblem, warnModel,
  };
}
