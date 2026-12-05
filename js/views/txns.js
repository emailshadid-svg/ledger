// Transactions: list with search and filters, and the add/edit form.
import { $, esc, fmtMoney, fmtAED, today, dayLabel, monthKey, monthLabel, round2, toast } from "../util.js";
import { S, rec, accounts, txns, categoryTree, categoryName, rate, put, remove, balances, typeLabel } from "../data.js";
import { openSheet, closeSheet, confirmSheet } from "../ui.js";

const TYPE_LABEL = { expense: "Expense", income: "Income", transfer: "Transfer" };

// One row of the list.
function rowHTML(t) {
  const acc = rec(t.accountId), to = rec(t.toAccountId);
  const ccy = acc?.currency || "AED";
  let title, sub, cls, sign;
  if (t.type === "adjust") {
    title = "Balance adjustment"; sub = [acc?.name, t.payee && t.payee !== "Balance adjustment" ? t.payee : ""].filter(Boolean).join(" · "); cls = "tr"; sign = +t.amount >= 0 ? "+" : "−";
  } else if (t.type === "transfer") {
    title = t.payee || "Transfer"; sub = (acc?.name || "?") + " → " + (to?.name || "?"); cls = "tr"; sign = "";
  } else {
    title = t.payee || categoryName(t.categoryId) || TYPE_LABEL[t.type];
    sub = [categoryName(t.categoryId, { full: true }), acc?.name].filter(Boolean).join(" · ");
    cls = t.type === "income" ? "in" : "out"; sign = t.type === "income" ? "+" : "−";
  }
  return `<button class="txrow" data-id="${esc(t.id)}">
    <span class="txmain"><b>${esc(title)}</b><small>${esc(sub)}${t.note ? " · " + esc(t.note) : ""}</small></span>
    <span class="txamt ${cls}">${sign}${esc(fmtMoney(+t.amount, ccy).replace("−", ""))}</span></button>`;
}

export function txnListHTML(list, limit = 300) {
  if (!list.length) return `<div class="empty">No entries yet.</div>`;
  let html = "", day = "";
  for (const t of list.slice(0, limit)) {
    if (t.date !== day) { day = t.date; html += `<div class="dayhead">${esc(dayLabel(day))}</div>`; }
    html += rowHTML(t);
  }
  if (list.length > limit) html += `<button class="btn sec wide" data-more>Show more (${list.length - limit} older)</button>`;
  return html;
}
export function wireTxnList(root, list, limit = 300) {
  root.onclick = e => {
    const b = e.target.closest(".txrow"); if (b) { const t = rec(b.dataset.id); return t?.type === "adjust" ? openAdjustForm(t) : openTxnForm(t); }
    if (e.target.closest("[data-more]")) { root.innerHTML = txnListHTML(list, limit + 300); wireTxnList(root, list, limit + 300); }
  };
}

