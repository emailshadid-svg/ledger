// Accounts: grouped balances, one account's entries, and the add/edit form.
import { $, esc, fmtMoney, fmtAED, round2, toast } from "../util.js";
import { rec, accounts, balances, rate, netWorth, put, remove, isUsedAccount, txns, currencies, ACCOUNT_TYPES, typeLabel } from "../data.js";
import { openSheet, closeSheet, confirmSheet } from "../ui.js";
import { txnListHTML, wireTxnList, openTxnForm } from "./txns.js";
import { positions, trades, cashAccountOf } from "../data.js";
import { tradeListHTML, wireTradeList, openTradeForm } from "./stocks.js";
import { openLendForm, openRepayForm } from "./loans.js";

const owedLike = t => t === "card";
// Accounts a broker's trades can be paid from: bank, cash or deposit accounts in the same currency.
export const payFromOptions = (ccy, exceptId) => accounts().filter(x => !x.archived && x.id !== exceptId && ["bank", "cash", "deposit"].includes(x.type) && x.currency === ccy);
const sharesWorth = id => positions().list.filter(p => p.accountId === id).reduce((s, p) => s + p.value, 0);

export const accountsView = {
  title: "Accounts",
  render(view) {
    const bal = balances(), list = accounts();
    const active = list.filter(a => !a.archived), archived = list.filter(a => a.archived);
    let html = `<div class="kpi big"><small>Net worth</small><b>${esc(fmtAED(netWorth()))}</b><small>all accounts, in AED at your rates · <a href="#/networth">history ›</a></small></div>
      <button class="btn wide" id="addAcc">+ Add account</button>`;
    for (const [type, label] of ACCOUNT_TYPES) {
      const group = active.filter(a => a.type === type); if (!group.length) continue;
      const sum = group.reduce((s, a) => s + ((bal[a.id] || 0) + sharesWorth(a.id)) * rate(a.currency), 0);
      html += `<div class="grouphead"><span>${esc(label)}</span><span>${esc(fmtAED(sum))}</span></div><div class="card list">`;
      for (const a of group) html += accRow(a, bal[a.id] || 0);
      html += `</div>`;
    }
    if (archived.length) {
      html += `<details class="archived"><summary>Archived accounts (${archived.length})</summary><div class="card list">${archived.map(a => accRow(a, bal[a.id] || 0)).join("")}</div></details>`;
    }
    if (!list.length) html += `<div class="empty">No accounts yet. Add your bank accounts, cash, cards and brokers.</div>`;
    view.innerHTML = html;
    $("#addAcc").onclick = () => openAccountForm();
    view.querySelectorAll("[data-acc]").forEach(b => b.onclick = () => location.hash = "#/account/" + b.dataset.acc);
  }
};
function accRow(a, b) {
  const right = owedLike(a.type)
    ? `<b class="${b < 0 ? "out" : ""}">${b < 0 ? esc(fmtMoney(-b, a.currency)) + " owed" : esc(fmtMoney(b, a.currency))}</b>`
    : `<b>${esc(fmtMoney(b, a.currency))}</b>`;
  let sub = a.currency !== "AED" ? `≈ ${fmtAED(b * rate(a.currency))}` : (a.zakah ? "" : "not counted for Zakah");
  if (a.type === "broker") sub = `cash · plus shares worth ${fmtMoney(sharesWorth(a.id), a.currency, 0)}`;
  return `<button class="accrow" data-acc="${esc(a.id)}"><span><b>${esc(a.name)}</b><small>${esc(sub)}</small></span>${right}</button>`;
}

