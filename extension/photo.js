/*
 * Size / option picker for the profile photo, opened from the popup's avatar
 * overlay. Google's image CDN takes its options after an "=", joined by "-",
 * e.g.  <base>=w800-h600-c-rj
 * The base URL (everything before the "=") arrives as ?u=.
 */
const params = new URLSearchParams(location.search);
const base = params.get("u") || "";
const nameHint = (params.get("n") || "photo").replace(/[^\w.-]+/g, "_");

const $ = (id) => document.getElementById(id);
const prev = $("prev"), meta = $("meta"), urlBox = $("url"), quick = $("quick"), warn = $("warn");

let original = null; // { w, h } once probed

// ---- build the option string from the form ----
function buildOpts() {
  const o = [];
  const w = parseInt($("w").value, 10);
  const h = parseInt($("h").value, 10);
  const s = parseInt($("s").value, 10);
  const br = parseInt($("br").value, 10);

  if (s > 0) o.push("s" + s);
  else {
    if (w > 0) o.push("w" + w);
    if (h > 0) o.push("h" + h);
  }
  if ($("c").checked) o.push("c");
  if ($("p").checked) o.push("p");
  if ($("cc").checked) o.push("cc");
  if (br > 0) o.push("br" + br);
  if ($("fh").checked) o.push("fh");
  if ($("fv").checked) o.push("fv");
  if ($("rot").value) o.push($("rot").value);
  if ($("fmt").value) o.push($("fmt").value);
  if ($("no").checked) o.push("no");
  if ($("d").checked) o.push("d");

  // Nothing chosen at all -> the untouched original.
  if (!o.length) o.push("s0");
  return o.join("-");
}
function currentUrl() { return base + "=" + buildOpts(); }

function checkUpscale() {
  if (!original) { warn.classList.remove("show"); return; }
  const want = Math.max(
    parseInt($("s").value, 10) || 0,
    parseInt($("w").value, 10) || 0,
    parseInt($("h").value, 10) || 0
  );
  const max = Math.max(original.w, original.h);
  if (want > max && !$("over").checked) {
    warn.textContent = `⚠ ${want}px exceeds the original (${max}px). Google will upscale — tick “Allow upscale” to acknowledge.`;
    warn.classList.add("show");
  } else warn.classList.remove("show");
}

function refresh() {
  urlBox.textContent = currentUrl();
  checkUpscale();
}

// ---- quick size buttons ----
function buildQuick(maxSide) {
  quick.innerHTML = "";
  const add = (label, apply) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.addEventListener("click", () => { apply(); refresh(); preview(); });
    quick.appendChild(b);
  };
  add("Original", () => { $("s").value = ""; $("w").value = ""; $("h").value = ""; });
  [2048, 1024, 512, 256, 128].forEach((n) => {
    if (maxSide && n > maxSide && !$("over").checked) return; // hide upscales by default
    add(n + "px", () => { $("s").value = n; $("w").value = ""; $("h").value = ""; });
  });
}

function preview() { prev.src = currentUrl(); }

// ---- probe the true original dimensions ----
const probe = new Image();
probe.onload = () => {
  original = { w: probe.naturalWidth, h: probe.naturalHeight };
  meta.textContent = `Original: ${original.w} × ${original.h} px`;
  buildQuick(Math.max(original.w, original.h));
  refresh();
};
probe.onerror = () => {
  meta.textContent = "Could not read the original size — all options still available.";
  buildQuick(null);
  refresh();
};
probe.src = base + "=s0";
prev.src = base + "=s256";

// ---- wiring ----
["w", "h", "s", "br", "c", "p", "cc", "fh", "fv", "d", "no", "fmt", "rot", "over"].forEach((id) => {
  const el = $(id);
  el.addEventListener("change", () => {
    if (id === "over") buildQuick(original ? Math.max(original.w, original.h) : null);
    refresh();
  });
  el.addEventListener("input", refresh);
});

$("preview").addEventListener("click", preview);
$("open").addEventListener("click", () => window.open(currentUrl(), "_blank"));
$("copy").addEventListener("click", async () => {
  await navigator.clipboard.writeText(currentUrl());
  const b = $("copy"); const t = b.textContent;
  b.textContent = "Copied ✓";
  setTimeout(() => { b.textContent = t; }, 900);
});
$("dl").addEventListener("click", () => {
  const ext = { rp: "png", rw: "webp", rj: "jpg" }[$("fmt").value] || "jpg";
  chrome.downloads.download({
    url: currentUrl(),
    filename: `gmaps-avatar-${nameHint}-${buildOpts()}.${ext}`,
  });
});
