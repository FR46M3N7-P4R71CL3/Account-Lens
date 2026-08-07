/*
 * Content script for profile.google.com — the "My Profile" surface.
 *
 * This is the ONLY part of the extension that WRITES anything, and it can only
 * ever act on the currently signed-in account (the endpoint is scoped to the
 * session; there is no way to target another user).
 *
 * Endpoints are Google's boq `batchexecute` RPCs.
 *
 * batchexecute POSTs require the page's XSRF token (`SNlM0e`) and build label
 * (`cfb2h`). Content scripts run in an isolated world and cannot read the page's
 * JS globals, but those values are embedded as text in the served HTML, so they
 * are recovered by matching against the document markup.
 *
 * IIFE-wrapped so the popup can re-inject on demand.
 */
(() => {
  const EP = "https://profile.google.com/_/KnowledgeUgcContributionsCreatorChannel/data/batchexecute";
  const SOURCE_PATH = "/ghwfd52n";
  const VISIBILITY_KEY = 1; // settings key observed for the profile-visibility switch

  let reqid = Math.floor(Math.random() * 90000) + 10000;

  function pageValue(name) {
    const m = document.documentElement.innerHTML.match(new RegExp('"' + name + '":"([^"]+)"'));
    return m ? m[1] : null;
  }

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

  async function rpc(rpcid, payload) {
    const at = pageValue("SNlM0e");
    if (!at) throw new Error("Security token not found — reload profile.google.com and wait for it to finish loading.");
    const bl = pageValue("cfb2h");

    const q = new URLSearchParams({
      rpcids: rpcid, "source-path": SOURCE_PATH, hl: "en",
      _reqid: String((reqid += 100000)), rt: "c",
    });
    if (bl) q.set("bl", bl);

    const body = new URLSearchParams({
      "f.req": JSON.stringify([[[rpcid, JSON.stringify(payload), null, "generic"]]]),
      at,
    });

    const r = await fetch(`${EP}?${q}`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: body.toString(),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status} from Google`);
    const out = extract(await r.text(), rpcid);
    if (out === undefined) throw new Error(`Google returned no data for ${rpcid}`);
    return out;
  }

  const buildTag = () => [[8, 3, pageValue("cfb2h") || "", 169]];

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
    return shape(await rawProfile(), statePath);
  }

  async function setVisibility(value, statePath) {
    const before = await rawProfile();
    const ack = await rpc("O9pmcd", [SOURCE_PATH.slice(1), [null, value]]);
    const after = await rawProfile();
    const changes = diffPaths(before, after)
      .filter((c) => !/googleusercontent|^\.?\[1\]$/.test(String(c.from) + String(c.to) + c.path));
    const boolish = (x) => x === true || x === false || x === 0 || x === 1;
    const candidates = changes.filter((c) => boolish(c.from) && boolish(c.to));
    return {
      requested: value,
      ack: JSON.stringify(ack),
      changes,
      candidates,
      statePath: candidates.length === 1 ? candidates[0].path : statePath || null,
      profile: shape(after, candidates.length === 1 ? candidates[0].path : statePath),
    };
  }

  async function setContribName(ownerToken, name) {
    if (!ownerToken) throw new Error("Missing owner token — reload the profile page.");
    const d = await rpc("gfAVec", [buildTag(), [ownerToken], null, [name]]);
    return { name: d?.[1]?.[0] ?? name, photo: (d?.[1]?.[1] || "").split("=")[0] || null };
  }

  chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    let job;
    if (msg?.type === "profile-get-v2") job = getProfile(msg.statePath);
    else if (msg?.type === "profile-set-visibility-v2") job = setVisibility(msg.value, msg.statePath);
    else if (msg?.type === "profile-set-name-v2") job = setContribName(msg.ownerToken, msg.name);
    else return;
    job.then((r) => sendResponse({ ok: true, ...r }))
       .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  });
})();
