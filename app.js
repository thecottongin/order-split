{
"use strict";
const VERSION = "1.13.0";
const STORES = ["C", "NH", "LH", "D", "SV"];
const NAMES = { C: "Corolla", NH: "Nags Head", LH: "Lighthouse", D: "Duck", SV: "Sanctuary" };
const SHIP_TO = [
  ["M", "Main", "6957 Caratoke Highway, Jarvisburg, NC 27947"],
  ["C", "Corolla", "789 Sunset Blvd, Corolla, NC 27927"],
  ["NH", "Nags Head", "5151 S. Croatan Hwy, Nags Head, NC 27959"],
  ["LH", "Lighthouse", "1101 Corolla Village Dr., Corolla, NC 27927"],
  ["D", "Duck", "1185 Duck Road, Duck, NC 27949"],
  ["SV", "Sanctuary Vineyards", "7005 Caratoke Hwy, Jarvisburg, NC 27947"],
];
const BILL_TO = ["The Cotton Gin", "P O Box 24", "Jarvisburg, NC 27947", "Phone 252-491-2387  ·  Fax 252-491-8668"];
const SPECIAL = "*PLEASE ACKNOWLEDGE RECEIPT OF ORDER    *CALL FOR AUTHORIZATION BEFORE SHIPPING BACKORDERS";
const PAGE = 150;
const VFIELDS = ["address", "city", "phone", "fax", "email", "rep"];
const PACKS = [2, 3, 4, 5, 6, 8, 10, 12, 18, 20, 24, 30, 36, 48, 60, 72, 96, 144];

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = n => "$" + (Math.round((n || 0) * 100) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const pad = n => String(n).padStart(2, "0");
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const fmtDate = iso => { if (!ISO.test(iso || "")) return ""; const [y, m, d] = iso.split("-"); return `${+m}/${+d}/${y.slice(2)}`; };
const fmtFull = iso => { if (!ISO.test(iso || "")) return ""; const [y, m, d] = iso.split("-"); return `${+m}/${+d}/${y}`; };
// text that the PDF's built-in font can draw: Latin letters and common punctuation; emoji and other scripts are dropped
const pdfSafe = s => String(s ?? "").replace(/[^\x20-\x7E\xA0-\xFF\u20AC\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u017D\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u017E\u0178]/gu, " ").replace(/\s+/g, " ").trim();
const clock = t => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
// Safari on a Mac (a tab or a Dock app). MacBooks use Chrome for this app, so Safari there is usually a wrong turn.
const isMacSafari = !isIOS && /Macintosh/.test(navigator.userAgent) && /Safari\//.test(navigator.userAgent) && !/Chrome|Chromium|Edg\/|OPR\/|CriOS|FxiOS|Firefox/.test(navigator.userAgent);

/* ---------- on-device storage (IndexedDB) ---------- */
const store = (() => {
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    try {
      const r = indexedDB.open("order-split", 1);
      r.onupgradeneeded = () => { r.result.createObjectStore("drafts", { keyPath: "key" }); r.result.createObjectStore("kv"); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  }));
  const run = async (name, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(name, mode); const req = fn(t.objectStore(name));
      t.oncomplete = () => res(req ? req.result : undefined); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  };
  return {
    put: d => run("drafts", "readwrite", s => s.put(d)), get: k => run("drafts", "readonly", s => s.get(k)),
    all: () => run("drafts", "readonly", s => s.getAll()), del: k => run("drafts", "readwrite", s => s.delete(k)),
    kvGet: k => run("kv", "readonly", s => s.get(k)), kvSet: (k, v) => run("kv", "readwrite", s => s.put(v, k)),
  };
})();

let S = null;                       // the open split
let settings = { vendorNames: {}, shipTo: "", detailsOpen: true, vendors: {}, suggest: false, lastBackup: 0, sg: null };
const view = { q: "", sort: "report", hideInactive: true, onlyOrdered: false, list: [], shown: 0 };
let order = new Map();              // line key -> report position
let byKey = new Map();              // line key -> line
const tcache = new WeakMap();
let logoData = null;

const allLines = () => S.lines.concat(S.extra);
const lineQty = key => { const q = S.qty[key]; return q ? STORES.reduce((a, c) => a + (q[c] || 0), 0) : 0; };
const lineCost = l => (S.cost[l.key] ?? l.cost) || 0;
const lineRetail = l => (l.extra ? l.retail : (S.retail[l.key] ?? l.retail)) || null;      // the buyer's new retail, else the report's
const retailChanges = () => S.lines.filter(l => S.retail[l.key] !== undefined);
// Report flags shown under the description. Negative on-hand is left out: the red number in the grid already says it.
const flagText = l => String(l.notes || "").split(". ").filter(t => t && !/^Negative on-hand/.test(t)).join(". ");
const tot = l => {
  if (tcache.has(l)) return tcache.get(l);
  const t = { oh: 0, ytd: 0, ly: 0 };
  for (const c of STORES) { const s = l.stores && l.stores[c]; if (s) { t.oh += s.oh; t.ytd += s.ytd; t.ly += s.ly; } }
  tcache.set(l, t); return t;
};
const packOf = l => { const o = S.pack[l.key]; return o === undefined ? (S.rules.pack || 0) : o; };
// Suggested quantity for one store: a full year's sales (the better of this year and last, so it still works in
// January when this year's count has reset) less what is on hand and on order.
// Each store's suggestion = a share (pct) of a sales figure (basis), less stock on hand and on order when "stock" is on.
// With "round" set and a case pack on the line, the line total is then moved to a full case and shared between the stores.
const SG_DEFAULT = { basis: "max", pct: 100, stock: true, round: "none" };
const SG_BASIS = { max: "the higher of this year's and last year's sales", ytd: "this year's sales so far", ly: "last year's sales", avg: "the average of this year's and last year's sales" };
const SG_SHORT = { max: "best year", ytd: "this year", ly: "last year", avg: "2-year average" };
function cleanSg(v) {
  const o = Object.assign({}, SG_DEFAULT), p = Math.round(Number(v && v.pct));
  if (v && SG_BASIS[v.basis]) o.basis = v.basis;
  if (p >= 1 && p <= 500) o.pct = p;
  if (v && typeof v.stock === "boolean") o.stock = v.stock;
  if (v && (v.round === "near" || v.round === "up")) o.round = v.round;
  return o;
}
const sgNow = () => settings.sg || (settings.sg = cleanSg(null));
function suggRaw(l, c) {
  const st = l.stores && l.stores[c]; if (!st) return 0;
  const g = sgNow(), y = st.ytd || 0, ly = st.ly || 0;
  const base = g.basis === "ytd" ? y : g.basis === "ly" ? ly : g.basis === "avg" ? (y + ly) / 2 : Math.max(y, ly);
  return Math.max(0, Math.round(base * g.pct / 100) - (g.stock ? Math.max(st.oh, 0) + (st.oo || 0) : 0));
}
function suggLine(l) {
  const out = {}; let T = 0;
  for (const c of STORES) { out[c] = suggRaw(l, c); T += out[c]; }
  const p = packOf(l), mode = sgNow().round;
  if (mode === "none" || p < 2 || !T) return out;
  const target = mode === "up" ? Math.ceil(T / p) * p : Math.round(T / p) * p;
  if (target === T) return out;
  if (!target) { for (const c of STORES) out[c] = 0; return out; }               // under half a case: suggest nothing
  // share the full-case total between the stores in proportion to what each needs; odd units go to the largest shares
  const parts = STORES.filter(c => out[c] > 0).map(c => { const x = out[c] * target / T; return { c, n: Math.floor(x), f: x - Math.floor(x), need: out[c] }; });
  let left = target - parts.reduce((a, x) => a + x.n, 0);
  parts.sort((a, b) => b.f - a.f || b.need - a.need);
  for (let i = 0; left > 0; i = (i + 1) % parts.length, left--) parts[i].n++;
  for (const x of parts) out[x.c] = x.n;
  return out;
}
const sugg = (l, c) => suggLine(l)[c] || 0;
// Case pack + suggestions on: once all but one of C, NH, LH and D hold a number (a typed 0 counts), the last empty box
// shows what completes the case, e.g. "2 or 8" for a pack of 6 when the others add up to 10. Sanctuary rarely gets
// stock, so it is taken as none unless a number is typed there.
const PACK_STORES = ["C", "NH", "LH", "D"];
function packHint(l) {
  const p = packOf(l), q = S.qty[l.key];
  if (!settings.suggest || p < 2 || !q) return null;
  const open = PACK_STORES.filter(c => q[c] === undefined);
  if (open.length !== 1) return null;
  const sum = lineQty(l.key), need = sum ? (p - sum % p) % p : p;
  return { store: open[0], text: `${need} or ${need + p}`, pack: p };
}
const hintFor = (l, c, ph) => (ph && ph.store === c ? ph.text : settings.suggest ? String(sugg(l, c) || "") : "");
function setHints(tb, l) {
  const ph = packHint(l);
  tb.querySelectorAll("input.q").forEach(i => { const on = !!ph && ph.store === i.dataset.s;
    i.placeholder = hintFor(l, i.dataset.s, ph); i.classList.toggle("ph2", on); i.title = on ? `Either number fills the case pack of ${ph.pack}` : ""; });
}
const profile = vno => settings.vendors[vno] || (settings.vendors[vno] = { packs: {} });
const reportYear = () => +((S.printed || "").split(" ")[0].split("/")[2] || new Date().getFullYear());

/* A split read from storage or from a draft file is rebuilt from known fields with known types,
   so nothing in a file someone sends can reach the page as markup or script. */
const str = (v, max = 300) => (v === null || v === undefined) ? "" : String(v).slice(0, max);
const numOrNull = v => { const n = typeof v === "number" ? v : parseFloat(v); return Number.isFinite(n) ? n : null; };
const int0 = v => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : 0; };
const isoOrNull = v => (typeof v === "string" && ISO.test(v)) ? v : null;
const cleanVendor = v => { const o = {}; for (const k of VFIELDS) o[k] = str(v && v[k], 160); return o; };
const cleanPackN = v => { const n = Math.floor(Number(v)); return n >= 0 && n <= 9999 ? n : 0; };
const cleanRules = r => ({ pack: cleanPackN(r && r.pack), min: Math.max(0, numOrNull(r && r.min) || 0) });
function cleanProfile(p) {
  const o = Object.assign(cleanVendor(p), cleanRules(p)); o.packs = {};
  if (p && p.packs && typeof p.packs === "object") for (const [k, v] of Object.entries(p.packs).slice(0, 20000)) if (/^[A-Za-z0-9.\-]{1,40}$/.test(k)) o.packs[k] = cleanPackN(v);
  return o;
}
// A buying show's name is a folder name inside the order files folder: no path or wildcard characters, no leading dot.
const showName = v => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f\/\\:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().replace(/^[. ]+/, "").slice(0, 60).trim();
const okKey = k => typeof k === "string" && /^[A-Za-z0-9#.\-]{1,80}$/.test(k);
function cleanLine(l, extra) {
  if (!l || typeof l !== "object" || !okKey(l.key)) return null;
  const stores = {};
  if (!extra) for (const c of STORES) {
    const st = l.stores && l.stores[c];
    stores[c] = st && typeof st === "object" ? { oh: int0(st.oh), ytd: int0(st.ytd), ly: int0(st.ly), last: isoOrNull(st.last), oo: int0(st.oo) } : null;
  }
  const out = { key: l.key, item: str(l.item, 40), vendor: str(l.vendor, 80), desc: str(l.desc, 200), line: int0(l.line) || 1, nLines: int0(l.nLines) || 1,
    retail: numOrNull(l.retail), cost: numOrNull(l.cost), lastSold: isoOrNull(l.lastSold), firstSale: isoOrNull(l.firstSale),
    activity: extra ? "New item" : (l.activity === "No activity" ? "No activity" : "Active"), stores, notes: extra ? "" : str(l.notes, 600) };
  if (extra) out.extra = true;
  return out;
}
function cleanDraft(d) {
  if (!d || typeof d !== "object" || !Array.isArray(d.lines)) return null;
  const lines = d.lines.map(l => cleanLine(l, false)).filter(Boolean);
  const extra = (Array.isArray(d.extra) ? d.extra : []).map(l => cleanLine(l, true)).filter(Boolean);
  const keys = new Set(lines.concat(extra).map(l => l.key));
  const each = o => (o && typeof o === "object") ? Object.entries(o).filter(([k]) => keys.has(k)) : [];
  const qty = {}, cost = {}, notes = {}, retail = {};
  for (const [k, v] of each(d.qty)) {
    if (!v || typeof v !== "object") continue;
    const q = {}; for (const c of STORES) { if (typeof v[c] !== "number" && typeof v[c] !== "string") continue; const n = Math.floor(Number(v[c])); if (v[c] !== "" && n >= 0 && n < 1e6) q[c] = n; }
    if (Object.keys(q).length) qty[k] = q;
  }
  for (const [k, v] of each(d.cost)) { const n = numOrNull(v); if (n !== null && n >= 0) cost[k] = n; }
  for (const [k, v] of each(d.retail)) { const n = numOrNull(v); if (n !== null && n > 0 && n < 1e6) retail[k] = n; }
  for (const [k, v] of each(d.notes)) { if (typeof v === "string" && v.trim()) notes[k] = v.slice(0, 500); }
  const pack = {}; for (const [k, v] of each(d.pack)) pack[k] = cleanPackN(v);
  const h = (d.header && typeof d.header === "object") ? d.header : {};
  const newVendor = d.newVendor === true;       // an order for a vendor that is not in Counterpoint yet: no report lines, vendor number NEW, its own id in "printed"
  const vendorNo = newVendor ? "NEW" : str(d.vendorNo, 40), printed = str(d.printed, 40);
  return { key: `${vendorNo}|${printed}`, vendorNo, printed, newVendor, fileName: str(d.fileName, 200), vendorName: str(d.vendorName, 120) || (newVendor ? "New vendor" : `Vendor ${vendorNo}`),
    lines, extra, qty, cost, retail, notes, pack, vendor: cleanVendor(d.vendor), rules: cleanRules(d.rules),
    header: { po: str(h.po, 60), by: str(h.by, 60), orderDate: isoOrNull(h.orderDate) || "", shipDate: isoOrNull(h.shipDate) || "", cancelDate: isoOrNull(h.cancelDate) || "",
      shipTo: SHIP_TO.some(x => x[0] === h.shipTo) ? h.shipTo : "", note: str(h.note, 500),
      show: h.show == null || (h.showSet !== true && !showName(h.show)) ? null : showName(h.show), showSet: h.showSet === true },   // show: the folder this split was last exported to; null = not exported yet
    warnings: (Array.isArray(d.warnings) ? d.warnings : []).slice(0, 4).map(w => str(w, 400)),
    createdAt: Number(d.createdAt) || Date.now(), savedAt: Math.min(Number(d.savedAt) || 0, Date.now()) || null };
}

const draftTotals = d => {
  let units = 0, dollars = 0; const m = new Map(d.lines.concat(d.extra).map(l => [l.key, l]));
  for (const [k, q] of Object.entries(d.qty)) { const l = m.get(k); let lq = 0; for (const c of STORES) lq += q[c] || 0; units += lq; dollars += lq * ((d.cost[k] ?? (l && l.cost)) || 0); }
  return { units, dollars };
};

function toast(msg, ms = 3800, act) {             // act: an optional { label, run } button shown beside the message
  const t = $("toast"); t.textContent = msg;
  if (act) { const b = document.createElement("button"); b.type = "button"; b.textContent = act.label; b.addEventListener("click", () => { t.hidden = true; act.run(); }); t.appendChild(b); }
  t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, ms);
}
async function saveSettings() { try { await store.kvSet("settings", settings); } catch (e) { /* storage unavailable */ } }

