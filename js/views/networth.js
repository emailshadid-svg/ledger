// Net worth history: a snapshot of every account at the end of each month, saved by the app itself
// the first time it's opened in a new month. Year-end = the December snapshot.
import { $, esc, fmtAED, today, isoDate, monthLabel, toast } from "../util.js";
import { all, rec, accounts, balances, rate, put, positions, netWorth, typeLabel } from "../data.js";
import { openSheet, closeSheet, confirmSheet } from "../ui.js";

const monthEnd = key => { const [y, m] = key.split("-").map(Number); return isoDate(new Date(y, m, 0, 12)); };
const prevMonth = key => { const [y, m] = key.split("-").map(Number); const d = new Date(y, m - 2, 1, 12); return isoDate(d).slice(0, 7); };
export const snapshots = () => all("snapshot").sort((a, b) => a.month.localeCompare(b.month));

// Every account's value at the end of a month, in AED (brokers include their shares at the latest prices).
function takeSnapshot(month, estimated = false) {
  const end = monthEnd(month), bal = balances(end);
  const shares = {};
  for (const p of positions({ list: all("trade").filter(t => t.date <= end) }).list) shares[p.accountId] = (shares[p.accountId] || 0) + p.value;
  const items = accounts().map(a => {
    const own = (bal[a.id] || 0) + (shares[a.id] || 0);
    return { id: a.id, name: a.name, type: a.type, currency: a.currency, value: Math.round(own * 100) / 100, aed: Math.round(own * rate(a.currency) * 100) / 100 };
  }).filter(i => Math.abs(i.aed) >= 0.01);
  const total = Math.round(items.reduce((s, i) => s + i.aed, 0) * 100) / 100;
  // A fixed id per month, so two devices saving the same month keep one snapshot.
  return put({ id: "snap-" + month, kind: "snapshot", month, date: end, total, items, estimated, takenOn: today() });
}

// Called when the app opens: save last month's snapshot if it's missing.
export function ensureSnapshots() {
  const last = prevMonth(today().slice(0, 7));
  const first = [...all("txn"), ...all("trade")].reduce((m, t) => t.date < m ? t.date : m, "9999").slice(0, 7);
  const endMs = new Date(monthEnd(last) + "T23:59:59").getTime();
  if (first > last && !accounts().some(a => a.createdAt && a.createdAt <= endMs)) return; // nothing existed back then
  if (!rec("snap-" + last)) takeSnapshot(last);
}

// Fill months with no snapshot, from the first entry up to last month (values use today's prices and rates).
function backfill() {
  const last = prevMonth(today().slice(0, 7));
  const first = [...all("txn"), ...all("trade")].reduce((m, t) => t.date < m ? t.date : m, "9999").slice(0, 7);
  let n = 0;
  for (let m = first; m <= last && m !== "9999"; m = nextMonth(m)) if (!rec("snap-" + m)) { takeSnapshot(m, true); n++; }
  return n;
}
const nextMonth = key => { const [y, m] = key.split("-").map(Number); return isoDate(new Date(y, m, 1, 12)).slice(0, 7); };

const state = { view: "monthly" };
export const networthView = {
  title: "Net worth",
  render(view) {
    const now = netWorth(), list = snapshots();
    const shown = state.view === "yearly" ? list.filter(s => s.month.endsWith("-12")) : list;
    const lastSnap = list[list.length - 1];
    const yearStart = list.find(s => s.month === (+today().slice(0, 4) - 1) + "-12");
    const chg = (a, b) => { const d = a - b; return `<span class="${d >= 0 ? "in" : "out"}">${d >= 0 ? "▲ +" : "▼ −"}${esc(fmtAED(Math.abs(d)))}</span>`; };
    const pts = shown.slice(-24);
    view.innerHTML = `
      <div class="kpi big"><small>Net worth today</small><b>${esc(fmtAED(now))}</b>
        <small>${lastSnap ? `since ${esc(monthLabel(lastSnap.month))}: ${chg(now, lastSnap.total)}` : "The first snapshot is saved at the end of this month."}${yearStart ? ` · this year: ${chg(now, yearStart.total)}` : ""}</small></div>
      <div class="seg">${[["monthly", "Monthly"], ["yearly", "Year-end"]].map(([k, l]) => `<button type="button" data-v="${k}" class="${state.view === k ? "on transfer" : ""}">${l}</button>`).join("")}</div>
      ${pts.length ? `<div class="card"><h3>${state.view === "yearly" ? "Net worth at each year-end" : "Net worth at each month-end"}${pts.length < shown.length ? " (last 24)" : ""}</h3>
        ${lineChart(pts, s => state.view === "yearly" ? s.month.slice(0, 4) : monthLabel(s.month).slice(0, 3))}</div>` : ""}
      ${state.view === "yearly" ? yearTable(list) : ""}
      <div class="card list">${shown.length ? shown.slice().reverse().map((s, i, arr) => {
        const prev = arr[i + 1];
        return `<button class="accrow" data-snap="${esc(s.id)}"><span><b>${esc(state.view === "yearly" ? "End of " + s.month.slice(0, 4) : monthLabel(s.month))}</b><small>${prev ? chg(s.total, prev.total) : "first snapshot"}${s.estimated ? " · estimated" : ""}</small></span><b>${esc(fmtAED(s.total))}</b></button>`;
      }).join("") : `<div class="empty small">${state.view === "yearly" ? "No year-end snapshots yet." : "No snapshots yet. Ledger saves one automatically at the end of each month."}</div>`}</div>
      <button class="btn sec wide" id="fill">Fill in past months from my entries</button>
      <p class="muted small">Snapshots are saved automatically the first time you open Ledger in a new month. Filling in past months (useful after moving in your old data) works them out from your entries, using today's share prices and exchange rates, so they're marked "estimated".</p>`;
    view.querySelectorAll("[data-v]").forEach(b => b.onclick = () => { state.view = b.dataset.v; this.render(view); });
    view.querySelectorAll("[data-snap]").forEach(b => b.onclick = () => openSnap(rec(b.dataset.snap)));
    $("#fill").onclick = async () => {
      if (!(await confirmSheet("Fill in past months?", "Months that already have a snapshot are kept as they are.", "Fill in", false))) return;
      const n = backfill(); toast(n ? `Added ${n} month${n > 1 ? "s" : ""}` : "Nothing to fill in");
    };
  }
};

