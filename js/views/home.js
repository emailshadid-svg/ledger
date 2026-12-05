// Home, the More menu, and placeholders for screens coming in the next step.
import { esc, fmtAED, today, monthKey, monthLabel } from "../util.js";
import { txns, netWorth, mainCategoryOf, accounts } from "../data.js";
import { barList, MORE } from "../ui.js";
import { txnListHTML, wireTxnList } from "./txns.js";
import { homeBudgetCard } from "./budgets.js";
import { homeDueCard, wireRows } from "./recurring.js";

export const homeView = {
  title: "Home",
  render(view) {
    const m = monthKey(today()), all = txns();
    let inc = 0, exp = 0; const byCat = {};
    for (const t of all) {
      if (monthKey(t.date) !== m) continue;
      if (t.type === "income") inc += +t.aed || 0;
      else if (t.type === "expense") { exp += +t.aed || 0; const c = mainCategoryOf(t.categoryId)?.name || "Uncategorised"; byCat[c] = (byCat[c] || 0) + (+t.aed || 0); }
    }
    const top = Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, value]) => ({ label, value }));
    view.innerHTML = `
      ${!accounts().length ? `<div class="note">Welcome! Start by adding your accounts under <a href="#/accounts">Accounts</a>, then add entries with <b>＋</b>.</div>` : ""}
      ${homeDueCard()}
      <div class="kpis">
        <div class="kpi"><small>Spent in ${esc(monthLabel(m))}</small><b class="out">${esc(fmtAED(exp))}</b></div>
        <div class="kpi"><small>Income in ${esc(monthLabel(m))}</small><b class="in">${esc(fmtAED(inc))}</b></div>
        <div class="kpi"><small>Saved this month</small><b class="${inc - exp >= 0 ? "in" : "out"}">${esc(fmtAED(inc - exp))}</b></div>
        <div class="kpi"><small>Net worth</small><b>${esc(fmtAED(netWorth()))}</b></div>
      </div>
      ${homeBudgetCard()}
      <div class="card"><h3>Top spending this month</h3>${top.length ? barList(top, v => fmtAED(v)) : `<div class="empty small">No spending recorded this month.</div>`}</div>
      <div class="card"><h3>Recent entries</h3><div class="list" id="recent"></div><a class="more-link" href="#/txns">All transactions ›</a></div>`;
    const recent = all.slice(0, 8), el = view.querySelector("#recent");
    el.innerHTML = txnListHTML(recent, 8); wireTxnList(el, recent, 8);
    const dc = view.querySelector(".duecard"); if (dc) wireRows(dc);
  }
};

export const moreView = {
  title: "More",
  render(view) {
    view.innerHTML = `<div class="card list">${MORE.map(([k, l]) => `<a class="accrow" href="#/${k}"><span><b>${l}</b></span><span class="chev">›</span></a>`).join("")}</div>`;
  }
};

export const soon = title => ({
  title,
  render(view) {
    view.innerHTML = `<div class="card"><h3>${esc(title)}</h3><p class="muted">This screen is part of step 3.4 and comes next. Your accounts and entries already feed into it.</p></div>`;
  }
});