/* ---------- home ---------- */
async function listDrafts() {
  let ds = [];
  try { ds = await store.all(); } catch (e) { $("draftList").innerHTML = `<div class="empty">This browser isn't letting the app save on the device. Use Save draft file to keep your work.</div>`; return; }
  ds.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  backupStrip(ds);
  if (!ds.length) { $("draftList").innerHTML = `<div class="empty">No saved splits yet.</div>`; return; }
  $("draftList").innerHTML = `<table class="drafts"><thead><tr><th>Vendor</th><th>Report</th><th>PO#</th><th class="n">Units</th><th class="n">Cost</th><th>Saved</th><th></th></tr></thead><tbody>${
    ds.map(d => `<tr><td><strong>${esc(d.vendorName)}</strong> <span style="color:var(--muted)">#${esc(d.vendorNo)}</span></td>
      <td class="when">${d.newVendor === true ? "New vendor" : esc((d.printed || "").split(" ")[0])}</td><td class="po">${esc(d.header && d.header.po)}</td>
      <td class="n">${Number(d.units) || 0}</td><td class="n">${money(d.dollars)}</td><td class="when">${d.savedAt ? esc(clock(d.savedAt)) : ""}</td>
      <td class="act"><button class="btn" data-open="${esc(d.key)}">Open</button><button class="linkbtn" data-del="${esc(d.key)}">Delete</button></td></tr>`).join("")
  }</tbody></table>`;
}
$("draftList").addEventListener("click", async e => {
  const o = e.target.closest("[data-open]"), d = e.target.closest("[data-del]");
  if (o) { const draft = cleanDraft(await store.get(o.dataset.open)); if (draft) { S = draft; openSheet(); } else toast("That saved split couldn't be opened."); }
  if (d) {
    const draft = await store.get(d.dataset.del);
    if (draft && confirm(`Delete the ${draft.vendorName} split (${Number(draft.units) || 0} units)? This can't be undone.`)) { await store.del(d.dataset.del); listDrafts(); }
  }
});

function guessName(fileName, vno) {
  const toks = fileName.replace(/\.pdf$/i, "").split(/[-_\s]+/).filter(t => t && t !== vno && !/^[0-9a-f]{6,}$/i.test(t) && !/^\d+$/.test(t));
  const name = toks.join(" ").toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());
  return name || `Vendor ${vno}`;
}

function progress(p, n) {
  $("progWrap").hidden = false; $("progBar").style.width = `${Math.round(100 * p / n)}%`;
  $("progText").textContent = n ? `Reading page ${p} of ${n}…` : "Opening…";
}

async function openPdf(file) {
  if (!file) return;
  if (!window.pdfjsLib) { toast("The PDF reader didn't load. Reload the app while online once."); return; }
  progress(0, 0);
  let rep;
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    rep = await SplitParser.parseReport(pdfjsLib, data, progress);
  } catch (e) { $("progWrap").hidden = true; toast("Couldn't read that PDF. " + (e && e.message ? e.message : "")); return; }
  $("progWrap").hidden = true;
  if (!rep.rows.length || !rep.vendorNo) { toast("No inventory lines found. Is this a Restocking List report?"); return; }
  const lines = SplitParser.buildLines(rep.rows);
  const warnings = [];
  const unk = Object.entries(rep.unknownLocs || {});
  if (unk.length) warnings.push(`This report has ${unk.reduce((a, [, n]) => a + n, 0)} line(s) for location code ${unk.map(([c]) => c).join(", ")}, which this app doesn't know. That location's stock and sales are not shown.`);
  if (rep.unreadable && rep.unreadable.length) warnings.push(`Some numbers couldn't be read for item ${rep.unreadable.slice(0, 8).join(", ")}${rep.unreadable.length > 8 ? " and others" : ""}. Check those against the report.`);
  const key = `${rep.vendorNo}|${rep.printed}`;
  let existing = null; try { existing = cleanDraft(await store.get(key)); } catch (e) { /* none */ }
  if (existing) {
    S = existing; S.lines = lines; S.fileName = file.name; S.warnings = warnings;
    toast(`Picked up your saved split from ${clock(existing.savedAt)}.`);
  } else {
    S = {
      key, vendorNo: rep.vendorNo, printed: rep.printed, fileName: file.name, lines, extra: [], qty: {}, cost: {}, retail: {}, notes: {}, pack: {}, warnings,
      vendor: cleanVendor(settings.vendors[rep.vendorNo]), rules: cleanRules(settings.vendors[rep.vendorNo]),
      vendorName: settings.vendorNames[rep.vendorNo] || guessName(file.name, rep.vendorNo),
      header: { po: "", by: "", orderDate: today(), shipDate: "", cancelDate: "", shipTo: settings.shipTo || "", note: "", show: null, showSet: false },
      createdAt: Date.now(), savedAt: null,
    };
    const known = (settings.vendors[rep.vendorNo] || {}).packs || {};
    for (const l of lines) if (known[l.item] !== undefined) S.pack[l.key] = cleanPackN(known[l.item]);
  }
  openSheet(); save();
}

/* An order for a vendor that is not in Counterpoint yet. There is no report to open, so it starts with blank lines for
   new items. The vendor number stays NEW until Counterpoint assigns one. Vendor details are kept with the order only:
   nothing is remembered under "NEW", which every new vendor would otherwise share. */
const NEW_LINES = 10;
const blankItem = tag => ({ key: `x${Date.now()}${tag}`, extra: true, item: "NEW", vendor: "", desc: "", retail: null, cost: null, stores: {}, nLines: 1, line: 1, notes: "", activity: "New item", firstSale: null });
function startNewVendor(name) {
  const id = "new-" + Date.now().toString(36) + Array.from(crypto.getRandomValues(new Uint8Array(3)), b => (b % 36).toString(36)).join("");
  S = {
    key: `NEW|${id}`, vendorNo: "NEW", printed: id, newVendor: true, fileName: "", lines: [], extra: Array.from({ length: NEW_LINES }, (_, i) => blankItem("n" + i)),
    qty: {}, cost: {}, retail: {}, notes: {}, pack: {}, warnings: [], vendor: cleanVendor(null), rules: cleanRules(null), vendorName: name,
    header: { po: "", by: "", orderDate: today(), shipDate: "", cancelDate: "", shipTo: settings.shipTo || "", note: "", show: null, showSet: false },
    createdAt: Date.now(), savedAt: null,
  };
  openSheet(); save();
  const first = $("tbl").querySelector('tbody.item input[data-f="desc"]'); if (first) first.focus();
}
const nvd = $("nvDlg");
const closeNv = () => { if (nvd.close) nvd.close(); else nvd.removeAttribute("open"); };
$("newVendor").addEventListener("click", () => { $("nv_name").value = ""; if (nvd.showModal) nvd.showModal(); else nvd.setAttribute("open", ""); $("nv_name").focus(); });
$("nvCancel").addEventListener("click", closeNv);
$("nv_name").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); $("nvStart").click(); } });
$("nvStart").addEventListener("click", async () => {
  const name = $("nv_name").value.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!name) { $("nv_name").focus(); return; }
  let same = null;
  try { same = (await store.all()).filter(d => d.newVendor === true && String(d.vendorName || "").trim().toLowerCase() === name.toLowerCase()).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))[0]; } catch (e) { /* nothing saved */ }
  if (same && confirm(`This device already has a new-vendor order for ${str(same.vendorName, 120)} (${Number(same.units) || 0} units, saved ${clock(same.savedAt)}). Open that one? Cancel starts a separate order.`)) {
    const d = cleanDraft(same); if (d) { closeNv(); S = d; openSheet(); return; }
  }
  closeNv(); startNewVendor(name);
});

$("pdfInput").addEventListener("change", e => { openPdf(e.target.files[0]); e.target.value = ""; });
const drop = $("drop");
document.addEventListener("dragover", e => { if (!$("home").hidden) { e.preventDefault(); drop.classList.add("over"); } });
document.addEventListener("dragleave", e => { if (e.target === document.documentElement || !e.relatedTarget) drop.classList.remove("over"); });
document.addEventListener("drop", e => {
  if ($("home").hidden) return; e.preventDefault(); drop.classList.remove("over");
  const f = [...(e.dataTransfer.files || [])].find(f => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
  if (f) openPdf(f); else toast("Drop a PDF report here.");
});

$("draftInput").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  let d = null, raw = null;
  try { if (f.size < 200e6) raw = JSON.parse(await f.text()); } catch (err) { /* not JSON */ }
  if (raw && raw.app === "order-split" && raw.kind === "backup") { restoreBackup(raw); return; }
  if (raw && raw.app === "order-split") d = cleanDraft(raw);
  if (!d || !d.vendorNo) { toast("That file isn't an Order Split draft or backup."); return; }
  if (!d.newVendor && !settings.vendors[d.vendorNo]) { settings.vendors[d.vendorNo] = Object.assign(cleanVendor(d.vendor), cleanRules(d.rules), { packs: {} }); saveSettings(); }
  let mine = null; try { mine = await store.get(d.key); } catch (err) { /* nothing saved */ }
  if (mine && !confirm(`This device already has a ${str(mine.vendorName, 120)} split for this report (${Number(mine.units) || 0} units, saved ${clock(mine.savedAt)}). Opening the file replaces it. Continue?`)) return;
  S = d; openSheet(); save(); toast(`Opened ${d.vendorName} split.`);
});

/* ---------- backup: every split and vendor setting on this device, in one file ---------- */
const backupData = ds => JSON.stringify({ app: "order-split", kind: "backup", fileVersion: 1, savedAt: Date.now(),
  settings: { vendors: settings.vendors, vendorNames: settings.vendorNames }, drafts: ds });
async function backupAll() {
  if (S) await save();
  let ds = []; try { ds = await store.all(); } catch (e) { toast("This device's saved splits couldn't be read."); return; }
  if (!ds.length) { toast("There are no saved splits to back up yet."); return; }
  const now = new Date(), stamp = `${today()} ${pad(now.getHours())}${pad(now.getMinutes())}`;
  const sent = await deliver(new Blob([backupData(ds)], { type: "application/json" }), `Order Split backup ${stamp}.json`, "application/json");
  if (sent) { settings.lastBackup = Date.now(); await saveSettings(); if (!$("home").hidden) listDrafts(); }
}

/* Automatic backup: where the browser can write to a folder the person picks (Chrome and Edge on a Mac or PC; not Safari,
   not any iPad browser), the app rewrites one backup file per day in that folder after every save, with no clicks.
   Whenever it cannot write, the start screen and the sheet's saved line say so. */
