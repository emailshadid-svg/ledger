// App shell: navigation (bottom bar on phones, side menu on laptops), screens, pop-up sheets.
import { $, $$, esc } from "./util.js";
import { sync } from "./session.js";
import { rec } from "./data.js";

const NAV = [
  ["home", "Home", "M3 11l9-8 9 8v10h-6v-6H9v6H3z"],
  ["txns", "Transactions", "M4 6h16M4 12h16M4 18h10"],
  ["add", "Add", "M12 5v14M5 12h14"],
  ["accounts", "Accounts", "M3 7h18v12H3zM3 11h18M7 15h4"],
  ["more", "More", "M5 12h.01M12 12h.01M19 12h.01"]
];
export const MORE = [
  ["budgets", "Budgets"], ["recurring", "Recurring"], ["stocks", "Stocks"], ["loans", "Money owed to me"], ["reports", "Reports"], ["networth", "Net worth"], ["zakah", "Zakah"], ["settings", "Settings"]
];
const icon = d => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

let views = {}, onAdd = () => {};
export function mountShell({ routes, add }) {
  views = routes; onAdd = add;
  document.body.innerHTML = `
  <div class="shell">
    <nav class="side" aria-label="Main">
      <div class="brand">Ledger</div>
      ${NAV.filter(n => n[0] !== "add" && n[0] !== "more").map(n => `<a href="#/${n[0]}" data-nav="${n[0]}">${icon(n[2])}<span>${n[1]}</span></a>`).join("")}
      ${MORE.map(([k, l]) => `<a href="#/${k}" data-nav="${k}"><span class="dot"></span><span>${l}</span></a>`).join("")}
      <button class="btn side-add" data-act="add">${icon(NAV[2][2])} Add entry</button>
    </nav>
    <div class="main">
      <header class="top"><h1 id="title">Ledger</h1>
        <button class="sync" id="syncChip" title="Sync status"></button>
        <button class="iconbtn" id="lockBtn" title="Lock now" aria-label="Lock now">${icon("M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4")}</button>
      </header>
      <main id="view"></main>
    </div>
    <nav class="bottom" aria-label="Main">
      ${NAV.map(n => n[0] === "add"
        ? `<button class="addbtn" data-act="add" aria-label="Add entry">${icon(n[2])}</button>`
        : `<a href="#/${n[0]}" data-nav="${n[0]}">${icon(n[2])}<span>${n[1]}</span></a>`).join("")}
    </nav>
  </div>
  <div class="sheet-wrap" id="sheetWrap"><div class="sheet" id="sheet" role="dialog" aria-modal="true"></div></div>
  <div id="toast"></div>`;
  $$("[data-act=add]").forEach(b => b.onclick = () => onAdd());
  $("#sheetWrap").addEventListener("click", e => { if (e.target.id === "sheetWrap") closeSheet(); });
  addEventListener("keydown", e => { if (e.key === "Escape") closeSheet(); });
  addEventListener("hashchange", render);
  $("#syncChip").onclick = () => { location.hash = "#/settings"; };
  sync.listeners.add(kind => { renderSync(); if (kind === "data" && !sheetOpen()) render(); });
  renderSync();
  render();
}

export function render() {
  const view = $("#view"); if (!view) return;
  const [name = "home", ...params] = location.hash.replace(/^#\/?/, "").split("/");
  const v = views[name] || views.home;
  const base = (name === "account" && rec(params[0])?.type === "loan") ? "loans" : ({ account: "accounts", stock: "stocks", import: "txns", xlimport: "settings", tradeimport: "stocks" }[name] || name);
  const navKey = MORE.some(m => m[0] === base) ? (matchMedia("(min-width: 900px)").matches ? base : "more") : base;
  $$("[data-nav]").forEach(a => a.classList.toggle("on", a.dataset.nav === navKey || a.dataset.nav === name));
  $("#title").textContent = v.title || "Ledger";
  const scroll = view.dataset.route === location.hash ? scrollY : 0;
  view.dataset.route = location.hash;
  view.innerHTML = "";
  v.render(view, ...params.map(decodeURIComponent));
  if (scroll) scrollTo(0, scroll);
}

const SYNC_TEXT = {
  idle: ["", "Not synced yet"], syncing: ["busy", "Syncing…"], synced: ["ok", "Synced"],
  offline: ["warn", "Offline · saved here"], reconnect: ["bad", "Reconnect OneDrive"], error: ["bad", "Sync problem"]
};
export function renderSync() {
  const c = $("#syncChip"); if (!c) return;
  const [cls, txt] = SYNC_TEXT[sync.status] || SYNC_TEXT.idle;
  c.className = "sync " + cls; c.innerHTML = `<i></i><span>${esc(txt)}</span>`;
  c.title = sync.error || txt;
}

// ---- sheets (pop-up forms) ----
export function openSheet(html) {
  const s = $("#sheet"); s.innerHTML = html; $("#sheetWrap").classList.add("on");
  document.body.classList.add("noscroll");
  const f = s.querySelector("[autofocus]"); if (f) setTimeout(() => f.focus(), 50);
  return s;
}
export function closeSheet() { $("#sheetWrap")?.classList.remove("on"); document.body.classList.remove("noscroll"); }
export const sheetOpen = () => $("#sheetWrap")?.classList.contains("on");

export function confirmSheet(title, text, okLabel = "Delete", danger = true) {
  return new Promise(res => {
    const s = openSheet(`<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p>
      <div class="row-btns"><button class="btn ${danger ? "danger" : ""}" data-ok>${esc(okLabel)}</button><button class="btn sec" data-no>Cancel</button></div>`);
    s.querySelector("[data-ok]").onclick = () => { closeSheet(); res(true); };
    s.querySelector("[data-no]").onclick = () => { closeSheet(); res(false); };
  });
}

// Simple bar list used on several screens.
export function barList(items, fmt) {
  const max = Math.max(1, ...items.map(i => Math.abs(i.value)));
  return items.map(i => `<div class="barrow"><div class="barlab"><span>${esc(i.label)}</span><b>${esc(fmt(i.value))}</b></div>
    <div class="bar"><span style="width:${(Math.abs(i.value) / max * 100).toFixed(1)}%"></span></div></div>`).join("");
}