export const accountView = {
  title: "Account",
  render(view, id) {
    const a = rec(id);
    if (!a) { view.innerHTML = `<div class="empty">This account no longer exists. <a href="#/accounts">Back to accounts</a></div>`; return; }
    const b = balances()[a.id] || 0;
    const list = txns().filter(t => t.accountId === a.id || t.toAccountId === a.id);
    document.getElementById("title").textContent = a.name;
    view.innerHTML = `
      <a class="back" href="#/accounts">‹ Accounts</a>
      <div class="kpi big"><small>${esc(typeLabel(a.type))} · ${esc(a.currency)}${a.archived ? " · archived" : ""}</small>
        <b>${owedLike(a.type) && b < 0 ? esc(fmtMoney(-b, a.currency)) + " owed" : esc(fmtMoney(b, a.currency))}</b>
        <small>${a.currency !== "AED" ? "≈ " + esc(fmtAED(b * rate(a.currency))) + " · " : ""}${a.zakah ? "counts for Zakah" : "not counted for Zakah"}</small></div>
      <div class="row-btns"><button class="btn" id="addHere">+ Add entry</button><button class="btn sec" id="editAcc">Edit account</button></div>
      <div class="card list" id="al"></div>`;
    const al = $("#al"); al.innerHTML = txnListHTML(list); wireTxnList(al, list);
    if (a.type === "broker") {
      const ps = positions().list.filter(p => p.accountId === a.id && p.qty > 0);
      const worth = ps.reduce((s, p) => s + p.value, 0);
      const tr = trades().filter(t => t.accountId === a.id);
      const pf = rec(a.payFrom);
      al.insertAdjacentHTML("beforebegin", `<div class="kpis"><div class="kpi"><small>Cash at broker</small><b>${esc(fmtMoney(b, a.currency))}</b></div>
        <div class="kpi"><small>Shares worth</small><b>${esc(fmtMoney(worth, a.currency, 0))}</b></div></div>
        ${pf ? `<p class="muted small">Buys are paid from <b>${esc(pf.name)}</b> and sales and dividends go back into it (change in Edit account).</p>` : ""}
        <div class="row-btns top0"><button class="btn" id="tradeHere">+ Trade</button><a class="btn sec" href="#/stocks">Profit & loss</a></div>
        <div class="grouphead"><span>Stock trades</span><span>${tr.length}</span></div><div class="card list" id="trl"></div>
        <div class="grouphead"><span>Money in and out</span></div>`);
      const trl = $("#trl"); trl.innerHTML = tradeListHTML(tr, { showBroker: false }); wireTradeList(trl);
      $("#tradeHere").onclick = () => openTradeForm(null, { accountId: a.id });
    } else {
      // Stock trades paid from this account (e.g. buys taken straight from the bank).
      const tr = trades().filter(t => t.accountId !== a.id && cashAccountOf(t) === a.id);
      if (tr.length) {
        al.insertAdjacentHTML("afterend", `<div class="grouphead"><span>Stock trades paid from here</span><span>${tr.length}</span></div><div class="card list" id="trl"></div>`);
        const trl = $("#trl"); trl.innerHTML = tradeListHTML(tr); wireTradeList(trl);
      }
    }
    if (a.type === "loan") {
      $("#addHere").insertAdjacentHTML("beforebegin", `<button class="btn" id="lendMore">Lend or pay more</button><button class="btn" id="repayHere" ${b > 0.004 ? "" : "disabled"}>Repayment</button>`);
      $("#addHere").remove();
      $("#lendMore").onclick = () => openLendForm(a.id); $("#repayHere").onclick = () => openRepayForm(a.id);
      document.querySelector(".back").outerHTML = `<a class="back" href="#/loans">‹ Money owed to me</a>`;
    } else $("#addHere").onclick = () => openTxnForm(null, { accountId: a.id });
    $("#editAcc").onclick = () => openAccountForm(a);
  }
};