const canAuto = typeof window.showDirectoryPicker === "function";
const KEEP_DAILY = 14;                 // automatic backup: one file per day, this device's newest 14 are kept
let bkDir = null, bkState = "off", autoT = null, autoBusy = false, autoAgain = false, autoWait = 2000;   // off | on | paused (needs the person's OK) | broken (folder gone)
const deviceId = () => settings.deviceId || (settings.deviceId = Array.from(crypto.getRandomValues(new Uint8Array(4)), b => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join(""));
function autoSoon() { if (bkState !== "on") return; clearTimeout(autoT); autoT = setTimeout(autoBackup, autoWait); }
async function autoBackup(force) {
  clearTimeout(autoT);
  if (bkState !== "on" || !bkDir) return false;
  if (autoBusy) { autoAgain = true; return false; }
  autoBusy = true; let ok = false; const t0 = Date.now();
  try {
    const ds = await store.all();
    if (ds.length && (force === true || ds.some(d => (d.savedAt || 0) > (settings.lastAuto || 0)))) {    // never write an empty backup over a good one
      const name = `Order Split backup ${today()} ${deviceId()}.json`;
      const fh = await bkDir.getFileHandle(name, { create: true }), w = await fh.createWritable();
      await w.write(backupData(ds)); await w.close();
      settings.lastAuto = Math.max(Date.now(), ...ds.map(d => Number(d.savedAt) || 0)); settings.lastAutoAt = Date.now();
      settings.lastBackup = settings.lastAuto; await saveSettings(); ok = true;
      // one file a day; keep this device's newest 14
      const mine = new RegExp(`^Order Split backup \\d{4}-\\d{2}-\\d{2} ${deviceId()}\\.json$`), names = [];
      for await (const n of bkDir.keys()) if (mine.test(n)) names.push(n);
      for (const n of names.sort().reverse().slice(KEEP_DAILY)) { try { await bkDir.removeEntry(n); } catch (e) { /* leave it */ } }
    }
  } catch (e) { bkState = e && (e.name === "NotAllowedError" || e.name === "SecurityError") ? "paused" : "broken"; }
  autoBusy = false; backupStatus();
  autoWait = Math.min(60000, Math.max(2000, (Date.now() - t0) * 10));     // a large backup is rewritten less often while typing
  if (autoAgain) { autoAgain = false; autoSoon(); }
  return ok;
}
function backupStatus() {
  if (!$("home").hidden) listDrafts();
  else if (S && bkState !== "off") $("saved").textContent = bkState === "on"
    ? `Saved on this device · backed up ${clock(settings.lastAutoAt || Date.now())}`
    : "Saved on this device · automatic backup needs attention (see the start screen)";
}
async function autoInit() {
  if (!canAuto) return;
  try { bkDir = await store.kvGet("backupDir"); } catch (e) { bkDir = null; }
  if (!bkDir || typeof bkDir.getFileHandle !== "function") { bkDir = null; bkState = "off"; return; }
  let p = "granted"; try { if (bkDir.queryPermission) p = await bkDir.queryPermission({ mode: "readwrite" }); } catch (e) { p = "prompt"; }
  bkState = p === "granted" ? "on" : "paused";
  if (bkState === "on") await autoBackup();           // catches up on anything saved just before the app was last closed
}
async function autoChoose() {
  let h; try { h = await window.showDirectoryPicker({ id: "order-split-backup", mode: "readwrite", startIn: "documents" }); }
  catch (e) { if (e && e.name !== "AbortError") toast("That folder can't be used. Pick a folder inside Documents or iCloud Drive."); return; }
  try { await store.kvSet("backupDir", h); } catch (e) { toast("This browser couldn't remember the folder, so automatic backup stays off."); return; }
  bkDir = h; bkState = "on"; settings.lastAuto = 0;
  const ok = await autoBackup(true);
  if (bkState === "on") toast(ok ? `Automatic backup is on. Backups go to the folder “${h.name}”.` : "Automatic backup is on. The first backup is written when a split is saved.", 7000);
  else toast("The app couldn't write to that folder. Choose a different one.", 7000);
  listDrafts();
}
async function autoResume() {
  let p = "denied"; try { p = await bkDir.requestPermission({ mode: "readwrite" }); } catch (e) { /* stays paused */ }
  if (p === "granted") { bkState = "on"; await autoBackup(true); } else toast("Writing to that folder wasn't allowed. Choose the folder again.", 7000);
  listDrafts();
}
async function autoOff() {
  if (!confirm("Turn off automatic backup on this device? Backup files already written stay in the folder.")) return;
  bkDir = null; bkState = "off"; clearTimeout(autoT); try { await store.kvSet("backupDir", null); } catch (e) { /* already gone */ }
  listDrafts();
}
// The backup box on the start screen sits apart from the list of splits. It is one quiet line while all is well and
// opens by itself whenever something needs a click (not turned on yet, paused, folder gone, or changes not backed up).
let bkPinned = false, bkNeed = false;
function backupStrip(ds) {
  const last = settings.lastBackup || 0, changed = ds.filter(d => (d.savedAt || 0) > last).length, folder = bkDir ? `“${bkDir.name}”` : "";
  const many = (n, a, b) => `${n} split${n === 1 ? a : b}`;
  let due = false, good = false, text, info;
  if (bkState === "on") {
    const behind = ds.some(d => (d.savedAt || 0) > (settings.lastAuto || 0));
    good = ds.length > 0 && !behind;
    text = !ds.length ? "Automatic backup is on · nothing to back up yet" : behind ? "Automatic backup is on · writing the latest changes…"
      : `Automatic backup is on · last written ${clock(settings.lastAutoAt || last)}`;
    info = `Folder ${folder}. After every save the app rewrites that day's backup file there. It keeps its newest ${KEEP_DAILY} daily files and removes older ones.`;
    if (behind) autoSoon();
  } else if (bkState === "paused") { due = true; text = "Automatic backup is paused"; info = `The browser needs your OK to keep writing to the folder ${folder}.`; }
  else if (bkState === "broken") { due = true; text = "Automatic backup has stopped"; info = `The folder ${folder} can't be written to. Choose the folder again.`; }
  else {
    due = changed > 0; good = ds.length > 0 && !changed;
    text = !ds.length ? "Automatic backup is off on this device"
      : !changed ? `Everything here is in the backup made ${clock(last)}`
      : last ? `${many(changed, " has", "s have")} changed since the last backup (${clock(last)})`
      : `${many(ds.length, " is", "s are")} saved only on this device. No backup has been made yet`;
    info = canAuto ? "Turn on automatic backup once and pick a folder in iCloud Drive or Documents. The app then writes a backup after every save."
      : "Each backup is a new file holding every split on this device. Save it to Files or iCloud Drive.";
  }
  const box = $("bkNote"), auto = $("bkAuto"), now = $("bkNow");
  bkNeed = due || (canAuto && bkState === "off");
  box.hidden = !ds.length && !canAuto; box.classList.toggle("due", due); box.open = bkNeed || bkPinned;
  $("bkText").textContent = text; $("bkInfo").textContent = info; $("bkMark").textContent = good ? "✓" : "";
  $("bkMore").hidden = bkNeed; $("bkMore").textContent = box.open ? "Hide" : "Details";
  auto.hidden = !canAuto;
  auto.textContent = bkState === "on" ? "Change folder…" : bkState === "paused" ? "Resume automatic backup" : bkState === "broken" ? "Choose the folder again…" : "Turn on automatic backup…";
  auto.classList.toggle("primary", bkState !== "on");
  now.hidden = !ds.length;
  now.textContent = canAuto ? "Back up to a file" : changed ? "Back up now" : "Back up again";
  now.classList.toggle("primary", !canAuto && changed > 0);
  $("bkOff").hidden = bkState === "off";
}
$("bkSum").addEventListener("click", e => {          // Details / Hide; it cannot be closed while something needs a click
  e.preventDefault(); const box = $("bkNote"); bkPinned = !box.open; box.open = bkNeed || bkPinned; $("bkMore").textContent = box.open ? "Hide" : "Details";
});
$("bkAuto").addEventListener("click", () => (bkState === "paused" ? autoResume() : autoChoose()));
$("bkOff").addEventListener("click", autoOff);
async function restoreBackup(raw) {
  let added = 0, kept = 0;
  for (const r of (Array.isArray(raw.drafts) ? raw.drafts.slice(0, 2000) : [])) {
    const d = cleanDraft(r); if (!d || !d.vendorNo) continue;
    let mine = null; try { mine = await store.get(d.key); } catch (e) { /* nothing saved */ }
    if (mine && (Number(mine.savedAt) || 0) >= (d.savedAt || 0)) { kept++; continue; }      // never replace newer work on this device
    try { await store.put(Object.assign(d, draftTotals(d))); added++; } catch (e) { /* storage full or unavailable */ }
  }
  const st = (raw.settings && typeof raw.settings === "object") ? raw.settings : {};
  const okNo = k => /^[A-Za-z0-9.\-]{1,40}$/.test(k);
  for (const [k, v] of Object.entries(st.vendors && typeof st.vendors === "object" ? st.vendors : {}).slice(0, 5000)) if (okNo(k) && !settings.vendors[k]) settings.vendors[k] = cleanProfile(v);
  for (const [k, v] of Object.entries(st.vendorNames && typeof st.vendorNames === "object" ? st.vendorNames : {}).slice(0, 5000)) if (okNo(k) && !settings.vendorNames[k]) settings.vendorNames[k] = str(v, 120);
  await saveSettings(); listDrafts(); autoSoon();
  toast(`Restored ${added} split${added === 1 ? "" : "s"} from the backup.` + (kept ? ` Kept ${kept} on this device that ${kept === 1 ? "was" : "were"} newer or the same.` : ""), 8000);
}
$("bkNow").addEventListener("click", backupAll);
$("backupMenu").addEventListener("click", backupAll);

/* ---------- sheet ---------- */
function openSheet() {
  S.notes = S.notes || {}; S.warnings = S.warnings || []; S.pack = S.pack || {}; S.retail = S.retail || {};
  const prof = S.newVendor ? null : settings.vendors[S.vendorNo];
  if (!S.vendor || (prof && VFIELDS.every(k => !S.vendor[k]))) S.vendor = cleanVendor(prof);
  if (!S.rules || (prof && !S.rules.pack && !S.rules.min)) S.rules = cleanRules(prof);
  $("warn").hidden = !S.warnings.length; $("warnText").textContent = S.warnings.join(" ");
  order = new Map(S.lines.map((l, i) => [l.key, i]));
  $("home").hidden = true; $("sheet").hidden = false; $("whoHome").hidden = true; $("whoSheet").hidden = false; $("sheetActs").hidden = false; $("closeSheet").hidden = false;
  $("vendorName").value = S.vendorName;
  $("reportSub").textContent = S.newVendor ? "#NEW  ·  New vendor, not in Counterpoint yet  ·  no inventory report"
    : `#${S.vendorNo}  ·  Restocking List printed ${S.printed}  ·  ${S.lines.length} lines`;
  $("sheet").classList.toggle("newv", !!S.newVendor);                 // report-only tools (search, sort, filters, suggestions) are hidden
  $("addItem").textContent = S.newVendor ? "Add another item" : "Add an item not on the report";
  $("reportSub").title = $("reportSub").textContent;
  for (const k of ["po", "by", "orderDate", "shipDate", "cancelDate", "note", "shipTo"]) $("f_" + k).value = S.header[k] || "";
  $("saved").textContent = S.savedAt ? `Saved on this device · ${clock(S.savedAt)}` : "";
  applyDetails(); applyTextSize(); view.q = ""; $("q").value = ""; $("suggest").checked = !!settings.suggest; vendorSummary();
  renderHead(); render(); updateTotals();
}
function closeSheet() {
  flushSave(); S = null;
  $("sheet").hidden = true; $("home").hidden = false; $("whoHome").hidden = false; $("whoSheet").hidden = true; $("sheetActs").hidden = true; $("closeSheet").hidden = true;
  listDrafts();
}

function renderHead() {
  if (S.newVendor) {                    // no report behind it: no on-hand, sales or first-sold columns, one order box per store
    $("cols").innerHTML = `<col class="it"><col class="ds"><col class="vi"><col class="rt"><col class="ct">` + `<col class="sq">`.repeat(6) + `<col class="fs">`;
    $("thead").innerHTML = `<tr class="g"><th scope="colgroup" colspan="5" style="text-align:left">New item</th>` +
      STORES.map(c => `<th scope="col" class="bs">${c}<small>${NAMES[c]}</small></th>`).join("") + `<th scope="col" class="bs">Total</th><td></td></tr>` +
      `<tr class="c"><th scope="col">Item #</th><th scope="col" style="text-align:left">Description</th><th scope="col" style="text-align:left">Vendor item</th><th scope="col">Retail</th><th scope="col">$Cost</th>` +
      STORES.map(() => `<th scope="col" class="bs">Order</th>`).join("") + `<th scope="col" class="bs">Qty</th><th scope="col">Pack</th></tr>`;
    return;
  }
  let cols = `<col class="it"><col class="ds"><col class="rt"><col class="ct">`;
  for (let i = 0; i < 18; i++) cols += `<col class="st">`;
  $("cols").innerHTML = cols + `<col class="fs">`;
  let g = `<tr class="g"><th scope="colgroup" colspan="4" style="text-align:left">Item</th>`;
  for (const c of STORES) g += `<th scope="colgroup" colspan="3" class="bs">${c}<small>${NAMES[c]}</small></th>`;
  g += `<th scope="colgroup" colspan="3" class="bs">Total</th><td></td></tr>`;
  let h = `<tr class="c"><th scope="col">Item #</th><th scope="col" style="text-align:left">Description</th><th scope="col">Retail</th><th scope="col">$Cost</th>`;
  for (let i = 0; i < 6; i++) h += `<th scope="col" class="bs"><abbr title="On hand">OH</abbr></th><th scope="col"><abbr title="Sold this year">YTD</abbr></th><th scope="col" class="ly"><abbr title="Sold last year">LY</abbr></th>`;
  $("thead").innerHTML = g + h + `<th scope="col">First sold</th></tr>`;
}

const num = (v, cls) => v === undefined || v === null ? `<td class="num ${cls}"></td>` : `<td class="num ${cls}${v < 0 && cls.includes("oh") ? " neg" : ""}">${esc(v)}</td>`;

function itemHTML(l) {
  if (S.newVendor && l.extra) return newItemHTML(l);
  const k = esc(l.key), yr = reportYear(), x = !!l.extra;
  const cost = S.cost[l.key] ?? l.cost;
  let h = `<tbody class="item${x ? " extra" : ""}" data-key="${k}"><tr class="s">`;
  if (x) h += `<td class="it"><input data-f="item" value="${esc(l.item)}" placeholder="Item #" aria-label="Item number"></td>
    <td class="ds"><input data-f="desc" value="${esc(l.desc)}" placeholder="Description" aria-label="Description"></td>
    <td class="r"><input data-f="retail" inputmode="decimal" value="${esc(l.retail ?? "")}" aria-label="Retail"></td>`;
  else { const r = lineRetail(l), chg = S.retail[l.key] !== undefined;
    h += `<td class="it">${esc(l.item)}</td><td class="ds${l.nLines > 1 ? " rep" : ""}" title="${esc(l.desc)}">${esc(l.desc)}</td>
    <td class="r rtl"><input class="retail${chg ? " chg" : ""}" inputmode="decimal" value="${r ? esc(Number(r).toFixed(2)) : ""}" title="${chg ? esc("Report retail " + money(l.retail)) : ""}" aria-label="Retail, ${esc(l.desc)}"></td>`; }
  h += `<td class="cst"><input class="cost" inputmode="decimal" value="${cost === null || cost === undefined ? "" : esc(Number(cost).toFixed(2))}" aria-label="Cost, ${esc(l.desc)}"></td>`;
  for (const c of STORES) { const s = l.stores && l.stores[c]; h += num(s && s.oh, "oh bs") + num(s && s.ytd, "ytd") + num(s && s.ly, "ly"); }
  if (x) h += `<td class="num bs"></td><td class="num"></td><td class="num"></td>`;
  else { const t = tot(l); h += num(t.oh, "oh bs") + num(t.ytd, "ytd") + num(t.ly, "ly"); }
  h += `<td class="r">${fmtDate(l.firstSale)}</td></tr>`;
  // last-sold row: vendor item and report flags sit under the description
  h += `<tr class="d"><td></td>`;
  h += x ? `<td class="nt"><input data-f="vendor" value="${esc(l.vendor)}" placeholder="Vendor item" aria-label="Vendor item"> <button class="linkbtn" data-rm="1" style="font-size:12px;padding:0">Remove</button></td>`
         : (f => `<td class="nt" title="${esc("Vendor item " + l.vendor + (f ? ". " + f : ""))}"><span class="vn">${esc(l.vendor)}</span>${f ? ` · <span class="sys">${esc(f)}</span>` : ""}</td>`)(flagText(l));
  h += `<td></td><td class="lab">Last sold</td>`;
  for (const c of STORES) {
    const s = l.stores && l.stores[c]; const d = s && s.last;
    h += `<td colspan="3" class="dt bs${d && +d.slice(0, 4) < yr ? " old" : ""}">${fmtDate(d)}</td>`;
  }
  h += `<td colspan="3" class="bs"></td><td></td></tr>`;
  // order row: the buyer's note fills the space under the item, then one box per store
  const note = (S.notes && S.notes[l.key]) || "";
  h += `<tr class="o"><td colspan="3" class="nb"><input class="note${note ? " has" : ""}" value="${esc(note)}" placeholder="Add a note" autocomplete="off" aria-label="Note, ${esc(l.desc)}"></td><td class="lab">Order</td>`;
  return h + orderBoxes(l, ` colspan="3"`) + `</tr></tbody>`;
}
// One order box per store, then the line total and the case pack. span: how many grid columns each box covers.
function orderBoxes(l, span) {
  const q = S.qty[l.key] || {}, ph = packHint(l); let h = "";
  for (const c of STORES) {
    const v = q[c] === undefined ? "" : int0(q[c]), on = !!ph && ph.store === c;          // a typed 0 stays visible: it means none for this store
    h += `<td${span} class="in bs"><input class="q${v ? " has" : ""}${on ? " ph2" : ""}" data-s="${c}" inputmode="numeric" pattern="[0-9]*" value="${v}" placeholder="${esc(hintFor(l, c, ph))}"${on ? ` title="Either number fills the case pack of ${ph.pack}"` : ""} aria-label="${NAMES[c]} quantity, ${esc(l.desc)}"></td>`;
  }
  const qc = qtyCell(l);
  return h + `<td${span} class="qt bs ${qc.cls}"${qc.label ? ` aria-label="${esc(qc.label)}" title="${esc(qc.label)}"` : ""}>${qc.html}</td><td class="pk">${packSelect(l)}</td>`;
}
// A line on a new-vendor order: everything typed sits on one row in the order it is written (item, description, vendor
// item, retail, cost, a box per store), with the note underneath. There is no stock or sales history to show.
function newItemHTML(l) {
  const cost = S.cost[l.key] ?? l.cost, note = (S.notes && S.notes[l.key]) || "";
  return `<tbody class="item extra" data-key="${esc(l.key)}"><tr class="s">
    <td class="it"><input data-f="item" value="${esc(l.item)}" placeholder="Item #" aria-label="Item number"></td>
    <td class="ds"><input data-f="desc" value="${esc(l.desc)}" placeholder="Description" aria-label="Description"></td>
    <td class="vi"><input data-f="vendor" value="${esc(l.vendor)}" placeholder="Vendor item" aria-label="Vendor item"></td>
    <td class="r"><input data-f="retail" inputmode="decimal" value="${esc(l.retail ?? "")}" aria-label="Retail"></td>
    <td class="cst"><input class="cost" inputmode="decimal" value="${cost === null || cost === undefined ? "" : esc(Number(cost).toFixed(2))}" aria-label="Cost, ${esc(l.desc)}"></td>` +
    orderBoxes(l, "") + `</tr><tr class="o"><td colspan="10" class="nb"><input class="note${note ? " has" : ""}" value="${esc(note)}" placeholder="Add a note" autocomplete="off" aria-label="Note, ${esc(l.desc)}"></td>
    <td colspan="2" class="rmc"><button class="linkbtn" data-rm="1" type="button">Remove</button></td></tr></tbody>`;
}
// The Qty cell: plain total; green with a tick when it is a full multiple of the case pack; red with the nearest
// full-pack totals when it is not; or, with suggestions on and nothing typed, a one-tap "Use" button.
function qtyCell(l) {
  const lq = lineQty(l.key), p = packOf(l);
  if (lq > 0) {
    if (p > 1 && lq % p === 0) return { cls: "", html: `${lq} <span class="mk ok" aria-hidden="true">✓</span>`, label: `Line total ${lq}, a full multiple of the case pack of ${p}` };
    if (p > 1) { const lo = Math.floor(lq / p) * p, near = lo ? `${lo} or ${lo + p}` : String(p);
      return { cls: "", html: `${lq} <span class="mk bad" aria-hidden="true">✕</span>`, label: `Line total ${lq} is not a full case of ${p}. Nearest full totals: ${near}` }; }
    return { cls: "", html: String(lq), label: "" };
  }
  const q = S.qty[l.key] || {}, st = settings.suggest ? STORES.reduce((a, c) => a + (q[c] === undefined ? sugg(l, c) : 0), 0) : 0;   // a typed 0 is left alone
  return { cls: "", html: st > 0 ? `<button class="use" type="button" data-use="1">Use ${st}</button>` : "", label: "" };
}
function setQty(tb, l) {
  const td = tb.querySelector("td.qt"), qc = qtyCell(l);
  td.className = "qt bs " + qc.cls; td.innerHTML = qc.html; td.title = qc.label;
  if (qc.label) td.setAttribute("aria-label", qc.label); else td.removeAttribute("aria-label");
}
function packSelect(l) {
  const o = S.pack[l.key], def = S.rules.pack || 0, set = o !== undefined && !(o === 0 && def < 2);
  let h = `<option value=""${set ? "" : " selected"}>${def > 1 ? `Pack ${def}` : "Pack –"}</option>`;
  if (def > 1) h += `<option value="0"${o === 0 ? " selected" : ""}>No pack</option>`;
  for (const n of (o > 1 && !PACKS.includes(o) ? PACKS.concat(o).sort((a, b) => a - b) : PACKS).filter(n => n !== def || n === o)) h += `<option value="${n}"${o === n ? " selected" : ""}>Pack ${n}</option>`;
  return `<select class="pack${set ? " set" : ""}" aria-label="Case pack, ${esc(l.desc)}">${h}</select>`;
}

function visibleLines() {
  const q = view.q.trim().toLowerCase();
  let ls = S.lines.filter(l => {
    if (view.hideInactive && !q && l.activity === "No activity" && !lineQty(l.key)) return false;
    if (view.onlyOrdered && !lineQty(l.key)) return false;
    if (q && !(l.item.includes(q) || l.vendor.toLowerCase().includes(q) || l.desc.toLowerCase().includes(q) || ((S.notes && S.notes[l.key]) || "").toLowerCase().includes(q))) return false;
    return true;
  });
  const idx = l => order.get(l.key) ?? 1e9;
  const by = {
    report: (a, b) => idx(a) - idx(b),
    desc: (a, b) => a.desc.localeCompare(b.desc) || idx(a) - idx(b),
    ytd: (a, b) => tot(b).ytd - tot(a).ytd || idx(a) - idx(b),
    ly: (a, b) => tot(b).ly - tot(a).ly || idx(a) - idx(b),
    oh: (a, b) => tot(b).oh - tot(a).oh || idx(a) - idx(b),
    recent: (a, b) => (b.lastSold || "").localeCompare(a.lastSold || "") || idx(a) - idx(b),
    newest: (a, b) => (b.firstSale || "").localeCompare(a.firstSale || "") || idx(a) - idx(b),
    oldest: (a, b) => (a.firstSale || "9999").localeCompare(b.firstSale || "9999") || idx(a) - idx(b),
    ordered: (a, b) => lineQty(b.key) - lineQty(a.key) || idx(a) - idx(b),
  }[view.sort];
  return ls.sort(by);
}

function render() {
  const tbl = $("tbl");
  byKey = new Map(allLines().map(l => [l.key, l]));
  tbl.querySelectorAll("tbody").forEach(t => t.remove());
  view.list = visibleLines(); view.shown = 0;
  showMore();
  const hidden = view.hideInactive && !view.q.trim() ? S.lines.filter(l => l.activity === "No activity" && !lineQty(l.key)).length : 0;
  $("hiddenCount").textContent = hidden ? `${hidden} hidden` : "";
}
function showMore() {
  const next = view.list.slice(view.shown, view.shown + PAGE);
  let html = next.map(itemHTML).join("");
  view.shown += next.length;
  if (view.shown >= view.list.length) html += S.extra.map(itemHTML).join("");
  $("tbl").insertAdjacentHTML("beforeend", html);
  const more = view.shown < view.list.length;
  $("moreBtn").hidden = !more;
  $("moreText").textContent = S.newVendor ? `${S.extra.length} item line${S.extra.length === 1 ? "" : "s"}. Lines left blank are not exported.`
    : `Showing ${Math.min(view.shown, view.list.length)} of ${view.list.length} items` + (S.extra.length ? ` + ${S.extra.length} new` : "");
}
$("moreBtn").addEventListener("click", showMore);
if ("IntersectionObserver" in window) {
  const moreObs = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting) && !$("moreBtn").hidden) showMore(); }, { root: $("grid"), rootMargin: "600px" });
  moreObs.observe($("moreBtn"));
}

