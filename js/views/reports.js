// Reports: month by month, spending by category, and one year against another. All in AED; transfers are left out.
import { $, esc, fmtAED, today, monthLabel } from "../util.js";
import { all, rec, categoryName } from "../data.js";

const state = { tab: "months", year: "", catYear: "", catMonth: "", yA: "", yB: "", samePeriod: true };
const pct = (v, max) => max ? Math.max(0, Math.min(100, v / max * 100)).toFixed(1) : 0;
const years = () => { const ys = new Set(all("txn").map(t => t.date.slice(0, 4))); ys.add(today().slice(0, 4)); return [...ys].sort().reverse(); };
const flows = () => all("txn").filter(t => t.type === "income" || t.type === "expense");
const mainOf = id => { const c = rec(id); return c ? (c.parentId ? rec(c.parentId) || c : c) : null; };

export const reportsView = {
  title: "Reports",
  render(view) {
    state.year ||= today().slice(0, 4); state.catYear ||= state.year;
    const ys = years(); state.yA ||= ys[0]; state.yB ||= ys[1] || String(+ys[0] - 1);
    view.innerHTML = `<div class="seg">${[["months", "Month by month"], ["cats", "Categories"], ["yoy", "Year vs year"]].map(([k, l]) =>
      `<button type="button" data-tab="${k}" class="${state.tab === k ? "on transfer" : ""}">${l}</button>`).join("")}</div><div id="rep"></div>`;
    view.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { state.tab = b.dataset.tab; this.render(view); });
    const el = $("#rep"), redraw = () => this.render(view);
    if (state.tab === "months") months(el, ys, redraw); else if (state.tab === "cats") cats(el, ys, redraw); else yoy(el, ys, redraw);
  }
};

const yearSelect = (id, sel, ys) => `<select id="${id}">${ys.map(y => `<option ${y === sel ? "selected" : ""}>${y}</option>`).join("")}</select>`;
const legend = items => `<div class="legend">${items.map(([cls, l]) => `<span><i class="${cls}"></i>${esc(l)}</span>`).join("")}</div>`;

// ---------- month by month ----------
function months(el, ys, redraw) {
  const y = state.year, rows = [];
  for (let m = 1; m <= 12; m++) {
    const key = y + "-" + String(m).padStart(2, "0");
    if (key > today().slice(0, 7)) break;
    rows.push({ key, inc: 0, exp: 0 });
  }
  for (const t of flows()) {
    const r = rows.find(r => r.key === t.date.slice(0, 7)); if (!r) continue;
    if (t.type === "income") r.inc += +t.aed || 0; else r.exp += +t.aed || 0;
  }
  while (rows.length && !rows[0].inc && !rows[0].exp) rows.shift(); // skip empty months before the first entry
  const inc = rows.reduce((s, r) => s + r.inc, 0), exp = rows.reduce((s, r) => s + r.exp, 0);
  const max = Math.max(1, ...rows.map(r => Math.max(r.inc, r.exp)));
  const active = rows.filter(r => r.inc || r.exp).length || 1;
  el.innerHTML = `
    <div class="filters f2">${yearSelect("ry", y, ys)}<span></span></div>
    <div class="kpis">
      <div class="kpi"><small>Income ${esc(y)}</small><b class="in">${esc(fmtAED(inc))}</b></div>
      <div class="kpi"><small>Spending ${esc(y)}</small><b class="out">${esc(fmtAED(exp))}</b></div>
      <div class="kpi"><small>Saved</small><b class="${inc - exp >= 0 ? "in" : "out"}">${esc(fmtAED(inc - exp))}</b></div>
      <div class="kpi"><small>Average spending a month</small><b>${esc(fmtAED(exp / active))}</b></div>
    </div>
    <div class="card">${legend([["k-in", "Income"], ["k-out", "Spending"]])}
      ${rows.length ? rows.slice().reverse().map(r => `<div class="mrow">
        <div class="barlab"><span><b>${esc(monthLabel(r.key))}</b></span><span class="small ${r.inc - r.exp >= 0 ? "in" : "out"}">saved ${esc(fmtAED(r.inc - r.exp))}</span></div>
        <div class="pair"><div class="hbar k-in" title="Income ${esc(monthLabel(r.key))}: ${esc(fmtAED(r.inc))}"><span style="width:${pct(r.inc, max)}%"></span></div><b>${esc(fmtAED(r.inc))}</b></div>
        <div class="pair"><div class="hbar k-out" title="Spending ${esc(monthLabel(r.key))}: ${esc(fmtAED(r.exp))}"><span style="width:${pct(r.exp, max)}%"></span></div><b>${esc(fmtAED(r.exp))}</b></div>
      </div>`).join("") : `<div class="empty small">No months yet.</div>`}
    </div>`;
  $("#ry").onchange = e => { state.year = e.target.value; redraw(); };
}

