// Loans: money you lent, one loan account per person. Lending is a transfer to the person;
// a repayment is a transfer back. The balance is what they still owe you.
import { $, esc, fmtMoney, fmtAED, today, dayLabel, round2, toast } from "../util.js";
import { rec, all, accounts, balances, rate, put } from "../data.js";
import { openSheet, closeSheet } from "../ui.js";

const people = () => accounts().filter(a => a.type === "loan");
const moneyAccounts = ccy => accounts().filter(a => !a.archived && ["bank", "cash", "card", "deposit"].includes(a.type) && (!ccy || a.currency === ccy));

// Lent, repaid and last date for each person.
function history(id) {
  let lent = 0, repaid = 0, last = "";
  for (const t of all("txn")) {
    if (t.type !== "transfer") continue;
    if (t.toAccountId === id) lent += t.toAmount != null ? +t.toAmount : +t.amount;
    else if (t.accountId === id) repaid += +t.amount;
    else continue;
    if (t.date > last) last = t.date;
  }
  return { lent, repaid, last };
}

export const loansView = {
  title: "Money owed to me",
  render(view) {
    const bal = balances(), list = people().filter(p => !p.archived);
    const owing = list.filter(p => (bal[p.id] || 0) > 0.004).sort((a, b) => (bal[b.id] || 0) * rate(b.currency) - (bal[a.id] || 0) * rate(a.currency));
    const settled = list.filter(p => (bal[p.id] || 0) <= 0.004);
    const total = owing.reduce((s, p) => s + bal[p.id] * rate(p.currency), 0);
    const row = p => {
      const h = history(p.id), b = bal[p.id] || 0;
      return `<button class="accrow" data-acc="${esc(p.id)}"><span><b>${esc(p.name)}</b><small>lent ${esc(fmtMoney(h.lent + (+p.opening || 0), p.currency, 0))} · repaid ${esc(fmtMoney(h.repaid, p.currency, 0))}${h.last ? " · last " + esc(dayLabel(h.last)) : ""}</small></span>
        <b class="${b > 0.004 ? "" : "muted"}">${b > 0.004 ? esc(fmtMoney(b, p.currency)) : "paid back"}</b></button>`;
    };
    view.innerHTML = `
      <div class="kpi big"><small>Still owed to you</small><b>${esc(fmtAED(total))}</b><small>${owing.length} ${owing.length === 1 ? "person" : "people"}, in AED at your rates</small></div>
      <div class="row-btns top0"><button class="btn" id="lend">+ Lend or pay for someone</button><button class="btn sec" id="repay" ${owing.length ? "" : "disabled"}>Record repayment</button></div>
      <div class="grouphead"><span>Owe you</span><span>${owing.length}</span></div>
      <div class="card list">${owing.length ? owing.map(row).join("") : `<div class="empty small">Nobody owes you money.</div>`}</div>
      ${settled.length ? `<div class="grouphead"><span>Paid back</span><span>${settled.length}</span></div><div class="card list">${settled.map(row).join("")}</div>` : ""}
      <p class="muted small">Tap a person to see every amount lent and repaid. To hide someone, open them and archive the account.</p>`;
    $("#lend").onclick = () => openLendForm();
    $("#repay").onclick = () => openRepayForm();
    view.querySelectorAll("[data-acc]").forEach(b => b.onclick = () => location.hash = "#/account/" + b.dataset.acc);
  }
};

const accOpts = (list, sel) => list.map(a => `<option value="${esc(a.id)}" ${a.id === sel ? "selected" : ""}>${esc(a.name)} (${esc(a.currency)})</option>`).join("");