function sums() {
  const by = Object.fromEntries(STORES.map(c => [c, 0])); let units = 0, dollars = 0;
  for (const l of allLines()) {
    const q = S.qty[l.key]; if (!q) continue;
    let lq = 0; for (const c of STORES) { by[c] += q[c] || 0; lq += q[c] || 0; }
    units += lq; dollars += lq * lineCost(l);
  }
  return { by, units, dollars };
}
function orderIssues() {
  let off = 0; for (const l of allLines()) { const lq = lineQty(l.key), p = packOf(l); if (lq > 0 && p > 1 && lq % p) off++; }
  const { units, dollars } = sums(), min = S.rules.min || 0;
  return { off, min, short: units > 0 && min > 0 && dollars < min - 0.005 ? min - dollars : 0, met: units > 0 && min > 0 && dollars >= min - 0.005 };
}
function updateTotals() {
  const { by, units, dollars } = sums(), { off, min, short, met } = orderIssues();
  $("totals").innerHTML = STORES.map(c => `<span>${c}</span> <b>${by[c]}</b>`).join(" ") +
    ` <span class="big"><b>${units}</b> units</span> <b class="big">${money(dollars)}</b>` +
    (off ? ` <em class="flag bad">${off} off pack</em>` : "") +
    (short ? ` <em class="flag bad">${money(short)} under ${money(min)} min</em>` : (met ? ` <em class="flag ok">✓ ${money(min)} min</em>` : ""));
}
function confirmIssues() {
  const { off, min, short } = orderIssues(), msg = [];
  if (off) msg.push(`${off} line${off === 1 ? " is" : "s are"} not a full multiple of the case pack.`);
  if (short) msg.push(`The order is ${money(short)} under the ${money(min)} minimum.`);
  const bare = S.extra.filter(l => lineQty(l.key) > 0 && (!String(l.desc || "").trim() || !(lineCost(l) > 0))).length;
  if (bare) msg.push(`${bare} new item${bare === 1 ? " is" : "s are"} missing a description or cost.`);
  if (S.newVendor && !["address", "city", "phone", "email"].some(k => String((S.vendor || {})[k] || "").trim())) msg.push("This is a new vendor and no address, phone or e-mail is filled in under Vendor details.");
  return !msg.length || confirm(msg.join(" ") + " Export anyway?");
}

