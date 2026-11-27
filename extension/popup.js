const emailEl = document.getElementById("email");
const goEl = document.getElementById("go");
const homeBtn = document.getElementById("home");
const historyBtn = document.getElementById("history");
const statusEl = document.getElementById("status");
const cardEl = document.getElementById("card");

const STORE_KEY = "gaiaLookupState";
const HISTORY_KEY = "gaiaLookupHistory";
const VIEW_KEY = "gaiaLookupView"; // "result" | "home" | "history" | "profile" | "notes"

let current = null;        // last rendered { email, r, maps, rev }
let historyOpen = false;
let profileOpen = false;   // the 👤 My Profile view is showing (a write's outcome paints only there)
let historyFilter = false; // filter history by the search box value
let pendingHistory = null;
let tickTimer = null;      // live "time since last active" ticker

function setStatus(html, cls = "muted") {
  statusEl.className = cls;
  statusEl.innerHTML = html;
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])
  );
}
function xmlEsc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c])
  );
}
function fmtDate(iso) {
  if (!iso) return null;
  try { return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }); }
  catch { return iso; }
}
function fmtDateTime(iso) {
  if (!iso) return null;
  try { return new Date(iso).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); }
  catch { return iso; }
}
// Live, ticking "time since" — updated every second by startTicker().
function relSince(ts) {
  let s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600);  s -= h * 3600;
  const m = Math.floor(s / 60);    s -= m * 60;
  const p = [];
  if (d) p.push(d + "d");
  if (d || h) p.push(h + "h");
  p.push(String(m).padStart(2, "0") + "m");
  p.push(String(s).padStart(2, "0") + "s");
  return p.join(" ") + " ago";
}
function startTicker() {
  if (tickTimer) clearInterval(tickTimer);
  const tick = () => {
    const els = document.querySelectorAll(".since[data-ts]");
    if (!els.length) { clearInterval(tickTimer); tickTimer = null; return; }
    els.forEach((el) => { el.textContent = relSince(Number(el.dataset.ts)); });
  };
  tick();
  tickTimer = setInterval(tick, 1000);
}

function field(k, v) {
  return v ? `<div class="fld"><span class="k">${k}</span><span class="v">${v}</span></div>` : "";
}
function fieldCopy(k, htmlValue, copyText) {
  if (!htmlValue) return "";
  const btn = copyText
    ? ` <button class="cp" data-copy="${esc(copyText)}" title="Copy ${esc(k)}">⧉</button>`
    : "";
  return `<div class="fld"><span class="k">${k}</span><span class="v">${htmlValue}${btn}</span></div>`;
}
// Home view collapses the popup to its natural height and hides the Home button.
function setHomeMode(on) {
  document.documentElement.classList.toggle("home", on);
  document.body.classList.toggle("home", on);
}

// Everything a history entry can be matched on: identifier, gaia, name, emails,
// customer id, level, entity type, apps, reviewed place names — and the text of
// the user's own notes about that person. Notes are keyed by person, not by
// entry, so every row for the same person (email row and gaia row) matches.
// Synchronous via the in-memory notesDb mirror.
function entryHaystack(e) {
  const r = e.r || {}, m = e.maps || {};
  const name = m.peoplestack?.name || m.name || e.rev?.name || "";
  const places = (e.rev?.reviews || []).map((x) => x && x.place).filter(Boolean);
  const notes = notesFor(entryKey(e)).map((n) => n.text);
  return [
    e.email, r.gaiaId, name, (r.emails || []).join(" "), r.customerId,
    m.level?.label, r.entityType, (r.apps || []).join(" "), places.join(" "),
    notes.join(" "),
  ].filter(Boolean).join(" ").toLowerCase();
}

function section(title, inner) {
  return inner ? `<div class="sec"><h2>${title}</h2>${inner}</div>` : "";
}
function stars(rating) {
  const n = Number(rating);
  if (!n) return "";
  return "★".repeat(n) + "☆".repeat(Math.max(0, 5 - n));
}

// ---- Google image URL helpers ----
function imgBase(url) { return url ? url.split("=")[0] : null; }
function avatarSquare(url, size = 256) { const b = imgBase(url); return b ? `${b}=s${size}` : null; }
function avatarFull(url) { const b = imgBase(url); return b ? `${b}=s0` : null; }
function photoThumb(url, size = 300) { const b = imgBase(url); return b ? `${b}=w${size}-h${size}-c` : null; }
function photoFull(url) { const b = imgBase(url); return b ? `${b}=s0` : null; }

function placeLink(r) {
  if (r.placeId)
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r.place || "")}&query_place_id=${encodeURIComponent(r.placeId)}`;
  if (r.place)
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([r.place, r.address].filter(Boolean).join(" "))}`;
  if (r.lat != null && r.lng != null)
    return `https://www.google.com/maps/search/?api=1&query=${r.lat},${r.lng}`;
  return null;
}

const SERVICE_NAMES = {
  MAPS: "Maps", PHOTOS: "Photos", DRIVE: "Drive", YOUTUBE: "YouTube",
  PLAY: "Play", HANGOUTS: "Chat", BABEL: "Chat", DYNAMITE: "Chat",
  MEET: "Meet", CALENDAR: "Calendar", PLUS: "Currents", GPLUS: "Currents",
};
// People API `ownerUserType` values. GOOGLE_ONE_USER is the interesting one: it
// marks a *paid* consumer subscription (Google One is how storage and the AI
// Pro/Premium tiers are sold). GOOGLE_APPS_USER — not GOOGLE_ONE_USER — is what
// indicates a managed Workspace account.
const USER_TYPE_INFO = {
  GOOGLE_USER:        { label: "Consumer",     desc: "Standard personal Google account" },
  GOOGLE_APPS_USER:   { label: "Workspace",    desc: "Google Workspace account on a managed domain" },
  GOOGLE_ONE_USER:    { label: "Google One",   desc: "Paid Google One subscriber — extra storage; the AI Pro/Premium plans are sold under Google One", paid: true },
  GOOGLE_FAMILY_USER: { label: "Family group", desc: "Member of a Google family group (shared subscriptions and payments)" },
  GPLUS_USER:         { label: "Legacy G+",    desc: "Account once had a Google+ profile" },
  GOOGLE_TESTER:      { label: "Tester",       desc: "Internal / beta tester flag" },
};
function userTypeBadges(types) {
  return (types || []).map((t) => {
    const i = USER_TYPE_INFO[t];
    const cls = i?.paid ? "badge paid" : "badge";
    return `<span class="${cls}" title="${esc(i ? `${t} — ${i.desc}` : t)}">${esc(i ? i.label : t)}</span>`;
  }).join("");
}
function accountTypeSummary(types) {
  const known = (types || []).map((t) => USER_TYPE_INFO[t]).filter(Boolean);
  if (!known.length) return "";
  const names = known.map((i) => esc(i.label)).join(" · ");
  const paid = known.some((i) => i.paid);
  return names + (paid ? `<span class="sub2">Paid subscription detected (Google One)</span>` : "");
}

function serviceLabel(app) {
  return SERVICE_NAMES[app] || app.charAt(0) + app.slice(1).toLowerCase();
}
function reachableHtml(apps, gaiaId, name) {
  if (!apps?.length) return "";
  return apps
    .map((a) => {
      const label = serviceLabel(a);
      let url = null, text = label;
      if (a === "MAPS") url = `https://www.google.com/maps/contrib/${encodeURIComponent(gaiaId ?? "")}`;
      else if (a === "YOUTUBE" && name) {
        url = `https://www.youtube.com/results?search_query=${encodeURIComponent(name)}`;
        text = "Name Search on YouTube";
      }
      return url ? `<a href="${esc(url)}" target="_blank">${esc(text)}</a>` : esc(label);
    })
    .join(", ");
}

// Public surfaces keyed directly on the gaia ID. These are deterministic URLs —
// they render only if the person ever used that product, so they are probes.
function surfacesHtml(gaiaId) {
  const s = [
    ["Blogger", `https://www.blogger.com/profile/${encodeURIComponent(gaiaId ?? "")}`],
    ["Play reviews", `https://play.google.com/store/people/details?id=${encodeURIComponent(gaiaId ?? "")}`],
    ["Photos (legacy)", `https://picasaweb.google.com/${encodeURIComponent(gaiaId ?? "")}`],
  ];
  return s.map(([l, u]) => `<a href="${esc(u)}" target="_blank">${l}</a>`).join(" · ");
}