export function openLendForm(personId = "") {
  const money = moneyAccounts();
  if (!money.length) return toast("Add a bank or cash account first");
  const ps = people().filter(p => !p.archived);
  openSheet(`
    <h2>Lend or pay for someone</h2>
    <form id="lf" autocomplete="off">
      <label>Person<select id="lp"><option value="new">＋ New person…</option>${ps.map(p => `<option value="${esc(p.id)}" ${p.id === personId ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
      <label id="lnLab">Name<input id="ln" placeholder="e.g. Khalid"></label>
      <label>Paid from<select id="lfrom">${accOpts(money)}</select></label>
      <div class="grid2">
        <label>Amount<input id="la" type="number" inputmode="decimal" step="0.01" min="0" required></label>
        <label>Date<input id="ld" type="date" required value="${today()}"></label>
      </div>
      <label>Note<input id="lno" placeholder="optional, e.g. School fee Term 2"></label>
      <p class="hint" id="lh"></p>
      <div class="row-btns"><button class="btn" type="submit">Save</button><button class="btn sec" type="button" id="lx">Cancel</button></div>
    </form>`);
  const sync = () => {
    const p = rec($("#lp").value), isNew = $("#lp").value === "new";
    $("#lnLab").hidden = !isNew;
    const cur = $("#lfrom").value;
    const list = moneyAccounts(p ? p.currency : "");
    $("#lfrom").innerHTML = accOpts(list, cur);
    $("#lh").textContent = p ? `${p.name} owes you ${fmtMoney(balances()[p.id] || 0, p.currency)} now.` : "A loan account is created for this person.";
  };
  $("#lp").onchange = sync; sync();
  if ($("#lp").value === "new") setTimeout(() => $("#ln").focus(), 60); else setTimeout(() => $("#la").focus(), 60);
  $("#lx").onclick = closeSheet;
  $("#lf").onsubmit = e => {
    e.preventDefault();
    const from = rec($("#lfrom").value); if (!from) return toast("Choose the account it was paid from");
    const amount = round2($("#la").value); if (!(amount > 0)) return toast("Enter the amount");
    let p = rec($("#lp").value);
    if (!p) {
      const name = $("#ln").value.trim(); if (!name) return toast("Enter the person's name");
      p = accounts().find(a => a.name.toLowerCase() === name.toLowerCase());
      if (p && p.type !== "loan") return toast("An account with that name exists; use a different name");
      p ||= put({ kind: "account", name, type: "loan", currency: from.currency, opening: 0, zakah: true, archived: false, note: "" });
    }
    put({ kind: "txn", type: "transfer", date: $("#ld").value, amount, accountId: from.id, toAccountId: p.id, toAmount: null, categoryId: null,
      payee: "Lent / paid for " + p.name, note: $("#lno").value.trim(), aed: round2(amount * rate(from.currency)) });
    if (p.archived) put({ ...p, archived: false });
    closeSheet(); toast("Saved");
  };
}

export function openRepayForm(personId = "") {
  const bal = balances();
  const ps = people().filter(p => !p.archived && (bal[p.id] || 0) > 0.004);
  if (!ps.length) return toast("Nobody owes you money");
  openSheet(`
    <h2>Record repayment</h2>
    <form id="rf" autocomplete="off">
      <label>Person<select id="rp">${ps.map(p => `<option value="${esc(p.id)}" ${p.id === personId ? "selected" : ""}>${esc(p.name)} (owes ${esc(fmtMoney(bal[p.id], p.currency))})</option>`).join("")}</select></label>
      <label>Received into<select id="rto"></select></label>
      <div class="grid2">
        <label>Amount<input id="ra" type="number" inputmode="decimal" step="0.01" min="0" required autofocus></label>
        <label>Date<input id="rd" type="date" required value="${today()}"></label>
      </div>
      <button class="linkbtn" type="button" id="rall" style="text-align:left;padding:6px 0">Paid back in full</button>
      <label>Note<input id="rno" placeholder="optional"></label>
      <div class="row-btns"><button class="btn" type="submit">Save</button><button class="btn sec" type="button" id="rx">Cancel</button></div>
    </form>`);
  const sync = () => { const p = rec($("#rp").value), cur = $("#rto").value; $("#rto").innerHTML = accOpts(moneyAccounts(p.currency), cur); };
  $("#rp").onchange = sync; sync();
  $("#rall").onclick = () => { $("#ra").value = round2(bal[$("#rp").value]); };
  $("#rx").onclick = closeSheet;
  $("#rf").onsubmit = e => {
    e.preventDefault();
    const p = rec($("#rp").value), to = rec($("#rto").value);
    if (!to) return toast(`Add a bank or cash account in ${p.currency} first`);
    const amount = round2($("#ra").value); if (!(amount > 0)) return toast("Enter the amount");
    if (amount > round2(bal[p.id]) + 0.001) return toast(`${p.name} only owes ${fmtMoney(bal[p.id], p.currency)}`);
    put({ kind: "txn", type: "transfer", date: $("#rd").value, amount, accountId: p.id, toAccountId: to.id, toAmount: null, categoryId: null,
      payee: "Repaid by " + p.name, note: $("#rno").value.trim(), aed: round2(amount * rate(p.currency)) });
    closeSheet(); toast(amount >= round2(bal[p.id]) ? `${p.name} has paid you back in full` : "Saved");
  };
}