/* grid editing */
const tbl = $("tbl");
tbl.addEventListener("input", e => {
  const inp = e.target, tb = inp.closest("tbody.item"); if (!tb) return;
  const key = tb.dataset.key;
  if (inp.classList.contains("q")) {
    const clean = inp.value.replace(/\D/g, "");
    if (clean !== inp.value) inp.value = clean;
    const n = parseInt(clean, 10) || 0;
    const q = S.qty[key] || (S.qty[key] = {});
    if (clean === "") delete q[inp.dataset.s]; else q[inp.dataset.s] = n;       // an empty box is undecided; a typed 0 is "none"
    if (!Object.keys(q).length) delete S.qty[key];
    inp.classList.toggle("has", n > 0);
    const ln = byKey.get(key); if (ln) { setQty(tb, ln); setHints(tb, ln); }
    updateTotals(); dirty();
  } else if (inp.classList.contains("note")) {
    const v = inp.value;
    if (v.trim()) S.notes[key] = v; else delete S.notes[key];
    inp.classList.toggle("has", !!v.trim());
    dirty();
  } else if (inp.classList.contains("retail")) {
    const l = byKey.get(key); if (!l) return;
    const v = parseFloat(inp.value.replace(/[^0-9.]/g, ""));
    if (isFinite(v) && v > 0 && v < 1e6 && Math.abs(v - (l.retail || 0)) > 0.004) S.retail[key] = Math.round(v * 100) / 100; else delete S.retail[key];
    const chg = S.retail[key] !== undefined; inp.classList.toggle("chg", chg); inp.title = chg ? "Report retail " + money(l.retail) : "";
    dirty();
  } else if (inp.classList.contains("cost")) {
    const v = parseFloat(inp.value.replace(/[^0-9.]/g, ""));
    if (isFinite(v)) S.cost[key] = v; else delete S.cost[key];
    updateTotals(); dirty();
  } else if (inp.dataset.f) {
    const l = S.extra.find(x => x.key === key); if (!l) return;
    l[inp.dataset.f] = inp.dataset.f === "retail" ? (parseFloat(inp.value.replace(/[^0-9.]/g, "")) || null) : inp.value;
    dirty();
  }
});
// Tapping an order box selects its number so typing replaces it. The check matters: select() also takes focus, so a late
// one must not pull the cursor back from a box the buyer has already moved on to, or re-select a digit just typed.
tbl.addEventListener("focusin", e => { const t = e.target; if (!t.classList.contains("q")) return; const v = t.value;
  setTimeout(() => { if (document.activeElement === t && t.value === v) t.select(); }, 0); });
tbl.addEventListener("change", e => {                // leaving the retail box: show the price in full, or the report's price if it was cleared
  const inp = e.target; if (!inp.classList.contains("retail")) return;
  const tb = inp.closest("tbody.item"), l = tb && byKey.get(tb.dataset.key); if (!l) return;
  const r = lineRetail(l); inp.value = r ? Number(r).toFixed(2) : "";
});
// Moving around like a spreadsheet. In an order box the four arrow keys go to the box beside, above or below;
// Return goes down and Shift+Return up. In a note, retail or cost box, Up and Down go to the same box on the next item
// (Left and Right keep moving the cursor through the text there). Tab still steps through every box in order.
const itemBeside = (tb, dir) => { let n = tb; do { n = dir > 0 ? n.nextElementSibling : n.previousElementSibling; } while (n && !(n.tagName === "TBODY" && n.classList.contains("item"))); return n; };
tbl.addEventListener("keydown", e => {
  const t = e.target, tb = t.tagName === "INPUT" && t.closest("tbody.item"); if (!tb) return;
  if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
  const isQ = t.classList.contains("q"), enter = e.key === "Enter" && isQ;
  if (e.shiftKey && !enter) return;                                   // Shift+arrow keeps selecting text
  let dir = 0, side = 0;
  if (e.key === "ArrowDown" || (enter && !e.shiftKey)) dir = 1;
  else if (e.key === "ArrowUp" || (enter && e.shiftKey)) dir = -1;
  else if (isQ && e.key === "ArrowRight") side = 1;
  else if (isQ && e.key === "ArrowLeft") side = -1;
  else return;
  let to = null;
  if (side) { const boxes = [...tb.querySelectorAll("input.q")]; to = boxes[boxes.indexOf(t) + side] || null; }
  else {
    const kind = isQ ? `input.q[data-s="${t.dataset.s}"]` : ["note", "retail", "cost"].map(c => t.classList.contains(c) && "input." + c).find(Boolean) ||
      (["item", "desc", "vendor", "retail"].includes(t.dataset.f) ? `input[data-f="${t.dataset.f}"]` : "");
    if (!kind) return;
    for (let n = itemBeside(tb, dir); n && !to; n = itemBeside(n, dir)) to = n.querySelector(kind);
  }
  e.preventDefault();
  if (!to) { if (enter) t.blur(); return; }                            // at an edge: stay put
  to.focus({ preventScroll: true });
  if (to.classList.contains("note")) to.setSelectionRange(to.value.length, to.value.length); else to.select();     // a note keeps its text: the cursor goes to the end
  showItem(to.closest("tbody.item")); to.scrollIntoView({ block: "nearest", inline: "nearest" });
});
function showItem(tb) {                  // keep the whole item (name, last-sold and order rows) clear of the pinned header
  const g = $("grid"), gr = g.getBoundingClientRect(), r = tb.getBoundingClientRect(), head = tbl.tHead ? tbl.tHead.getBoundingClientRect().height : 0;
  if (r.top < gr.top + head) g.scrollTop -= gr.top + head - r.top + 2;
  else if (r.bottom > gr.bottom - 8) g.scrollTop += r.bottom - gr.bottom + 8;
}
tbl.addEventListener("change", e => {
  const sel = e.target; if (!sel.classList.contains("pack")) return;
  const tb = sel.closest("tbody.item"), key = tb.dataset.key, l = byKey.get(key); if (!l) return;
  if (sel.value === "") delete S.pack[key]; else S.pack[key] = cleanPackN(sel.value);
  sel.classList.toggle("set", sel.value !== ""); setHints(tb, l);
  if (!l.extra && /^[A-Za-z0-9.\-]{1,40}$/.test(l.item)) { const pr = profile(S.vendorNo); pr.packs = pr.packs || {}; if (sel.value === "") delete pr.packs[l.item]; else pr.packs[l.item] = cleanPackN(sel.value); saveSettings(); }
  setQty(tb, l); updateTotals(); dirty();
});
tbl.addEventListener("click", e => {
  const nt = e.target.closest("td.nt");
  if (e.target.dataset.use) {
    const tb = e.target.closest("tbody.item"), key = tb.dataset.key, l = byKey.get(key); if (!l) return;
    const q = S.qty[key] || (S.qty[key] = {});
    for (const c of STORES) { const n = sugg(l, c); if (n > 0 && q[c] === undefined) q[c] = n; }
    if (!Object.keys(q).length) delete S.qty[key];
    tb.outerHTML = itemHTML(l); updateTotals(); dirty(); return;
  }
  if (e.target.dataset.rm) {
    const key = e.target.closest("tbody").dataset.key;
    S.extra = S.extra.filter(x => x.key !== key); delete S.qty[key]; delete S.cost[key]; delete S.notes[key]; delete S.retail[key];
    render(); updateTotals(); dirty(); return;
  }
  if (nt && !e.target.closest("button")) nt.classList.toggle("open");
});
$("addItem").addEventListener("click", () => {
  const l = blankItem("");
  S.extra.push(l); render(); dirty();
  const tb = tbl.querySelector(`tbody[data-key="${l.key}"]`); if (tb) { tb.scrollIntoView({ block: "center" }); (tb.querySelector('input[data-f="desc"]') || tb.querySelector("input")).focus(); }
});

/* header fields, toolbar */
for (const k of ["po", "by", "orderDate", "shipDate", "cancelDate", "note", "shipTo"]) {
  $("f_" + k).addEventListener(k === "shipTo" ? "change" : "input", e => {
    S.header[k] = e.target.value; dirty();
    if (k === "shipTo") { settings.shipTo = e.target.value; saveSettings(); }
  });
}
$("f_shipTo").innerHTML = `<option value="">Choose ship-to…</option>` + SHIP_TO.map(([c, , a]) => `<option value="${c}">${esc(a)}</option>`).join("");
$("vendorName").addEventListener("input", e => { S.vendorName = e.target.value; dirty(); if (!S.newVendor) { settings.vendorNames[S.vendorNo] = e.target.value; saveSettings(); } });
$("q").addEventListener("input", e => { view.q = e.target.value; clearTimeout(view.t); view.t = setTimeout(render, 180); });
$("sort").addEventListener("change", e => { view.sort = e.target.value; render(); });
$("hideInactive").addEventListener("change", e => { view.hideInactive = e.target.checked; render(); });
$("onlyOrdered").addEventListener("change", e => { view.onlyOrdered = e.target.checked; render(); });
$("suggest").addEventListener("change", e => { settings.suggest = e.target.checked; saveSettings(); render(); });
const sgd = $("sgDlg"); let sgTouched = false;
function sgSummary() {
  const g = sgNow();
  $("sgBtn").textContent = `${g.pct}% of ${SG_SHORT[g.basis]}` + (g.stock ? "" : ", stock ignored") + (g.round === "near" ? ", nearest case" : g.round === "up" ? ", up to a case" : "");
  $("sgRule").textContent = `Each store's suggestion is ${g.pct}% of ${SG_BASIS[g.basis]}`
    + (g.stock ? ", less what is on hand and on order." : ". Stock on hand and on order is ignored.")
    + (g.round === "none" ? "" : ` On items with a case pack, the line is then rounded ${g.round === "up" ? "up to a full case" : "to the nearest full case (under half a case suggests nothing)"} and shared between the stores.`);
}
function openSg() {
  const g = sgNow(); sgTouched = false;
  $("sg_basis").value = g.basis; $("sg_pct").value = g.pct; $("sg_stock").checked = g.stock; $("sg_round").value = g.round;
  sgSummary(); if (sgd.showModal) sgd.showModal(); else sgd.setAttribute("open", "");
}
function sgClosed() {
  if (!$("sg_pct").value.trim()) $("sg_pct").value = sgNow().pct;
  if (sgTouched && !settings.suggest) { settings.suggest = true; $("suggest").checked = true; }     // changing the rule means they want to see it
  saveSettings(); sgSummary(); if (S) render();
}
sgd.addEventListener("input", () => {
  const typed = $("sg_pct").value.replace(/\D/g, "");
  settings.sg = cleanSg({ basis: $("sg_basis").value, pct: typed === "" ? sgNow().pct : typed, stock: $("sg_stock").checked, round: $("sg_round").value });
  sgTouched = true; sgSummary();
});
sgd.addEventListener("change", () => sgd.dispatchEvent(new Event("input")));
sgd.addEventListener("close", sgClosed);
$("sgDone").addEventListener("click", () => { if (sgd.close) sgd.close(); else { sgd.removeAttribute("open"); sgClosed(); } });
$("sgBtn").addEventListener("click", openSg);

/* vendor details and buying rules: kept with the split and remembered on this device for the vendor */
const vd = $("vendorDlg"); let vdTimer = null;
function vendorSummary() {
  $("vendorBtn").textContent = [S.rules.pack > 1 ? `Pack ${S.rules.pack}` : "", S.rules.min ? `Min ${money(S.rules.min)}` : "", S.vendor.phone, S.vendor.email, S.vendor.rep]
    .filter(Boolean).join("  ·  ") || "Add vendor details, case pack, minimum…";
}
function openVendor() {
  for (const k of VFIELDS) $("v_" + k).value = S.vendor[k] || "";
  $("v_pack").value = S.rules.pack > 1 ? S.rules.pack : ""; $("v_min").value = S.rules.min ? S.rules.min : "";
  $("vdTitle").textContent = `${S.vendorName}  ·  vendor #${S.vendorNo}`;
  if (vd.showModal) vd.showModal(); else vd.setAttribute("open", "");
}
function vendorClosed() { clearTimeout(vdTimer); saveSettings(); vendorSummary(); render(); updateTotals(); }
vd.addEventListener("input", () => {
  for (const k of VFIELDS) S.vendor[k] = $("v_" + k).value.slice(0, 160);
  const p = cleanPackN($("v_pack").value.replace(/\D/g, "")); S.rules.pack = p > 1 ? p : 0;
  S.rules.min = Math.max(0, parseFloat($("v_min").value.replace(/[^0-9.]/g, "")) || 0);
  if (!S.newVendor) Object.assign(profile(S.vendorNo), S.vendor, S.rules);
  clearTimeout(vdTimer); vdTimer = setTimeout(saveSettings, 400); dirty();
});
vd.addEventListener("close", vendorClosed);
$("vdDone").addEventListener("click", () => { if (vd.close) vd.close(); else { vd.removeAttribute("open"); vendorClosed(); } });
$("vendorBtn").addEventListener("click", openVendor);
$("vendorMenu").addEventListener("click", openVendor);
function applyTextSize() {
  const z = settings.textSize || 1;
  document.documentElement.style.setProperty("--z", z);
  document.querySelectorAll("#tsz button").forEach(b => b.setAttribute("aria-pressed", String(+b.dataset.z === z)));
}
$("tsz").addEventListener("click", e => {
  const b = e.target.closest("button[data-z]"); if (!b) return;
  settings.textSize = +b.dataset.z; applyTextSize(); saveSettings();
});
function applyDetails() {
  $("details").hidden = !settings.detailsOpen;
  $("detailsToggle").textContent = settings.detailsOpen ? "Hide order details" : "Show order details";
  $("detailsToggle").setAttribute("aria-expanded", settings.detailsOpen);
}
$("detailsToggle").addEventListener("click", () => { settings.detailsOpen = !settings.detailsOpen; applyDetails(); saveSettings(); });

/* menu */
$("menuBtn").addEventListener("click", e => { e.stopPropagation(); const l = $("menuList"); l.hidden = !l.hidden; $("menuBtn").setAttribute("aria-expanded", !l.hidden); });
document.addEventListener("click", () => { $("menuList").hidden = true; $("menuBtn").setAttribute("aria-expanded", "false"); });
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && !$("menuList").hidden) { $("menuList").hidden = true; $("menuBtn").setAttribute("aria-expanded", "false"); $("menuBtn").focus(); }
});
$("warnClose").addEventListener("click", () => { $("warn").hidden = true; });
$("closeSheet").addEventListener("click", closeSheet);
document.querySelector(".top img").addEventListener("click", () => { if (S) closeSheet(); });
$("startOver").addEventListener("click", () => {
  if (!confirm("Clear every quantity on this split? Order details stay.")) return;
  S.qty = {}; render(); updateTotals(); dirty();
});

