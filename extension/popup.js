const emailEl = document.getElementById("email");
const goEl = document.getElementById("go");
const homeBtn = document.getElementById("home");
const historyBtn = document.getElementById("history");
const statusEl = document.getElementById("status");
const cardEl = document.getElementById("card");

const STORE_KEY = "gaiaLookupState";
const HISTORY_KEY = "gaiaLookupHistory";
const VIEW_KEY = "gaiaLookupView";

let current = null;
let historyOpen = false;
let historyFilter = false;
let pendingHistory = null;
let tickTimer = null;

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

function setHomeMode(on) {
  document.documentElement.classList.toggle("home", on);
  document.body.classList.toggle("home", on);
}

function entryHaystack(e) {
  const r = e.r || {}, m = e.maps || {};
  const name = m.peoplestack?.name || m.name || e.rev?.name || "";
  const places = (e.rev?.reviews || []).map((x) => x && x.place).filter(Boolean);
  return [
    e.email, r.gaiaId, name, (r.emails || []).join(" "), r.customerId,
    m.level?.label, r.entityType, (r.apps || []).join(" "), places.join(" "),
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
      if (a === "MAPS") url = `https://www.google.com/maps/contrib/${gaiaId}`;
      else if (a === "YOUTUBE" && name) {
        url = `https://www.youtube.com/results?search_query=${encodeURIComponent(name)}`;
        text = "Name Search on YouTube";
      }
      return url ? `<a href="${esc(url)}" target="_blank">${esc(text)}</a>` : esc(label);
    })
    .join(", ");
}

function surfacesHtml(gaiaId) {
  const s = [
    ["Blogger", `https://www.blogger.com/profile/${gaiaId}`],
    ["Play reviews", `https://play.google.com/store/people/details?id=${gaiaId}`],
    ["Photos (legacy)", `https://picasaweb.google.com/${gaiaId}`],
  ];
  return s.map(([l, u]) => `<a href="${esc(u)}" target="_blank">${l}</a>`).join(" · ");
}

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
        <a href="https://www.google.com/maps/contrib/${gaiaId}/reviews" target="_blank">View all on Google Maps →</a></div>`;
  } else if (total) {
    foot = `<div class="foot muted">All ${total} contributions fetched.</div>`;
  }
  return `${searchBar}<div class="reviews">${items}</div>${foot}`;
}

function photosPanel(rev, gaiaId, stats) {
  const link = `https://www.google.com/maps/contrib/${gaiaId}/photos/`;
  const total = stats?.Photos ?? null;
  const photos = rev?.photos || [];
  const grid = photos.map((p) =>
    `<a href="${esc(photoFull(p.url))}" target="_blank"><img class="photo" src="${esc(photoThumb(p.url))}" alt="" loading="lazy"></a>`
  ).join("");
  const more = total != null && photos.length < total ? `Showing ${photos.length} of ${total}. ` : "";
  const footer = `<div class="foot">${more}<a href="${link}" target="_blank">View all photos on Google Maps →</a></div>`;
  return (photos.length ? `<div class="photos">${grid}</div>` : `<div class="foot muted">No photo preview in this response.</div>`) + footer;
}

function creditHtml() {
  let v = "";
  try { v = chrome.runtime.getManifest().version; } catch {}
  return `<div class="credit">Built by <span class="lnk" data-credit>Akshay</span>${v ? `. Version: ${esc(v)}` : ""}
      <div class="legal">This is an independent tool. It is not affiliated with, endorsed, sponsored,
      or approved by Google LLC, and no association with Google LLC is claimed or implied.
      “Google”, “Gmail”, “Google Maps”, “Google Drive”, “Google Meet”, “Google Photos” and related names
      and logos are trademarks of Google LLC, used here for identification purposes only. All data shown
      is retrieved from Google’s public interfaces using the viewer’s own authenticated session.</div>
    </div>`;
}