// ---- derived insights (computed locally from data already fetched) ----
function haversineKm(a1, o1, a2, o2) {
  const R = 6371, rad = (x) => (x * Math.PI) / 180;
  const dA = rad(a2 - a1), dO = rad(o2 - o1);
  const x = Math.sin(dA / 2) ** 2 + Math.cos(rad(a1)) * Math.cos(rad(a2)) * Math.sin(dO / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function computeInsights(rev) {
  const rs = (rev?.reviews || []).filter((x) => x && x.date);
  if (!rs.length) return null;
  const times = rs.map((x) => new Date(x.date)).filter((d) => !isNaN(d)).sort((a, b) => a - b);
  if (!times.length) return null;

  const ratings = rs.map((x) => Number(x.rating)).filter((n) => n > 0);
  const avg = ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null;
  const dist = [0, 0, 0, 0, 0];
  ratings.forEach((n) => { if (n >= 1 && n <= 5) dist[n - 1]++; });

  // When this person posts, in the viewer's own local time. No timezone guessing:
  // the raw distribution is the honest signal.
  const hours = new Array(24).fill(0);
  const days = new Array(7).fill(0);
  times.forEach((d) => { hours[d.getHours()]++; days[d.getDay()]++; });
  let winStart = 0, winSum = -1;
  for (let i = 0; i < 24; i++) {
    const s = hours[i] + hours[(i + 1) % 24] + hours[(i + 2) % 24];
    if (s > winSum) { winSum = s; winStart = i; }
  }
  let topDay = 0;
  for (let i = 0; i < 7; i++) if (days[i] > days[topDay]) topDay = i;

  const tc = {};
  rs.forEach((x) => (x.types || []).forEach((t) => { tc[t] = (tc[t] || 0) + 1; }));
  const topTypes = Object.entries(tc).sort((a, b) => b[1] - a[1]).slice(0, 4);

  const langs = [...new Set(rs.map((x) => x.lang).filter(Boolean))];

  const pts = rs.filter((x) => x.lat != null && x.lng != null);
  let home = null;
  if (pts.length) {
    const la = pts.reduce((a, x) => a + x.lat, 0) / pts.length;
    const ln = pts.reduce((a, x) => a + x.lng, 0) / pts.length;
    const ds = pts.map((p) => haversineKm(la, ln, p.lat, p.lng)).sort((a, b) => a - b);
    home = { lat: la, lng: ln, medianKm: ds[Math.floor(ds.length / 2)], n: pts.length };
  }

  return {
    first: times[0].toISOString(),
    last: times[times.length - 1].toISOString(),
    count: rs.length,
    avgRating: avg,
    distribution: dist,
    activeHours: { start: winStart, end: (winStart + 3) % 24, n: winSum },
    activeDay: { index: topDay, n: days[topDay] },
    hourHistogram: hours,
    topTypes,
    languages: langs,
    home,
  };
}
function insightsHtml(ins) {
  if (!ins) return "";
  const yrs = ((new Date(ins.last) - new Date(ins.first)) / 31557600000);
  const span = `${fmtDate(ins.first)} → ${fmtDate(ins.last)}${yrs >= 0.5 ? ` (${yrs.toFixed(1)} yrs)` : ""}`;
  // Score on one line; the per-star breakdown on its own line, pipe-separated.
  const avg = ins.avgRating != null
    ? `${ins.avgRating.toFixed(2)} ★` +
      `<span class="sub2">${ins.distribution.map((n, i) => `${i + 1}★:${n}`).join(" | ")}</span>`
    : "";
  const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
  const p2 = (n) => String(n).padStart(2, "0");
  const active = ins.activeHours
    ? `${p2(ins.activeHours.start)}:00–${p2(ins.activeHours.end)}:00 · ${DAYS[ins.activeDay.index]}` +
      `<span class="sub2">busiest window, your local time</span>`
    : "";
  const types = ins.topTypes.length ? ins.topTypes.map(([t, n]) => `${esc(t)} ×${n}`).join(", ") : "";
  const langs = ins.languages.length ? ins.languages.map(esc).join(", ") : "";
  const home = ins.home
    ? `<a href="https://www.google.com/maps/search/?api=1&query=${ins.home.lat},${ins.home.lng}" target="_blank">` +
      `${ins.home.lat.toFixed(3)}, ${ins.home.lng.toFixed(3)}</a> ` +
      `<span class="muted">±${Math.round(ins.home.medianKm)} km, n=${ins.home.n}</span>`
    : "";
  const inner =
    field("Active span", span) +
    field("Avg rating", avg) +
    field("Activity centre", home) +
    field("Most active", active) +
    field("Top place types", types) +
    field("Review languages", langs);
  return inner ? `<div class="fields">${inner}</div>` : "";
}

function reviewsPanel(rev, stats, gaiaId) {
  if (!rev) return `<div class="foot muted">No ratings/review data.</div>`;
  if (rev.blocked) return `<div class="foot err">Ratings &amp; Reviews: IP rate-limited by Google — try later.</div>`;
  if (rev.private) return `<div class="foot muted">Ratings &amp; Reviews exist but are private.</div>`;
  if (!rev.reviews?.length) return `<div class="foot muted">No ratings or reviews returned.</div>`;

  const items = rev.reviews.map((r) => {
    const link = placeLink(r);
    const nm = esc(r.place || "(unknown place)");
    const placeHtml = link
      ? `<a class="place plink" href="${esc(link)}" target="_blank" title="Open in Google Maps">${nm}</a>`
      : `<span class="place">${nm}</span>`;
    const meta = [fmtDate(r.date), esc(r.address || "")].filter(Boolean).join(" · ");
    // Precomputed lowercase haystack so keyword filtering is a cheap substring test.
    const hay = [r.place, r.comment, r.address, (r.types || []).join(" "), r.rating ? r.rating + "star" : ""]
      .filter(Boolean).join(" ").toLowerCase();
    return `<div class="rev" data-hay="${esc(hay)}">
        <div class="top">${placeHtml}<span class="stars">${stars(r.rating)}</span></div>
        ${meta ? `<div class="meta">${meta}</div>` : ""}
        ${r.comment ? `<div class="cmt">${esc(r.comment)}</div>` : ""}
      </div>`;
  }).join("");

  const searchBar =
    `<div class="revbar">
       <input class="revsearch" type="search" placeholder="Filter these reviews — place, text, address, type…">
       <span class="revcount muted"></span>
     </div>`;

  const total = (Number(stats?.Reviews) || 0) + (Number(stats?.Ratings) || 0);
  let foot = "";
  if (total > rev.reviews.length) {
    foot = `<div class="foot">Showing <b>${rev.reviews.length}</b> of ${total} contributions.
        <button class="morebtn" data-more="1">Load more ↓</button>
        <div class="hint2">Each attempt re-requests a larger page from Google and may hit the IP rate limit.</div>
        <a href="${esc(`https://www.google.com/maps/contrib/${encodeURIComponent(gaiaId ?? "")}/reviews`)}" target="_blank">View all on Google Maps →</a></div>`;
  } else if (total) {
    foot = `<div class="foot muted">All ${total} contributions fetched.</div>`;
  }
  return `${searchBar}<div class="reviews">${items}</div>${foot}`;
}

function photosPanel(rev, gaiaId, stats) {
  const link = `https://www.google.com/maps/contrib/${encodeURIComponent(gaiaId ?? "")}/photos/`;
  const total = stats?.Photos ?? null;
  const photos = rev?.photos || [];
  const grid = photos.map((p) =>
    `<a href="${esc(photoFull(p.url))}" target="_blank"><img class="photo" src="${esc(photoThumb(p.url))}" alt="" loading="lazy"></a>`
  ).join("");
  const more = total != null && photos.length < total ? `Showing ${photos.length} of ${total}. ` : "";
  const footer = `<div class="foot">${more}<a href="${esc(link)}" target="_blank">View all photos on Google Maps →</a></div>`;
  return (photos.length ? `<div class="photos">${grid}</div>` : `<div class="foot muted">No photo preview in this response.</div>`) + footer;
}

function creditHtml() {
  let v = "";
  try { v = chrome.runtime.getManifest().version; } catch {}
  // The name is styled as a link but intentionally inert for now.
  return `<div class="credit">Built by <span class="lnk" data-credit>Akshay</span>${v ? `. Version: ${esc(v)}` : ""}
      <div class="legal">This is an independent tool. It is not affiliated with, endorsed, sponsored,
      or approved by Google LLC, and no association with Google LLC is claimed or implied.
      “Google”, “Gmail”, “Google Maps”, “Google Drive”, “Google Meet”, “Google Photos” and related names
      and logos are trademarks of Google LLC, used here for identification purposes only. All data shown
      is retrieved from Google’s public interfaces using the viewer’s own authenticated session.</div>
    </div>`;
}

// ident: the identifier this result was actually fetched with (run()'s key, a
// history entry's email). It is passed explicitly and NEVER re-read from the
// search box: by the time a re-render happens (Back from History, Load more)
// the box may hold filter text or someone else's email, which used to become
// the note's "who" label and current.email (review F6).
function render(r, maps, rev, ident = "") {
  // F8: an interim render (reviews still loading) must not steal focus/caret
  // from a note being typed into THIS person's card. Captured before anything
  // changes, and only reused when the previous view was this same card.
  const prevSec = !historyOpen && !notesOpen ? document.getElementById("notesSec") : null;
  const prevFocus = prevSec ? captureNoteFocus() : null;
  const prevScroll = cardEl.scrollTop;
  historyOpen = false;
  notesOpen = false;
  profileOpen = false;
  cardEl.classList.remove("pane");
  setHomeMode(false);
  current = { email: String(ident ?? "").trim(), r, maps, rev };
  // Notes belong to the PERSON (gaia when known), so a live lookup, a history
  // snapshot and the compare-prompt copy all show the same, editable notes.
  current.nkey = personKey(r, current.email);
  const sameCard = !!prevSec && prevSec.dataset.nkey === current.nkey;
  // Fold any identifier-keyed notes into the gaia bucket. Not awaited: the
  // common case is a synchronous no-op, and a real merge repaints when done.
  mergeAliases(r, current.email).then((moved) => { if (moved) repaintNotes(); }).catch(() => {});

  const gaiaId = r.gaiaId;
  // gaiaId comes from Google replies / a Drive owner lookup — encode it for the
  // URL and esc() it into the attribute rather than trusting it (F10).
  const contrib = `https://www.google.com/maps/contrib/${encodeURIComponent(gaiaId ?? "")}/reviews`;
  const photosUrl = `https://www.google.com/maps/contrib/${encodeURIComponent(gaiaId ?? "")}/photos/`;
  const name = maps?.peoplestack?.name || maps?.name || rev?.name || null;
  // Same email test as parseTarget: a Maps URL with @lat,lng is
  // not an address.
  const email = r.emails?.[0] || asEmail(current.email);

  const badges = [
    userTypeBadges(r.userTypes),
    r.isEnterprise ? '<span class="badge">Enterprise</span>' : "",
    r.entityType && r.entityType !== "PERSON" ? `<span class="badge">${esc(r.entityType)}</span>` : "",
    r.presence && r.presence !== "UNKNOWN" ? `<span class="badge">${esc(r.presence)}</span>` : "",
  ].join("");

  const photoUrl = r.photoUrl || maps?.peoplestack?.photo || null;
  const avatar = photoUrl
    ? `<div class="avwrap">
         <img class="avatar" src="${esc(avatarSquare(photoUrl))}" data-full="${esc(avatarFull(photoUrl))}" data-name="${esc(gaiaId)}" title="Click to download full-resolution image" alt="">
         <button class="dlbadge" data-sizes="${esc(imgBase(photoUrl))}" data-name="${esc(gaiaId)}" title="Choose a download size…">⭳</button>
       </div>`
    : `<div class="avatar"></div>`;

  const profileCard = `<div class="sec">
      ${r.coverUrl ? `<div class="cover" style="background-image:url('${esc(r.coverUrl)}')"></div>` : ""}
      <div class="head">${avatar}
        <div class="who">
          <b>${esc(name || "(name hidden)")}</b>
          ${email ? `<div class="sub">${esc(email)}<a class="mailto" href="mailto:${esc(email)}" title="Compose an email to ${esc(email)}">↗</a></div>` : ""}
          <div>${badges}</div>
        </div>
      </div>
    </div>`;

  const identity = section("Identity", `<div class="fields">
      ${fieldCopy("Name", esc(name), name)}
      ${fieldCopy("Email", esc(email), email)}
      ${fieldCopy("Gaia ID", `<code>${esc(gaiaId)}</code>`, gaiaId)}
      ${field("Account type", accountTypeSummary(r.userTypes))}
      ${field("Customer ID", r.customerId ? `<code>${esc(r.customerId)}</code>` : "")}
    </div>`);

  const lvl = maps?.level;
  const lastTs = r.lastUpdated ? Date.parse(r.lastUpdated) : NaN;
  const lastHtml = r.lastUpdated
    ? `${esc(fmtDateTime(r.lastUpdated))}${!isNaN(lastTs) ? `<span class="since" data-ts="${lastTs}"></span>` : ""}`
    : "";
  const activity = section("Activity", `<div class="fields">
      ${field("Last active", lastHtml)}
      ${field("Local Guide", lvl?.label ? esc(lvl.label) : "")}
      ${field("Points", lvl && lvl.points != null ? `${esc(lvl.points)} pts${lvl.next ? ` · ${esc(lvl.next)}` : ""}` : "")}
    </div>`);

  const cal = maps?.calendar;
  const calHtml = cal?.public
    ? `<a href="${esc(cal.ics)}" target="_blank">Public — ${esc(cal.count)} events</a>`
    : cal ? "None public" : "";
  const services = section("Services", `<div class="fields">
      ${field("Reachable on", reachableHtml(r.apps, gaiaId, name))}
      ${field("Maps profile", `<a href="${esc(contrib)}" target="_blank">Reviews</a> · <a href="${esc(photosUrl)}" target="_blank">Uploaded photos</a>`)}
      ${field("Public calendar", calHtml)}
      ${field("Chat presence", r.dndState ? (r.presence && r.presence !== "UNKNOWN" ? `${esc(r.presence)} · ${esc(r.dndState)}` : esc(r.dndState)) : "")}
      ${field("Probe links", surfacesHtml(gaiaId))}
    </div>`);

  let statsInner = "";
  if (maps?.blocked) statsInner = `<div class="foot err">Rate-limited by Google — try later.</div>`;
  else if (maps?.stats) {
    const linkFor = (l) => (l === "Photos" ? photosUrl : l === "Reviews" || l === "Ratings" ? contrib : null);
    statsInner = `<div class="stats">` + Object.entries(maps.stats).map(([l, n]) => {
      const inner = `<div class="n">${esc(n)}</div><div class="l">${esc(l)}</div>`;
      const href = linkFor(l);
      return href
        ? `<a class="stat" href="${esc(href)}" target="_blank" title="Open on Google Maps">${inner}</a>`
        : `<div class="stat">${inner}</div>`;
    }).join("") + `</div>`;
  } else statsInner = `<div class="foot muted">No public Maps activity.</div>`;
  const contributions = section("Contributions", statsInner);

  const ins = computeInsights(rev);
  const insights = section("Insights <span class='muted'>(derived)</span>", insightsHtml(ins));

  const tabsBlock = rev
    ? `<div class="sec">
        <div class="tabs">
          <div class="tab active" data-tab="reviews">Ratings &amp; Reviews${rev.reviews?.length ? ` (${rev.reviews.length})` : ""}</div>
          <div class="tab" data-tab="photos">Photos</div>
        </div>
        <div class="panel active" data-panel="reviews">${reviewsPanel(rev, maps?.stats, gaiaId)}</div>
        <div class="panel" data-panel="photos">${photosPanel(rev, gaiaId, maps?.stats)}</div>
      </div>`
    : "";

  cardEl.innerHTML =
    profileCard + identity + notesSectionHtml(current.nkey) +
    activity + services + contributions + insights +
    section("Export Profile Data", `<div class="exports">
      <button data-export="json">JSON</button>
      <button data-export="reviews">Reviews</button>
      <button data-export="kml">KML</button>
    </div>`) +
    tabsBlock + creditHtml();

  markClamps(cardEl);
  if (sameCard) {
    cardEl.scrollTop = prevScroll;
    restoreNoteFocus(prevFocus);
  }
  startTicker();
}

// ---- exports ----
function download(filename, mime, text) {
  const url = `data:${mime};charset=utf-8,` + encodeURIComponent(text);
  chrome.downloads.download({ url, filename });
}
// Single source of truth for the export shape (used by the button and history rows).
function buildExport(email, r, maps, rev) {
  return {
    generatedAt: new Date().toISOString(),
    name: maps?.peoplestack?.name || maps?.name || rev?.name || null,
    email: r.emails?.[0] || asEmail(email),
    gaiaId: r.gaiaId,
    profile: r,
    localGuide: maps?.level || null,
    stats: maps?.stats || null,
    calendar: maps?.calendar || null,
    insights: computeInsights(rev),
    reviews: rev?.reviews || [],
    photos: rev?.photos || [],
    // The user's own notes about this person. A sibling of `profile`, never
    // inside it — `profile` must keep exactly the 14 fields older exports had.
    notes: notesExport(personKey(r, email)),
  };
}
function exportJSON() {
  if (!current) return;
  const { r, maps, rev, email } = current;
  download(`gaia-${r.gaiaId}.json`, "application/json",
    JSON.stringify(buildExport(email, r, maps, rev), null, 2));
}
// Ratings & reviews only, in a flatter shape than the full export.
function exportReviews() {
  if (!current) return;
  const { r, maps, rev, email } = current;
  const fetched = rev?.reviews || [];
  const reported = (Number(maps?.stats?.Reviews) || 0) + (Number(maps?.stats?.Ratings) || 0);
  const out = {
    generatedAt: new Date().toISOString(),
    subject: {
      name: maps?.peoplestack?.name || maps?.name || rev?.name || null,
      email: r.emails?.[0] || asEmail(email),
      gaiaId: r.gaiaId,
      mapsProfile: `https://www.google.com/maps/contrib/${r.gaiaId}/reviews`,
    },
    counts: { fetched: fetched.length, reportedTotal: reported, complete: reported ? fetched.length >= reported : null },
    reviews: fetched.map((x) => ({
      place: x.place, placeId: x.placeId, address: x.address,
      rating: x.rating, date: x.date, comment: x.comment,
      types: x.types, language: x.lang,
      lat: x.lat, lng: x.lng, mapsUrl: placeLink(x),
    })),
  };
  download(`reviews-${r.gaiaId}.json`, "application/json", JSON.stringify(out, null, 2));
}

// "Load more": no continuation token has ever been observed in this response, so
// the only lever is re-requesting a larger page and merging what's new.
let revPageSize = 50;
async function loadMoreReviews(btn) {
  if (!current) return;
  const { r, maps, rev, email: ident } = current;
  if (revPageSize >= 400) { setStatus("Reached this endpoint's practical page ceiling (400).", "muted"); return; }
  revPageSize = Math.min(revPageSize * 2, 400);
  if (btn) { btn.disabled = true; btn.textContent = "Loading…"; }
  setStatus(`Requesting up to ${revPageSize} contributions…`);
  try {
    const res = await chrome.runtime.sendMessage({
      type: "maps-reviews", gaiaId: r.gaiaId, maxPages: 3, pageSize: revPageSize,
    });
    if (!res?.ok) throw new Error(res?.error || "request failed");
    if (res.blocked) { setStatus("Rate-limited by Google — wait a few minutes and retry.", "err"); return; }
    const key = (x) => x.id || `${x.place}|${x.date}`;
    const seen = new Set((rev?.reviews || []).map(key));
    const merged = (rev?.reviews || []).slice();
    let added = 0;
    for (const x of res.reviews || []) {
      if (seen.has(key(x))) continue;
      seen.add(key(x)); merged.push(x); added++;
    }
    const newRev = { ...(rev || {}), ...res, reviews: merged };
    render(r, maps, newRev, ident);
    setStatus(added
      ? `Loaded ${added} more — ${merged.length} now shown.`
      : "No further contributions returned; Google appears to cap this response.", "muted");
  } catch (e) {
    setStatus(`Load more failed: ${esc(e.message)}`, "err");
  }
}

function exportKML() {
  if (!current) return;
  const { r, maps, rev } = current;
  const who = maps?.peoplestack?.name || maps?.name || rev?.name || r.emails?.[0] || "contributor";
  const marks = (rev?.reviews || [])
    .filter((x) => x.lat != null && x.lng != null)
    .map((x) => {
      const title = `${x.place || "Review"}${x.rating ? ` (${x.rating}★)` : ""}`;
      const desc = [x.comment, x.date ? `Date: ${fmtDate(x.date)}` : "", x.address].filter(Boolean).join("\n");
      return `  <Placemark>
    <name>${xmlEsc(title)}</name>
    <description>${xmlEsc(desc)}</description>
    <Point><coordinates>${x.lng},${x.lat},0</coordinates></Point>
  </Placemark>`;
    }).join("\n");
  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
  <name>${xmlEsc(who)} — Google Maps reviews</name>
${marks}
</Document>
</kml>`;
  download(`gaia-${r.gaiaId}.kml`, "application/vnd.google-earth.kml+xml", kml);
}

// ---- persistence ----
async function saveState(state) { try { await chrome.storage.local.set({ [STORE_KEY]: state }); } catch {} }
async function loadState() { try { return (await chrome.storage.local.get(STORE_KEY))[STORE_KEY] || null; } catch { return null; } }
async function saveView(v) { try { await chrome.storage.local.set({ [VIEW_KEY]: v }); } catch {} }
async function loadView() { try { return (await chrome.storage.local.get(VIEW_KEY))[VIEW_KEY] || "result"; } catch { return "result"; } }

// ---- history ----
async function loadHistory() { try { return (await chrome.storage.local.get(HISTORY_KEY))[HISTORY_KEY] || []; } catch { return []; } }
async function saveHistory(list) { try { await chrome.storage.local.set({ [HISTORY_KEY]: list }); } catch {} }
async function pushHistory(entry) { const l = await loadHistory(); l.unshift(entry); await saveHistory(l); return l; }
async function deleteHistory(id) { const l = (await loadHistory()).filter((e) => e.id !== id); await saveHistory(l); return l; }
function buildEntry(email, r, maps, rev) {
  const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random();
  return { id, email, r, maps, rev, ts: Date.now() };
}
function richness(e) {
  if (!e || !e.r || e.r.found === false) return -1;
  const rev = e.rev || {};
  if (rev.blocked) return 0;
  const statsTotal = e.maps?.stats ? Object.values(e.maps.stats).reduce((a, b) => a + (Number(b) || 0), 0) : 0;
  return (rev.reviews?.length || 0) * 1e6 + (rev.photos?.length || 0) * 1e3 + statsTotal;
}
function richest(entries) {
  return entries.reduce((best, e) => (best && richness(best) >= richness(e) ? best : e), null);
}

// ---- notes: data layer ----
// Private notes the user writes about a looked-up PERSON. They live under their
// own storage key, keyed by person rather than by history entry, so:
//  - an email lookup and a gaia lookup of the same person share one set of notes;
//  - deleting history rows never deletes notes (they are the user's own work).
// Shape:
//   { "g:<gaiaId>": { who: { gaiaId, name, email, ident },
//                     notes: [ { id, text, created, edited } ] },   // oldest → newest
//     "i:<lowercased identifier>": { … } }  // defensive fallback when no gaia is known
// created/edited are epoch ms; edited stays null until the text actually changes.
// `who` is the last-known label, kept so Notes search can name a person even after
// all of their history entries are gone. No count or length cap (unlimitedStorage).
const NOTES_KEY = "gaiaLensNotes";
const NOTE_DRAFTS_KEY = "gaiaLensNoteDrafts";
let notesDb = {};                   // in-memory mirror: render()/entryHaystack() are synchronous
let notesQueue = Promise.resolve(); // serialises this popup's own writes

const isPlainObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const normNotesDb = (v) => (isPlainObj(v) ? v : {});
const validNote = (n) => isPlainObj(n) && typeof n.text === "string" && n.id != null;
const cleanNoteText = (t) => String(t ?? "").replace(/\s+$/, ""); // keep inner newlines
const noteTime = (n) => Number(n?.edited || n?.created) || 0;
function newNoteId() {
  return (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random();
}

// Emails are only lowercased — not Gmail-dot-stripped, because custom domains
// treat dots as significant.
function personKey(r, ident) {
  if (r?.gaiaId) return "g:" + r.gaiaId;
  const id = String(ident ?? "").trim().toLowerCase();
  return id ? "i:" + id : null;
}
const entryKey = (e) => personKey(e?.r, e?.email);
function notesFor(key) {
  const b = key ? notesDb[key] : null;
  return isPlainObj(b) && Array.isArray(b.notes) ? b.notes.filter(validNote) : [];
}

async function loadNotes() {
  try { notesDb = normNotesDb((await chrome.storage.local.get(NOTES_KEY))[NOTES_KEY]); }
  catch { notesDb = {}; }
  return notesDb;
}

// Every write re-reads storage first (another popup window may have written since
// we loaded), applies fn, prunes emptied buckets, then writes back. This popup's
// writes are chained so two quick actions can't interleave read/write and drop
// one. A failed READ rejects instead of continuing: writing fn({}) back would
// wipe every stored note.
function mutateNotes(fn) {
  const job = notesQueue.then(async () => {
    const db = normNotesDb((await chrome.storage.local.get(NOTES_KEY))[NOTES_KEY]);
    const out = fn(db);
    for (const k of Object.keys(db)) {
      const b = db[k];
      if (!isPlainObj(b) || (Array.isArray(b.notes) && !b.notes.length)) delete db[k];
    }
    await chrome.storage.local.set({ [NOTES_KEY]: db });
    notesDb = db;
    return out;
  });
  notesQueue = job.catch(() => {});
  return job;
}
function bucketOf(db, key) {
  const b = isPlainObj(db[key]) ? db[key] : (db[key] = { who: {}, notes: [] });
  if (!Array.isArray(b.notes)) b.notes = [];
  return b;
}
// Only non-empty fields overwrite, so a later lookup that lacks the name (e.g. a
// gaia-only pivot) never erases a name learned earlier.
function mergeWho(old, who) {
  const out = isPlainObj(old) ? { ...old } : {};
  for (const [k, v] of Object.entries(who || {})) if (v) out[k] = v;
  return out;
}
// The one email test (no "/" and a real address pattern, so a Maps
// URL's @lat,lng never counts). parseTarget(), render(), the exports and whoOf()
// all use it — a bare includes("@") put whole Maps URLs into Email rows,
// mailto: links and exports. Lives in this block so the notes data layer stays
// self-contained (its node tests load this block alone). Returns the trimmed
// address or null.
function asEmail(s) {
  const t = String(s ?? "").trim();
  return !t.includes("/") && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? t : null;
}
// Same name precedence as the card and the export. `ident` is
// only trusted when it IS this person — their gaia or one of their emails — or
// when no gaia is known (then the identifier is the bucket key itself). Anything
// else (filter text, another person's address left in the search box) used to
// be stored as this person's email/label (review F6).
function whoOf(r, maps, rev, ident) {
  const id = String(ident ?? "").trim();
  const emails = (Array.isArray(r?.emails) ? r.emails : []).map((e) => String(e).toLowerCase());
  const trusted = !!id && (!r?.gaiaId || id === r.gaiaId || emails.includes(id.toLowerCase()));
  return {
    gaiaId: r?.gaiaId || null,
    name: maps?.peoplestack?.name || maps?.name || rev?.name || null,
    email: r?.emails?.[0] || (trusted ? asEmail(id) : null),
    ident: (trusted ? id : "") || r?.gaiaId || "",
  };
}

async function addNote(key, who, text) {
  text = cleanNoteText(text);
  if (!key || !text.trim()) return null;
  const n = { id: newNoteId(), text, created: Date.now(), edited: null };
  await mutateNotes((db) => {
    const b = bucketOf(db, key);
    b.who = mergeWho(b.who, who);
    b.notes.push(n);
  });
  return n;
}
// "saved" | "unchanged" | "missing" | "blank". Unchanged text never stamps edited.
async function editNote(key, id, text) {
  text = cleanNoteText(text);
  if (!text.trim()) return "blank";
  return mutateNotes((db) => {
    const b = db[key];
    const n = isPlainObj(b) && Array.isArray(b.notes) ? b.notes.find((x) => x?.id === id) : null;
    if (!n) return "missing";
    if (n.text === text) return "unchanged";
    n.text = text;
    n.edited = Date.now();
    return "saved";
  });
}
async function deleteNote(key, id) {
  return mutateNotes((db) => {
    const b = db[key];
    if (!isPlainObj(b) || !Array.isArray(b.notes)) return false;
    const before = b.notes.length;
    b.notes = b.notes.filter((x) => x?.id !== id);
    return b.notes.length !== before;
  });
}
// Fold identifier-keyed buckets (the typed identifier and every known email)
// into the gaia bucket once the gaia is known. A cheap synchronous check against
// the mirror means the common case never writes. De-duplicated by note id so two
// popups merging at once can't double a note. Resolves true if anything moved.
async function mergeAliases(r, ident) {
  if (!r?.gaiaId) return false;
  const g = "g:" + r.gaiaId;
  const emails = Array.isArray(r.emails) ? r.emails : [];
  const aliases = [...new Set([ident, ...emails].map((s) => personKey(null, s)).filter(Boolean))]
    .filter((a) => a !== g);
  if (!aliases.some((a) => notesDb[a])) return false;
  return mutateNotes((db) => {
    let moved = false;
    for (const a of aliases) {
      const src = db[a];
      if (!isPlainObj(src) || !Array.isArray(src.notes)) continue;
      const b = bucketOf(db, g);
      b.who = mergeWho(src.who, b.who); // the gaia bucket's own label wins
      const have = new Set(b.notes.map((n) => n?.id));
      b.notes.push(...src.notes.filter((n) => validNote(n) && !have.has(n.id)));
      b.notes.sort((x, y) => (Number(x?.created) || 0) - (Number(y?.created) || 0));
      delete db[a];
      moved = true;
    }
    return moved;
  });
}

// Every note across every person, newest activity (edit or creation) first.
function allNotesFlat() {
  const out = [];
  for (const [key, b] of Object.entries(notesDb)) {
    const who = isPlainObj(b?.who) ? b.who : {};
    for (const n of notesFor(key)) out.push({ key, who, ...n });
  }
  return out.sort((a, b) => noteTime(b) - noteTime(a));
}
function noteHay(x) {
  const w = x?.who || {};
  return [x?.text, w.name, w.email, w.gaiaId, w.ident].filter(Boolean).join(" ").toLowerCase();
}
function noteIso(ms) {
  const d = new Date(Number(ms));
  return ms && !isNaN(d) ? d.toISOString() : null;
}
function notesExport(key) {
  return notesFor(key).map((n) => ({ text: n.text, created: noteIso(n.created), edited: noteIso(n.edited) }));
}
// ---- end notes: data layer ----

// ---- notes: UI ----
let notesOpen = false;            // the Notes search view is showing
let editingNote = null;           // { key, id, draft } — one edit at a time
let noteDrafts = {};              // key -> unsaved add-box text; survives render() and popup close
const notesExpanded = {};         // key -> show every note on the card, not just the newest few
const notesTextOpen = new Set();  // note ids whose clamped text was expanded
let notesQuery = "";
let noteBusy = false;             // debounce Add/Save (double click, Ctrl+Enter twice)
const NOTES_PREVIEW = 3;
const NOTE_MOD = /Mac|iPhone|iPad/.test(navigator.userAgentData?.platform || navigator.platform || "") ? "⌘" : "Ctrl";

// The popup closes whenever it loses focus, so an unsaved add-box draft is
// persisted rather than only kept in memory.
async function loadNoteDrafts() {
  try {
    const v = (await chrome.storage.local.get(NOTE_DRAFTS_KEY))[NOTE_DRAFTS_KEY];
    noteDrafts = isPlainObj(v) ? v : {};
  } catch { noteDrafts = {}; }
}
function setNoteDraft(key, value) {
  if (!key) return;
  if (String(value ?? "").trim()) noteDrafts[key] = value; else delete noteDrafts[key];
  try { chrome.storage.local.set({ [NOTE_DRAFTS_KEY]: noteDrafts })?.catch?.(() => {}); } catch {}
}

function fmtTs(ms) {
  const iso = noteIso(ms);
  return iso ? fmtDateTime(iso) : "";
}
function snippet(text, n) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
function noteStampHtml(n) {
  return `<span class="nwhen">${esc(fmtTs(n.created))}` +
    (n.edited ? `<span class="nedited"> · edited ${esc(fmtTs(n.edited))}</span>` : "") + `</span>`;
}
const isEditingNote = (key, id) => !!editingNote && editingNote.key === key && editingNote.id === id;
// A <textarea>'s first newline is swallowed by the HTML parser, so one is always
// emitted in front — otherwise a note that starts with a blank line loses it.
function noteEditHtml(n) {
  const v = editingNote?.draft ?? n.text;
  return `<textarea class="ninput nedit" rows="3" aria-label="Edit note">\n${esc(v)}</textarea>
      <div class="nbar">
        <span class="muted nhint">${NOTE_MOD}+Enter save · Esc cancel</span>
        <button class="nbtn" data-note="cancel">Cancel</button>
        <button class="nbtn add" data-note="save">Save</button>
      </div>`;
}
function noteTextHtml(n) {
  return `<div class="ntext clamp${notesTextOpen.has(n.id) ? " open" : ""}">${esc(n.text)}</div>`;
}
function noteItemHtml(key, n) {
  const editing = isEditingNote(key, n.id);
  return `<div class="nrow" data-nid="${esc(n.id)}">
      <div class="nmeta">${noteStampHtml(n)}
        ${editing ? "" : `<button class="nbtn" data-note="edit" title="Edit this note">Edit</button>` +
          `<button class="nbtn del" data-note="del" title="Delete this note">Delete</button>`}
      </div>
      ${editing ? noteEditHtml(n) : noteTextHtml(n)}
    </div>`;
}
// Notes section of the result card. Always rendered, even with zero notes, so the
// add box is reachable. Newest first; only the newest few unless expanded (a view
// choice, not a cap — "Show all" lists every note).
function notesSectionHtml(key) {
  if (!key) return "";
  const all = notesFor(key).slice().sort((a, b) => (Number(b.created) || 0) - (Number(a.created) || 0));
  let shown = notesExpanded[key] ? all : all.slice(0, NOTES_PREVIEW);
  if (editingNote?.key === key && !shown.some((n) => n.id === editingNote.id)) {
    const n = all.find((x) => x.id === editingNote.id);
    if (n) shown = shown.concat(n); // never hide the note being edited
  }
  return `<div class="sec nsec" id="notesSec" data-nkey="${esc(key)}">
      <h2>Notes <span class="muted">(${all.length})</span></h2>
      <div class="nadd">
        <textarea class="ninput" rows="2" aria-label="New note"
          placeholder="Add a note… (${NOTE_MOD}+Enter)">\n${esc(noteDrafts[key] || "")}</textarea>
        <div class="nbar">
          <span class="muted nhint">Private · stored locally</span>
          <button class="nbtn add" data-note="add">Add</button>
        </div>
      </div>
      ${shown.length ? `<div class="notes">${shown.map((n) => noteItemHtml(key, n)).join("")}</div>` : ""}
      ${all.length > NOTES_PREVIEW
        ? `<div class="foot"><button class="morebtn" data-note="more">${notesExpanded[key] ? "Show fewer" : `Show all ${all.length} notes`}</button></div>`
        : ""}
    </div>`;
}
// Long notes are clamped to a few lines; a "more" link appears only where the
// text actually overflows (needs layout, so it runs after insertion).
function markClamps(root) {
  root.querySelectorAll(".ntext.clamp:not(.open)").forEach((el) => {
    if (el.nextElementSibling?.matches?.(".nmore")) return;
    if (el.scrollHeight > el.clientHeight + 1)
      el.insertAdjacentHTML("afterend", `<button class="nlink nmore" data-note="expand">more</button>`);
  });
}

// Keep focus/caret across a repaint (values themselves come from state).
function captureNoteFocus() {
  const a = document.activeElement;
  if (!a || !cardEl.contains(a) || !a.matches("textarea.ninput, input.nsearch")) return null;
  const sel = a.matches(".nedit") ? "textarea.nedit" : a.matches(".nsearch") ? "input.nsearch" : "#notesSec .nadd textarea.ninput";
  return { sel, start: a.selectionStart, end: a.selectionEnd };
}
function restoreNoteFocus(st) {
  if (!st) return;
  const el = cardEl.querySelector(st.sel);
  if (!el) return;
  el.focus();
  try { el.setSelectionRange(st.start, st.end); } catch {}
}
// Re-draw whatever currently shows notes, after a local write or a write from
// another popup window (storage.onChanged).
function repaintNotes() {
  const focus = captureNoteFocus();
  const scroller = cardEl.querySelector(".hlist");
  const top = scroller ? scroller.scrollTop : 0;
  if (notesOpen) {
    showNotesView();
    const l = cardEl.querySelector(".hlist");
    if (l) l.scrollTop = top;
  } else if (historyOpen) {
    const open = [...cardEl.querySelectorAll(".hnotes.open")].map((el) => el.dataset.hn);
    loadHistory().then((list) => {
      if (!historyOpen || notesOpen) return; // the view changed meanwhile
      showHistoryView(list, { keepStatus: true });
      // Re-open what was open; never close a block the filter just auto-opened.
      cardEl.querySelectorAll(".hnotes").forEach((el) => { if (open.includes(el.dataset.hn)) el.classList.add("open"); });
      const l = cardEl.querySelector(".hlist");
      if (l) l.scrollTop = top;
    });
    return;
  } else {
    const sec = document.getElementById("notesSec");
    if (!sec || !current?.nkey) return;
    sec.outerHTML = notesSectionHtml(current.nkey);
    const fresh = document.getElementById("notesSec");
    if (fresh) markClamps(fresh);
  }
  restoreNoteFocus(focus);
}

// ---- Notes search view (VIEW_KEY "notes"): every note across every person ----
function noteViewRowHtml(x) {
  const w = x.who || {};
  const fallback = x.key.startsWith("g:") || x.key.startsWith("i:") ? x.key.slice(2) : x.key;
  const label = w.name || w.email || w.ident || w.gaiaId || fallback;
  const second = w.name ? (w.email || w.gaiaId || "") : (w.email && w.gaiaId ? w.gaiaId : "");
  const editing = isEditingNote(x.key, x.id);
  return `<div class="hrow nvrow" data-hay="${esc(noteHay(x))}" data-nkey="${esc(x.key)}" data-nid="${esc(x.id)}">
      <div class="hmain"${editing ? "" : ` data-nv="open" title="Open this person"`}>
        <div class="hemail">${esc(label)}</div>
        <div class="hmeta">${second ? `${esc(second)} · ` : ""}${noteStampHtml(x)}</div>
        ${editing ? noteEditHtml(x) : noteTextHtml(x)}
      </div>
      ${editing ? "" : `<button class="hbtn" data-note="edit" title="Edit this note">✎</button>` +
        `<button class="hbtn del" data-note="del" title="Delete this note">✕</button>`}
    </div>`;
}
// Live substring filter over precomputed data-hay — no re-render while typing.
function applyNotesFilter() {
  const q = notesQuery.trim().toLowerCase();
  let shown = 0, total = 0;
  cardEl.querySelectorAll(".nvrow").forEach((row) => {
    total++;
    const hit = !q || (row.dataset.hay || "").includes(q) || isEditingNote(row.dataset.nkey, row.dataset.nid);
    row.style.display = hit ? "" : "none";
    if (hit) shown++;
  });
  const c = cardEl.querySelector(".nvcount");
  if (c) c.textContent = q ? `${shown} of ${total}` : "";
  const h = cardEl.querySelector(".nvtitle");
  if (h) h.textContent = `Notes (${shown}${shown !== total ? ` of ${total}` : ""})`;
  const none = cardEl.querySelector(".nvnone");
  if (none) none.style.display = total && !shown ? "" : "none";
  // Rows hidden at render time had no layout, so they never got a "more" link;
  // run it again for rows that just became visible (idempotent — F7).
  markClamps(cardEl);
}
function showNotesView() {
  notesOpen = true;
  historyOpen = false;
  profileOpen = false;
  cardEl.classList.add("pane");
  setHomeMode(false);
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  saveView("notes");
  const all = allNotesFlat();
  const bar = `<div class="bar">
      <b class="nvtitle">Notes (${all.length})</b>
      <button data-nv="export" title="Export every note as JSON"${all.length ? "" : " disabled"}>⭳</button>
      <button data-hist="history" title="Back to the lookup history">🕘</button>
      <button data-hist="back">← Back</button>
    </div>
    <div class="bar">
      <input class="revsearch nsearch" type="search" value="${esc(notesQuery)}"
             placeholder="Search notes — text, name, email, gaia…" aria-label="Search notes">
      <span class="revcount nvcount muted"></span>
    </div>`;
  const body = all.length
    ? `<div class="hlist">${all.map(noteViewRowHtml).join("")}` +
      `<div class="foot muted nvnone" style="display:none">No notes match.</div></div>`
    : `<div class="foot muted">No notes yet. Open a lookup and use the Notes section to add one.</div>`;
  cardEl.innerHTML = `<div class="histwrap">${bar}${body}</div>`;
  applyNotesFilter(); // also adds the "more" links (needs layout)
}
// query: carried over from the history Filter; otherwise free text typed in the
// main box (anything that isn't an identifier) becomes the notes search.
function openNotes(query) {
  if (typeof query === "string") notesQuery = query;
  else {
    const v = emailEl.value.trim();
    if (v && !parseTarget(v)) notesQuery = v;
  }
  showNotesView();
  setStatus("Search your notes.", "muted");
}
// Open the person a note belongs to: newest saved snapshot if any (same path as
// a history row click), otherwise look them up again live.
async function openNotePerson(key) {
  const list = await loadHistory();
  const entry = list.find((x) => entryKey(x) === key);
  if (entry) {
    emailEl.value = entry.email || "";
    syncGo();
    render(entry.r, entry.maps, entry.rev, entry.email);
    setStatus(`Viewing saved result from ${fmtTs(entry.ts)}.`, "muted");
    saveView("result");
    return;
  }
  if (runBusy) { setStatus("A lookup is already running — open this note again when it finishes."); return; }
  const w = notesDb[key]?.who || {};
  // A g: bucket is keyed by the gaia itself, so that is the one identifier that
  // is certainly this person — a stored email label could be wrong (F6: buckets
  // written before 5.0's fix could carry someone else's address). Only an i:
  // bucket (no gaia known) falls back to its labels, first one that parses.
  const ident = key.startsWith("g:")
    ? key.slice(2)
    : [w.email, w.ident, w.gaiaId, key.slice(2)].find((x) => x && parseTarget(x)) || "";
  emailEl.value = ident;
  syncGo();
  if (!parseTarget(ident)) {
    setStatus("No saved lookup for this person, and no identifier to look them up again.", "err");
    return;
  }
  setStatus("No saved lookup for this person — looking them up again…");
  run();
}
function exportAllNotes() {
  const people = Object.keys(notesDb)
    .map((key) => ({ key, who: isPlainObj(notesDb[key]?.who) ? notesDb[key].who : {}, notes: notesExport(key) }))
    .filter((p) => p.notes.length);
  download("gaia-lens-notes.json", "application/json",
    JSON.stringify({ generatedAt: new Date().toISOString(), people }, null, 2));
}

// Clicks on any [data-note] control — the result card's Notes section and the
// Notes search rows share these, keyed by the closest [data-nkey] / [data-nid].
async function handleNoteAction(btn) {
  const act = btn.dataset.note;
  const key = btn.closest("[data-nkey]")?.dataset.nkey;
  const row = btn.closest("[data-nid]");
  const id = row?.dataset.nid;
  if (!key) return;

  if (act === "more") { notesExpanded[key] = !notesExpanded[key]; repaintNotes(); return; }
  if (act === "expand") {
    if (id) notesTextOpen.add(id);
    row?.querySelector(".ntext")?.classList.add("open");
    btn.remove();
    return;
  }
  if (act === "cancel") { editingNote = null; repaintNotes(); return; }
  if (act === "edit") {
    const n = notesFor(key).find((x) => x.id === id);
    if (!n) return;
    if (editingNote && !isEditingNote(key, id)) {
      const o = notesFor(editingNote.key).find((x) => x.id === editingNote.id);
      if (o && cleanNoteText(editingNote.draft) !== o.text &&
          !confirm("Discard your unsaved changes to the other note?")) return;
    }
    editingNote = { key, id, draft: n.text };
    repaintNotes();
    const ta = cardEl.querySelector("textarea.nedit");
    if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
    return;
  }

  if (noteBusy) return;
  try {
    if (act === "add") {
      const ta = btn.closest(".nadd")?.querySelector("textarea.ninput");
      if (!ta) return;
      if (!ta.value.trim()) {
        // Native bubble, same pattern as the history Filter on an empty box.
        ta.setCustomValidity("Type a note first.");
        ta.reportValidity();
        ta.focus();
        return;
      }
      noteBusy = true;
      const who = current?.nkey === key ? whoOf(current.r, current.maps, current.rev, current.email) : {};
      await addNote(key, who, ta.value);
      setNoteDraft(key, "");
      repaintNotes();
      cardEl.querySelector("#notesSec .nadd textarea.ninput")?.focus();
      setStatus("Note added.", "muted");
    } else if (act === "save") {
      const ta = row?.querySelector("textarea.nedit");
      if (!ta) return;
      if (!ta.value.trim()) {
        ta.setCustomValidity("A note can't be empty — use Delete to remove it.");
        ta.reportValidity();
        ta.focus();
        return;
      }
      noteBusy = true;
      const res = await editNote(key, id, ta.value);
      editingNote = null;
      repaintNotes();
      setStatus(res === "saved" ? "Note saved." : res === "unchanged" ? "No changes to save."
        : "That note no longer exists (deleted in another window?).", res === "missing" ? "err" : "muted");
    } else if (act === "del") {
      const n = notesFor(key).find((x) => x.id === id);
      if (!n) return;
      if (!confirm(`Delete this note?\n\n“${snippet(n.text, 120)}”`)) return;
      noteBusy = true;
      await deleteNote(key, id);
      if (isEditingNote(key, id)) editingNote = null;
      notesTextOpen.delete(id);
      repaintNotes();
      setStatus("Note deleted.", "muted");
    }
  } catch (err) {
    setStatus(`Couldn't update notes — ${esc(err?.message || err)}. Nothing was changed.`, "err");
  } finally {
    noteBusy = false;
  }
}
// ---- end notes: UI ----

// opts.keepStatus: a background repaint (notes changed in another window) must
// not overwrite whatever the status line is currently reporting.
function showHistoryView(list, opts = {}) {
  historyOpen = true;
  notesOpen = false;
  profileOpen = false;
  cardEl.classList.add("pane");
  setHomeMode(false);
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  saveView("history");

  const q = emailEl.value.trim().toLowerCase();
  if (!q) historyFilter = false; // an empty box can never be an active filter
  const shown = historyFilter && q ? list.filter((e) => entryHaystack(e).includes(q)) : list;
  if (!opts.keepStatus) setStatus("Search history.", "muted");

  // Always offered; clicking it with an empty box raises a native validation bubble.
  const filterBtn =
    `<button data-hist="filter" class="${historyFilter ? "on" : ""}" ` +
    `title="Filter history by the search box value (email, gaia ID, name, place, your notes…)">` +
    `${historyFilter ? "Filtered" : "Filter"}</button>`;
  // Notes search lives behind this button rather than a 5th header icon: a 5th
  // icon was measured to shrink the main search box from 141px to 93px.
  const bar = `<div class="bar">
      <b>History (${shown.length}${shown.length !== list.length ? ` of ${list.length}` : ""})</b>
      ${filterBtn}<button data-hist="notes" title="Search all your notes, across every person">📝 Notes</button>` +
      `<button data-hist="back">← Back</button>
    </div>`;
  // Notes can outlive every history row for a person, so an active filter also
  // reports note hits that Notes search would show.
  const noteHits = historyFilter && q ? allNotesFlat().filter((x) => noteHay(x).includes(q)).length : 0;
  const hitLine = noteHits
    ? `<div class="nhits"><span class="nlink" data-hist="notes" data-q="${esc(q)}">📝 ${noteHits} note${noteHits > 1 ? "s" : ""} match — open in Notes search</span></div>`
    : "";

  if (!shown.length) {
    cardEl.innerHTML = `<div class="histwrap">${bar}${hitLine}<div class="foot muted">${list.length ? "No entries match the filter." : "No searches yet."}</div></div>`;
    return;
  }

  const rows = shown.map((e) => {
    const when = fmtDateTime(new Date(e.ts).toISOString());
    const st = e.maps?.stats;
    const visRR = e.rev?.reviews?.length || 0;
    const visPh = e.rev?.photos?.length || 0;
    const counts = st
      ? `${(Number(st.Reviews) || 0) + (Number(st.Ratings) || 0)} ratings & reviews · ${Number(st.Photos) || 0} photos · ${visRR} visible`
      : `${visRR} visible reviews · ${visPh} photos`;
    const flags = (e.rev?.blocked ? " · rate-limited" : "") + (e.rev?.private ? " · private" : "");
    // Notes are the person's, so every row for that person shows the same ones.
    const notes = notesFor(entryKey(e)).slice().sort((a, b) => (Number(b.created) || 0) - (Number(a.created) || 0));
    const noteLine = notes.length
      ? `<div class="hnote" data-act="hnotes" data-id="${esc(e.id)}" title="Show notes">📝 ${notes.length} · ${esc(snippet(notes[0].text, 90))}</div>`
      : "";
    // When the filter matched this row through a note's text, open its notes:
    // the 📝 line only previews the newest note, which may not be the match (F9).
    const noteMatch = historyFilter && q && notes.some((n) => n.text.toLowerCase().includes(q));
    const noteBlock = notes.length
      ? `<div class="hnotes${noteMatch ? " open" : ""}" data-hn="${esc(e.id)}">` +
        notes.map((n) => `<div class="hnitem"><div class="nmeta">${noteStampHtml(n)}</div><div class="ntext">${esc(n.text)}</div></div>`).join("") +
        `<span class="nlink" data-act="view" data-id="${esc(e.id)}">Edit in profile →</span></div>`
      : "";
    return `<div class="hrow">
        <div class="hmain" data-act="view" data-id="${esc(e.id)}">
          <div class="hemail">${esc(e.email)}</div>
          <div class="hmeta">${esc(when)} · ${counts}${flags}</div>
          ${noteLine}
        </div>
        <button class="hbtn" data-act="dl" data-id="${esc(e.id)}" title="Download this result as JSON">⭳</button>
        <button class="hbtn" data-act="rerun" data-id="${esc(e.id)}" title="Search this again">↻</button>
        <button class="hbtn del" data-act="del" data-id="${esc(e.id)}" title="Delete this entry">✕</button>
      </div>${noteBlock}`;
  }).join("");

  cardEl.innerHTML = `<div class="histwrap">${bar}${hitLine}<div class="hlist">${rows}</div></div>`;
}

async function openHistory() { showHistoryView(await loadHistory()); }

function showHome() {
  historyOpen = false;
  notesOpen = false;
  profileOpen = false;
  historyFilter = false;
  cardEl.classList.remove("pane");
  cardEl.innerHTML = "";
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  setHomeMode(true);
  setStatus("Enter an identifier above to begin.", "muted");
  saveView("home");
}

function closeHistory() {
  historyOpen = false;
  if (current) {
    render(current.r, current.maps, current.rev, current.email);
    setStatus("Done.", "muted");
    saveView("result");
  } else showHome();
}

function showComparePrompt(prev) {
  pendingHistory = prev;
  const when = fmtDateTime(new Date(prev.ts).toISOString());
  const pRev = prev.rev?.reviews?.length || 0;
  const cRev = current?.rev?.reviews?.length || 0;
  const banner = document.createElement("div");
  banner.className = "prompt";
  banner.innerHTML =
    `This lookup returned less than a saved result from ${esc(when)} (${cRev} vs ${pRev} reviews). ` +
    `<div class="prow"><button data-cmp="history">Show saved</button><button data-cmp="current">Keep current</button></div>`;
  cardEl.prepend(banner);
}

// ---- delegated clicks ----
cardEl.addEventListener("click", (e) => {
  // Notes controls first: they sit inside history/notes rows whose own
  // data-act/data-nv would otherwise claim the click.
  const note = e.target.closest("[data-note]");
  if (note) { handleNoteAction(note); return; }
  const nv = e.target.closest("[data-nv]");
  if (nv) {
    if (nv.dataset.nv === "export") exportAllNotes();
    else if (nv.dataset.nv === "open") {
      const key = nv.closest("[data-nkey]")?.dataset.nkey;
      if (key) openNotePerson(key);
    }
    return;
  }

  const hist = e.target.closest("[data-hist]");
  if (hist) {
    if (hist.dataset.hist === "back") closeHistory();
    else if (hist.dataset.hist === "notes") openNotes(hist.dataset.q);
    else if (hist.dataset.hist === "history") openHistory();
    else if (hist.dataset.hist === "filter") {
      if (!emailEl.value.trim()) {
        // Native browser bubble on the input, rather than a custom banner.
        emailEl.setCustomValidity("Enter text here first — the filter matches history against this value.");
        emailEl.reportValidity();
        emailEl.focus();
        return;
      }
      historyFilter = !historyFilter;
      openHistory();
    }
    return;
  }

  const act = e.target.closest("[data-act]");
  if (act) {
    const { act: action, id } = act.dataset;
    if (action === "hnotes") {
      // Client-side toggle of that row's read-only notes; no re-render.
      const block = act.closest(".hrow")?.nextElementSibling;
      if (block?.classList.contains("hnotes")) block.classList.toggle("open");
      return;
    }
    if (action === "del") {
      // Deleting a lookup never deletes the user's notes about that person.
      loadHistory().then(async (before) => {
        const gone = before.find((x) => x.id === id);
        const list = await deleteHistory(id);
        showHistoryView(list);
        const k = gone ? entryKey(gone) : null;
        const n = notesFor(k).length;
        if (n && !list.some((x) => entryKey(x) === k))
          setStatus(`Entry deleted. ${n} note${n > 1 ? "s" : ""} about this person ${n > 1 ? "were" : "was"} kept — see 📝 Notes.`, "muted");
      });
      return;
    }
    loadHistory().then((list) => {
      const entry = list.find((x) => x.id === id);
      if (!entry) return;
      if (action === "dl") {
        download(`gaia-${entry.r?.gaiaId || "result"}.json`, "application/json",
          JSON.stringify(buildExport(entry.email, entry.r, entry.maps, entry.rev), null, 2));
        return;
      }
      // Don't rewrite the input under a running lookup (run() would ignore the
      // click anyway, leaving the box showing something that isn't running).
      if (action === "rerun" && runBusy) return;
      emailEl.value = entry.email;
      syncGo();
      if (action === "rerun") { run(); return; }
      render(entry.r, entry.maps, entry.rev, entry.email);
      setStatus(`Viewing saved result from ${fmtDateTime(new Date(entry.ts).toISOString())}.`, "muted");
      saveView("result");
    });
    return;
  }

  const cmp = e.target.closest("[data-cmp]");
  if (cmp) {
    const banner = cmp.closest(".prompt");
    if (cmp.dataset.cmp === "history" && pendingHistory) {
      const p = pendingHistory;
      emailEl.value = p.email;
      syncGo();
      render(p.r, p.maps, p.rev, p.email);
      setStatus(`Viewing richer saved result from ${fmtDateTime(new Date(p.ts).toISOString())}.`, "muted");
    } else banner?.remove();
    pendingHistory = null;
    return;
  }

  const cp = e.target.closest("button.cp[data-copy]");
  if (cp) {
    navigator.clipboard.writeText(cp.dataset.copy).then(() => {
      const old = cp.textContent;
      cp.textContent = "✓";
      setTimeout(() => { cp.textContent = old; }, 900);
    });
    return;
  }

  // Avatar overlay -> size picker window
  const dl = e.target.closest("button.dlbadge[data-sizes]");
  if (dl) {
    const url = chrome.runtime.getURL("photo.html") +
      `?u=${encodeURIComponent(dl.dataset.sizes)}&n=${encodeURIComponent(dl.dataset.name || "photo")}`;
    chrome.windows.create({ url, type: "popup", width: 320, height: 470 });
    return;
  }

  const img = e.target.closest("img.avatar[data-full]");
  if (img && img.dataset.full) {
    chrome.downloads.download({ url: img.dataset.full, filename: `gmaps-avatar-${img.dataset.name || "photo"}.jpg` });
    return;
  }

  const tab = e.target.closest(".tab");
  if (tab) {
    const which = tab.dataset.tab;
    cardEl.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
    cardEl.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.dataset.panel === which));
    return;
  }

  if (e.target.closest("#visSwitch")) { toggleVisibility(e.target.closest("#visSwitch")); return; }

  const profReload = e.target.closest("[data-profreload]");
  if (profReload) {
    // Reload the stale profile page, then re-read: a freshly loaded page shows
    // the real switch position, which openProfile() will then adopt.
    profReload.disabled = true; profReload.textContent = "Reloading…";
    const id = Number(profReload.dataset.profreload);
    (async () => {
      try { await chrome.tabs.reload(id); await waitForComplete(id); } catch {}
      openProfile();
    })();
    return;
  }

  const recheck = e.target.closest("[data-recheck]");
  if (recheck) {
    recheck.disabled = true; recheck.textContent = "Checking…";
    setStatus("Re-checking the public view…");
    // Refreshes the "what strangers see" line only. It must NOT move the switch:
    // the public endpoint lags, and overriding a deliberate change with stale data
    // is exactly what made the toggle snap back to private.
    runVisibilityProbe(myProfile?.gaiaId).then(() => {
      // Left the view, or a write started meanwhile: its own renders own the card.
      if (!profileOpen || profileBusy || visVerifying || !myProfile) return;
      renderProfile(myProfile); // keeps the last write's outcome (sticky)
      setStatus("Done.", "muted");
    });
    return;
  }

  const more = e.target.closest("[data-more]");
  if (more) { loadMoreReviews(more); return; }

  const ex = e.target.closest("[data-export]");
  if (ex) {
    const k = ex.dataset.export;
    if (k === "json") exportJSON();
    else if (k === "reviews") exportReviews();
    else exportKML();
    return;
  }
});