/* saving */
let saveT = null, saving = false, again = false, persisted = false;
function dirty() { clearTimeout(saveT); $("saved").textContent = "Saving…"; saveT = setTimeout(save, 600); }
function flushSave() { if (saveT) { clearTimeout(saveT); saveT = null; save(); } }
async function save() {
  clearTimeout(saveT); saveT = null; if (!S) return;
  if (saving) { again = true; return; }
  saving = true;
  const snap = S; snap.savedAt = Date.now();
  const { units, dollars } = sums();
  try {
    await store.put(Object.assign({}, snap, { units, dollars }));
    if (S === snap) $("saved").textContent = bkState === "paused" || bkState === "broken" ? "Saved on this device · automatic backup needs attention (see the start screen)" : `Saved on this device · ${clock(snap.savedAt)}`;
    autoSoon();
    if (!persisted && navigator.storage && navigator.storage.persist) { persisted = true; navigator.storage.persist().catch(() => {}); }
  } catch (e) { $("saved").textContent = "Not saved on this device: use Save draft file"; }
  saving = false; if (again) { again = false; save(); }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushSave(); });
window.addEventListener("pagehide", flushSave);

/* ---------- files out ---------- */
const safeName = s => s.replace(/[^A-Za-z0-9 ._-]+/g, " ").replace(/\s+/g, " ").trim();
const baseName = () => safeName(`${S.vendorName} ${S.vendorNo} Order Split${S.header.po ? " PO " + S.header.po : ""} ${S.header.orderDate || today()}`);
function deliver(blob, name, type) {      // resolves true when the file was handed over, false when the person cancelled
  const file = new File([blob], name, { type });
  if (isIOS && navigator.canShare && navigator.canShare({ files: [file] })) {
    return navigator.share({ files: [file], title: name }).then(() => true, e => { if (e && e.name === "AbortError") return false; download(blob, name); return true; });
  }
  download(blob, name); return Promise.resolve(true);
}
/* Order files folder. A browser download can never replace a file: exporting twice leaves "Order (1).pdf" beside the
   first. Where the browser can write to a folder the buyer picks (Chrome on a Mac or PC), Export PDF and Excel save there
   instead, and exporting the same order again on the same day replaces that day's file. A file from an earlier day is
   kept, and the new one is named "... revised <date>". Everywhere else, and whenever the folder cannot be written, the
   file goes out the usual way. */
let ordDir = null, ordPending = null;
const ordd = $("ordDlg");
const isToday = ms => { const a = new Date(ms), b = new Date(); return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); };
async function writeOrderFile(blob, base, ext, show) {
  try {
    let p = ordDir.queryPermission ? await ordDir.queryPermission({ mode: "readwrite" }) : "granted";
    if (p !== "granted" && ordDir.requestPermission) p = await ordDir.requestPermission({ mode: "readwrite" });   // the Export click allows asking
    if (p !== "granted") return null;
    const dir = show ? await ordDir.getDirectoryHandle(show, { create: true }) : ordDir;       // a show gets its own folder inside
    const had = async n => { try { return await (await dir.getFileHandle(n)).getFile(); } catch (e) { return null; } };
    let name = base + ext, old = await had(name), replaced = !!old;
    if (old && !isToday(old.lastModified)) { name = `${base} revised ${today()}${ext}`; replaced = !!(await had(name)); }
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(blob); await w.close();
    return { name, replaced, where: show ? `${ordDir.name} › ${show}` : ordDir.name };
  } catch (e) { return null; }
}
async function deliverOrder(blob, base, ext, type) {
  if (canAuto && !ordDir && !settings.ordersAsked) { ordPending = { blob, base, ext, type }; openOrd(); return; }      // first export on this device: ask once
  if (ordDir) { openExp({ blob, base, ext, type }); return; }                                                        // which folder: the main one or a show's
  deliver(blob, base + ext, type);
}
async function toDownloads(job) {                       // the folder could not be used: hand the file over the usual way, then say why
  await deliver(job.blob, job.base + job.ext, job.type);
  toast(`The folder “${ordDir ? ordDir.name : ""}” couldn't be written to, so this file went to Downloads. See More, then Order files folder.`, 10000);
}
/* Export asks where to save: the order files folder itself, or a show's folder inside it. The list is the folders that are
   really in there (made here or in Finder). A split goes back to the folder it was last exported to; a split that has
   never been exported starts on the folder picked last on this device, so a show stays selected until another show or
   the main folder is picked. */
const expd = $("expDlg"); let expJob = null, expPre = "";
const closeExp = () => { if (expd.close) expd.close(); else expd.removeAttribute("open"); };
async function openExp(job) {
  const names = [];
  try {
    let p = ordDir.queryPermission ? await ordDir.queryPermission({ mode: "readwrite" }) : "granted";
    if (p !== "granted" && ordDir.requestPermission) p = await ordDir.requestPermission({ mode: "readwrite" });   // the Export click allows asking
    if (p !== "granted") throw new Error("not allowed");
    for await (const [n, h] of ordDir.entries()) if (h.kind === "directory" && n && showName(n) === n) names.push(n);
  } catch (e) { toDownloads(job); return; }
  const own = S && S.header.show != null ? showName(S.header.show) : null;
  expPre = own != null ? own : showName(settings.show);
  const recent = (Array.isArray(settings.shows) ? settings.shows : []).map(showName).filter(n => names.includes(n));
  const list = [...new Set([...recent, ...names.sort((a, b) => a.localeCompare(b)), expPre].filter(Boolean))];
  const pdf = job.ext === ".pdf";
  $("expTitle").textContent = pdf ? "Save order PDF" : "Save Excel file"; $("expSave").textContent = pdf ? "Save PDF" : "Save Excel";
  $("expMain").textContent = `Order files folder: “${ordDir.name}”`; $("expFile").textContent = job.base + job.ext;
  $("exp_show").innerHTML = `<option value="">Main folder, no show</option>` + list.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join("") + `<option value="*new">New show folder…</option>`;
  $("exp_show").value = expPre; $("exp_new").value = ""; $("expNewWrap").hidden = true;
  expJob = job; if (expd.showModal) expd.showModal(); else expd.setAttribute("open", "");
  $("expSave").focus();
}
$("exp_show").addEventListener("change", () => { const nw = $("exp_show").value === "*new"; $("expNewWrap").hidden = !nw; if (nw) $("exp_new").focus(); });
$("exp_new").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); $("expSave").click(); } });
$("expCancel").addEventListener("click", () => { expJob = null; closeExp(); });
expd.addEventListener("close", () => { expJob = null; });
$("expChange").addEventListener("click", () => { ordPending = expJob; expJob = null; closeExp(); openOrd(); });
$("expSave").addEventListener("click", async () => {
  const job = expJob; if (!job) return;
  let v = $("exp_show").value;
  if (v === "*new") { v = showName($("exp_new").value); if (!v) { $("exp_new").focus(); return; } }
  expJob = null; closeExp();
  const r = await writeOrderFile(job.blob, job.base, job.ext, v);
  if (!r) { toDownloads(job); return; }
  if (!S || S.header.show == null || v !== expPre) settings.show = v;          // picked here (not just carried by the split): it becomes the one new splits start on
  if (S) { S.header.show = v; S.header.showSet = true; dirty(); }
  if (v) settings.shows = [v, ...(Array.isArray(settings.shows) ? settings.shows : []).filter(n => n !== v)].slice(0, 40);
  saveSettings();
  toast(`${r.replaced ? "Replaced today's file" : "Saved"} in the folder “${r.where}”: ${r.name}`, 10000, { label: "Open", run: () => window.open(URL.createObjectURL(job.blob), "_blank") });
});
function openOrd() {
  $("ordText").textContent = ordDir ? `Export PDF and Excel save in the folder “${ordDir.name}”. Exporting the same order again on the same day replaces that day's file.`
    : "Pick a folder once, and Export PDF and Excel save there. Exporting the same order again on the same day then replaces that day's file instead of adding a copy. In Downloads, every export is a new file.";
  $("ordChoose").textContent = ordDir ? "Change folder…" : "Choose a folder…"; $("ordDownloads").textContent = ordDir ? "Use Downloads instead" : "Keep using Downloads";
  if (ordd.showModal) ordd.showModal(); else ordd.setAttribute("open", "");
}
const closeOrd = () => { if (ordd.close) ordd.close(); else ordd.removeAttribute("open"); };
function sendPending() { const p = ordPending; ordPending = null; if (p) deliverOrder(p.blob, p.base, p.ext, p.type); }
$("ordChoose").addEventListener("click", async () => {
  let h; try { h = await window.showDirectoryPicker({ id: "order-split-orders", mode: "readwrite", startIn: "documents" }); }
  catch (e) { if (e && e.name !== "AbortError") toast("That folder can't be used. Pick a folder inside Documents or iCloud Drive."); return; }
  try { await store.kvSet("ordersDir", h); } catch (e) { toast("This browser couldn't remember the folder, so exports keep going to Downloads."); return; }
  const had = !!ordPending; ordDir = h; settings.ordersAsked = true; saveSettings(); closeOrd();
  if (had) sendPending(); else toast(`Order files will be saved in the folder “${h.name}”.`, 6000);
});
$("ordDownloads").addEventListener("click", async () => {
  ordDir = null; settings.ordersAsked = true; saveSettings(); try { await store.kvSet("ordersDir", null); } catch (e) { /* already gone */ }
  closeOrd(); sendPending();
});
ordd.addEventListener("close", () => {                    // closed with Escape: back to the folder choice if a folder is set, else download this one and ask again next time
  const p = ordPending; ordPending = null; if (!p) return;
  if (ordDir) openExp(p); else deliver(p.blob, p.base + p.ext, p.type);
});
$("ordersMenu").addEventListener("click", openOrd);
async function ordInit() {
  $("ordersMenu").hidden = !canAuto; if (!canAuto) return;
  try { ordDir = await store.kvGet("ordersDir"); } catch (e) { ordDir = null; }
  if (!ordDir || typeof ordDir.getFileHandle !== "function") ordDir = null;
}
function download(blob, name) {
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  toast(`Saved ${name}`);
}
const vendorLines = () => { const V = S.vendor || {};
  return [V.address, V.city, [V.phone && `Phone ${V.phone}`, V.fax && `Fax ${V.fax}`].filter(Boolean).join("  ·  "), V.email, V.rep && `Rep: ${V.rep}`].map(pdfSafe).filter(Boolean); };
const orderedLines = () => allLines().filter(l => lineQty(l.key) > 0);
const descFor = l => (l.desc || "") + (l.nLines > 1 ? ` (line ${l.line} of ${l.nLines})` : "");
// Ship-to prints as the company name over the street address. The store initial and store name are left off on purpose:
// an address is not always the store its code suggests (7005 Caratoke Hwy is the warehouse).
const shipToText = () => { const s = SHIP_TO.find(x => x[0] === S.header.shipTo); return s ? [BILL_TO[0], s[2]] : ["Not chosen", ""]; };