function render(r, maps, rev) {
  historyOpen = false;
  cardEl.classList.remove("pane");
  setHomeMode(false);
  current = { email: emailEl.value.trim(), r, maps, rev };

  const gaiaId = r.gaiaId;
  const contrib = `https://www.google.com/maps/contrib/${gaiaId}/reviews`;
  const photosUrl = `https://www.google.com/maps/contrib/${gaiaId}/photos/`;
  const name = maps?.peoplestack?.name || maps?.name || rev?.name || null;
  const rawInput = current.email || "";
  const email = r.emails?.[0] || (rawInput.includes("@") ? rawInput : null);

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
      ${field("Maps profile", `<a href="${contrib}" target="_blank">Reviews</a> · <a href="${photosUrl}" target="_blank">Uploaded photos</a>`)}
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
        ? `<a class="stat" href="${href}" target="_blank" title="Open on Google Maps">${inner}</a>`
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
    profileCard + identity + activity + services + contributions + insights +
    section("Export Profile Data", `<div class="exports">
      <button data-export="json">JSON</button>
      <button data-export="reviews">Reviews</button>
      <button data-export="kml">KML</button>
    </div>`) +
    tabsBlock + creditHtml();

  startTicker();
}

function download(filename, mime, text) {
  const url = `data:${mime};charset=utf-8,` + encodeURIComponent(text);
  chrome.downloads.download({ url, filename });
}

function buildExport(email, r, maps, rev) {
  return {
    generatedAt: new Date().toISOString(),
    name: maps?.peoplestack?.name || maps?.name || rev?.name || null,
    email: r.emails?.[0] || (String(email || "").includes("@") ? email : null),
    gaiaId: r.gaiaId,
    profile: r,
    localGuide: maps?.level || null,
    stats: maps?.stats || null,
    calendar: maps?.calendar || null,
    insights: computeInsights(rev),
    reviews: rev?.reviews || [],
    photos: rev?.photos || [],
  };
}

function exportJSON() {
  if (!current) return;
  const { r, maps, rev, email } = current;
  download(`gaia-${r.gaiaId}.json`, "application/json",
    JSON.stringify(buildExport(email, r, maps, rev), null, 2));
}