// Keyword filter over the rendered reviews (client-side, no refetch); also note
// drafts and the live Notes search.
cardEl.addEventListener("input", (e) => {
  const nta = e.target.closest("textarea.ninput");
  if (nta) {
    nta.setCustomValidity(""); // typing clears the "type a note first" bubble
    if (nta.classList.contains("nedit")) { if (editingNote) editingNote.draft = nta.value; }
    else setNoteDraft(nta.closest("[data-nkey]")?.dataset.nkey, nta.value);
    return;
  }
  if (e.target.closest("input.nsearch")) { notesQuery = e.target.value; applyNotesFilter(); return; }
  const inp = e.target.closest("input.revsearch");
  if (!inp) return;
  const q = inp.value.trim().toLowerCase();
  const scope = inp.closest(".panel") || cardEl;
  let shown = 0, total = 0;
  scope.querySelectorAll(".rev").forEach((el) => {
    total++;
    const hit = !q || (el.dataset.hay || "").includes(q);
    el.style.display = hit ? "" : "none";
    if (hit) shown++;
  });
  const c = scope.querySelector(".revcount");
  if (c) c.textContent = q ? `${shown} of ${total}` : "";
});

// Notes keyboard: Ctrl/Cmd+Enter adds (or saves an edit); plain Enter is a
// newline. Escape cancels an edit — preventDefault/stopPropagation so it is
// consumed here rather than also closing the popup (whether Chrome honours that
// for popups is not verified).
cardEl.addEventListener("keydown", (e) => {
  const ta = e.target.closest?.("textarea.ninput");
  if (!ta) return;
  const isEdit = ta.classList.contains("nedit");
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    const scope = isEdit ? ta.closest("[data-nid]") : ta.closest(".nadd");
    scope?.querySelector(isEdit ? '[data-note="save"]' : '[data-note="add"]')?.click();
  } else if (e.key === "Escape" && isEdit) {
    e.preventDefault();
    e.stopPropagation();
    editingNote = null;
    repaintNotes();
  }
});

