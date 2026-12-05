// Budgets: a monthly amount per category (main and sub), budget against actual for a month or a year.
import { $, esc, fmtAED, today, monthKey, monthLabel, toast } from "../util.js";
import { categoryTree, budgets, budgetOf, setBudget, spending } from "../data.js";
import { openSheet, closeSheet } from "../ui.js";

// Budget lines for a period: months = how many months of budget apply (1 for a month, 12 for a year).
export function budgetLines(from, to, months) {
  const spent = spending(from, to), byCat = {};
  for (const b of budgets()) byCat[b.categoryId] = +b.amount;
  const lines = [], unbudgeted = [];
  for (const m of categoryTree("expense")) {
    const subs = m.subs.filter(s => byCat[s.id]).map(s => line(s, byCat[s.id] * months, spent[s.id] || 0));
    const own = byCat[m.id];
    const subSum = m.subs.reduce((n, s) => n + (byCat[s.id] || 0), 0);
    if (own || subSum) {
      lines.push({ ...line(m, (own || subSum) * months, spent[m.id] || 0), subs, implied: !own, subsOver: own && subSum > own });
    } else if (spent[m.id]) unbudgeted.push({ name: m.name, spent: spent[m.id] });
  }
  if (spent.none) unbudgeted.push({ name: "Uncategorised", spent: spent.none });
  const budget = lines.reduce((n, l) => n + l.budget, 0), used = lines.reduce((n, l) => n + l.spent, 0);
  return { lines, unbudgeted, budget, spent: used, other: unbudgeted.reduce((n, u) => n + u.spent, 0) };
}
function line(c, budget, spent) {
  const pct = budget ? spent / budget : 0;
  return { id: c.id, name: c.name, budget, spent, pct, status: pct > 1.0001 ? "over" : pct >= 0.9 ? "warn" : "ok" };
}

const bar = (pct, status) => `<div class="bar ${status}"><span style="width:${Math.min(100, pct * 100).toFixed(1)}%"></span></div>`;
const leftText = l => l.spent > l.budget ? `<span class="out">${esc(fmtAED(l.spent - l.budget))} over</span>` : `${esc(fmtAED(l.budget - l.spent))} left`;