const filters = { q: "", month: "", account: "", type: "" };
export const txnsView = {
  title: "Transactions",
  render(view) {
    const all = txns();
    const months = [...new Set(all.map(t => monthKey(t.date)))].sort().reverse();
    view.innerHTML = `
      <div class="row-btns top0"><a class="btn sec small" href="#/import">Import statement (CSV / Excel)</a></div>
      <div class="filters">
        <input type="search" id="fq" placeholder="Search payee, note, category…" value="${esc(filters.q)}">
        <select id="fm"><option value="">All months</option>${months.map(m => `<option value="${m}" ${filters.month === m ? "selected" : ""}>${monthLabel(m)}</option>`).join("")}</select>
        <select id="fa"><option value="">All accounts</option>${accounts().map(a => `<option value="${esc(a.id)}" ${filters.account === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select>
        <select id="ft"><option value="">All types</option>${Object.entries({ ...TYPE_LABEL, adjust: "Balance adjustment" }).map(([k, l]) => `<option value="${k}" ${filters.type === k ? "selected" : ""}>${l}</option>`).join("")}</select>
      </div>
      <div class="totals" id="tt"></div>
      <div class="card list" id="tl"></div>`;
    const apply = () => {
      const q = filters.q.toLowerCase();
      const list = all.filter(t =>
        (!filters.month || monthKey(t.date) === filters.month) &&
        (!filters.account || t.accountId === filters.account || t.toAccountId === filters.account) &&
        (!filters.type || t.type === filters.type) &&
        (!q || [t.payee, t.note, categoryName(t.categoryId, { full: true }), rec(t.accountId)?.name, rec(t.toAccountId)?.name].join(" ").toLowerCase().includes(q)));
      let inc = 0, exp = 0;
      for (const t of list) { if (t.type === "income") inc += +t.aed || 0; else if (t.type === "expense") exp += +t.aed || 0; }
      $("#tt").innerHTML = `<span>${list.length} entries</span><span class="in">In ${esc(fmtAED(inc))}</span><span class="out">Out ${esc(fmtAED(exp))}</span>`;
      const tl = $("#tl"); tl.innerHTML = txnListHTML(list); wireTxnList(tl, list);
    };
    $("#fq").oninput = e => { filters.q = e.target.value; apply(); };
    $("#fm").onchange = e => { filters.month = e.target.value; apply(); };
    $("#fa").onchange = e => { filters.account = e.target.value; apply(); };
    $("#ft").onchange = e => { filters.type = e.target.value; apply(); };
    apply();
  }
};

// ---- add / edit form ----
export function accountOptions(selected, excludeId) {
  const bal = balances(), groups = {};
  for (const a of accounts()) {
    if (a.id === excludeId) continue;
    if (a.archived && a.id !== selected) continue;
    (groups[typeLabel(a.type)] ||= []).push(a);
  }
  return Object.entries(groups).map(([g, list]) => `<optgroup label="${esc(g)}">${list.map(a =>
    `<option value="${esc(a.id)}" ${a.id === selected ? "selected" : ""}>${esc(a.name)} (${esc(fmtMoney(bal[a.id] || 0, a.currency))})</option>`).join("")}</optgroup>`).join("");
}
export function categoryOptions(type, selected) {
  const tree = categoryTree(type);
  const listed = tree.some(m => m.id === selected || m.subs.some(s => s.id === selected));
  const keep = selected && !listed && rec(selected) ? `<option value="${esc(selected)}" selected>${esc(categoryName(selected, { full: true }))} (hidden)</option>` : "";
  return keep + tree.map(m => m.subs.length
    ? `<optgroup label="${esc(m.name)}">${m.subs.map(s => `<option value="${esc(s.id)}" ${s.id === selected ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</optgroup>`
    : `<option value="${esc(m.id)}" ${m.id === selected ? "selected" : ""}>${esc(m.name)}</option>`).join("");
}

let lastAccount = "";
export function openTxnForm(t, preset = {}) {
  if (!accounts().length) {
    openSheet(`<h2>Add an account first</h2><p class="muted">Entries belong to an account (bank, cash or card). Add one, then come back.</p>
      <div class="row-btns"><a class="btn" href="#/accounts" data-go>Go to Accounts</a><button class="btn sec" data-x>Close</button></div>`);
    $("#sheet [data-go]").onclick = closeSheet; $("#sheet [data-x]").onclick = closeSheet; return;
  }
  const editing = !!t;
  t = t || { type: "expense", date: today(), accountId: preset.accountId || lastAccount || accounts().find(a => !a.archived)?.id, ...preset };
  let type = t.type;
  const s = openSheet(`
    <h2>${editing ? "Edit entry" : "New entry"}</h2>
    <div class="seg" id="ftype">${Object.entries(TYPE_LABEL).map(([k, l]) => `<button type="button" data-t="${k}" class="${k === type ? "on " + k : ""}">${l}</button>`).join("")}</div>
    <form id="tf" autocomplete="off">
      <div class="grid2">
        <label>Amount<input id="famt" type="number" inputmode="decimal" step="0.01" min="0" required value="${t.amount ?? ""}" autofocus></label>
        <label>Date<input id="fdate" type="date" required value="${esc(t.date)}"></label>
      </div>
      <label id="laccLab">Account<select id="facc" required>${accountOptions(t.accountId)}</select></label>
      <label id="ltoWrap">To account<select id="fto">${accountOptions(t.toAccountId, t.accountId)}</select></label>
      <label id="ltoAmt">Amount received<input id="ftoamt" type="number" inputmode="decimal" step="0.01" min="0" value="${t.toAmount ?? ""}"></label>
      <label id="lcat">Category<select id="fcat"></select></label>
      <label>Payee / what<input id="fpayee" value="${esc(t.payee || "")}" placeholder="e.g. Carrefour, Salary"></label>
      <label>Note<input id="fnote" value="${esc(t.note || "")}" placeholder="optional"></label>
      <p class="hint" id="fhint"></p>
      <div class="row-btns">
        <button class="btn" type="submit">Save</button>
        ${editing ? `<button class="btn danger-ghost" type="button" id="fdel">Delete</button>` : ""}
        <button class="btn sec" type="button" id="fcancel">Cancel</button>
      </div>
    </form>`);
  const acc = () => rec($("#facc").value), to = () => rec($("#fto").value);
  const sync = () => {
    s.querySelectorAll("#ftype button").forEach(b => b.className = b.dataset.t === type ? "on " + type : "");
    const tr = type === "transfer";
    $("#ltoWrap").style.display = tr ? "" : "none";
    $("#lcat").style.display = tr ? "none" : "";
    $("#laccLab").firstChild.textContent = type === "income" ? "Into account" : tr ? "From account" : "Paid from";
    if (!tr) { const cur = $("#fcat").value || t.categoryId; $("#fcat").innerHTML = categoryOptions(type, cur); }
    const differ = tr && acc() && to() && acc().currency !== to().currency;
    $("#ltoAmt").style.display = differ ? "" : "none";
    const a = acc(), amt = +$("#famt").value || 0;
    let hint = "";
    if (a && a.currency !== "AED" && amt) hint = `≈ ${fmtAED(amt * rate(a.currency), 2)} at ${rate(a.currency)}`;
    if (differ && amt && !$("#ftoamt").dataset.touched) $("#ftoamt").value = round2(amt * rate(a.currency) / (rate(to().currency) || 1));
    if (differ) hint += (hint ? " · " : "") + `received in ${to().currency}`;
    $("#fhint").textContent = hint;
  };
  s.querySelector("#ftype").onclick = e => { const b = e.target.closest("button"); if (b) { type = b.dataset.t; sync(); } };
  $("#facc").onchange = () => { $("#fto").innerHTML = accountOptions($("#fto").value, $("#facc").value); sync(); };
  $("#fto").onchange = sync; $("#famt").oninput = sync;
  $("#ftoamt").oninput = e => { e.target.dataset.touched = "1"; };
  $("#fcancel").onclick = closeSheet;
  sync();
  $("#tf").onsubmit = e => {
    e.preventDefault();
    const amount = round2($("#famt").value);
    if (!(amount > 0)) return toast("Enter an amount");
    const a = acc(); if (!a) return toast("Choose an account");
    const r = { ...(editing ? t : {}), kind: "txn", type, date: $("#fdate").value, amount, accountId: a.id,
      payee: $("#fpayee").value.trim(), note: $("#fnote").value.trim(), aed: round2(amount * rate(a.currency)) };
    if (type === "transfer") {
      const b = to(); if (!b || b.id === a.id) return toast("Choose a different 'to' account");
      r.toAccountId = b.id; r.categoryId = null;
      r.toAmount = a.currency !== b.currency ? round2($("#ftoamt").value || amount * rate(a.currency) / (rate(b.currency) || 1)) : null;
    } else { r.categoryId = $("#fcat").value || null; r.toAccountId = null; r.toAmount = null; }
    const saved = put(r); lastAccount = a.id; closeSheet(); toast(editing ? "Saved" : "Added");
    if (!editing && preset.onSave) preset.onSave(saved);
  };
  if (editing) $("#fdel").onclick = async () => {
    if (await confirmSheet("Delete this entry?", "It will be removed on all your devices.")) { remove(t.id); toast("Deleted"); }
  };
}

// Balance adjustment: corrects an account's balance without counting as spending or income
// (e.g. year-end corrections from the old Excel, or matching the bank's balance).
export function openAdjustForm(t, preset = {}) {
  const editing = !!t;
  t = t || { date: today(), accountId: preset.accountId || accounts().find(a => !a.archived)?.id, amount: "" };
  const bal = balances();
  openSheet(`
    <h2>${editing ? "Balance adjustment" : "Adjust balance"}</h2>
    <p class="muted small">Changes the account's balance without counting as spending or income.</p>
    <form id="adf" autocomplete="off">
      <label>Account<select id="ada">${accountOptions(t.accountId)}</select></label>
      ${editing ? "" : `<label>Balance should be<input id="adt" type="number" inputmode="decimal" step="0.01" placeholder="the bank's balance today"></label>`}
      <div class="grid2">
        <label>Adjustment (+ or −)<input id="adm" type="number" inputmode="decimal" step="0.01" required value="${t.amount}"></label>
        <label>Date<input id="add" type="date" required value="${esc(t.date)}"></label>
      </div>
      <label>Note<input id="adn" value="${esc(t.note || "")}" placeholder="optional"></label>
      <div class="row-btns"><button class="btn" type="submit">Save</button>
        ${editing ? `<button class="btn danger-ghost" type="button" id="addel">Delete</button>` : ""}
        <button class="btn sec" type="button" id="adx">Cancel</button></div>
    </form>`);
  if (!editing) $("#adt").oninput = e => { if (e.target.value !== "") $("#adm").value = round2(+e.target.value - (bal[$("#ada").value] || 0)); };
  $("#adx").onclick = closeSheet;
  $("#adf").onsubmit = e => {
    e.preventDefault();
    const amount = round2($("#adm").value); if (!amount) return toast("Enter the adjustment");
    const a = rec($("#ada").value);
    put({ ...(editing ? t : {}), kind: "txn", type: "adjust", date: $("#add").value, amount, accountId: a.id, toAccountId: null, toAmount: null,
      categoryId: null, payee: t.payee || "Balance adjustment", note: $("#adn").value.trim(), aed: round2(amount * rate(a.currency)) });
    closeSheet(); toast("Saved");
  };
  if (editing) $("#addel").onclick = async () => { if (await confirmSheet("Delete this adjustment?", "The account's balance changes back.")) { remove(t.id); toast("Deleted"); } };
}