// ---- My Profile (the only write path; always scoped to the signed-in user) ----
//
// The visibility setting is a raw 0/1 on Google's side. The 1 = hidden reading
// comes from a single captured session, so the UI always shows the raw value and
// re-reads after every write rather than trusting the label.
// The WRITE is confirmed: O9pmcd with ["ghwfd52n",[null,0|1]] is byte-identical
// to what Google's own page sends (captured from a live toggle). What was never
// identified is which response field holds the resulting state — the earlier
// FdzGQ key-1 guess turned out to be the contributions *photo*. So rather than
// guess, setVisibility() snapshots the profile either side of the write and
// reports precisely what changed; the discovered path is cached for later reads.
const VIS_HIDDEN = 1, VIS_PUBLIC = 0;
const VIS_VERIFIED = true;
const VIS_PATH_KEY = "gaiaLensVisPath";
const VIS_STATE_KEY = "gaiaLensVisState";
// Mapping is settled, not guessed: Google's own switch sends [null,1] when ON
// and [null,0] when OFF, and ON means the profile is private. An earlier version
// tried to *learn* this from the anonymous probe — but that probe lags a write by
// seconds, so it learned the inverse from stale data and started sending the same
// value twice. Never re-derive this from a laggy signal.
let visStatePath = null;
let visRemembered = null; // last value successfully written from here
let myProfile = null;
let profileBusy = false;  // a write is in flight
// The write was answered but its outcome is still being verified (probe). The
// switch stays disabled until the final outcome is painted: a second toggle in
// that window used to have its own honest outcome (wrote:null / readBack:false
// / nothing modified) overwritten by the first write's late "Profile set to…".
let visVerifying = false;
// Outcome of the last write, shown by every renderProfile() that isn't given
// its own message, so a re-render (the load finishing, Re-check, re-opening 👤
// after leaving mid-write) can no longer wipe a wrote:null / unconfirmed
// warning (F3, B5). `unseen`: produced while the profile view wasn't showing.
let profileOutcome = null; // { msg, cls, unseen }
// The tab the current myProfile was read from — the ONLY tab a write may go to
// (F1). Follows onReplaced (registered with the banner listeners below).
let profileTabId = null;
const MSG_PROFILE_GET = "profile-get-v4";
const MSG_PROFILE_SET_VIS = "profile-set-visibility-v4";
const PROBE_MS = 15000; // the anonymous probe is a worker fetch with no timeout of its own