$("exportPdf").addEventListener("click", () => {
  const ls = orderedLines();
  if (!ls.length) { toast("Nothing to export yet: type some quantities first."); return; }
  if (!window.jspdf) { toast("The PDF tools are still loading. Try again in a moment."); return; }
  if (!confirmIssues()) return;
  const { jsPDF } = window.jspdf; const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "letter", compress: true });
  const W = doc.internal.pageSize.getWidth(), H = S.header, { by, units, dollars } = sums();
  if (logoData) doc.addImage(logoData, "PNG", 36, 26, 54, 57);
  doc.setTextColor(23, 24, 27); doc.setFont("helvetica", "bold"); doc.setFontSize(18); doc.text("Order Split", 100, 46);
  doc.setFontSize(13); doc.text(doc.splitTextToSize(pdfSafe(`${S.vendorName}   #${S.vendorNo}`), 240)[0], 100, 64);
  const vl = vendorLines();
  if (vl.length) {
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(110); doc.text("VENDOR", 356, 34);
    doc.setTextColor(23, 24, 27); doc.setFontSize(9); vl.forEach((t, i) => doc.text(doc.splitTextToSize(t, 208)[0], 356, 46 + i * 11));
    doc.setFont("helvetica", "bold"); doc.setFontSize(13);
  }
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(110); doc.text(S.newVendor ? "New vendor: not in Counterpoint yet. New items are marked NEW." : `Inventory report printed ${S.printed}`, 100, 77);
  doc.setFontSize(8); doc.text("BILL TO", W - 216, 34);
  doc.setTextColor(23, 24, 27); doc.setFontSize(9); BILL_TO.forEach((t, i) => doc.text(t, W - 216, 46 + i * 11));
  const fields = [["PO#", pdfSafe(H.po)], ["By", pdfSafe(H.by)], ["Order date", fmtFull(H.orderDate)], ["Ship date", fmtFull(H.shipDate)], ["Cancel date", fmtFull(H.cancelDate)]];
  fields.forEach(([k, v], i) => {
    const x = 36 + i * 92;
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(110); doc.text(k.toUpperCase(), x, 104);
    doc.setFont("helvetica", "bold"); doc.setFontSize(10.5); doc.setTextColor(23, 24, 27); doc.text(v || "—", x, 118);
  });
  const [stName, stAddr] = shipToText();
  doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(110); doc.text("SHIP TO", 510, 104);
  doc.setFont("helvetica", "bold"); doc.setFontSize(10.5); doc.setTextColor(23, 24, 27); doc.text(stName, 510, 118);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.text(stAddr, 510, 130);
  let y = 140;
  if (pdfSafe(H.note)) { doc.setFontSize(9); const nl = doc.splitTextToSize(`Note: ${pdfSafe(H.note)}`, W - 72).slice(0, 3); doc.text(nl, 36, y); y += 3 + 11 * nl.length; }
  const head = [["Item #", "Vendor Item", "Description", "Retail", "$Cost", "C", "NH", "LH", "D", "SV", "Qty", "$ Total"]];
  const body = [];
  ls.forEach(l => { const q = S.qty[l.key] || {}, lq = lineQty(l.key), c = lineCost(l);
    const r = lineRetail(l);
    body.push([pdfSafe(l.item), pdfSafe(l.vendor), pdfSafe(descFor(l)), r ? money(r) + (S.retail[l.key] !== undefined ? " *" : "") : "", money(c), ...STORES.map(s => q[s] || ""), lq, money(lq * c)]);
    const nt = pdfSafe(S.notes[l.key]);
    if (nt) body.push([{ content: `Note: ${nt}`, colSpan: 12, styles: { fontStyle: "italic", fontSize: 8.5, textColor: [122, 75, 0], fillColor: [255, 248, 230], halign: "left" } }]);
  });
  const foot = [["", "", `Total  ·  ${ls.length} line${ls.length === 1 ? "" : "s"}`, "", "", ...STORES.map(s => by[s] || ""), units, money(dollars)]];
  const align = i => i >= 5 && i <= 10 ? "center" : (i === 3 || i === 4 || i === 11 ? "right" : "left");
  doc.autoTable({
    startY: y + 4, head, body, foot, theme: "grid", showFoot: "lastPage",
    styles: { font: "helvetica", fontSize: 8.5, cellPadding: 3.5, lineColor: [215, 216, 219], lineWidth: 0.5, textColor: [23, 24, 27] },
    headStyles: { fillColor: [47, 49, 54], textColor: 255, fontStyle: "bold" },
    footStyles: { fillColor: [242, 243, 244], textColor: [23, 24, 27], fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: 48 }, 1: { cellWidth: 78 }, 3: { cellWidth: 46 }, 4: { cellWidth: 46 }, 5: { cellWidth: 30 }, 6: { cellWidth: 30 },
      7: { cellWidth: 30 }, 8: { cellWidth: 30 }, 9: { cellWidth: 30 }, 10: { cellWidth: 34, fontStyle: "bold" }, 11: { cellWidth: 60 } },
    didParseCell: d => { if (d.cell.colSpan === 1) d.cell.styles.halign = align(d.column.index); },
    margin: { left: 36, right: 36, bottom: 46 },
  });
  const Hh = doc.internal.pageSize.getHeight();
  const other = allLines().filter(l => !lineQty(l.key) && (S.notes[l.key] || "").trim());
  if (other.length) {
    let y2 = doc.lastAutoTable.finalY + 24;
    if (y2 > Hh - 100) { doc.addPage(); y2 = 50; }
    doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(23, 24, 27); doc.text("Notes on items not ordered", 36, y2);
    doc.autoTable({
      startY: y2 + 6, head: [["Item #", "Vendor Item", "Description", "Note"]], body: other.map(l => [pdfSafe(l.item), pdfSafe(l.vendor), pdfSafe(descFor(l)), pdfSafe(S.notes[l.key])]),
      theme: "grid", styles: { font: "helvetica", fontSize: 8.5, cellPadding: 3.5, lineColor: [215, 216, 219], lineWidth: 0.5, textColor: [23, 24, 27] },
      headStyles: { fillColor: [90, 92, 98], textColor: 255, fontStyle: "bold" },
      columnStyles: { 0: { cellWidth: 48 }, 1: { cellWidth: 78 }, 2: { cellWidth: 210 } }, margin: { left: 36, right: 36, bottom: 46 },
    });
  }
  const rc = retailChanges();
  if (rc.length) {
    let y3 = doc.lastAutoTable.finalY + 24;
    if (y3 > Hh - 100) { doc.addPage(); y3 = 50; }
    doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(23, 24, 27); doc.text("* Retail price changes", 36, y3);
    doc.autoTable({
      startY: y3 + 6, head: [["Item #", "Vendor Item", "Description", "Report retail", "New retail"]],
      body: rc.map(l => [pdfSafe(l.item), pdfSafe(l.vendor), pdfSafe(descFor(l)), l.retail ? money(l.retail) : "", money(S.retail[l.key])]),
      theme: "grid", styles: { font: "helvetica", fontSize: 8.5, cellPadding: 3.5, lineColor: [215, 216, 219], lineWidth: 0.5, textColor: [23, 24, 27] },
      headStyles: { fillColor: [90, 92, 98], textColor: 255, fontStyle: "bold" }, tableWidth: 496,
      columnStyles: { 0: { cellWidth: 48 }, 1: { cellWidth: 78 }, 2: { cellWidth: 210 }, 3: { cellWidth: 80, halign: "right" }, 4: { cellWidth: 80, halign: "right", fontStyle: "bold" } },
      margin: { left: 36, right: 36, bottom: 46 },
    });
  }
  const n = doc.internal.getNumberOfPages();
  for (let p = 1; p <= n; p++) {
    doc.setPage(p); doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.setTextColor(23, 24, 27);
    doc.text(SPECIAL, 36, Hh - 24);
    doc.setFont("helvetica", "normal"); doc.setTextColor(110);
    doc.text(pdfSafe(`${S.vendorName} #${S.vendorNo}  ·  page ${p} of ${n}`), W - 36, Hh - 24, { align: "right" });
  }
  deliverOrder(doc.output("blob"), baseName(), ".pdf", "application/pdf");
});

/* ---------- paper worksheet: the whole sheet, with empty boxes to write in ---------- */
const SORT_LABEL = { desc: "description A-Z", ytd: "best sellers this year", ly: "best sellers last year", oh: "most on hand", recent: "most recent sale",
  newest: "newest items", oldest: "oldest items", ordered: "ordered first" };
function buildWorksheet() {
  const { jsPDF } = window.jspdf; const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "letter", compress: true });
  const W = doc.internal.pageSize.getWidth(), PH = doc.internal.pageSize.getHeight();
  const M = 24, TOP = 26, BOTTOM = 34, START1 = 120;
  const INK = [23, 24, 27], GREY = [110, 112, 118], RULE = [70, 72, 76], LIGHT = [205, 206, 209], BAND = [245, 245, 246];
  const HS = 14, HD = 11, HO = 21, HEAD_H = 13 + 12, SECTION = 14, BLANKS = 6;
  const H = S.header, yr = reportYear(), { by, units, dollars } = sums();
  const list = visibleLines();
  const left = S.lines.length - list.length;
  const why = [];
  if (view.q.trim()) why.push(`search "${view.q.trim()}"`);
  if (view.onlyOrdered) why.push("ordered items only");
  if (view.hideInactive && !view.q.trim()) why.push("items with no stock or sales left off");
  const scope = S.newVendor ? "New vendor, not in Counterpoint yet: no stock or sales history." : `Stock and sales from the report printed ${S.printed}.  ` +
    (left > 0 ? `${list.length} of ${S.lines.length} items (${why.join(", ") || "filtered"}).` : `All ${S.lines.length} items.`) +
    (SORT_LABEL[view.sort] ? `  Sorted by ${SORT_LABEL[view.sort]}.` : "");

  // ---- first-page header: fields print what was typed, or a line to write on
  if (logoData) doc.addImage(logoData, "PNG", M, 14, 43, 46);
  doc.setTextColor(...INK); doc.setFont("helvetica", "bold"); doc.setFontSize(15); doc.text("Order Split Worksheet", M + 54, 30);
  doc.setFontSize(12); doc.text(pdfSafe(`${S.vendorName}   #${S.vendorNo}`), M + 54, 46);
  doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(...GREY); doc.text(pdfSafe(scope), M + 54, 58);
  const V = S.vendor || {}, vl = [[V.address, V.city].filter(Boolean).join(", "), [V.phone && `Phone ${V.phone}`, V.fax && `Fax ${V.fax}`].filter(Boolean).join("  ·  "),
    [V.email, V.rep && `Rep: ${V.rep}`].filter(Boolean).join("  ·  ")].map(pdfSafe).filter(Boolean);
  if (vl.length) {
    doc.setFontSize(7); doc.text("VENDOR", W - M - 250, 18);
    doc.setFontSize(8); doc.setTextColor(...INK); vl.forEach((t, i) => doc.text(doc.splitTextToSize(t, 250)[0], W - M - 250, 28 + i * 10));
  }
  const field = (label, value, x, w) => {
    doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.setTextColor(...GREY); doc.text(label.toUpperCase(), x, 76);
    if (value) { doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(...INK); doc.text(doc.splitTextToSize(value, w - 8)[0], x, 90); }
    else { doc.setDrawColor(...RULE); doc.setLineWidth(0.6); doc.line(x, 92, x + w - 12, 92); }
  };
  field("PO#", pdfSafe(H.po), M, 104); field("By", pdfSafe(H.by), M + 104, 104);
  field("Order date", fmtFull(H.orderDate), M + 208, 92); field("Ship date", fmtFull(H.shipDate), M + 300, 92); field("Cancel date", fmtFull(H.cancelDate), M + 392, 92);
  const st = SHIP_TO.find(x => x[0] === H.shipTo), sx = M + 484;
  doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.setTextColor(...GREY); doc.text("SHIP TO", sx, 76);
  doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(...INK);
  if (st) { doc.text(BILL_TO[0], sx, 90); doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.text(st[2], sx, 100); }
  else { doc.setDrawColor(150); doc.setLineWidth(0.5); doc.line(sx, 96, W - M, 96); }                 // not chosen yet: a line to write the address on
  doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.setTextColor(...GREY);
  const hn = pdfSafe(H.note);
  doc.text(hn ? doc.splitTextToSize(`Note: ${hn}`, 470)[0] : "OH = on hand.  YTD = sold this year.  LY = sold last year.  Last sold = last sale at that store.  Write each store's quantity in its Order box; Qty is the line total.", M, 111);

  // ---- table pieces
  const colW = [42, 186, 36, 36].concat(Array(18).fill(22), [48]);
  const columnStyles = Object.fromEntries(colW.map((w, i) => [i, { cellWidth: w }]));
  const sub = (content, extra) => ({ content, styles: Object.assign({ fontSize: 7.5, minCellHeight: 12, fillColor: [228, 229, 231], textColor: INK }, extra) });
  const mkHead = () => [
    [{ content: "Item", colSpan: 4, styles: { halign: "left" } }].concat(STORES.map(c => ({ content: `${c} · ${NAMES[c]}`, colSpan: 3 })), [{ content: "Total", colSpan: 3 }, { content: "" }]),
    [sub("Item #", { halign: "left" }), sub("Description", { halign: "left" }), sub("Retail"), sub("$Cost")]
      .concat(...Array.from({ length: 6 }, () => [sub("OH"), sub("YTD"), sub("LY", { textColor: GREY })]), [sub("First sold")]),
  ];
  const S1 = { minCellHeight: HS, fillColor: BAND }, S2 = { minCellHeight: HD, fontSize: 7, cellPadding: { top: 1, bottom: 1, left: 2, right: 2 } }, S3 = { minCellHeight: HO };
  const stockCells = (st, bold) => st ? [
    { content: String(st.oh), styles: Object.assign({ fontStyle: "bold" }, S1, st.oh < 0 ? { textColor: [190, 0, 0] } : {}) },
    { content: String(st.ytd), styles: Object.assign({ fontStyle: "bold" }, S1) },
    { content: String(st.ly), styles: Object.assign({ textColor: GREY }, S1) }] : [{ content: "", styles: S1 }, { content: "", styles: S1 }, { content: "", styles: S1 }];
  const orderRow = (l, noteText) => {
    const q = (l && S.qty[l.key]) || {}, lq = l ? lineQty(l.key) : 0;
    return [noteText ? { content: `Note: ${noteText}`, colSpan: 3, styles: Object.assign({ halign: "left", fontSize: 7.5, fontStyle: "italic" }, S3) }
                     : { content: "Note:", colSpan: 3, rule: 26, styles: Object.assign({ halign: "left", fontSize: 7, textColor: GREY }, S3) },
      { content: "Order", styles: Object.assign({ halign: "right", fontStyle: "bold" }, S3) }]
      .concat(STORES.map(c => ({ content: q[c] ? String(q[c]) : "", colSpan: 3, box: true, styles: Object.assign({ fontStyle: "bold", fontSize: 11 }, S3) })),
        [{ content: lq ? String(lq) : "", colSpan: 3, box: true, tag: "Qty", styles: Object.assign({ fontStyle: "bold", fontSize: 11 }, S3) },
         { content: l && packOf(l) > 1 ? `Pack ${packOf(l)}` : "", styles: Object.assign({ fontSize: 7, textColor: GREY }, S3) }])
      .map(c => Object.assign(c, { end: true }));
  };
  const itemGroup = l => {
    const x = !!l.extra, t = x ? null : tot(l), cost = lineCost(l);
    const r1 = [{ content: pdfSafe(l.item), styles: Object.assign({ fontStyle: "bold", halign: "left" }, S1) },
      { content: pdfSafe(l.desc) + (l.nLines > 1 ? ` (${l.line} of ${l.nLines})` : "") + (x ? " (new)" : ""), styles: Object.assign({ fontStyle: "bold", halign: "left" }, S1) },
      { content: lineRetail(l) ? money(lineRetail(l)) : "", styles: Object.assign({ halign: "right" }, S1) },
      { content: cost ? money(cost) : "", styles: Object.assign({ halign: "right" }, S1) }]
      .concat(...STORES.map(c => stockCells(l.stores && l.stores[c])), stockCells(t), [{ content: fmtDate(l.firstSale), styles: Object.assign({ halign: "right", fontSize: 7.5 }, S1) }]);
    const r2 = [{ content: "", styles: S2 },
      { content: pdfSafe(l.vendor + (flagText(l) ? "  ·  " + flagText(l) : "")), styles: Object.assign({}, S2, { halign: "left", fontSize: 6.5, textColor: GREY }) },
      { content: "", styles: S2 }, { content: "Last sold", styles: Object.assign({}, S2, { halign: "right", fontSize: 6.5, textColor: GREY }) }]
      .concat(STORES.map(c => { const d = l.stores && l.stores[c] && l.stores[c].last;
        return { content: fmtDate(d), colSpan: 3, styles: Object.assign({}, S2, d && +d.slice(0, 4) < yr ? { textColor: GREY } : {}) }; }),
        [{ content: "", colSpan: 3, styles: S2 }, { content: "", styles: S2 }]);
    return { h: HS + HD + HO, rows: [r1, r2, orderRow(l, pdfSafe(S.notes[l.key]))] };
  };
  const blankGroup = () => {
    const W1 = Object.assign({}, S1, { fillColor: [255, 255, 255] });
    const r1 = [{ content: "", rule: 3, styles: W1 }, { content: "", rule: 3, styles: W1 }, { content: "", rule: 3, styles: W1 }, { content: "", rule: 3, styles: W1 }]
      .concat(Array(18).fill(0).map(() => ({ content: "", styles: W1 })), [{ content: "", styles: W1 }]);
    const r2 = [{ content: "", styles: S2 }, { content: "Vendor item:", rule: 46, styles: Object.assign({}, S2, { halign: "left", fontSize: 6.5, textColor: GREY }) }, { content: "", styles: S2 },
      { content: "", styles: S2 }].concat(STORES.map(() => ({ content: "", colSpan: 3, styles: S2 })), [{ content: "", colSpan: 3, styles: S2 }, { content: "", styles: S2 }]);
    return { h: HS + HD + HO, rows: [r1, r2, orderRow(null, "")] };
  };
  const groups = list.concat(S.extra).map(itemGroup);
  const section = { h: SECTION, rows: [[{ content: S.newVendor ? "More new items" : "New items not on the report", colSpan: 23, end: true, styles: { halign: "left", fontStyle: "bold", fontSize: 8, minCellHeight: SECTION, fillColor: [228, 229, 231] } }]] };
  for (let i = 0; i < BLANKS; i++) { const g = blankGroup(); if (i === 0) { g.h += section.h; g.rows = section.rows.concat(g.rows); } groups.push(g); }
  groups.push({ h: HO, rows: [[{ content: "Total units by store", colSpan: 3, styles: Object.assign({ halign: "right", fontStyle: "bold" }, S3) }, { content: "", styles: S3 }]
    .concat(STORES.map(c => ({ content: by[c] ? String(by[c]) : "", colSpan: 3, box: true, styles: Object.assign({ fontStyle: "bold", fontSize: 11 }, S3) })),
      [{ content: units ? String(units) : "", colSpan: 3, box: true, tag: "Qty", styles: Object.assign({ fontStyle: "bold", fontSize: 11 }, S3) }, { content: "", styles: S3 }])] });

  // ---- lay groups onto pages so an item's three rows never split
  const pages = [[]]; let room = PH - BOTTOM - START1 - HEAD_H;
  for (const g of groups) {
    if (g.h > room && pages[pages.length - 1].length) { pages.push([]); room = PH - BOTTOM - TOP - HEAD_H; }
    pages[pages.length - 1].push(g); room -= g.h;
  }
  const edge = c => { doc.setDrawColor(...RULE); doc.setLineWidth(0.7); doc.line(c.x, c.y, c.x, c.y + c.height); };
  pages.forEach((pg, pi) => {
    if (pi) doc.addPage();
    doc.autoTable({
      startY: pi ? TOP : START1, head: mkHead(), body: [].concat(...pg.map(g => g.rows)), theme: "grid", pageBreak: "avoid", rowPageBreak: "avoid",
      margin: { left: M, right: M, top: TOP, bottom: 12 }, tableWidth: W - 2 * M, columnStyles,
      styles: { font: "helvetica", fontSize: 8.5, cellPadding: { top: 1.5, bottom: 1.5, left: 2, right: 2 }, lineColor: LIGHT, lineWidth: 0.3, textColor: INK,
        valign: "middle", halign: "center", overflow: "ellipsize" },
      headStyles: { fillColor: [47, 49, 54], textColor: 255, fontStyle: "bold", fontSize: 8, minCellHeight: 13 },
      didDrawCell: d => {
        const c = d.cell, raw = (c.raw && typeof c.raw === "object") ? c.raw : {}, i = d.column.index;
        if (i === 22 || (i >= 4 && (i - 4) % 3 === 0)) edge(c);
        if (d.section !== "body") return;
        if (raw.box) {
          doc.setDrawColor(...RULE); doc.setLineWidth(0.8); doc.roundedRect(c.x + 2.5, c.y + 2, c.width - 5, c.height - 4, 2, 2);
          if (raw.tag && !c.text.join("")) { doc.setFont("helvetica", "normal"); doc.setFontSize(5.5); doc.setTextColor(...GREY); doc.text(raw.tag, c.x + 5, c.y + 8); }
        }
        if (raw.rule) { doc.setDrawColor(...LIGHT); doc.setLineWidth(0.5); doc.line(c.x + raw.rule, c.y + c.height - 4, c.x + c.width - 4, c.y + c.height - 4); }
        if (raw.end) { doc.setDrawColor(...RULE); doc.setLineWidth(0.9); doc.line(c.x, c.y + c.height, c.x + c.width, c.y + c.height); }
      },
    });
  });
  const y = doc.lastAutoTable.finalY + 14;
  doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(...INK);
  if (units) doc.text(`Order total at cost:  ${money(dollars)}`, W - M, y, { align: "right" });
  else { doc.text("Order total at cost:  $", W - M - 96, y, { align: "right" }); doc.setDrawColor(...RULE); doc.setLineWidth(0.6); doc.line(W - M - 92, y + 2, W - M, y + 2); }
  const n = doc.internal.getNumberOfPages();
  for (let p = 1; p <= n; p++) {
    doc.setPage(p); doc.setFont("helvetica", "bold"); doc.setFontSize(7.5); doc.setTextColor(...INK); doc.text(SPECIAL, M, PH - 14);
    doc.setFont("helvetica", "normal"); doc.setTextColor(...GREY);
    doc.text(pdfSafe(`${S.vendorName} #${S.vendorNo}  ·  worksheet  ·  page ${p} of ${n}`), W - M, PH - 14, { align: "right" });
  }
  return { doc, planned: pages.length, items: list.length + S.extra.length };
}
$("worksheetPdf").addEventListener("click", () => {
  if (!window.jspdf) { toast("The PDF tools are still loading. Try again in a moment."); return; }
  toast("Building the worksheet…", 60000);
  setTimeout(() => {
    try {
      const { doc } = buildWorksheet();
      $("toast").hidden = true;
      deliver(doc.output("blob"), safeName(`${S.vendorName} ${S.vendorNo} Worksheet ${S.header.orderDate || today()}`) + ".pdf", "application/pdf");
    } catch (e) { toast("Couldn't build the worksheet. " + (e && e.message ? e.message : "")); }
  }, 40);
});