function exportReviews() {
  if (!current) return;
  const { r, maps, rev, email } = current;
  const fetched = rev?.reviews || [];
  const reported = (Number(maps?.stats?.Reviews) || 0) + (Number(maps?.stats?.Ratings) || 0);
  const out = {
    generatedAt: new Date().toISOString(),
    subject: {
      name: maps?.peoplestack?.name || maps?.name || rev?.name || null,
      email: r.emails?.[0] || (String(email || "").includes("@") ? email : null),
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

let revPageSize = 50;
async function loadMoreReviews(btn) {
  if (!current) return;
  const { r, maps, rev } = current;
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
    render(r, maps, newRev);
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

async function saveState(state) { try { await chrome.storage.local.set({ [STORE_KEY]: state }); } catch {} }
async function loadState() { try { return (await chrome.storage.local.get(STORE_KEY))[STORE_KEY] || null; } catch { return null; } }
async function saveView(v) { try { await chrome.storage.local.set({ [VIEW_KEY]: v }); } catch {} }
async function loadView() { try { return (await chrome.storage.local.get(VIEW_KEY))[VIEW_KEY] || "result"; } catch { return "result"; } }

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

function showHistoryView(list) {
  historyOpen = true;
  cardEl.classList.add("pane");
  setHomeMode(false);
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  saveView("history");

  const q = emailEl.value.trim().toLowerCase();
  if (!q) historyFilter = false; // an empty box can never be an active filter
  const shown = historyFilter && q ? list.filter((e) => entryHaystack(e).includes(q)) : list;
  setStatus("Search history.", "muted");

  const filterBtn =
    `<button data-hist="filter" class="${historyFilter ? "on" : ""}" ` +
    `title="Filter history by the search box value (email, gaia ID, name, place…)">` +
    `${historyFilter ? "Filtered" : "Filter"}</button>`;
  const bar = `<div class="bar">
      <b>History (${shown.length}${shown.length !== list.length ? ` of ${list.length}` : ""})</b>
      ${filterBtn}<button data-hist="back">← Back</button>
    </div>`;

  if (!shown.length) {
    cardEl.innerHTML = `<div class="histwrap">${bar}<div class="foot muted">${list.length ? "No entries match the filter." : "No searches yet."}</div></div>`;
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
    return `<div class="hrow">
        <div class="hmain" data-act="view" data-id="${esc(e.id)}">
          <div class="hemail">${esc(e.email)}</div>
          <div class="hmeta">${esc(when)} · ${counts}${flags}</div>
        </div>
        <button class="hbtn" data-act="dl" data-id="${esc(e.id)}" title="Download this result as JSON">⭳</button>
        <button class="hbtn" data-act="rerun" data-id="${esc(e.id)}" title="Search this again">↻</button>
        <button class="hbtn del" data-act="del" data-id="${esc(e.id)}" title="Delete this entry">✕</button>
      </div>`;
  }).join("");

  cardEl.innerHTML = `<div class="histwrap">${bar}<div class="hlist">${rows}</div></div>`;
}

async function openHistory() { showHistoryView(await loadHistory()); }

function showHome() {
  historyOpen = false;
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
    render(current.r, current.maps, current.rev);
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

cardEl.addEventListener("click", (e) => {
  const hist = e.target.closest("[data-hist]");
  if (hist) {
    if (hist.dataset.hist === "back") closeHistory();
    else if (hist.dataset.hist === "filter") {
      if (!emailEl.value.trim()) {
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
    if (action === "del") { deleteHistory(id).then(showHistoryView); return; }
    loadHistory().then((list) => {
      const entry = list.find((x) => x.id === id);
      if (!entry) return;
      if (action === "dl") {
        download(`gaia-${entry.r?.gaiaId || "result"}.json`, "application/json",
          JSON.stringify(buildExport(entry.email, entry.r, entry.maps, entry.rev), null, 2));
        return;
      }
      emailEl.value = entry.email;
      syncGo();
      if (action === "rerun") { run(); return; }
      render(entry.r, entry.maps, entry.rev);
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
      render(p.r, p.maps, p.rev);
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

  const recheck = e.target.closest("[data-recheck]");
  if (recheck) {
    recheck.disabled = true; recheck.textContent = "Checking…";
    setStatus("Re-checking the public view…");
    runVisibilityProbe(myProfile?.gaiaId).then(() => {
      renderProfile(myProfile);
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

cardEl.addEventListener("input", (e) => {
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
let profileBusy = false;

async function profileViaTab(msg) {
  const tabs = await chrome.tabs.query({ url: "https://profile.google.com/*" });
  if (!tabs.length) return { ok: false, error: "no profile.google.com tab is open" };
  let last = "no response";
  for (const t of tabs) {
    const send = () => chrome.tabs.sendMessage(t.id, msg);
    try {
      let res;
      try { res = await send(); }
      catch {
        try {
          await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["profile.js"] });
        } catch (e) {
          if (SITE_ACCESS_RE.test(e.message)) throw new Error(await siteAccessHint("profile.google.com"));
          throw e;
        }
        res = await send();
      }
      if (res?.ok) return res;
      last = res?.error || "request failed";
    } catch (e) { last = e.message; }
  }
  return { ok: false, error: last };
}

function visLabel(v) {
  if (v === VIS_HIDDEN) return { text: "Hidden", note: "Your profile and contributions are not publicly browsable." };
  if (v === VIS_PUBLIC) return { text: "Public", note: "Unless hidden, anyone with your email or Gaia ID can browse your contributions." };
  return { text: "Unknown", note: "Flip the switch to set it — the current value isn't readable until then." };
}
// Google exposes no readable flag, so the switch reflects the OUTSIDE VIEW:
// an anonymous fetch of the public contributions endpoint. That is ground truth
// for the thing that actually matters and what a stranger can see. Falls back to
// the last value written from here only if the probe is inconclusive.
let visProbe = null; // { visible, name, total } | { blocked } | { visible: null }
const probeState = () =>
  visProbe && typeof visProbe.visible === "boolean"
    ? (visProbe.visible ? VIS_PUBLIC : VIS_HIDDEN)
    : null;

function uiToggleState(p) {
  const list = p?.uiToggles || [];
  if (!list.length) return null;
  const pick =
    list.find((t) => /profil|visib|hidden|private|public|restrict|discover/i.test(t.label)) ||
    (list.length === 1 ? list[0] : null);
  if (!pick) return null;
  return pick.checked ? VIS_HIDDEN : VIS_PUBLIC; // page switch ON = private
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
    const res = await chrome.runtime.sendMessage({ type: "visibility-probe", gaiaId });
    visProbe = res?.ok ? res : null;
  } catch { visProbe = null; }
  return visProbe;
}

function renderProfile(p, msg, msgCls) {
  historyOpen = false;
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
         <div class="lbl"><b>Hide my profile</b><span>${profileBusy ? "Applying change…" : esc(v.note)}</span></div>
         <button class="switch ${hidden ? "on" : ""}" id="visSwitch" ${profileBusy ? "disabled" : ""}
                 title="Toggle public visibility of your Maps contributions"></button>
       </div>
       <div class="prog" id="visProg"><i></i></div>
       ${msg ? `<div class="statebox ${msgCls || ""}">${msg}</div>` : ""}
       <div class="foot">
         <div class="raw">${profileBusy ? "Waiting for Google…" : (
            visProbe?.blocked
              ? `Couldn't check — Google rate-limited the anonymous request. <button class="morebtn" data-recheck="1">Re-check</button>`
            : typeof visProbe?.visible === "boolean"
              ? `Checked anonymously: your public profile is <b>${visProbe.visible ? "reachable" : "not reachable"}</b>` +
                `${visProbe.visible && visProbe.total ? ` (${visProbe.total} contributions exposed)` : ""}. ` +
                `<button class="morebtn" data-recheck="1">Re-check</button>`
            : eff === null
              ? `Couldn't determine the public view. <button class="morebtn" data-recheck="1">Re-check</button>`
              : `Showing the last state set from here. <button class="morebtn" data-recheck="1">Re-check</button>`)}</div>
         <div class="hint2">Writes to your own Google account only. The profile is re-read either side of
           every change and the exact field that moved is reported below, so nothing is assumed.</div>
         <a href="https://profile.google.com" target="_blank">Verify on profile.google.com ↗</a> ·
         <a href="https://support.google.com/maps/answer/9514690" target="_blank">About this setting ↗</a>
       </div>`) +
    section("Latest contributions", revHtml) +
    creditHtml();
}

let myReviews = null, myReviewsNote = "", myEmail = null;

async function openProfile() {
  saveView("profile");
  cardEl.classList.remove("pane");
  setHomeMode(false);
  setStatus("Loading your profile…");
  cardEl.innerHTML = section("My Profile", `<div class="prog show"><i></i></div>`);

  if (visStatePath === null || visRemembered === null) {
    try {
      const st = await chrome.storage.local.get([VIS_PATH_KEY, VIS_STATE_KEY]);
      if (visStatePath === null) visStatePath = st[VIS_PATH_KEY] ?? null;
      if (visRemembered === null) visRemembered = st[VIS_STATE_KEY] ?? null;
    } catch {}
  }
  const res = await profileViaTab({ type: "profile-get-v2", statePath: visStatePath });
  if (!res.ok) {
    myProfile = null;
    renderProfile(null, `Couldn't reach profile.google.com — <b>${esc(res.error)}</b>`);
    setStatus("Open a profile.google.com tab and retry.", "err");
    return;
  }
  myProfile = res;

  try {
    const info = await new Promise((r) => chrome.identity.getProfileUserInfo({ accountStatus: "ANY" }, r));
    myEmail = info?.email || null;
  } catch { myEmail = null; }

  // Determine what the outside world can actually see.
  myReviews = null; myReviewsNote = "";
  renderProfile(myProfile);
  setStatus("Checking your public visibility…");
  await runVisibilityProbe(res.gaiaId);
  const live = uiToggleState(myProfile);
  if (live !== null && live !== visRemembered) {
    visRemembered = live;
    try { await chrome.storage.local.set({ [VIS_STATE_KEY]: live }); } catch {}
  }
  renderProfile(myProfile);

  setStatus("Fetching your contributions…");
  try {
    // anonymous:false — your own session, so your contributions still show while hidden.
    const rv = await chrome.runtime.sendMessage({
      type: "maps-reviews", gaiaId: res.gaiaId, maxPages: 1, pageSize: 10, anonymous: false,
    });
    if (rv?.ok && rv.reviews?.length) myReviews = rv.reviews;
    else myReviewsNote = rv?.blocked ? "Rate-limited by Google — try again shortly."
      : "No contributions returned (this is expected while your profile is hidden).";
  } catch { myReviewsNote = "Could not load contributions."; }

  renderProfile(myProfile);
  setStatus("Done.", "muted");
}

async function toggleVisibility(btn) {
  if (!VIS_VERIFIED || !myProfile || profileBusy) return;
  // Must use the effective state (anonymous probe, else last value written from
  // here) — myProfile.visibility is null whenever Google won't expose it, which
  // would otherwise make every toggle request "hide" and break the OFF path.
  const current = effectiveVisibility(myProfile);
  const target = current === VIS_HIDDEN ? VIS_PUBLIC : VIS_HIDDEN;
  const going = target === VIS_HIDDEN ? "HIDE your profile" : "make your profile PUBLIC";
  if (!confirm(`This will change your own Google account setting to ${going}.\n\nContinue?`)) return;

  profileBusy = true;
  btn.disabled = true;
  const prog = document.getElementById("visProg");
  if (prog) prog.classList.add("show");
  setStatus("Applying change…");

  const res = await profileViaTab({ type: "profile-set-visibility-v2", value: target, statePath: visStatePath });
  profileBusy = false;

  if (!res.ok) {
    renderProfile(myProfile, `Change failed — <b>${esc(res.error)}</b>. Nothing was modified.`, "err");
    setStatus("Failed.", "err");
    return;
  }

  // The call returned without error — the same acknowledgement Google's own page
  // acts on. Commit the new state and repaint NOW so the switch moves instantly;
  // the probe below only confirms, it never moves the switch back.
  visRemembered = target;
  try { await chrome.storage.local.set({ [VIS_STATE_KEY]: target }); } catch {}
  // The profile.google.com tab still shows its pre-change switch position (it
  // doesn't know we wrote), so drop that now-stale reading and let intent stand.
  myProfile = { ...myProfile, uiToggles: [] };
  renderProfile(myProfile, "Applied — checking what strangers can see…", "ok");

  // If the before/after diff happened to isolate a readable state field, keep it.
  if (res.statePath && res.statePath !== visStatePath) {
    visStatePath = res.statePath;
    try { await chrome.storage.local.set({ [VIS_PATH_KEY]: visStatePath }); } catch {}
  }
  myProfile = { ...myProfile, ...(res.profile || {}) };

  // Re-check what a stranger can see. Propagation isn't instant, so allow a beat.
  setStatus("Verifying against the public view…");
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
  renderProfile(myProfile, msg, cls);
  setStatus(cls === "ok" ? "Done." : "Check the result.", cls === "ok" ? "muted" : "err");
}

const SITE_ACCESS_RE = /Cannot access contents|must request permission|Missing host permission/i;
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

async function lookupViaTab(tabId, email) {
  const msg = { type: "people-lookup-v2", email };
  try { return await chrome.tabs.sendMessage(tabId, msg); }
  catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["lookup.js"] });
    } catch (e) {
      if (SITE_ACCESS_RE.test(e.message)) throw new Error(await siteAccessHint("photos.google.com"));
      throw e;
    }
    return await chrome.tabs.sendMessage(tabId, msg);
  }
}

async function peoplestackViaTab(email) {
  const tabs = await chrome.tabs.query({ url: "https://meet.google.com/*" });
  if (!tabs.length) return { ok: false, error: "no meet.google.com tab is open" };
  let last = "no response";
  for (const t of tabs) {
    const send = () => chrome.tabs.sendMessage(t.id, { type: "peoplestack-lookup-v3", email });
    try {
      let res;
      try { res = await send(); }
      catch {
        try {
          await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["peoplestack.js"] });
        } catch (e) {
          if (SITE_ACCESS_RE.test(e.message)) throw new Error(await siteAccessHint("meet.google.com"));
          throw e;
        }
        res = await send();
      }
      if (res?.ok) return res;
      last = res?.error || "PeopleStack returned no match";
    } catch (e) {
      last = e.message;
    }
  }
  return { ok: false, error: last };
}
async function driveViaTab(fileId) {
  const tabs = await chrome.tabs.query({ url: "https://drive.google.com/*" });
  if (!tabs.length) return null;
  const send = () => chrome.tabs.sendMessage(tabs[0].id, { type: "drive-owner-v2", fileId });
  try { return await send(); }
  catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tabs[0].id }, files: ["drive.js"] });
    } catch (e) {
      if (SITE_ACCESS_RE.test(e.message)) throw new Error(await siteAccessHint("drive.google.com"));
      throw e;
    }
    return await send();
  }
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
  if (!s.includes("/") && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return { mode: "email", email: s };
  return null;
}

async function run() {
  const raw = emailEl.value.trim();
  cardEl.innerHTML = "";
  cardEl.classList.remove("pane");
  setHomeMode(false);
  historyOpen = false;
  let target = parseTarget(raw);
  if (!target) return setStatus("Enter an email, a Gaia ID, or a Drive / Maps link.", "err");

  goEl.disabled = true;
  revPageSize = 50;
  try {
    let r, email, psEarly = null;

    if (target.mode === "drive") {
      setStatus("Resolving Drive file owner…");
      const owner = await driveViaTab(target.fileId);
      if (!owner) {
        setStatus('Open a <a href="https://drive.google.com" target="_blank">drive.google.com</a> tab (logged in) to resolve Drive links.', "err");
        return;
      }
      if (!owner.ok) throw new Error(owner.error || "Drive lookup failed");
      if (!owner.email && !owner.gaiaId) {
        setStatus("Couldn't read an owner from that file — no access, or it's link-shared only.", "muted");
        return;
      }
      const who = owner.name || owner.email || owner.gaiaId;
      setStatus(`Drive file owned by ${esc(who)} — looking them up…`);
      target = owner.email ? { mode: "email", email: owner.email } : { mode: "gaia", gaiaId: owner.gaiaId };
      emailEl.value = owner.email || owner.gaiaId;
      syncGo();
    }

    if (target.mode === "email") {
      email = target.email;
      const tabs = await chrome.tabs.query({ url: "https://photos.google.com/*" });
      let photosErr = tabs.length ? null : "no photos.google.com tab open";
      let photosSaidNotFound = false;
      if (tabs.length) {
        setStatus("Looking up profile…");
        try {
          const pr = await lookupViaTab(tabs[0].id, email);
          if (pr?.ok && pr.result?.found) r = pr.result;
          else if (pr?.ok && pr.result && pr.result.found === false) {
            // A successful query that matched nothing is a definitive answer.
            photosSaidNotFound = true;
            photosErr = "no account matched that address";
          } else if (pr && !pr.ok) photosErr = pr.error;
          else photosErr = "unexpected response";
        } catch (e) { photosErr = e.message; }
      }

      // Don't fall through to the Meet fallback (or show its errors) when the
      // primary path already answered authoritatively — the address simply has
      // no public Google account.
      if (!r && photosSaidNotFound) {
        setStatus("No public Google account matched this email.", "muted");
        return;
      }
      // Fallback: PeopleStack (Meet) also resolves email -> gaia + name + photo,
      // so an email lookup still works when the People API path is unavailable.
      if (!r) {
        setStatus("Photos path unavailable — trying Meet/PeopleStack…");
        psEarly = await peoplestackViaTab(email);
        if (psEarly?.ok && psEarly.gaia) {
          r = { found: true, gaiaId: psEarly.gaia, emails: [email], apps: [], userTypes: [] };
        } else {
          // Show BOTH failures — the Photos one was previously swallowed, which
          // hid the actual cause behind whatever the fallback happened to say.
          const multi = /40[13]/.test(`${photosErr} ${psEarly?.error || ""}`);
          setStatus(
            `Couldn't resolve that address.<br>` +
            `<span class="muted">Photos: ${esc(photosErr || "not attempted")}</span><br>` +
            `<span class="muted">Meet: ${esc(psEarly?.error || "not attempted")}</span><br>` +
            (multi
              ? `A <b>401/403</b> usually means the tab is signed in as a different Google account than expected. ` +
                `If you're signed into several, open <a href="https://photos.google.com" target="_blank">Photos</a> ` +
                `in the account you want to search from and retry.`
              : `Open <a href="https://photos.google.com" target="_blank">photos.google.com</a>, or reload your ` +
                `<a href="https://meet.google.com" target="_blank">Meet</a> tab if it predates the install, then retry.`),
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
        const ps = psEarly || (await peoplestackViaTab(email));
        if (ps?.ok && (ps.name || ps.photo)) maps.peoplestack = ps;
      } catch {}
    }

    let rev = null;
    const s = maps?.stats || {};
    const hasActivity = Number(s.Reviews || 0) + Number(s.Ratings || 0) + Number(s.Photos || 0) > 0;
    if (hasActivity && !maps?.blocked) {
      setStatus("Fetching reviews & photos…");
      render(r, maps, null);
      try {
        rev = await chrome.runtime.sendMessage({ type: "maps-reviews", gaiaId: r.gaiaId, maxPages: 3 });
        if (!rev?.ok) rev = null;
      } catch { rev = null; }
    }

    setStatus("Done.", "muted");
    render(r, maps, rev);
    saveView("result");

    const key = email || r.gaiaId;
    const entry = buildEntry(key, r, maps, rev);
    const prev = richest((await loadHistory()).filter((e) => e.email === key));
    await pushHistory(entry);
    saveState({ email: key, r, maps, rev, ts: entry.ts });
    if (prev && richness(entry) < richness(prev)) showComparePrompt(prev);
  } catch (e) {
    setStatus(`Error: ${esc(e.message)}<br><span class="muted">For an email lookup, keep a Photos tab open (reload it once if it predated install).</span>`, "err");
  } finally {
    syncGo();
  }
}

function syncGo() {
  const v = emailEl.value.trim();
  const ok = !!v && !!parseTarget(v);
  goEl.disabled = !ok;
  goEl.title = !v
    ? "Enter an identifier to search"
    : ok ? "" : "Not a recognised identifier — expected an email, Gaia ID, or a Drive / Docs / Maps link";
}

const warnEl = document.getElementById("warn");
const NEEDS = [
  { host: "https://photos.google.com/*", url: "https://photos.google.com", label: "Google Photos", gives: "looking up an email address" },
  { host: "https://meet.google.com/*",   url: "https://meet.google.com",   label: "Google Meet",   gives: "resolving display names" },
  { host: "https://drive.google.com/*",  url: "https://drive.google.com",  label: "Google Drive",  gives: "Drive / Docs link pivots" },
];
async function checkPrereqs() {
  try {
    const found = await Promise.all(NEEDS.map((n) => chrome.tabs.query({ url: n.host })));
    const missing = NEEDS.filter((_, i) => !found[i].length);
    if (!missing.length) { warnEl.classList.remove("show"); warnEl.innerHTML = ""; return; }
    const items = missing.map((m) =>
      `<div class="wline"><a href="${m.url}" target="_blank">${m.label}<span class="arrow">↗</span></a>` +
      ` <span class="muted">— needed for ${m.gives}</span></div>`
    ).join("");
    warnEl.innerHTML =
      `⚠ <b>${missing.length} tab${missing.length > 1 ? "s" : ""} not open.</b> ` +
      `<span class="muted">Each one enables a different feature — open the ones you need:</span>${items}`;
    warnEl.classList.add("show");
  } catch {}
}

goEl.addEventListener("click", run);
emailEl.addEventListener("keydown", (e) => e.key === "Enter" && run());
// Typing anything clears the native "enter text first" bubble.
emailEl.addEventListener("input", () => { emailEl.setCustomValidity(""); syncGo(); });
syncGo();
checkPrereqs();
setInterval(checkPrereqs, 3000);

// Show the running version next to the title.
(() => {
  try {
    const el = document.getElementById("ver");
    if (el) el.textContent = "v" + chrome.runtime.getManifest().version;
  } catch {}
})();

function applySeasonalTheme() {
  const now = new Date();
  if (now.getMonth() === 3 && now.getDate() === 1) document.body.classList.add("festive");
}
applySeasonalTheme();
const seq = [38, 38, 40, 40, 37, 39, 37, 39, 66, 65];
let seqPos = 0;
document.addEventListener("keydown", (e) => {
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

(async () => {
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
  if (list.length) {
    const e0 = list[0];
    emailEl.value = e0.email || "";
    syncGo();
    if (view === "history") { openHistory(); return; }
    render(e0.r, e0.maps, e0.rev);
    setStatus(`Showing last result from ${fmtDateTime(new Date(e0.ts).toISOString())}.`, "muted");
  }
})();