// ---------- by category ----------
function cats(el, ys, redraw) {
  const y = state.catYear, m = state.catMonth;
  const inPeriod = t => t.date.slice(0, 4) === y && (!m || t.date.slice(5, 7) === m);
  const groups = { expense: {}, income: {} };
  for (const t of flows()) {
    if (!inPeriod(t)) continue;
    const main = mainOf(t.categoryId), mk = main?.id || "none", v = +t.aed || 0;
    const g = groups[t.type][mk] ||= { name: main?.name || "Uncategorised", total: 0, subs: {} };
    g.total += v;
    const sk = t.categoryId && t.categoryId !== mk ? t.categoryId : "_direct";
    g.subs[sk] = (g.subs[sk] || 0) + v;
  }
  const list = type => Object.values(groups[type]).sort((a, b) => b.total - a.total);
  const block = (type, title) => {
    const l = list(type), total = l.reduce((s, g) => s + g.total, 0), max = Math.max(1, ...l.map(g => g.total));
    return `<div class="grouphead"><span>${title}</span><span>${esc(fmtAED(total))}</span></div>
      <div class="card list">${l.length ? l.map(g => `<details class="crow"><summary>
        <div class="barlab"><span><b>${esc(g.name)}</b> <span class="muted small">${total ? Math.round(g.total / total * 100) : 0}%</span></span><b>${esc(fmtAED(g.total))}</b></div>
        <div class="hbar ${type === "income" ? "k-in" : "k-out"}" title="${esc(g.name)}: ${esc(fmtAED(g.total))}"><span style="width:${pct(g.total, max)}%"></span></div></summary>
        ${Object.entries(g.subs).sort((a, b) => b[1] - a[1]).map(([id, v]) => `<div class="barlab csub"><span>${esc(id === "_direct" ? g.name + " (no sub-category)" : categoryName(id))}</span><b>${esc(fmtAED(v))}</b></div>`).join("")}
      </details>`).join("") : `<div class="empty small">Nothing recorded.</div>`}</div>`;
  };
  const monthsOpt = ["", "01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"];
  el.innerHTML = `
    <div class="filters f2">${yearSelect("cy", y, ys)}<select id="cm">${monthsOpt.map(k => `<option value="${k}" ${k === m ? "selected" : ""}>${k ? monthLabel(y + "-" + k).slice(0, 3) : "Whole year"}</option>`).join("")}</select></div>
    <p class="muted small">Tap a category to see its sub-categories.</p>
    ${block("expense", "Spending")}${block("income", "Income")}`;
  $("#cy").onchange = e => { state.catYear = e.target.value; redraw(); };
  $("#cm").onchange = e => { state.catMonth = e.target.value; redraw(); };
}