let profileLoading = false;
// When the last visibility write from here happened (epoch ms), stored next to
// visRemembered. A profile.google.com page loaded BEFORE that still renders the
// pre-change switch, so its DOM must not be adopted as the live state (bug 7):
// that is how a stale tab used to overwrite the remembered value on the next 👤.
const VIS_WRITE_AT_KEY = "gaiaLensVisWriteAt";
let visWriteAt = null;
let visMemoryLoaded = false;
let profileTabStale = null; // { id, loadedAt } when the profile tab predates the last write
async function loadVisMemory() {
  if (visMemoryLoaded) return;
  try {
    const st = await chrome.storage.local.get([VIS_PATH_KEY, VIS_STATE_KEY, VIS_WRITE_AT_KEY]);
    if (visStatePath === null) visStatePath = st?.[VIS_PATH_KEY] ?? null;
    if (visRemembered === null) visRemembered = st?.[VIS_STATE_KEY] ?? null;
    if (visWriteAt === null) visWriteAt = st?.[VIS_WRITE_AT_KEY] ?? null;
  } catch {}
  visMemoryLoaded = true;
}

// READS may try every healthy profile tab (tokens are per page, so another tab
// can genuinely succeed). Writes never come through here — see profileWrite().
async function profileViaTab(msg) {
  let usable;
  try {
    usable = await ensureHelperTab("profile", { say: (t) => setStatus(esc(t)) });
  } catch (e) { return { ok: false, error: e.message }; }
  let last = { ok: false, error: "no response" };
  for (const x of usable) {
    let res;
    try {
      res = await sendToTab(x.tab.id, "profile", msg, { ms: LOOKUP_MS });
    } catch (e) {
      last = { ok: false, error: e.message };
      continue;
    }
    // Which page answered and when it was loaded — openProfile() needs this to
    // decide whether the page's switch can be trusted, and a write is pinned to it.
    const tabInfo = { id: x.tab.id, loadedAt: x.loadedAt, state: x.state, why: x.why };
    if (res?.ok) return { ...res, _tab: tabInfo };
    last = { ...(res || {}), ok: false, error: res?.error || "request failed" };
  }
  return last;
}

// A visibility WRITE goes to exactly one tab: the one the profile on screen was
// read from (profileTabId), for the account the user saw (expectGaia, checked
// again by profile.js against its own pre-write read). It is never re-ranked
// and never falls through to another tab — not even after wrote:false (F1):
// re-ranking after a write could pick a tab signed in as another account
// (stale/beforeWrite ties fall to lastAccessed), and "nothing sent there" says
// nothing about which account the next tab is. No new tab is ever opened.
async function profileWrite(msg) {
  const refuse = (error) => ({ ok: false, wrote: false, readBack: false, error });
  const id = profileTabId;
  if (id == null || !msg.expectGaia) {
    return refuse("this view isn't tied to a profile.google.com tab — press 👤 to re-read your profile, then retry");
  }
  let tab = null;
  try { tab = await chrome.tabs.get(id); } catch {}
  if (!tab || !hostMatches("profile", tab.url || tab.pendingUrl || "")) {
    return refuse("the profile.google.com tab this view was read from was closed or navigated away — press 👤 to re-read your profile, then retry");
  }
  // Usable = ok / stale / signedout. stale must be accepted: right after the
  // first write the pinned tab is always stale/beforeWrite. A sleeping, frozen
  // or loading tab is NOT reloaded mid-write — the user re-opens 👤 instead.
  const st = classifyTab(tab, await pingTab(tab, "profile"),
    { version: EXT_VERSION, kind: "profile", ...healthOpts("profile") });
  if (!isUsable(st.state)) {
    const p = tabProblem(st.state, st.why);
    return refuse(`the profile.google.com tab this view was read from is ${p.text || st.state} — press 👤 to re-read your profile, then retry`);
  }
  let res;
  try {
    res = await sendToTab(id, "profile", msg, { ms: WRITE_MS, write: true });
  } catch (e) {
    // delivered === false: provably never reached profile.js → nothing sent.
    // Anything else (timeout after delivery…) → outcome unknown.
    return e.delivered === false ? refuse(e.message) : { ok: false, wrote: null, readBack: false, error: e.message };
  }
  if (res?.ok) return res;
  // ok:false with wrote null/true(!)/missing: outcome unknown.
  return { ...(res || {}), ok: false, wrote: res?.wrote === false ? false : null,
    error: res?.error || "no reply from profile.google.com" };
}

function visLabel(v) {
  if (v === VIS_HIDDEN) return { text: "Hidden", note: "Your profile and contributions are not publicly browsable." };
  if (v === VIS_PUBLIC) return { text: "Public", note: "Unless hidden, anyone with your email or Gaia ID can browse your contributions." };
  return { text: "Unknown", note: "Flip the switch to set it — the current value isn't readable until then." };
}
// Google exposes no readable flag, so the switch reflects the OUTSIDE VIEW:
// an anonymous fetch of the public contributions endpoint. That is ground truth
// for the thing that actually matters — what a stranger can see. Falls back to
// the last value written from here only if the probe is inconclusive.
let visProbe = null; // { visible, name, total } | { blocked } | { visible: null }
const probeState = () =>
  visProbe && typeof visProbe.visible === "boolean"
    ? (visProbe.visible ? VIS_PUBLIC : VIS_HIDDEN)
    : null;

// Google's own settings page renders the switch correctly in real time, so its
// DOM is the live truth. Read that first, then fall back to the last action taken
// here.
//
// The anonymous probe NEVER drives the switch. It reflects what the public
// endpoint is serving, which lags a change by seconds — letting it move the
// switch made Re-check flip the toggle back to "private" moments after the user
// deliberately made themselves public. It is strictly informational.
function uiToggleState(p) {
  const list = p?.uiToggles || [];
  if (!list.length) return null;
  const pick =
    list.find((t) => /profil|visib|hidden|private|public|restrict|discover/i.test(t.label)) ||
    (list.length === 1 ? list[0] : null);
  if (!pick) return null;
  return pick.checked ? VIS_HIDDEN : VIS_PUBLIC; // page switch ON = private
}
// A value read from an isolated state field (only ever set when a write's
// before/after diff isolated exactly one boolean-ish field). true/1 = hidden is
// the same reading the switch fallback below uses [I]; never re-derived.
function visFromField(v) {
  return v === true || v === 1 ? VIS_HIDDEN : v === false || v === 0 ? VIS_PUBLIC : null;
}
function effectiveVisibility(p) {
  const fromUi = uiToggleState(p);
  if (fromUi !== null) return fromUi;
  if (visRemembered !== null) return visRemembered;
  if (visStatePath && p && p.visibility !== null && p.visibility !== undefined) {
    return p.visibility === true ? VIS_HIDDEN : p.visibility === false ? VIS_PUBLIC : p.visibility;
  }
  return null;
}
async function runVisibilityProbe(gaiaId) {
  try {
    const res = await withTimeout(chrome.runtime.sendMessage({ type: "visibility-probe", gaiaId }), PROBE_MS, "The public-view check");
    visProbe = res?.ok ? res : null;
  } catch { visProbe = null; }
  return visProbe;
}

function renderProfile(p, msg, msgCls) {
  historyOpen = false;
  notesOpen = false;
  cardEl.classList.remove("pane");
  setHomeMode(false);
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }

  if (!p) {
    cardEl.innerHTML = section("My Profile",
      `<div class="statebox err">${msg || "Could not load your profile."}</div>
       <div class="foot"><a href="https://profile.google.com" target="_blank">Open profile.google.com ↗</a>
       then press 👤 again.</div>`) + creditHtml();
    return;
  }
  // No message of its own → keep showing the last write's outcome (sticky).
  if (msg === undefined && profileOutcome) { msg = profileOutcome.msg; msgCls = profileOutcome.cls; }
  // Disabled while a write is in flight AND while its outcome is being verified.
  const locked = profileBusy || visVerifying;

  const name = p.contribName || p.accountName || "(no name)";
  const photo = p.contribPhoto || p.accountPhoto;
  const eff = effectiveVisibility(p);
  const v = visLabel(eff);
  const hidden = eff === VIS_HIDDEN;

  const avatar = photo
    ? `<div class="avwrap">
         <img class="avatar" src="${esc(avatarSquare(photo))}" data-full="${esc(avatarFull(photo))}" data-name="me" title="Click to download full-resolution image" alt="">
         <button class="dlbadge" data-sizes="${esc(imgBase(photo))}" data-name="me" title="Choose a download size…">⭳</button>
       </div>`
    : `<div class="avatar"></div>`;

  const revs = (myReviews || []).slice(0, 10);
  const revHtml = revs.length
    ? `<div class="reviews">` + revs.map((r) => {
        const link = placeLink(r);
        const nm = esc(r.place || "(unknown place)");
        return `<div class="rev">
            <div class="top">${link ? `<a class="place plink" href="${esc(link)}" target="_blank">${nm}</a>` : `<span class="place">${nm}</span>`}<span class="stars">${stars(r.rating)}</span></div>
            <div class="meta">${esc(fmtDate(r.date) || "")}</div>
            ${r.comment ? `<div class="cmt">${esc(r.comment)}</div>` : ""}
          </div>`;
      }).join("") + `</div>`
    : `<div class="foot muted">${myReviewsNote || "No public contributions returned."}</div>`;

  cardEl.innerHTML =
    `<div class="sec">
       <div class="head">${avatar}
         <div class="who"><b>${esc(name)}</b>
           ${myEmail ? `<div class="sub">${esc(myEmail)}</div>` : ""}
           <div><span class="badge">${esc(v.text)}</span></div>
         </div>
       </div>
     </div>` +
    section("Identity", `<div class="fields">
       ${fieldCopy("Name", esc(name), name)}
       ${p.accountName && p.contribName && p.accountName !== p.contribName ? field("Account name", esc(p.accountName)) : ""}
       ${myEmail ? fieldCopy("Email", esc(myEmail), myEmail) : ""}
       ${fieldCopy("Gaia ID", `<code>${esc(p.gaiaId)}</code>`, p.gaiaId)}
     </div>`) +
    section("Profile visibility", `
       <div class="togrow">
         <div class="lbl"><b>Hide my profile</b><span>${profileBusy ? "Applying change…" : visVerifying ? "Checking the result…" : esc(v.note)}</span></div>
         <button class="switch ${hidden ? "on" : ""}" id="visSwitch" ${locked ? "disabled" : ""}
                 title="Toggle public visibility of your Maps contributions"></button>
       </div>
       <div class="prog${locked ? " show" : ""}" id="visProg"><i></i></div>
       ${msg ? `<div class="statebox ${msgCls || ""}">${msg}</div>` : ""}
       ${profileTabStale ? `<div class="statebox">The profile.google.com tab was ${esc(loadedAgo(profileTabStale.loadedAt) || "loaded at an unknown time")}
          — before your last change here — so its switch is out of date and isn't used.
          ${profileTabStale.id != null ? `<button class="morebtn" data-profreload="${esc(profileTabStale.id)}">Reload it</button>` : ""}</div>` : ""}
       <div class="foot">
         <div class="raw">${profileBusy ? "Waiting for Google…" : visVerifying ? "Checking what strangers can see…" : (
            visProbe?.blocked
              ? `Couldn't check — Google rate-limited the anonymous request. <button class="morebtn" data-recheck="1">Re-check</button>`
            : typeof visProbe?.visible === "boolean"
              ? `Checked anonymously: your public profile is <b>${visProbe.visible ? "reachable" : "not reachable"}</b>` +
                `${visProbe.visible && visProbe.total ? ` (${visProbe.total} contributions exposed)` : ""}. ` +
                `<button class="morebtn" data-recheck="1">Re-check</button>`
            : eff === null
              ? `Couldn't determine the public view. <button class="morebtn" data-recheck="1">Re-check</button>`
              : `Showing the last state set from here. <button class="morebtn" data-recheck="1">Re-check</button>`)}</div>
         <div class="hint2">Writes to your own Google account only, through the profile.google.com tab this view
           was read from. The profile is re-read after every change; if Google's read-back contradicts the
           request, this view says so instead of reporting success.</div>
         <a href="https://profile.google.com" target="_blank">Verify on profile.google.com ↗</a> ·
         <a href="https://support.google.com/maps/answer/9514690" target="_blank">About this setting ↗</a>
       </div>`) +
    section("Latest contributions", revHtml) +
    creditHtml();
}

let myReviews = null, myReviewsNote = "", myEmail = null;

async function openProfile() {
  // A write is in flight or being verified: don't re-read (and re-render over)
  // it (bug 12) — just show the card again; its outcome paints here when ready.
  if (profileBusy || visVerifying) {
    profileOpen = true;
    saveView("profile");
    if (myProfile) renderProfile(myProfile);
    setStatus("A profile change is still being applied — wait for it to finish.");
    return;
  }
  if (profileLoading) {
    // Already loading (e.g. the user left and came back): show its progress
    // again and let that load paint here.
    profileOpen = true;
    saveView("profile");
    cardEl.classList.remove("pane");
    setHomeMode(false);
    cardEl.innerHTML = section("My Profile", `<div class="prog show"><i></i></div>`);
    setStatus("Loading your profile…");
    return;
  }
  profileLoading = true;
  try { await loadProfileView(); } finally { profileLoading = false; }
}
async function loadProfileView() {
  historyOpen = false;
  notesOpen = false;
  profileOpen = true;
  saveView("profile");
  cardEl.classList.remove("pane");
  setHomeMode(false);
  setStatus("Loading your profile…");
  cardEl.innerHTML = section("My Profile", `<div class="prog show"><i></i></div>`);
  // A fresh read replaces an outcome already seen; one produced while the user
  // was elsewhere (B5) is shown on this load, once.
  if (profileOutcome && !profileOutcome.unseen) profileOutcome = null;
  else if (profileOutcome) profileOutcome.unseen = false;

  await loadVisMemory();
  const res = await profileViaTab({ type: MSG_PROFILE_GET, statePath: visStatePath });
  // The user may have left (Home, History, a lookup) while this ran: never
  // paint the profile over another view.
  const away = () => !profileOpen || profileBusy || visVerifying;
  if (!res.ok) {
    myProfile = null;
    profileTabId = null;
    profileTabStale = null;
    if (!profileOpen) return;
    renderProfile(null, `Couldn't reach profile.google.com — <b>${esc(res.error)}</b>`);
    setStatus("Open (or reload) a signed-in profile.google.com tab and retry.", "err");
    return;
  }
  myProfile = res;
  // A write goes only to this tab, for this account (F1).
  profileTabId = res._tab?.id ?? null;
  // Only trust the page's switch if that page was loaded AFTER the last write
  // made here; otherwise it still shows the pre-change position (bug 7). An
  // unknown load time can't prove freshness, so it counts as stale too — but
  // only when there has been a write to be stale against.
  const loadedAt = res._tab?.loadedAt ?? null;
  const pageFresh = !visWriteAt || (loadedAt !== null && loadedAt > visWriteAt);
  profileTabStale = pageFresh ? null : { id: res._tab?.id ?? null, loadedAt };
  if (!pageFresh) myProfile = { ...myProfile, uiToggles: [] };

  try {
    const info = await new Promise((r) => chrome.identity.getProfileUserInfo({ accountStatus: "ANY" }, r));
    myEmail = info?.email || null;
  } catch { myEmail = null; }

  // Determine what the outside world can actually see.
  myReviews = null; myReviewsNote = "";
  if (!profileOpen) return;
  renderProfile(myProfile);
  setStatus("Checking your public visibility…");
  await runVisibilityProbe(res.gaiaId);
  // The page's own switch is the live truth — sync our remembered state to it so
  // changes made on Google's page are picked up. The probe is never used here.
  // (A toggle made meanwhile clears myProfile.uiToggles, so this reads null then.)
  const live = uiToggleState(myProfile);
  if (live !== null && live !== visRemembered && !profileBusy && !visVerifying) {
    visRemembered = live;
    try { await chrome.storage.local.set({ [VIS_STATE_KEY]: live }); } catch {}
  }
  // While a toggle made during this load runs, its own renders own the card.
  if (!away()) renderProfile(myProfile);

  if (!away()) setStatus("Fetching your contributions…");
  try {
    // anonymous:false — your own session, so your contributions still show while hidden.
    const rv = await withTimeout(chrome.runtime.sendMessage({
      type: "maps-reviews", gaiaId: res.gaiaId, maxPages: 1, pageSize: 10, anonymous: false,
    }), 20000, "Fetching your contributions");
    if (rv?.ok && rv.reviews?.length) myReviews = rv.reviews;
    else myReviewsNote = rv?.blocked ? "Rate-limited by Google — try again shortly."
      : "No contributions returned (this is expected while your profile is hidden).";
  } catch { myReviewsNote = "Could not load contributions."; }

  if (away()) return;
  renderProfile(myProfile); // carries the last write's outcome, if any (sticky)
  // Don't let a finished load say "Done." over a failed / unconfirmed change.
  if (profileOutcome?.cls === "err") setStatus("Check the message about your last change.", "err");
  else setStatus("Done.", "muted");
}

