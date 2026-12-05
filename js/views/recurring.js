// Recurring payments: set up once; when one is due it shows on Home and here, and you confirm it
// (amount and date can be changed) before it's recorded. Reminders appear only inside the app.
import { $, esc, fmtMoney, today, dayLabel, isoDate, round2, toast } from "../util.js";
import { all, rec, accounts, rate, put, remove, categoryName } from "../data.js";
import { openSheet, closeSheet, confirmSheet } from "../ui.js";
import { openTxnForm, accountOptions, categoryOptions } from "./txns.js";

export const FREQS = [["weekly", "Every week"], ["monthly", "Every month"], ["quarterly", "Every 3 months"], ["yearly", "Every year"]];
const freqLabel = f => (FREQS.find(x => x[0] === f) || [, f])[1];
const TYPE_LABEL = { expense: "Expense", income: "Income", transfer: "Transfer" };

// The next due date after `date`, keeping the original day of the month (31st → last day of shorter months).
export function nextDate(date, freq, day) {
  const d = new Date(date + "T12:00:00");
  if (freq === "weekly") { d.setDate(d.getDate() + 7); return isoDate(d); }
  const months = freq === "yearly" ? 12 : freq === "quarterly" ? 3 : 1;
  const y = d.getFullYear(), m = d.getMonth() + months;
  const last = new Date(y, m + 1, 0).getDate();
  return isoDate(new Date(y, m, Math.min(day || d.getDate(), last), 12));
}

export const recurrings = () => all("recurring").filter(r => rec(r.accountId)).sort((a, b) => a.next.localeCompare(b.next) || a.name.localeCompare(b.name));
export const dueList = (within = 0) => {
  const lim = new Date(); lim.setDate(lim.getDate() + within); const until = isoDate(lim);
  return recurrings().filter(r => r.active !== false && r.next <= until);
};

function advance(r) { const fresh = rec(r.id) || r; put({ ...fresh, next: nextDate(fresh.next, fresh.freq, fresh.day) }); }

// Confirm: open the entry form filled in; saving it records the entry and moves the reminder to the next date.
export function confirmDue(r) {
  openTxnForm(null, { type: r.type, date: r.next, amount: r.amount, accountId: r.accountId, toAccountId: r.toAccountId || null,
    categoryId: r.categoryId || null, payee: r.name, note: r.note || "", onSave: () => advance(r) });
}
export async function skipDue(r) {
  if (await confirmSheet(`Skip ${r.name} on ${dayLabel(r.next)}?`, "Nothing is recorded; the reminder moves to the next date.", "Skip", false)) { advance(r); toast("Skipped"); }
}

const rowHTML = (r, showBtns) => {
  const a = rec(r.accountId), ccy = a?.currency || "AED", late = r.next < today();
  const sub = [freqLabel(r.freq), r.type === "transfer" ? `${a?.name} → ${rec(r.toAccountId)?.name || "?"}` : [categoryName(r.categoryId, { full: true }), a?.name].filter(Boolean).join(" · ")].join(" · ");
  return `<div class="rrow ${r.active === false ? "paused" : ""}" data-r="${esc(r.id)}">
    <button class="rmain" data-edit="${esc(r.id)}"><span class="txmain"><b>${esc(r.name)}</b><small>${esc(sub)}</small>
      <small class="${late ? "out" : ""}">${r.active === false ? "paused" : (late ? "was due " : r.next === today() ? "due today · " : "next ") + esc(dayLabel(r.next))}</small></span>
      <span class="txamt ${r.type === "income" ? "in" : r.type === "transfer" ? "tr" : "out"}">${esc(fmtMoney(+r.amount, ccy))}</span></button>
    ${showBtns ? `<div class="row-btns rbtns"><button class="btn small" data-confirm="${esc(r.id)}">Confirm</button><button class="btn small sec" data-skip="${esc(r.id)}">Skip</button></div>` : ""}
  </div>`;
};
export function wireRows(root) {
  root.querySelectorAll("[data-confirm]").forEach(b => b.onclick = () => confirmDue(rec(b.dataset.confirm)));
  root.querySelectorAll("[data-skip]").forEach(b => b.onclick = () => skipDue(rec(b.dataset.skip)));
  root.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => openRecurringForm(rec(b.dataset.edit)));
}

// Card for the top of Home: what's due now, and what's coming in the next 7 days.
export function homeDueCard() {
  const due = dueList(0), soon = dueList(7).filter(r => r.next > today());
  if (!due.length && !soon.length) return "";
  return `<div class="card duecard"><h3>${due.length ? `Due now (${due.length})` : "Coming up"}</h3>
    ${due.map(r => rowHTML(r, true)).join("")}
    ${soon.length ? `<p class="muted small" style="margin:10px 0 0">Next 7 days: ${soon.map(r => `${esc(r.name)} (${esc(dayLabel(r.next).replace(/ \d{4}$/, ""))})`).join(", ")}</p>` : ""}
    <a class="more-link" href="#/recurring">Recurring payments ›</a></div>`;
}