// ---------- year vs year ----------
function yoy(el, ys, redraw) {
  const a = state.yA, b = state.yB, curYear = today().slice(0, 4);
  const partial = (a === curYear || b === curYear) && state.samePeriod;
  const cut = today().slice(5); // MM-DD
  const keep = t => !partial || t.date.slice(5) <= cut;
  const sums = { [a]: { inc: 0, exp: 0, cat: {} }, [b]: { inc: 0, exp: 0, cat: {} } };
  for (const t of flows()) {
    const y = t.date.slice(0, 4); if (!sums[y] || !keep(t)) continue;
    const v = +t.aed || 0;
    if (t.type === "income") sums[y].inc += v;
    else { sums[y].exp += v; const main = mainOf(t.categoryId), k = main?.name || "Uncategorised"; sums[y].cat[k] = (sums[y].cat[k] || 0) + v; }
  }
  const names = [...new Set([...Object.keys(sums[a].cat), ...Object.keys(sums[b].cat)])].sort((x, y) => (sums[a].cat[y] || 0) - (sums[a].cat[x] || 0));
  const max = Math.max(1, ...names.flatMap(n => [sums[a].cat[n] || 0, sums[b].cat[n] || 0]));
  const change = (x, y, moreIsGood = false) => {
    const d = x - y, p = y ? Math.round(d / y * 100) : null;
    const up = moreIsGood ? "in" : "out", down = moreIsGood ? "out" : "in";
    return `<span class="${d > 0.5 ? up : d < -0.5 ? down : "muted"}">${d > 0.5 ? "▲ +" : d < -0.5 ? "▼ −" : ""}${esc(fmtAED(Math.abs(d)))}${p != null && Math.abs(d) > 0.5 ? ` (${p > 0 ? "+" : ""}${p}%)` : ""}</span>`;
  };
  el.innerHTML = `
    <div class="filters f2">${yearSelect("ya", a, ys)}${yearSelect("yb", b, ys.concat(ys.includes(b) ? [] : [b]))}</div>
    ${a === curYear || b === curYear ? `<label class="check" style="margin:0 0 12px"><input type="checkbox" id="ysp" ${state.samePeriod ? "checked" : ""}> Compare the same part of each year (1 Jan – ${esc(new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" }))})</label>` : ""}
    <div class="card"><div class="kv">
      <span></span><b class="muted">${esc(a)} vs ${esc(b)}</b>
      <span>Income</span><b>${esc(fmtAED(sums[a].inc))} · ${change(sums[a].inc, sums[b].inc, true)}</b>
      <span>Spending</span><b>${esc(fmtAED(sums[a].exp))} · ${change(sums[a].exp, sums[b].exp)}</b>
      <span>Saved</span><b>${esc(fmtAED(sums[a].inc - sums[a].exp))} vs ${esc(fmtAED(sums[b].inc - sums[b].exp))}</b>
    </div></div>
    <div class="card">${legend([["k-cur", a], ["k-prev", b]])}
      ${names.length ? names.map(n => { const x = sums[a].cat[n] || 0, y = sums[b].cat[n] || 0; return `<div class="mrow">
        <div class="barlab"><span><b>${esc(n)}</b></span><span class="small">${change(x, y)}</span></div>
        <div class="pair"><div class="hbar k-cur" title="${esc(n)} ${esc(a)}: ${esc(fmtAED(x))}"><span style="width:${pct(x, max)}%"></span></div><b>${esc(fmtAED(x))}</b></div>
        <div class="pair"><div class="hbar k-prev" title="${esc(n)} ${esc(b)}: ${esc(fmtAED(y))}"><span style="width:${pct(y, max)}%"></span></div><b>${esc(fmtAED(y))}</b></div></div>`; }).join("")
      : `<div class="empty small">No spending in these years.</div>`}
      <p class="muted small">▲ red = spent more in ${esc(a)} than ${esc(b)}; ▼ green = spent less.</p></div>`;
  $("#ya").onchange = e => { state.yA = e.target.value; redraw(); };
  $("#yb").onchange = e => { state.yB = e.target.value; redraw(); };
  const sp = $("#ysp"); if (sp) sp.onchange = e => { state.samePeriod = e.target.checked; redraw(); };
}