// Paint a write's final outcome — but only into the profile view. If the user
// left it while the write ran (B5), keep the outcome for the next 👤 and add
// one line to the status instead of replacing their lookup / history.
function showProfileOutcome(o) {
  profileOutcome = { msg: o.msg, cls: o.cls, unseen: !profileOpen };
  if (profileOpen) {
    if (myProfile) renderProfile(myProfile);
    setStatus(o.status, o.ok ? "muted" : "err");
    return;
  }
  statusEl.insertAdjacentHTML("beforeend",
    `<br><span class="${o.ok ? "muted" : "err"}">My Profile change: ${esc(o.short)} — press 👤 for details.</span>`);
}

async function toggleVisibility(btn) {
  if (!VIS_VERIFIED || !myProfile || profileBusy || visVerifying) return;
  // Must use the effective state (anonymous probe, else last value written from
  // here) — myProfile.visibility is null whenever Google won't expose it, which
  // would otherwise make every toggle request "hide" and break the OFF path.
  const current = effectiveVisibility(myProfile);
  const target = current === VIS_HIDDEN ? VIS_PUBLIC : VIS_HIDDEN;
  const going = target === VIS_HIDDEN ? "HIDE your profile" : "make your profile PUBLIC";
  if (!confirm(`This will change your own Google account setting to ${going}.\n\nContinue?`)) return;

  profileBusy = true;
  profileOutcome = null; // a new write; the previous outcome no longer applies
  btn.disabled = true;
  const prog = document.getElementById("visProg");
  if (prog) prog.classList.add("show");
  setStatus("Applying change…");

  let out;
  try {
    const sentPath = visStatePath;
    const res = await profileWrite({
      type: MSG_PROFILE_SET_VIS, value: target, statePath: sentPath,
      // profile.js refuses (wrote:false) unless its own pre-write read is this
      // account — the one the user is looking at and just confirmed (F1).
      expectGaia: myProfile.gaiaId || null,
    });
    profileBusy = false;
    visVerifying = true; // switch stays disabled until the outcome is painted
    out = await visibilityOutcome(res, target, sentPath);
  } catch (e) {
    // Only a bug gets here (profileWrite never throws). Don't guess either way.
    out = { ok: false, cls: "err", status: "Failed.", short: "outcome unknown",
      msg: `Something went wrong while applying the change — <b>${esc(e?.message || e)}</b>. ` +
        `Reload <a href="https://profile.google.com" target="_blank">profile.google.com</a> and check before trying again.` };
  } finally {
    profileBusy = false;
    visVerifying = false; // cleared BEFORE the final paint, so the switch comes back enabled
  }
  showProfileOutcome(out);
}

// Turns a write reply into what the user is told: { ok, cls, msg, status, short }.
// Commits remembered state as it goes; renders the interim "Applied" state
// only while the profile view is showing.
async function visibilityOutcome(res, target, sentPath) {
  if (!res.ok) {
    if (res.wrote === false) {
      // profile.js (or the transport) proves no write request was sent.
      return { ok: false, cls: "err", status: "Failed.", short: "failed — nothing was modified",
        msg: `Change failed — <b>${esc(res.error)}</b>. Nothing was modified.` };
    }
    // Outcome unknown (timeout, 5xx, dropped connection after sending). Saying
    // "nothing was modified" here could be false, and the old value can't be
    // trusted either, so forget it rather than show a guess.
    visRemembered = null;
    visWriteAt = Date.now();
    try { await chrome.storage.local.set({ [VIS_STATE_KEY]: null, [VIS_WRITE_AT_KEY]: visWriteAt }); } catch {}
    myProfile = { ...myProfile, uiToggles: [] };
    return { ok: false, cls: "err", status: "Failed.", short: "outcome unknown — check profile.google.com",
      msg: `Couldn't confirm whether the change was applied — <b>${esc(res.error)}</b>. Google may already have made it. ` +
        `Reload <a href="https://profile.google.com" target="_blank">profile.google.com</a> and check before trying again.` };
  }

  // The call returned without error — the same acknowledgement Google's own page
  // acts on. Commit the new state and repaint NOW so the switch moves instantly;
  // the probe below only confirms, it never moves the switch back. The write
  // time is stored with it: profile pages loaded before it are stale (bug 7).
  visRemembered = target;
  visWriteAt = Date.now();
  try { await chrome.storage.local.set({ [VIS_STATE_KEY]: target, [VIS_WRITE_AT_KEY]: visWriteAt }); } catch {}
  // The profile.google.com tab still shows its pre-change switch position (it
  // doesn't know we wrote), so drop that now-stale reading and let intent stand.
  myProfile = { ...myProfile, uiToggles: [] };
  // Sticky too, so any re-render during verification keeps saying this.
  profileOutcome = { msg: "Applied — checking what strangers can see…", cls: "ok", unseen: !profileOpen };
  if (profileOpen) renderProfile(myProfile);

  // If the before/after diff happened to isolate a readable state field, keep it.
  if (res.statePath && res.statePath !== visStatePath) {
    visStatePath = res.statePath;
    try { await chrome.storage.local.set({ [VIS_PATH_KEY]: visStatePath }); } catch {}
  }
  // The read-back's uiToggles come from the SAME unreloaded page DOM, i.e. the
  // pre-change switch — merging them would snap the switch straight back.
  const { uiToggles: _preChangeDom, ...readBack } = res.profile || {};
  myProfile = { ...myProfile, ...readBack };

  // Re-check what a stranger can see. Propagation isn't instant, so allow a beat.
  if (profileOpen) setStatus("Verifying against the public view…");
  await new Promise((r) => setTimeout(r, 1200));
  await runVisibilityProbe(myProfile.gaiaId);

  const label = visLabel(target).text;
  const expectVisible = target === VIS_PUBLIC;
  let msg, cls;
  if (typeof visProbe?.visible === "boolean" && visProbe.visible === expectVisible) {
    msg = `Profile set to <b>${esc(label)}</b>, confirmed anonymously — your public profile is now ` +
          `<b>${visProbe.visible ? "reachable" : "not reachable"}</b> to someone who isn't signed in as you.`;
    cls = "ok";
  } else if (typeof visProbe?.visible === "boolean") {
    msg = `Profile set to <b>${esc(label)}</b> — Google accepted the change. The public endpoint still reports ` +
          `<b>${visProbe.visible ? "reachable" : "not reachable"}</b>, which normally just means it hasn't caught ` +
          `up yet; it can lag by a minute or two. Your setting is what the switch shows.`;
    cls = "ok";
  } else {
    msg = `Profile set to <b>${esc(label)}</b> — Google accepted the change ` +
          `(<code>${esc(res.ack || "no body")}</code>). Couldn't check the public view right now ` +
          `(${esc(visProbe?.blocked ? "rate-limited" : "no result")}).`;
    cls = "ok";
  }

  // Read-back rule: compare Google's read-back with what was requested.
  if (res.readBack === false) {
    // Never present an unconfirmed write as confirmed.
    msg += `<br><span class="muted">Google acknowledged the write, but reading the profile back afterwards failed ` +
           `(${esc(res.readBackError || "no detail")}), so it isn't confirmed by a read-back.</span>`;
  } else {
    const path = res.statePath || sentPath;
    const rb = path ? visFromField(res.profile?.visibility) : null;
    const one = Array.isArray(res.candidates) && res.candidates.length === 1 ? res.candidates[0] : null;
    if (rb !== null && rb !== target) {
      // The read-back contradicts the request: say so, not success. Forget the
      // remembered value so the switch falls back to what Google read back
      // (effectiveVisibility → isolated field) instead of claiming the target.
      visRemembered = null;
      try { await chrome.storage.local.set({ [VIS_STATE_KEY]: null }); } catch {}
      msg = `Google acknowledged the write, but reading your profile back still shows <b>${esc(visLabel(rb).text)}</b> ` +
            `rather than <b>${esc(label)}</b> (field <code>${esc(path)}</code>). Don't rely on the switch — ` +
            `check <a href="https://profile.google.com" target="_blank">profile.google.com</a>.`;
      cls = "err";
    } else if (one) {
      msg += `<br><span class="muted">Read-back: <code>${esc(one.path)}</code> changed ` +
             `${esc(String(one.from))} → ${esc(String(one.to))}.</span>`;
    } else if (!path) {
      // The common case (the state isn't readable). Informational.
      msg += `<br><span class="muted">Google's read-back doesn't expose this setting, so it can't confirm the ` +
             `value itself — the anonymous check above is the confirmation.</span>`;
    }
  }
  return { ok: cls === "ok", cls, msg, status: cls === "ok" ? "Done." : "Check the result.",
    short: cls === "ok" ? "applied" : "read-back disagrees — check profile.google.com" };
}

// ---- lookup plumbing ----
// Translate Chrome's "Cannot access contents of the page…" into something the
// user can act on: it is NOT an auth problem but Chrome withholding site access
// (common after an update adds host permissions, or with Site access set to
// "On click"). SITE_ACCESS_RE lives in tabutil.js; callers must rule out a
// discarded tab / error page first, which produce the same text.
async function siteAccessHint(host) {
  let granted = null;
  try { granted = await chrome.permissions.contains({ origins: [`https://${host}/*`] }); } catch {}
  return (
    `Chrome is blocking access to ${host}` +
    (granted === false ? " (permission not granted)" : "") +
    `. Open chrome://extensions → Google Account Lens → Details → ` +
    `set “Site access” to “On all sites”, then reload the ${host} tab.`
  );
}

// ---- helper tabs: health, timeouts, on-demand background tabs ----
// Every content-script round trip goes through here (R_tabhealth.md):
//  - every sendMessage / executeScript is raced against a timeout, because a
//    frozen tab neither answers nor errors and would hang the popup forever;
//  - the tab's state is checked BEFORE an error is interpreted, so a sleeping
//    tab is never reported as a Site-access problem;
//  - tabs are chosen by health (rankTabs / pickTab in tabutil.js), never tabs[0];
//  - a host with no healthy tab gets one opened in the background on demand.
const PING_TYPE = "lens-ping-v1";
const PING_MS = 1500;    // the ping is answered synchronously; slower = frozen/hung
const INJECT_MS = 4000;
const LOAD_MS = 12000;   // a background Google tab normally completes in 2–5 s
const LOOKUP_MS = 30000; // a lookup may sweep account slots 0–4 sequentially
const WRITE_MS = 45000;  // profile write = token refresh + read + write + read-back
const EXT_VERSION = (() => { try { return chrome.runtime.getManifest().version; } catch { return null; } })();
const NO_RECEIVER_RE = /Receiving end does not exist|Could not establish connection/i;

function withTimeout(p, ms, what) {
  let timer;
  const t = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const e = new Error(`${what} timed out after ${Math.round(ms / 1000)} s`);
      e.timeout = true;
      reject(e);
    }, ms);
  });
  return Promise.race([Promise.resolve(p).finally(() => clearTimeout(timer)), t]);
}
function hostMatches(kind, url) {
  try { return new URL(url).host === HELPERS[kind].host; } catch { return false; }
}
async function queryHelper(kind) {
  try { return (await chrome.tabs.query({ url: HELPERS[kind].match })) || []; } catch { return []; }
}
async function injectFile(tabId, kind) {
  await withTimeout(
    chrome.scripting.executeScript({ target: { tabId }, files: [HELPERS[kind].file] }),
    INJECT_MS, `Loading the helper script into the ${HELPERS[kind].label} tab`);
}

// lens-ping-v1 (contract: content scripts). Returns the ping reply,
// { timeout:true }, { error }, or null when the tab was deliberately not
// messaged (asleep / frozen: messaging can't wake it and would only hang).
async function pingTab(tab, kind) {
  if (!tab || tab.incognito || tab.discarded || tab.status === "unloaded" || tab.frozen) return null;
  const once = async () => {
    try {
      const r = await withTimeout(chrome.tabs.sendMessage(tab.id, { type: PING_TYPE }), PING_MS, "ping");
      return r?.ok ? r : r ? { error: r.error || "bad ping reply" } : null;
    } catch (e) { return e.timeout ? { timeout: true } : { error: e.message }; }
  };
  const first = await once();
  if (first?.ok || first?.timeout) return first;
  // No receiver (tab predates install, or an older script generation that
  // doesn't know the ping). Don't inject mid-load — the manifest copy is coming.
  if (tab.status === "loading") return first;
  try { await injectFile(tab.id, kind); }
  catch (e) { return e.timeout ? { timeout: true } : { error: e.message }; }
  return (await once()) || { error: "no answer after loading the helper script" };
}
function healthOpts(kind) {
  return kind === "profile" ? { lastWriteAt: visWriteAt } : {};
}
// Ping every tab for a host and rank them best-first.
async function surveyHelper(kind, opts = {}) {
  const tabs = await queryHelper(kind);
  const pings = new Map();
  await Promise.all(tabs.map(async (t) => { pings.set(t.id, await pingTab(t, kind)); }));
  const ranked = rankTabs(tabs, pings, { version: EXT_VERSION, kind, ...healthOpts(kind), ...opts });
  return { ranked, incognito: tabs.filter((t) => t.incognito).length };
}

// Resolve when the tab finishes loading (or after `ms`, with whatever state it
// is in). Follows onReplaced, since Chrome swaps a tab's id on discard.
function waitForComplete(tabId, ms = LOAD_MS) {
  return new Promise((resolve) => {
    let done = false, timer = null;
    const finish = (tab) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated?.removeListener?.(onUpd);
      chrome.tabs.onReplaced?.removeListener?.(onRep);
      resolve(tab || null);
    };
    const settledNow = (t) => t && t.status === "complete" && !t.pendingUrl;
    const onUpd = (id, info, tab) => { if (id === tabId && info.status === "complete") finish(tab); };
    const onRep = (added, removed) => { if (removed === tabId) tabId = added; };
    chrome.tabs.onUpdated?.addListener?.(onUpd);
    chrome.tabs.onReplaced?.addListener?.(onRep);
    timer = setTimeout(() => chrome.tabs.get(tabId).then(finish, () => finish(null)), ms);
    chrome.tabs.get(tabId).then((t) => { if (settledNow(t)) finish(t); }, () => finish(null));
  });
}

// ---- tabs this extension opened ----
// Every helper tab we create is recorded in storage.session ({ [tabId]: { kind,
// via, at } }, via = "lookup" | "openall"), because the popup can close at any
// moment (it closes on blur) and its JS stops mid-wait. reconcileCreated(), run
// on each banner survey and before any new tab is opened, then:
//  - re-asserts autoDiscardable:false (the popup may have died before setting
//    it; tabs.create() takes no autoDiscardable property) — F5;
//  - closes an abandoned on-demand tab that landed off-host (signed out → sign-
//    in / marketing page), which the dead popup never got to clean up — F5;
//  - KEEPS an Open-all tab that landed off-host ("parked": the user is meant to
//    sign in there) and reports it as such, so neither Open all nor
//    a lookup creates another one. Before this every Open all click added
//    another dead pinned tab per signed-out host (review: Open all pile-up).
const CREATED_KEY = "gaiaLensCreatedTabs";
const openingKinds = new Map(); // kind → Promise<tab> while a create is in flight (F4)
const settlingIds = new Set();  // tabs this popup is still waiting on — reconcile leaves them alone
let createdQueue = Promise.resolve();
async function readCreated() {
  try {
    const v = (await chrome.storage?.session?.get(CREATED_KEY))?.[CREATED_KEY];
    return v && typeof v === "object" ? v : {};
  } catch { return {}; }
}
// Serialised read-modify-write: Open all records several tabs at once.
function mutateCreated(fn) {
  const job = createdQueue.then(async () => {
    const m = await readCreated();
    fn(m);
    try { await chrome.storage?.session?.set({ [CREATED_KEY]: m }); } catch {}
  });
  createdQueue = job.catch(() => {});
  return job;
}
const forgetCreated = (id) => mutateCreated((m) => { delete m[id]; });