export const recurringView = {
  title: "Recurring",
  render(view) {
    const list = recurrings(), due = list.filter(r => r.active !== false && r.next <= today());
    const rest = list.filter(r => !due.includes(r));
    let monthly = 0;
    for (const r of list) if (r.active !== false && r.type === "expense") monthly += +r.amount * rate(rec(r.accountId)?.currency) * ({ weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12 })[r.freq];
    view.innerHTML = `
      <button class="btn wide top0" id="addR">+ New recurring payment</button>
      <p class="muted small">When one is due it appears here and at the top of Home. Press <b>Confirm</b> to record it (you can change the amount or date first), or <b>Skip</b> if it didn't happen this time.</p>
      ${due.length ? `<div class="grouphead"><span>Due now</span><span>${due.length}</span></div><div class="card list" id="rdue">${due.map(r => rowHTML(r, true)).join("")}</div>` : ""}
      <div class="grouphead"><span>All recurring</span><span>${list.length ? "≈ AED " + Math.round(monthly).toLocaleString("en-US") + " a month in expenses" : ""}</span></div>
      <div class="card list" id="rall">${rest.length ? rest.map(r => rowHTML(r, false)).join("") : `<div class="empty small">${list.length ? "Everything is up to date." : "No recurring payments yet. Add rent, school fees, subscriptions, salary…"}</div>`}</div>`;
    $("#addR").onclick = () => openRecurringForm();
    wireRows(view);
  }
};

export function openRecurringForm(r) {
  const editing = !!r;
  if (!accounts().length) return toast("Add an account first");
  r = r || { type: "expense", freq: "monthly", next: today(), accountId: accounts().find(a => !a.archived)?.id, active: true };
  let type = r.type;
  openSheet(`
    <h2>${editing ? "Edit recurring payment" : "New recurring payment"}</h2>
    <div class="seg" id="rtype">${Object.entries(TYPE_LABEL).map(([k, l]) => `<button type="button" data-t="${k}">${l}</button>`).join("")}</div>
    <form id="rf" autocomplete="off">
      <label>Name<input id="rn" required value="${esc(r.name || "")}" placeholder="e.g. Rent, School fees, Netflix, Salary" autofocus></label>
      <div class="grid2">
        <label>Amount<input id="ra" type="number" inputmode="decimal" step="0.01" min="0" required value="${r.amount ?? ""}"></label>
        <label>How often<select id="rq">${FREQS.map(([k, l]) => `<option value="${k}" ${r.freq === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      </div>
      <label>${editing ? "Next due date" : "First due date"}<input id="rd" type="date" required value="${esc(r.next)}"></label>
      <label id="raLab">Account<select id="racc">${accountOptions(r.accountId)}</select></label>
      <label id="rtoLab">To account<select id="rto">${accountOptions(r.toAccountId, r.accountId)}</select></label>
      <label id="rcLab">Category<select id="rc"></select></label>
      <label>Note<input id="rno" value="${esc(r.note || "")}" placeholder="optional"></label>
      ${editing ? `<label class="check"><input type="checkbox" id="rpause" ${r.active === false ? "checked" : ""}> Paused (no reminders)</label>` : ""}
      <p class="hint">The amount can be changed each time you confirm.</p>
      <div class="row-btns"><button class="btn" type="submit">Save</button>
        ${editing ? `<button class="btn danger-ghost" type="button" id="rdel">Delete</button>` : ""}
        <button class="btn sec" type="button" id="rx">Cancel</button></div>
    </form>`);
  const sync = () => {
    document.querySelectorAll("#rtype button").forEach(b => b.className = b.dataset.t === type ? "on " + type : "");
    const tr = type === "transfer";
    $("#rtoLab").hidden = !tr; $("#rcLab").hidden = tr;
    $("#raLab").firstChild.textContent = type === "income" ? "Into account" : tr ? "From account" : "Paid from";
    if (!tr) $("#rc").innerHTML = categoryOptions(type, $("#rc").value || r.categoryId);
  };
  document.querySelectorAll("#rtype button").forEach(b => b.onclick = () => { type = b.dataset.t; $("#rc").innerHTML = ""; sync(); });
  $("#racc").onchange = () => { $("#rto").innerHTML = accountOptions($("#rto").value, $("#racc").value); };
  sync();
  $("#rx").onclick = closeSheet;
  $("#rf").onsubmit = e => {
    e.preventDefault();
    const amount = round2($("#ra").value); if (!(amount > 0)) return toast("Enter the amount");
    const next = $("#rd").value;
    const out = { ...(editing ? r : {}), kind: "recurring", name: $("#rn").value.trim(), type, amount, freq: $("#rq").value, next,
      day: +next.slice(8, 10), accountId: $("#racc").value, note: $("#rno").value.trim(), active: editing ? !$("#rpause").checked : true };
    if (!out.name) return toast("Enter a name");
    if (type === "transfer") { out.toAccountId = $("#rto").value; out.categoryId = null; if (!out.toAccountId || out.toAccountId === out.accountId) return toast("Choose a different 'to' account"); }
    else { out.categoryId = $("#rc").value || null; out.toAccountId = null; }
    put(out); closeSheet(); toast(editing ? "Saved" : "Recurring payment added");
  };
  if (editing) $("#rdel").onclick = async () => {
    if (await confirmSheet(`Delete ${r.name}?`, "Entries already recorded stay; only the reminder is removed.")) { remove(r.id); toast("Deleted"); }
  };
}