// Year by year: net worth at each year-end, its change, and income, expenses and savings from your entries.
// Entries start in 2020, so earlier years show net worth only.
function yearTable(list) {
  const ys = list.filter(s => s.month.endsWith("-12")).sort((a, b) => a.month.localeCompare(b.month));
  if (!ys.length) return "";
  const txns = all("txn");
  const flows = y => {
    let inc = 0, exp = 0, any = false;
    for (const t of txns) {
      if (!t.date || t.date.slice(0, 4) !== y) continue;
      any = true;
      if (t.type === "income") inc += +t.aed || 0; else if (t.type === "expense") exp += +t.aed || 0;
    }
    return { inc, exp, any };
  };
  const signed = v => `<span class="${v < 0 ? "out" : "in"}">${v < 0 ? "−" : "+"}${esc(fmtAED(Math.abs(v)))}</span>`;
  const rows = ys.map((s, i) => {
    const y = s.month.slice(0, 4), f = flows(y), prev = ys[i - 1];
    const change = prev ? s.total - prev.total : null;
    const saved = f.any ? f.inc - f.exp : null;
    const pct = f.any && f.inc > 0 ? Math.round(saved / f.inc * 100) + "%" : "–";
    return `<tr data-snap="${esc(s.id)}"><td><b>${y}</b></td><td>${esc(fmtAED(s.total))}</td>
      <td>${change == null ? "–" : signed(change)}</td>
      <td>${f.any ? esc(fmtAED(f.inc)) : "–"}</td><td>${f.any ? esc(fmtAED(f.exp)) : "–"}</td>
      <td>${saved == null ? "–" : signed(saved)}</td><td>${pct}</td></tr>`;
  }).join("");
  return `<div class="card"><h3>Year by year</h3>
    <div class="hscroll"><table class="chk"><tr><th>Year-end</th><th>Net worth</th><th>Change</th><th>Income</th><th>Expenses</th><th>Saved</th><th>Saving rate</th></tr>${rows}</table></div>
    <p class="muted small">Change in net worth includes share prices and exchange rates, so it isn't only what you saved. Tap a year to see each account. Income and expenses come from your entries, which start in 2020.</p></div>`;
}

function openSnap(s) {
  const groups = {};
  for (const i of s.items || []) (groups[typeLabel(i.type)] ||= []).push(i);
  openSheet(`
    <h2>${esc(monthLabel(s.month))}</h2>
    <p class="muted small">Balances at the end of the month${s.estimated ? " (estimated from your entries)" : `, saved ${esc(s.takenOn || "")}`}.</p>
    ${Object.entries(groups).map(([g, list]) => `<h3 style="margin:14px 0 6px">${esc(g)}</h3><div class="kv">${list.map(i => `<span>${esc(i.name)}${i.currency !== "AED" ? ` <span class="muted">(${esc(i.currency)} ${esc(i.value.toLocaleString("en-US"))})</span>` : ""}</span><b class="${i.aed < 0 ? "out" : ""}">${esc(fmtAED(i.aed))}</b>`).join("")}</div>`).join("")}
    <div class="kv" style="margin-top:12px"><span class="kvt">Net worth</span><b>${esc(fmtAED(s.total))}</b></div>
    <div class="row-btns"><button class="btn sec" id="sc">Close</button></div>`);
  $("#sc").onclick = closeSheet;
}

// A simple line chart (SVG): scaled between the lowest and highest values so changes are visible.
function lineChart(pts, label) {
  const W = 600, H = 170, L = 8, R = 8, T = 12, B = 22;
  const vals = pts.map(p => p.total), lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.1 || Math.abs(hi) * 0.05 || 1;
  const y0 = lo - pad, y1 = hi + pad;
  const x = i => pts.length === 1 ? W / 2 : L + i * (W - L - R) / (pts.length - 1);
  const y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const every = Math.ceil(pts.length / 8);
  return `<svg class="nwchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Net worth over time">
    <line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis"/>
    <polyline points="${pts.map((p, i) => x(i).toFixed(1) + "," + y(p.total).toFixed(1)).join(" ")}" class="ln"/>
    ${pts.map((p, i) => `<g><circle cx="${x(i).toFixed(1)}" cy="${y(p.total).toFixed(1)}" r="9" class="hit"><title>${esc(monthLabel(p.month))}: ${esc(fmtAED(p.total))}</title></circle><circle cx="${x(i).toFixed(1)}" cy="${y(p.total).toFixed(1)}" r="3.5" class="dot"/></g>`).join("")}
  </svg>
  <div class="nwlabels">${pts.map((p, i) => `<span style="left:${(x(i) / W * 100).toFixed(2)}%">${i % every === 0 || i === pts.length - 1 ? esc(label(p)) : ""}</span>`).join("")}</div>
  <div class="barlab small muted"><span>low ${esc(fmtAED(lo))}</span><span>high ${esc(fmtAED(hi))}</span></div>`;
}