// → { parked: { kind: { tabId, host } }, pending: { kind: tabId } }
// pending = still loading / redirecting (or too young to judge).
// Closing is deliberately conservative — a signed-in app can pass through
// accounts.google.com on its way in, and the user may be mid-sign-in: never a
// tab that is loading, that this popup is awaiting, an Open-all tab, younger
// than LOAD_MS + slack, active, or one the user has visited since it was made.
async function reconcileCreated() {
  const recs = await readCreated();
  const parked = {}, pending = {}, drop = [], close = [];
  const now = Date.now();
  await Promise.all(Object.entries(recs).map(async ([key, rec]) => {
    const id = Number(key);
    if (!rec || !HELPERS[rec.kind]) { drop.push(key); return; }
    let tab = null;
    try { tab = await chrome.tabs.get(id); } catch {}
    if (!tab) { drop.push(key); return; }
    const url = tab.url || tab.pendingUrl || "";
    if (hostMatches(rec.kind, url) && tab.status !== "loading") {
      // Landed (or the user signed in there): an ordinary helper tab now.
      if (tab.autoDiscardable !== false) { try { await chrome.tabs.update(id, { autoDiscardable: false }); } catch {} }
      drop.push(key);
      return;
    }
    if (settlingIds.has(id) || tab.status === "loading" || !url) { pending[rec.kind] ??= id; return; }
    // Complete, off its host.
    const visited = (tab.lastAccessed || 0) > (rec.at || 0) + 2000;
    if (rec.via === "openall" || tab.active || visited) {
      let host = url;
      try { host = new URL(url).host; } catch {}
      parked[rec.kind] ??= { tabId: id, host };
      return;
    }
    // An on-demand tab whose popup is gone (F5) — unless it is so new that
    // another popup's lookup may still be about to handle it.
    if (now - (rec.at || 0) < LOAD_MS + 3000) { pending[rec.kind] ??= id; return; }
    close.push(id);
    drop.push(key);
  }));
  if (close.length) { try { await chrome.tabs.remove(close); } catch {} }
  if (drop.length) await mutateCreated((m) => { for (const k of drop) delete m[k]; });
  return { parked, pending };
}

// Helper tabs go into a NORMAL, non-Incognito window (F2). With "Allow in
// Incognito" the popup can be open in an Incognito window, and tabs.create()
// without windowId would put the tab there: separate cookie jar, ignored by
// rankTabs — so lookups kept opening more of them or failed as "not signed in".
async function normalWindowId() {
  let wins;
  try { wins = await chrome.windows.getAll({ windowTypes: ["normal"] }); }
  catch { return undefined; } // API unavailable (test stub): let Chrome choose
  const ok = (wins || []).filter((w) => !w.incognito);
  if (!ok.length) {
    throw new Error("Helper tabs must open in a normal (non-Incognito) Chrome window — open one, then retry.");
  }
  let last = null;
  try { last = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }); } catch {}
  return (ok.find((w) => w.id === last?.id) || ok.find((w) => w.focused) || ok[0]).id;
}

// pinned + inactive: out of the way, the popup keeps focus [I], and the tab
// can't be auto-discarded. NEVER put helper tabs in a tab group: collapsing a
// group freezes its tabs [V], and a frozen tab hangs every message.
// One create per host at a time (F4 — not reproduced on Chrome 158, where
// tabs.query already matches a just-created tab by its pending URL; kept as a
// cheap guard): a second caller gets the tab already being opened.
function openHelperTab(kind, via = "lookup") {
  if (openingKinds.has(kind)) return openingKinds.get(kind);
  const job = (async () => {
    const windowId = await normalWindowId();
    const t = await chrome.tabs.create({ url: HELPERS[kind].url, active: false, pinned: true,
      ...(windowId != null ? { windowId } : {}) });
    await Promise.all([
      mutateCreated((m) => { m[t.id] = { kind, via, at: Date.now() }; }),
      chrome.tabs.update(t.id, { autoDiscardable: false }).catch(() => {}),
    ]);
    return t;
  })();
  openingKinds.set(kind, job);
  job.finally(() => openingKinds.delete(kind)).catch(() => {});
  return job;
}
function parkedError(kind, p) {
  return new Error(`The ${HELPERS[kind].label} tab opened earlier went to ${p.host} — you're probably not signed in to Google. ` +
    `Sign in to Google in that pinned tab (or close it), then retry.`);
}

async function tabStateError(kind, entry) {
  const H = HELPERS[kind];
  if (entry?.state === "noaccess") return new Error(await siteAccessHint(H.host));
  const p = tabProblem(entry?.state, entry?.why);
  const fix = p.acts.includes("show") ? " Click that tab to wake it (or reload it), then retry."
    : p.acts.includes("reload") ? " Reload it, then retry."
    : entry?.state === "loading" ? " Retry in a moment." : "";
  const e = new Error(`The ${H.label} tab is ${p.text || entry?.state || "unavailable"}` +
    `${p.tip ? ` — ${p.tip}` : ""}.${fix}`);
  e.tabState = entry?.state;
  return e;
}
// Explain a failed inject/send by the tab's CURRENT state first; only a
// healthy-looking tab's "Cannot access contents" means Site access.
async function explainTabError(tabId, kind, err) {
  let tab = null;
  try { tab = await chrome.tabs.get(tabId); } catch {}
  if (!tab) { const e = new Error(`the ${HELPERS[kind].label} tab was closed`); e.delivered = false; return e; }
  const st = classifyTab(tab, { error: err.message });
  const e = st.state === "unresponsive" ? err : await tabStateError(kind, st);
  e.delivered = false;
  return e;
}

// Make sure a host has at least one usable tab; returns the usable tabs
// best-first ([{ tab, ping, state, why, loadedAt }]) or throws a readable Error.
//   - healthy tab → use it;
//   - loading → wait; asleep (discarded) / error page → reload it and wait;
//   - frozen / unresponsive / blocked → tell the user (a duplicate tab would just
//     hide the problem and leave a frozen one behind);
//   - none at all → open one in the background (opts.create !== false).
async function ensureHelperTab(kind, opts = {}) {
  const H = HELPERS[kind];
  const say = opts.say || (() => {});
  const usableOf = (r) => r.filter((x) => isUsable(x.state));
  let { ranked } = await surveyHelper(kind, { authuser: opts.authuser });
  if (usableOf(ranked).length) return usableOf(ranked);

  const best = ranked[0];
  if (best) {
    if (best.state === "loading") {
      say(`Waiting for the ${H.label} tab to finish loading…`);
      await waitForComplete(best.tab.id);
    } else if (best.state === "discarded" || best.state === "error-page") {
      say(best.state === "discarded"
        ? `Waking the sleeping ${H.label} tab…`
        : `Reloading the ${H.label} tab (it was showing an error page)…`);
      try { await chrome.tabs.reload(best.tab.id); } catch {}
      await waitForComplete(best.tab.id);
    } else {
      throw await tabStateError(kind, best);
    }
    ({ ranked } = await surveyHelper(kind, { authuser: opts.authuser }));
    if (usableOf(ranked).length) return usableOf(ranked);
    throw await tabStateError(kind, ranked[0] || best);
  }

  if (opts.create === false) throw new Error(`no ${H.host} tab is open`);
  // A tab we opened earlier for this host is still redirecting, or is parked on
  // a sign-in page: use / report that one, never open another next to it.
  let rc = await reconcileCreated();
  if (rc.pending[kind] != null) {
    say(`Waiting for the ${H.label} tab to finish loading…`);
    await waitForComplete(rc.pending[kind]);
    ({ ranked } = await surveyHelper(kind, { authuser: opts.authuser }));
    if (usableOf(ranked).length) return usableOf(ranked);
    rc = await reconcileCreated();
    if (rc.pending[kind] != null) throw await tabStateError(kind, { state: "loading" });
  }
  if (rc.parked[kind]) throw parkedError(kind, rc.parked[kind]);

  say(`Opening ${H.label} in the background…`);
  const created = await openHelperTab(kind, "lookup");
  settlingIds.add(created.id);
  try {
    const t = await waitForComplete(created.id);
    const urlNow = t?.url || t?.pendingUrl || "";
    if (t && urlNow && !hostMatches(kind, urlNow)) {
      let where = urlNow;
      try { where = new URL(urlNow).host; } catch {}
      // An Open-all tab shared through openHelperTab stays for the user to sign in.
      if ((await readCreated())[t.id]?.via === "openall") throw parkedError(kind, { host: where });
      // Signed-out Google apps redirect to a sign-in or marketing page [I]. Close
      // the tab we made — otherwise every lookup would leave another dead pinned tab.
      try { await chrome.tabs.remove(t.id); } catch {}
      forgetCreated(t.id);
      throw new Error(`${H.label} redirected to ${where} — you're probably not signed in to Google. ` +
        `Sign in at ${H.url}, then retry.`);
    }
    ({ ranked } = await surveyHelper(kind, { authuser: opts.authuser }));
    if (usableOf(ranked).length) return usableOf(ranked);
    throw await tabStateError(kind, ranked[0] || { state: "loading" });
  } finally {
    settlingIds.delete(created.id);
  }
}

// Send one request to one tab, with a timeout. A missing receiver or an
// `undefined` reply (an older script generation ignores the new message type)
// means "inject the current script and resend". A timeout is
// never resent. For a WRITE, resending is allowed only when the message
// provably never reached a listener. Errors carry e.delivered === false when
// the request certainly wasn't handled.
async function sendToTab(tabId, kind, msg, { ms = LOOKUP_MS, write = false } = {}) {
  const label = HELPERS[kind].label;
  const send = () => withTimeout(chrome.tabs.sendMessage(tabId, msg), ms, `The ${label} request`);
  let res, err = null;
  try { res = await send(); } catch (e) { err = e; }
  if (!err && res !== undefined) return res;
  if (err?.timeout) throw err;
  if (err && write && !NO_RECEIVER_RE.test(err.message)) throw err;
  try { await injectFile(tabId, kind); }
  catch (e) { throw await explainTabError(tabId, kind, e); }
  try { res = await send(); }
  catch (e) {
    if (e.timeout) throw e;
    if (NO_RECEIVER_RE.test(e.message)) throw await explainTabError(tabId, kind, e);
    throw e;
  }
  if (res === undefined) {
    const e = new Error(`the ${label} tab didn't answer — reload it and retry`);
    e.delivered = false;
    throw e;
  }
  return res;
}

// Ask the healthiest tab for a host. Moves to the next tab ONLY when a tab
// failed to carry the request (timeout, no receiver, injection failed). Any
// reply from the content script is Google's answer, and every tab in one
// cookie store shares the same SAPISID and sweeps the same account slots, so
// asking a duplicate tab would just repeat the same requests (bug 14).
async function askHelper(kind, msg, opts = {}) {
  const usable = await ensureHelperTab(kind, opts);
  if (opts.busyText) opts.say?.(opts.busyText);
  let lastErr = null;
  for (const x of usable) {
    try { return { res: await sendToTab(x.tab.id, kind, msg, opts), tab: x.tab, ping: x.ping }; }
    catch (e) { lastErr = e; }
  }
  throw lastErr || new Error(`no response from ${HELPERS[kind].host}`);
}

// PeopleStack (Meet). Never throws; contract §4: searched:true = Google
// answered (matched or not), searched:false = it never got an answer.
async function peoplestackViaTab(email, opts = {}) {
  try {
    const { res } = await askHelper("meet", { type: "peoplestack-lookup-v4", email }, opts);
    if (res?.ok) return res;
    return { ok: false, searched: false, error: res?.error || "PeopleStack request failed", errorKind: res?.errorKind ?? null };
  } catch (e) {
    return { ok: false, searched: false, error: e.message };
  }
}
async function driveViaTab(fileId, opts = {}) {
  const { res } = await askHelper("drive", { type: "drive-owner-v3", fileId }, opts);
  return res;
}

function parseTarget(s) {
  s = (s || "").trim();
  if (/\b(drive|docs|jamboard)\.google\.com|colab\.research\.google\.com/.test(s)) {
    const dm =
      s.match(/\/d\/([\w-]{20,})/) ||
      s.match(/\/drive\/(?:folders\/)?([\w-]{20,})/) ||
      s.match(/\/folders\/([\w-]{20,})/) ||
      s.match(/[?&]id=([\w-]{20,})/);
    if (dm) return { mode: "drive", fileId: dm[1] };
  }
  if (/\/maps\/d\//.test(s)) {
    const mid = s.match(/[?&]mid=([\w-]{15,})/);
    if (mid) return { mode: "drive", fileId: mid[1] };
  }
  const m = s.match(/maps\/contrib\/(\d{6,})/);
  if (m) return { mode: "gaia", gaiaId: m[1] };
  if (/^\d{15,25}$/.test(s)) return { mode: "gaia", gaiaId: s };
  if (asEmail(s)) return { mode: "email", email: s };
  return null;
}

// One lookup at a time (bug 12): Enter, Look up, history ↻ and note "open" all
// call run(); two interleaved runs mixed their status lines, renders and
// history entries.
let runBusy = false;
async function run() {
  if (runBusy) return; // Enter bypasses the disabled button
  const raw = emailEl.value.trim();
  let target = parseTarget(raw);
  // Global search (F9): text that isn't an identifier searches the user's own
  // history and notes instead — routed before anything is cleared, so the
  // current card is only replaced by the search results.
  if (!target && raw) { globalSearch(); return; }
  cardEl.innerHTML = "";
  cardEl.classList.remove("pane");
  setHomeMode(false);
  historyOpen = false;
  notesOpen = false;
  profileOpen = false;
  if (!target) return setStatus("Enter an email, a Gaia ID, or a Drive / Maps link.", "err");

  runBusy = true;
  goEl.disabled = true;
  revPageSize = 50; // fresh search resets the pagination ladder
  // Which step failed decides the hint in the catch below — a Drive failure must
  // not tell the user to keep a Photos tab open (bug 1).
  let stage = target.mode;
  const say = (t) => setStatus(esc(t));
  try {
    let r, email, psEarly = null, photosAu = null, sweptNote = "";

    if (target.mode === "drive") {
      setStatus("Resolving Drive file owner…");
      const owner = await driveViaTab(target.fileId, { say, busyText: "Resolving Drive file owner…" });
      if (!owner?.ok) throw new Error(owner?.error || "Drive lookup failed");
      // Drive sweeps account slots like lookup.js, so the file
      // may have been opened as a different signed-in account than the tab's own.
      if (owner.swept) sweptNote += ` The Drive file was opened as signed-in account #${esc(owner.authUser)}, not that tab's own account.`;
      if (!owner.email && !owner.gaiaId) {
        setStatus("Couldn't read an owner from that file — no access, or it's link-shared only." + sweptNote, "muted");
        return;
      }
      const who = owner.name || owner.email || owner.gaiaId;
      setStatus(`Drive file owned by ${esc(who)} — looking them up…`);
      target = owner.email ? { mode: "email", email: owner.email } : { mode: "gaia", gaiaId: owner.gaiaId };
      emailEl.value = owner.email || owner.gaiaId;
      syncGo();
      stage = target.mode;
    }

    if (target.mode === "email") {
      email = target.email;
      let photosErr = null;
      let photosSaidNotFound = false;
      let notFoundNote = "";
      setStatus("Looking up profile…");
      try {
        // Healthiest Photos tab, opened in the background if there is none.
        const { res: pr } = await askHelper("photos", { type: "people-lookup-v3", email },
          { say, busyText: "Looking up profile…" });
        if (pr?.ok && pr.result?.found) {
          r = pr.result;
          photosAu = pr.authUser ?? null;
          // The account sweep can answer from a slot other than the tab's own
          // account (contract: swept) — results can depend on who searched.
          if (pr.swept) sweptNote += ` Photos answered from signed-in account #${esc(pr.authUser)}, not that tab's own account.`;
        } else if (pr?.ok && pr.result && pr.result.found === false) {
          // A successful query that matched nothing is a definitive answer.
          photosSaidNotFound = true;
          photosErr = "no account matched that address";
          // …but it is the searcher's answer: People API results depend on who
          // searches (contacts, domain), so a swept "not found" says whose
          // session asked (§8.20) — this is the user's last word on it (§8.2c).
          if (pr.swept) notFoundNote = ` <span class="muted">Searched as signed-in account #${esc(pr.authUser)}, not that tab's own account — results can depend on which account searches.</span>`;
        } else if (pr && !pr.ok) photosErr = pr.error;
        else photosErr = "unexpected response";
      } catch (e) { photosErr = e.message; }

      // Don't fall through to the Meet fallback (or show its errors) when the
      // primary path already answered authoritatively — the address simply has
      // no public Google account.
      if (!r && photosSaidNotFound) {
        setStatus("No public Google account matched this email." + notFoundNote + sweptNote, "muted");
        return;
      }
      // Fallback: PeopleStack (Meet) also resolves email -> gaia + name + photo,
      // so an email lookup still works when the People API path is unavailable.
      if (!r) {
        setStatus("Photos path unavailable — trying Meet/PeopleStack…");
        psEarly = await peoplestackViaTab(email, { say });
        if (psEarly?.ok && psEarly.gaia) {
          r = { found: true, gaiaId: psEarly.gaia, emails: [email], apps: [], userTypes: [] };
        } else {
          // Show BOTH failures — the Photos one was previously swallowed, which
          // hid the actual cause behind whatever the fallback happened to say.
          // A search that ran and matched nothing is reported as such, never as
          // "not attempted" (bug 13).
          const meetText = !psEarly ? "not attempted"
            : psEarly.ok ? (psEarly.matched ? "matched, but returned no Gaia ID" : "searched — no account matched")
            : (psEarly.error || "failed");
          const multi = /40[13]/.test(`${photosErr} ${psEarly?.ok ? "" : psEarly?.error || ""}`) ||
            psEarly?.errorKind === "auth";
          setStatus(
            `Couldn't resolve that address.<br>` +
            `<span class="muted">Photos: ${esc(photosErr || "not attempted")}</span><br>` +
            `<span class="muted">Meet: ${esc(meetText)}</span><br>` +
            (multi
              ? `A <b>401/403</b> usually means the tab is signed in as a different Google account than expected. ` +
                `If you're signed into several, open <a href="https://photos.google.com" target="_blank">Photos</a> ` +
                `in the account you want to search from and retry.`
              : psEarly?.ok
              ? `Neither path found a public Google account for this address.`
              : `Make sure you're signed in to Google in the <a href="https://photos.google.com" target="_blank">Photos</a> / ` +
                `<a href="https://meet.google.com" target="_blank">Meet</a> tab (reload it if the banner above says so), then retry.`),
            "err"
          );
          return;
        }
      }
    } else {
      email = "";
      r = { found: true, gaiaId: target.gaiaId, emails: [], apps: [], userTypes: [] };
      setStatus("Pivoting from Gaia ID…");
    }

    setStatus("Fetching Maps activity…");
    let maps = null;
    try {
      maps = await chrome.runtime.sendMessage({ type: "maps-stats", gaiaId: r.gaiaId });
      if (!maps?.ok) maps = null;
    } catch { maps = null; }
    if (!maps) maps = {};

    if (email) {
      try {
        const cal = await chrome.runtime.sendMessage({ type: "calendar-check", email });
        maps.calendar = cal?.ok ? cal : { public: false };
      } catch { maps.calendar = { public: false }; }
      try {
        // Prefer a Meet tab on the same account slot the Photos search used.
        const ps = psEarly || (await peoplestackViaTab(email, { say, authuser: photosAu }));
        if (ps?.ok && (ps.name || ps.photo)) maps.peoplestack = ps;
      } catch {}
    }

    let rev = null;
    // The identifier this lookup ran with — the card, notes label and history
    // entry all use it, never whatever is in the search box later (F6).
    const key = email || r.gaiaId;
    const s = maps?.stats || {};
    const hasActivity = Number(s.Reviews || 0) + Number(s.Ratings || 0) + Number(s.Photos || 0) > 0;
    if (hasActivity && !maps?.blocked) {
      setStatus("Fetching reviews & photos…");
      render(r, maps, null, key);
      try {
        rev = await chrome.runtime.sendMessage({ type: "maps-reviews", gaiaId: r.gaiaId, maxPages: 3 });
        if (!rev?.ok) rev = null;
      } catch { rev = null; }
    }

    setStatus("Done." + sweptNote, "muted");
    render(r, maps, rev, key);
    saveView("result");

    const entry = buildEntry(key, r, maps, rev);
    const prev = richest((await loadHistory()).filter((e) => e.email === key));
    await pushHistory(entry);
    saveState({ email: key, r, maps, rev, ts: entry.ts });
    if (prev && richness(entry) < richness(prev)) showComparePrompt(prev);
  } catch (e) {
    const hint =
      stage === "drive"
        ? "Resolving a Drive / Docs link needs a signed-in Google Drive tab, and your account must be able to open that file."
        : stage === "email"
        ? "An email lookup uses a signed-in Google Photos tab (opened in the background if needed)."
        : "";
    setStatus(`Error: ${esc(e.message)}` + (hint ? `<br><span class="muted">${hint}</span>` : ""), "err");
  } finally {
    runBusy = false;
    syncGo();
  }
}