$("exportXlsx").addEventListener("click", () => {
  const ls = orderedLines();
  if (!ls.length) { toast("Nothing to export yet: type some quantities first."); return; }
  if (!window.XLSX) { toast("The Excel tools are still loading. Try again in a moment."); return; }
  if (!confirmIssues()) return;
  const H = S.header, [stName, stAddr] = shipToText(), V = S.vendor || {};
  const rows = [
    [`Order Split — ${S.vendorName} (#${S.vendorNo})`],
    ...[["Vendor address", [V.address, V.city].filter(Boolean).join(", ")], ["Vendor phone", V.phone], ["Vendor fax", V.fax], ["Vendor e-mail", V.email], ["Vendor rep", V.rep]].filter(r => r[1]),
    ["PO#", H.po, "", "By", H.by],
    ["Order date", fmtFull(H.orderDate), "", "Ship date", fmtFull(H.shipDate), "", "Cancel date", fmtFull(H.cancelDate)],
    ["Ship to", `${stName}${stAddr ? ", " + stAddr : ""}`],
    ["Bill to", BILL_TO.join(", ")],
    ["Note", H.note],
    S.newVendor ? ["Vendor status", "New vendor: not in Counterpoint yet. New items are marked NEW."] : ["Inventory report", `Restocking List printed ${S.printed}`],
    [],
    ["Item #", "Vendor Item", "Description", "Retail", "$Cost", "C", "NH", "LH", "D", "SV", "Qty", "$ Total", "Note"],
  ];
  const first = rows.length + 1;
  ls.forEach(l => { const q = S.qty[l.key] || {}; rows.push([l.item, l.vendor, descFor(l), lineRetail(l), lineCost(l), ...STORES.map(s => q[s] || null), null, null, (S.notes[l.key] || "").trim() || null]); });
  const last = rows.length;
  rows.push(["", "", "Total", null, null, null, null, null, null, null, null, null]);
  rows.push([]); rows.push([SPECIAL]);
  const other = allLines().filter(l => !lineQty(l.key) && (S.notes[l.key] || "").trim());
  if (other.length) {
    rows.push([]); rows.push(["Notes on items not ordered"]); rows.push(["Item #", "Vendor Item", "Description", "Note"]);
    other.forEach(l => rows.push([l.item, l.vendor, descFor(l), S.notes[l.key].trim()]));
  }
  const rc = retailChanges(); let rcFirst = 0;
  if (rc.length) {
    rows.push([]); rows.push(["Retail price changes"]); rows.push(["Item #", "Vendor Item", "Description", "Report retail", "New retail"]);
    rcFirst = rows.length + 1; rc.forEach(l => rows.push([l.item, l.vendor, descFor(l), l.retail || null, S.retail[l.key]]));
  }
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const cur = "$#,##0.00";
  for (let r = rcFirst; rcFirst && r < rcFirst + rc.length; r++) { if (ws[`D${r}`]) ws[`D${r}`].z = cur; if (ws[`E${r}`]) ws[`E${r}`].z = cur; }
  for (let r = first; r <= last; r++) {
    const l = ls[r - first], lq = lineQty(l.key);
    ws[`K${r}`] = { t: "n", v: lq, f: `SUM(F${r}:J${r})` };
    ws[`L${r}`] = { t: "n", v: lq * lineCost(l), f: `K${r}*E${r}`, z: cur };
    if (ws[`D${r}`]) ws[`D${r}`].z = cur; if (ws[`E${r}`]) ws[`E${r}`].z = cur;
  }
  const t = last + 1, { by, units, dollars } = sums();
  "FGHIJ".split("").forEach((col, i) => { ws[`${col}${t}`] = { t: "n", v: by[STORES[i]], f: `SUM(${col}${first}:${col}${last})` }; });
  ws[`K${t}`] = { t: "n", v: units, f: `SUM(K${first}:K${last})` };
  ws[`L${t}`] = { t: "n", v: dollars, f: `SUM(L${first}:L${last})`, z: cur };
  ws["!cols"] = [10, 16, 36, 9, 9, 6, 6, 6, 6, 6, 7, 11, 40].map(w => ({ wch: w }));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Order Split");
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  deliverOrder(new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), baseName(), ".xlsx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
});

$("saveDraftFile").addEventListener("click", () => {
  const data = JSON.stringify(Object.assign({ app: "order-split", fileVersion: 1 }, S));
  deliver(new Blob([data], { type: "application/json" }), baseName() + " draft.json", "application/json");
});

/* ---------- start-up ---------- */
(async () => {
  try { const s = await store.kvGet("settings"); if (s) settings = Object.assign(settings, s); } catch (e) { /* defaults */ }
  applyTextSize();
  settings.vendors = (settings.vendors && typeof settings.vendors === "object") ? settings.vendors : {};
  settings.sg = cleanSg(settings.sg); sgSummary();
  $("wrongBrowser").hidden = !(isMacSafari && !settings.safariOk);
  await autoInit(); await ordInit();
  listDrafts();
  try { const b = await (await fetch("logo.png")).blob(); const r = new FileReader(); r.onload = () => { logoData = r.result; }; r.readAsDataURL(b); } catch (e) { /* export without logo */ }
})();
if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.js";
const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
if (standalone) $("installHint").hidden = true;
$("copyAddr").addEventListener("click", () => { const u = location.origin + location.pathname;
  (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(() => toast("Address copied. Open Chrome and paste it into the address bar.", 7000), () => toast(u, 12000)); });
$("safariOk").addEventListener("click", () => { settings.safariOk = true; saveSettings(); $("wrongBrowser").hidden = true; });
let installEvt = null;                                // Chrome offers this once the app can be installed
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; $("installBtn").hidden = false; });
$("installBtn").addEventListener("click", async () => { if (!installEvt) return; const ev = installEvt; installEvt = null; $("installBtn").hidden = true;
  try { ev.prompt(); await ev.userChoice; } catch (e) { /* dismissed */ } });
window.addEventListener("appinstalled", () => { $("installBtn").hidden = true; toast("Installed. From now on open Order Split from the Dock or Launchpad.", 8000); });
const offline = $("offline");
const setOffline = (ok, text) => { offline.classList.toggle("ok", ok); offline.querySelector("span").textContent = text; };
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").then(reg => {
    const watch = w => w && w.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) $("updateBtn").hidden = false; });
    if (reg.waiting && navigator.serviceWorker.controller) $("updateBtn").hidden = false;
    reg.addEventListener("updatefound", () => watch(reg.installing));
    $("updateBtn").addEventListener("click", () => { flushSave(); (reg.waiting || {}).postMessage && reg.waiting.postMessage("skip"); setTimeout(() => location.reload(), 400); });
  }).catch(() => setOffline(false, "Offline mode isn't available from this address"));
  navigator.serviceWorker.ready.then(() => setOffline(true, `Ready to work offline · v${VERSION}`));
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (!reloading && $("updateBtn").hidden === false) { reloading = true; location.reload(); } });
} else setOffline(false, "This browser can't run offline");
}