export function openAccountForm(a) {
  const editing = !!a;
  a = a || { type: "bank", currency: "AED", opening: 0, zakah: true };
  const bal = editing ? balances()[a.id] || 0 : 0;
  const ccys = currencies(); if (!ccys.includes(a.currency)) ccys.push(a.currency);
  const s = openSheet(`
    <h2>${editing ? "Edit account" : "New account"}</h2>
    <form id="af" autocomplete="off">
      <label>Name<input id="an" required value="${esc(a.name || "")}" placeholder="e.g. HSBC, Cash UAE" autofocus></label>
      <div class="grid2">
        <label>Type<select id="at">${ACCOUNT_TYPES.map(([k, l]) => `<option value="${k}" ${a.type === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <label>Currency<select id="ac">${ccys.map(c => `<option ${a.currency === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      </div>
      <label id="abLab">Current balance<input id="ab" type="number" inputmode="decimal" step="0.01" value="${round2(owedLike(a.type) ? -bal : bal)}"></label>
      <p class="hint" id="abHint"></p>
      <label id="apfLab">Buys paid from / sales paid into<select id="apf"></select></label>
      <label class="check"><input type="checkbox" id="az" ${a.zakah ? "checked" : ""}> Counts for Zakah</label>
      ${editing ? `<label class="check"><input type="checkbox" id="aa" ${a.archived ? "checked" : ""}> Archived (hide from lists; history is kept)</label>` : ""}
      <label>Note<input id="ano" value="${esc(a.note || "")}" placeholder="optional, e.g. account number ending"></label>
      <div class="row-btns"><button class="btn" type="submit">Save</button>
        ${editing ? `<button class="btn danger-ghost" type="button" id="adel">Delete</button>` : ""}
        <button class="btn sec" type="button" id="ax">Cancel</button></div>
    </form>`);
  const syncLabels = () => {
    const card = owedLike($("#at").value);
    $("#abLab").firstChild.textContent = card ? "Amount owed now" : "Current balance";
    $("#abHint").textContent = editing ? "Changing this adjusts the starting balance; your entries stay as they are." : card ? "Enter what you owe today (0 if paid off)." : "What's in it today.";
    if ($("#at").value === "card" || $("#at").value === "loan") { if (!editing) $("#az").checked = $("#at").value !== "card"; }
    const broker = $("#at").value === "broker";
    $("#apfLab").hidden = !broker;
    if (broker) {
      const cur = $("#apf").value || a.payFrom || "";
      $("#apf").innerHTML = `<option value="">This account's own cash</option>` + payFromOptions($("#ac").value, a.id)
        .map(x => `<option value="${esc(x.id)}" ${cur === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("");
      if (!editing) $("#abHint").textContent = "Cash kept in the trading account itself (0 if buys come straight from your bank).";
    }
  };
  $("#at").onchange = syncLabels; $("#ac").onchange = syncLabels; syncLabels();
  $("#ax").onclick = closeSheet;
  $("#af").onsubmit = e => {
    e.preventDefault();
    const name = $("#an").value.trim(); if (!name) return toast("Enter a name");
    if (accounts().some(x => x.name.toLowerCase() === name.toLowerCase() && x.id !== a.id)) return toast("An account with that name exists");
    const type = $("#at").value;
    let target = round2($("#ab").value || 0); if (owedLike(type)) target = -target;
    const flows = round2(bal - (+a.opening || 0)); // effect of entries so far
    const r = { ...(editing ? a : {}), kind: "account", name, type, currency: $("#ac").value, opening: round2(target - flows),
      zakah: $("#az").checked, note: $("#ano").value.trim(), archived: editing ? $("#aa").checked : false };
    if (type === "broker") r.payFrom = $("#apf").value; else delete r.payFrom;
    const saved = put(r); closeSheet(); toast(editing ? "Saved" : "Account added");
    if (!editing) location.hash = "#/accounts";
    return saved;
  };
  if (editing) $("#adel").onclick = async () => {
    if (isUsedAccount(a.id)) {
      openSheet(`<h2>Can't delete</h2><p class="muted">This account has entries. Archive it instead to hide it while keeping its history.</p><div class="row-btns"><button class="btn sec" id="ok">OK</button></div>`);
      $("#ok").onclick = closeSheet; return;
    }
    if (await confirmSheet("Delete " + a.name + "?", "It will be removed on all your devices.")) { remove(a.id); location.hash = "#/accounts"; toast("Deleted"); }
  };
}