const state = { mode: "month", month: "", year: "" };
export const budgetsView = {
  title: "Budgets",
  render(view) {
    state.month ||= monthKey(today()); state.year ||= today().slice(0, 4);
    const isMonth = state.mode === "month";
    const from = isMonth ? state.month + "-01" : state.year + "-01-01", to = isMonth ? state.month + "-31" : state.year + "-12-31";
    const r = budgetLines(from, to, isMonth ? 1 : 12);
    const hasBudgets = budgets().length > 0;
    const curYear = today().slice(0, 4), monthsSoFar = +today().slice(5, 7);
    const pace = !isMonth && state.year === curYear && monthsSoFar < 12 ? r.budget / 12 * monthsSoFar : null;
    view.innerHTML = `
      <div class="seg">${["month", "year"].map(m => `<button type="button" data-mode="${m}" class="${state.mode === m ? "on transfer" : ""}">${m === "month" ? "Month" : "Year"}</button>`).join("")}</div>
      <div class="period"><button class="iconbtn" id="prev" aria-label="Previous">‹</button><b>${esc(isMonth ? monthLabel(state.month) : state.year)}</b><button class="iconbtn" id="next" aria-label="Next">›</button></div>
      <button class="btn wide top0" id="editB">${hasBudgets ? "Edit budgets" : "+ Set budgets"}</button>
      ${!hasBudgets ? `<div class="empty">No budgets yet. Press <b>+ Set budgets</b> and enter a monthly amount for the categories you want to track. Leave the rest empty.</div>` : `
      <div class="card"><div class="barlab"><span>Spent in budgeted categories</span><b>${esc(fmtAED(r.spent))} of ${esc(fmtAED(r.budget))}</b></div>
        ${bar(r.budget ? r.spent / r.budget : 0, r.spent > r.budget ? "over" : r.spent >= r.budget * 0.9 ? "warn" : "ok")}
        <p class="muted small">${r.spent > r.budget ? `<span class="out">${esc(fmtAED(r.spent - r.budget))} over budget</span>` : `${esc(fmtAED(r.budget - r.spent))} left`}
        ${pace != null ? ` · budget so far this year (${monthsSoFar} month${monthsSoFar > 1 ? "s" : ""}): ${esc(fmtAED(pace))}` : ""}
        ${r.other ? ` · ${esc(fmtAED(r.other))} spent in categories without a budget` : ""}</p></div>
      <div class="card list">${r.lines.map(l => `
        <div class="bline"><div class="barlab"><span><b>${esc(l.name)}</b>${l.status === "over" ? ` <span class="tag over">Over</span>` : l.status === "warn" ? ` <span class="tag warn">Nearly</span>` : ""}</span><b>${esc(fmtAED(l.spent))} / ${esc(fmtAED(l.budget))}</b></div>
          ${bar(l.pct, l.status)}<p class="muted small">${leftText(l)}${l.implied ? " · budget is the total of its sub-categories" : ""}${l.subsOver ? ` · <span class="warnc">sub-category budgets add up to more than ${esc(l.name)}'s budget</span>` : ""}</p>
          ${l.subs.map(s => `<div class="bsub"><div class="barlab"><span>${esc(s.name)}${s.status === "over" ? ` <span class="tag over">Over</span>` : s.status === "warn" ? ` <span class="tag warn">Nearly</span>` : ""}</span><b>${esc(fmtAED(s.spent))} / ${esc(fmtAED(s.budget))}</b></div>${bar(s.pct, s.status)}<p class="muted small">${leftText(s)}</p></div>`).join("")}
        </div>`).join("")}</div>
      ${r.unbudgeted.length ? `<div class="grouphead"><span>Spent without a budget</span><span>${esc(fmtAED(r.other))}</span></div>
        <div class="card list">${r.unbudgeted.sort((a, b) => b.spent - a.spent).map(u => `<div class="accrow"><span><b>${esc(u.name)}</b></span><b>${esc(fmtAED(u.spent))}</b></div>`).join("")}</div>` : ""}`}`;
    view.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => { state.mode = b.dataset.mode; this.render(view); });
    const step = d => {
      if (isMonth) { const [y, m] = state.month.split("-").map(Number), dt = new Date(y, m - 1 + d, 1); state.month = dt.getFullYear() + "-" + String(dt.getMonth() + 1).padStart(2, "0"); }
      else state.year = String(+state.year + d);
      this.render(view);
    };
    $("#prev").onclick = () => step(-1); $("#next").onclick = () => step(1);
    $("#editB").onclick = openBudgetForm;
  }
};

// Summary card for Home: this month's budget and the categories over or nearly over.
export function homeBudgetCard() {
  if (!budgets().length) return "";
  const m = monthKey(today()), r = budgetLines(m + "-01", m + "-31", 1);
  const flagged = r.lines.flatMap(l => [l, ...l.subs]).filter(l => l.status !== "ok").sort((a, b) => b.pct - a.pct).slice(0, 4);
  return `<div class="card"><h3>Budget this month</h3>
    <div class="barlab"><span>${esc(fmtAED(r.spent))} of ${esc(fmtAED(r.budget))}</span><b>${r.spent > r.budget ? `<span class="out">${esc(fmtAED(r.spent - r.budget))} over</span>` : esc(fmtAED(r.budget - r.spent)) + " left"}</b></div>
    ${bar(r.budget ? r.spent / r.budget : 0, r.spent > r.budget ? "over" : r.spent >= r.budget * 0.9 ? "warn" : "ok")}
    ${flagged.map(l => `<p class="small" style="margin:8px 0 0"><span class="tag ${l.status}">${l.status === "over" ? "Over" : "Nearly"}</span> ${esc(l.name)}: ${esc(fmtAED(l.spent))} of ${esc(fmtAED(l.budget))}</p>`).join("")}
    <a class="more-link" href="#/budgets">Budgets ›</a></div>`;
}

function openBudgetForm() {
  const tree = categoryTree("expense");
  const val = id => budgetOf(id)?.amount ?? "";
  openSheet(`
    <h2>Monthly budgets</h2>
    <p class="muted small">Enter a monthly amount in AED for the categories you want to track; leave the rest empty. A main category's budget covers everything in it. You can also set limits for its sub-categories.</p>
    <form id="bf">${tree.map(m => `
      <div class="bedit"><label class="bmain">${esc(m.name)}<input type="number" inputmode="decimal" step="any" min="0" data-b="${esc(m.id)}" value="${esc(val(m.id))}" placeholder="—"></label>
        ${m.subs.map(s => `<label class="bsubl">${esc(s.name)}<input type="number" inputmode="decimal" step="any" min="0" data-b="${esc(s.id)}" value="${esc(val(s.id))}" placeholder="—"></label>`).join("")}
      </div>`).join("")}
      <p class="hint" id="btot"></p>
      <div class="row-btns sticky-btns"><button class="btn" type="submit">Save budgets</button><button class="btn sec" type="button" id="bx">Cancel</button></div>
    </form>`);
  const total = () => {
    let t = 0;
    for (const m of tree) {
      const own = +document.querySelector(`[data-b="${m.id}"]`).value || 0;
      const subs = m.subs.reduce((n, s) => n + (+document.querySelector(`[data-b="${s.id}"]`).value || 0), 0);
      t += own || subs;
    }
    $("#btot").textContent = `Total monthly budget: ${fmtAED(t)}`;
  };
  $("#bf").oninput = total; total();
  $("#bx").onclick = closeSheet;
  $("#bf").onsubmit = e => {
    e.preventDefault();
    document.querySelectorAll("[data-b]").forEach(i => setBudget(i.dataset.b, i.value === "" ? 0 : Math.round(+i.value * 100) / 100));
    closeSheet(); toast("Budgets saved");
  };
}