// A lookup needs something to look up.
// Enabled only when the box holds something parseTarget() actually recognises,
// so it also re-enables after history/pivots write into the box programmatically.
function syncGo() {
  const v = emailEl.value.trim();
  const ok = !!v && !!parseTarget(v);
  // Global search (F9): any other non-empty text becomes "Search" — it filters
  // History (which matches note text too) instead of being a dead button. An
  // empty box stays disabled. Stays disabled while a lookup runs, even when a
  // pivot rewrites the input.
  goEl.disabled = !v || runBusy;
  goEl.textContent = v && !ok ? "Search" : "Look up";
  goEl.title = !v
    ? "Enter an identifier to search"
    : ok ? "" : "Not an email, Gaia ID or Drive / Docs / Maps link — searches your lookup history and notes for this text";
}
// The box text is not an identifier: open History filtered by it (entryHaystack
// covers notes) with the "N notes match — open in Notes search" link, since
// notes can outlive every history row for a person.
async function globalSearch() {
  const q = emailEl.value.trim();
  if (!q) return;
  historyFilter = true;
  showHistoryView(await loadHistory(), { keepStatus: true });
  setStatus(`Searching your history and notes for “${esc(q)}”.`, "muted");
}

// Which helper tabs exist — and whether they're healthy — decides which lookups
// can work. Tabs change while the popup is up, so the banner listens to tab
// events (debounced) instead of polling: the old 3 s timer re-queried and
// rewrote #warn constantly, which could swallow a click mid-replace.
const warnEl = document.getElementById("warn");
let warnHtml = null;          // last painted markup — repaint only on change
let prereqTimer = null, prereqRunning = false, prereqAgain = false;
let helperTabIds = new Set(); // tabs seen last check, so navigating AWAY re-checks

function paintWarn(m) {
  const now = Date.now();
  const btn = (attrs, text, title = "") =>
    `<button class="wbtn" ${attrs}${title ? ` title="${esc(title)}"` : ""}>${text}</button>`;
  // Kept short: the banner shares a fixed-height popup with the result card.
  // Longer explanations live in title tooltips.
  const lines = [];
  for (const p of m.problems) {
    const H = HELPERS[p.kind], pr = tabProblem(p.state, p.why);
    // A parked tab (we opened it; it went to a sign-in page) says where it is.
    const age = p.state === "parked" ? (p.why ? `on ${p.why}` : "") : loadedAgo(p.loadedAt, now);
    const acts = pr.acts.map((a) => a === "show"
      ? btn(`data-tabact="show" data-tab="${esc(p.tabId)}"`, "Show", "Switch to that tab so Chrome un-pauses it (closes this popup)")
      : btn(`data-tabact="reload" data-tab="${esc(p.tabId)}"`, "Reload")).join(" ");
    lines.push(`<div class="wline" title="${esc(pr.tip)}">⚠ <b>${esc(H.label)}</b>: ${esc(pr.text)}` +
      `${age ? ` <span class="muted">(${esc(age)})</span>` : ""} ${acts}` +
      ` <span class="muted">· needed for ${esc(H.gives)}</span></div>`);
  }
  for (const k of m.missing) {
    const H = HELPERS[k.kind];
    lines.push(`<div class="wline"><a href="${esc(H.url)}" target="_blank">${esc(H.label)}<span class="arrow">↗</span></a>` +
      ` <span class="muted">— not open · needed for ${esc(H.gives)}` +
      `${k.incognito ? " (Incognito tab ignored: separate sign-in)" : ""}</span></div>`);
  }
  for (const d of m.dups) {
    const H = HELPERS[d.kind];
    lines.push(`<div class="wline info">ℹ ${d.count} ${esc(H.label)} tabs open — only one is used; extras waste memory ` +
      `and can be on different accounts` +
      (d.closeIds.length ? " " + btn(`data-closeextras="${esc(d.kind)}"`, "Close extras",
        "Keeps the tab lookups use; never closes the tab you're on or one playing audio") : "") + `</div>`);
  }
  const bad = m.missing.length + m.problems.length;
  let html = "";
  if (bad) {
    // Each line names the feature IT alone unlocks — so a multi-item list reads
    // as "all of these", never as "either/or".
    html = `<div title="Each helper tab enables a different feature. A lookup opens what it needs in the background.">` +
      `⚠ <b>${bad} helper tab${bad > 1 ? "s" : ""} ${m.problems.length ? "need attention" : "not open"}</b>` +
      (m.missing.length ? ` <span class="muted">· opened in the background when needed</span> ` +
        btn("data-openall", "Open all",
          "Opens the missing Google tabs now, pinned in the background (never grouped — collapsed groups freeze tabs)") : "") +
      `</div>` + lines.join("");
  } else if (lines.length) {
    html = lines.join("");
  }
  if (html === warnHtml) return;
  warnHtml = html;
  warnEl.innerHTML = html;
  warnEl.classList.toggle("show", !!html);
  // Duplicates alone are information, not a problem.
  warnEl.classList.toggle("info", !bad && !!html);
}

async function checkPrereqs() {
  if (prereqRunning) { prereqAgain = true; return; }
  prereqRunning = true;
  try {
    await loadVisMemory(); // profile staleness compares against the last write
    // Clean up / account for tabs we opened earlier (possibly by a popup that has
    // since closed) before deciding what's "missing".
    const { parked, pending } = await reconcileCreated();
    const survey = {}, incog = {}, ids = new Set();
    await Promise.all(HELPER_KINDS.map(async (k) => {
      const s = await surveyHelper(k);
      survey[k] = s.ranked;
      incog[k] = s.incognito;
      s.ranked.forEach((x) => ids.add(x.tab.id));
    }));
    // A tab we opened that is still redirecting shows as "still loading", not
    // as missing (Open all skips it too).
    const ours = { ...parked };
    for (const [k, id] of Object.entries(pending)) ours[k] ??= { tabId: id, state: "loading" };
    for (const p of Object.values(ours)) ids.add(p.tabId); // their redirects re-check
    helperTabIds = ids;
    paintWarn(warnModel(survey, HELPER_KINDS, incog, ours));
  } catch {} finally {
    prereqRunning = false;
    if (prereqAgain) { prereqAgain = false; schedulePrereqs(); }
  }
}
function schedulePrereqs(ms = 400) {
  clearTimeout(prereqTimer);
  prereqTimer = setTimeout(checkPrereqs, ms);
}
const HELPER_URL_RE = /^https:\/\/(photos|meet|drive|profile)\.google\.com\//;
const isHelperUrl = (u) => HELPER_URL_RE.test(u || "");
// Optional-chained throughout: the popup test stub has no tab events.
chrome.tabs?.onCreated?.addListener?.((tab) => {
  if (isHelperUrl(tab?.pendingUrl) || isHelperUrl(tab?.url)) schedulePrereqs();
});
chrome.tabs?.onUpdated?.addListener?.((id, info, tab) => {
  // Fires for every title / favicon / audio change in every tab; only health
  // changes on (or away from) a helper host matter.
  if (!("status" in info || "discarded" in info || "frozen" in info || "url" in info)) return;
  if (helperTabIds.has(id) || isHelperUrl(tab?.url) || isHelperUrl(info.url)) schedulePrereqs();
});
chrome.tabs?.onRemoved?.addListener?.((id) => { if (helperTabIds.has(id)) schedulePrereqs(); });
// Discarding swaps a tab's id; the banner's Reload/Show buttons carry ids, and
// a profile write is pinned to the tab id it was read from (F1).
chrome.tabs?.onReplaced?.addListener?.((added, removed) => {
  if (removed === profileTabId) profileTabId = added;
  if (helperTabIds.has(removed)) schedulePrereqs(0);
});

async function openAllMissing(b) {
  b.disabled = true;
  // "Missing" = no tab on the host AND no tab we already opened for it (still
  // loading, or parked off-host for a sign-in) — otherwise each click while
  // signed out added another dead pinned tab per host.
  const { parked, pending } = await reconcileCreated();
  const missing = [];
  for (const k of HELPER_KINDS) {
    if (parked[k] || pending[k] != null || openingKinds.has(k)) continue;
    if (!(await queryHelper(k)).some((t) => !t.incognito)) missing.push(k);
  }
  if (!missing.length) { schedulePrereqs(0); return; }
  setStatus(`Opening ${esc(missing.map((k) => HELPERS[k].label).join(", "))} in the background…`);
  const out = await Promise.allSettled(missing.map((k) => openHelperTab(k, "openall")));
  const failed = out.filter((o) => o.status === "rejected");
  if (failed.length) {
    setStatus(`Couldn't open ${failed.length} tab${failed.length > 1 ? "s" : ""}: ${esc(failed[0].reason?.message || "unknown error")}`, "err");
    schedulePrereqs(0);
    return;
  }
  setStatus(`Opened ${missing.length} pinned background tab${missing.length > 1 ? "s" : ""} — waiting for them to load…`);
  // Say which ones landed on a sign-in / product page. They are left open on
  // purpose and shown in the banner as "sign in there".
  const tabs = out.map((o) => o.value);
  const landed = await Promise.all(tabs.map((t) => waitForComplete(t.id)));
  const off = missing.filter((k, i) => {
    const u = landed[i]?.url || landed[i]?.pendingUrl || "";
    return landed[i] && u && !hostMatches(k, u);
  });
  setStatus(`Opened ${missing.length} pinned background tab${missing.length > 1 ? "s" : ""}. Lookups use them automatically.` +
    (off.length ? ` ${esc(off.map((k) => HELPERS[k].label).join(", "))} went to a sign-in or product page — ` +
      `sign in to Google in ${off.length > 1 ? "those pinned tabs" : "that pinned tab"}.` : ""),
    "muted");
  schedulePrereqs(0);
}

async function closeExtras(kind) {
  const H = HELPERS[kind];
  const { ranked } = await surveyHelper(kind); // fresh: ids/active may have changed
  const ex = findExtras(ranked);
  if (!ex.close.length) { schedulePrereqs(0); return; }
  const name = (x) => `${x.tab.title || x.tab.url}${x.ping?.authuser != null ? ` (account #${x.ping.authuser})` : ""}`;
  const ok = confirm(
    `Close ${ex.close.length} extra ${H.label} tab${ex.close.length > 1 ? "s" : ""}?\n\n` +
    ex.close.map((x) => `• ${name(x)}`).join("\n") +
    `\n\nKeeping the one lookups use: ${name(ex.keep)}` +
    (ex.spared.length ? `\n(${ex.spared.length} more left open — active or playing audio.)` : ""));
  if (!ok) return;
  try { await chrome.tabs.remove(ex.close.map((x) => x.tab.id)); }
  catch (e) { setStatus(`Couldn't close tabs: ${esc(e.message)}`, "err"); }
  schedulePrereqs(0);
}

warnEl.addEventListener("click", async (e) => {
  const b = e.target.closest("button.wbtn");
  if (!b) return;
  if (b.hasAttribute("data-openall")) { openAllMissing(b); return; }
  if (b.dataset.closeextras) { closeExtras(b.dataset.closeextras); return; }
  const id = Number(b.dataset.tab);
  try {
    if (b.dataset.tabact === "reload") {
      b.disabled = true;
      await chrome.tabs.reload(id);
    } else if (b.dataset.tabact === "show") {
      // Activating un-freezes the tab (and expands a collapsed group); focusing
      // its window closes this popup, which is expected.
      const t = await chrome.tabs.update(id, { active: true });
      try { await chrome.windows.update(t.windowId, { focused: true }); } catch {}
    }
  } catch (err) {
    // Usually "No tab with id" — it was closed or swapped by a discard.
    setStatus(`That tab is gone (${esc(err.message)}) — refreshing the list.`, "muted");
  }
  schedulePrereqs(0);
});

goEl.addEventListener("click", run);
emailEl.addEventListener("keydown", (e) => e.key === "Enter" && run());
// Typing anything clears the native "enter text first" bubble.
emailEl.addEventListener("input", () => { emailEl.setCustomValidity(""); syncGo(); });
syncGo();
checkPrereqs();

// Show the running version next to the title.
(() => {
  try {
    const el = document.getElementById("ver");
    if (el) el.textContent = "v" + chrome.runtime.getManifest().version;
  } catch {}
})();

// Seasonal theming hook (styles live under body.festive in popup.html).
function applySeasonalTheme() {
  const now = new Date();
  if (now.getMonth() === 3 && now.getDate() === 1) document.body.classList.add("festive");
}
applySeasonalTheme();

// Input diagnostics — confirms key events are reaching the popup document.
const seq = [38, 38, 40, 40, 37, 39, 37, 39, 66, 65];
let seqPos = 0;
document.addEventListener("keydown", (e) => {
  // Keystrokes typed into a field (search box, note text) are text, not input
  // for this — arrow keys while editing a note must never complete the sequence.
  if (e.target instanceof Element && e.target.closest("textarea, input")) return;
  seqPos = e.keyCode === seq[seqPos] ? seqPos + 1 : 0;
  if (seqPos !== seq.length) return;
  seqPos = 0;
  document.querySelectorAll("img.avatar").forEach((el) => {
    el.classList.remove("spun");
    void el.offsetWidth;
    el.classList.add("spun");
  });
});
homeBtn.addEventListener("click", showHome);
document.getElementById("me").addEventListener("click", openProfile);
historyBtn.addEventListener("click", () => (historyOpen ? closeHistory() : openHistory()));

// Notes written in another popup window (or this one) reach every open view.
// Optional-chained: the popup test stub has no storage.onChanged.
chrome.storage?.onChanged?.addListener?.((changes, area) => {
  if (area !== "local" || !changes[NOTES_KEY]) return;
  notesDb = normNotesDb(changes[NOTES_KEY].newValue);
  if (editingNote && !notesFor(editingNote.key).some((n) => n.id === editingNote.id)) {
    editingNote = null; // deleted elsewhere; nothing left to edit
    setStatus("The note you were editing was deleted in another window.", "err");
  }
  repaintNotes();
});

// Restore the exact view the popup was in when it lost focus.
(async () => {
  // Notes first, so the first render and history view already include them.
  await Promise.all([loadNotes(), loadNoteDrafts()]);
  let list = await loadHistory();
  if (!list.length) {
    const st = await loadState();
    if (st && st.r) {
      const migrated = buildEntry(st.email, st.r, st.maps, st.rev);
      migrated.ts = st.ts || Date.now();
      list = await pushHistory(migrated);
    }
  }
  const view = await loadView();
  if (view === "home") { showHome(); return; }
  if (view === "profile") { openProfile(); return; }
  if (view === "notes") { openNotes(); return; }
  if (list.length) {
    const e0 = list[0];
    emailEl.value = e0.email || "";
    syncGo();
    if (view === "history") { openHistory(); return; }
    render(e0.r, e0.maps, e0.rev, e0.email);
    setStatus(`Showing last result from ${fmtDateTime(new Date(e0.ts).toISOString())}.`, "muted");
  }
})();
