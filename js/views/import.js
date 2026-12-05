// Import a bank or card statement (CSV or Excel): choose the account and file, say once which columns
// hold what (remembered per account), review the entries and their categories, then add them.
import { $, esc, fmtMoney, dayLabel, round2, toast } from "../util.js";
import { all, rec, accounts, rate, put, categoryTree } from "../data.js";
import { readStatement, parseDate, parseAmount, guessHeader, guessColumns } from "../importer.js";

const S = { step: "pick", accountId: "", fileName: "", rows: [], headerRow: 0, map: null, items: [] };
const norm = s => String(s || "").toLowerCase().replace(/\d+/g, " ").replace(/[^a-z؀-ۿ ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 28);

export const importView = {
  title: "Import statement",
  render(view) {
    if (S.step === "map" && S.rows.length) return mapStep(view, this);
    if (S.step === "review" && S.items.length) return reviewStep(view, this);
    pickStep(view, this);
  }
};

// ---------- 1. account and file ----------
function pickStep(view, me) {
  const accs = accounts().filter(a => !a.archived && ["bank", "card", "cash", "deposit", "broker"].includes(a.type));
  S.accountId ||= accs[0]?.id || "";
  view.innerHTML = `
    <a class="back" href="#/txns">‹ Transactions</a>
    <div class="card">
      <p class="muted small" style="margin-top:0">Download a statement from your bank as <b>CSV</b> or <b>Excel (.xlsx)</b>, then open it here. The file is read on this device only and isn't uploaded anywhere.</p>
      <label>Statement for account<select id="ia">${accs.map(a => `<option value="${esc(a.id)}" ${a.id === S.accountId ? "selected" : ""}>${esc(a.name)} (${esc(a.currency)})${rec("imp-" + a.id) ? " · layout remembered" : ""}</option>`).join("")}</select></label>
      <label>Statement file<input type="file" id="if" accept=".csv,.txt,.xlsx,.xls,text/csv"></label>
      <p class="hint" id="ih"></p>
    </div>`;
  if (!accs.length) { view.querySelector(".card").innerHTML = `<div class="empty">Add your bank and card accounts first.</div>`; return; }
  $("#ia").onchange = e => { S.accountId = e.target.value; };
  $("#if").onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    $("#ih").textContent = "Reading…";
    try {
      const rows = await readStatement(file);
      if (rows.length < 2) throw new Error("No rows found in this file.");
      S.rows = rows; S.fileName = file.name;
      const prof = rec("imp-" + S.accountId);
      S.headerRow = prof ? findHeader(rows, prof) : guessHeader(rows);
      S.map = prof ? fromProfile(prof, rows[S.headerRow]) : defaults(rows[S.headerRow]);
      S.step = "map"; me.render(view);
    } catch (err) { $("#ih").innerHTML = `<span class="err">${esc(err.message)}</span>`; }
  };
}

function defaults(header) {
  const g = guessColumns(header);
  const twoCols = g.amount < 0 && g.debit >= 0 && g.credit >= 0;
  return { date: g.date, desc: g.desc, mode: twoCols ? "two" : "one", amount: g.amount >= 0 ? g.amount : g.debit, debit: g.debit, credit: g.credit, outPositive: false, dayFirst: true };
}
// A remembered layout stores column names; find them again (columns may move between statements).
function findHeader(rows, p) {
  for (let i = 0; i < Math.min(40, rows.length); i++) if (rows[i].includes(p.dateName) && (!p.descName || rows[i].includes(p.descName))) return i;
  return Math.min(p.headerRow || 0, rows.length - 1);
}
function fromProfile(p, header) {
  const col = (name, idx) => { const i = header.indexOf(name); return i >= 0 ? i : idx ?? -1; };
  return { date: col(p.dateName, p.date), desc: col(p.descName, p.desc), mode: p.mode, amount: col(p.amountName, p.amount), debit: col(p.debitName, p.debit), credit: col(p.creditName, p.credit), outPositive: !!p.outPositive, dayFirst: p.dayFirst !== false };
}

// ---------- 2. which column is which ----------
function mapStep(view, me) {
  const header = S.rows[S.headerRow] || [], m = S.map, acc = rec(S.accountId);
  const cols = header.map((h, i) => [i, h || `Column ${i + 1}`]);
  const colSel = (id, val, optional) => `<select id="${id}">${optional ? `<option value="-1">— none —</option>` : ""}${cols.map(([i, h]) => `<option value="${i}" ${i === val ? "selected" : ""}>${esc(h)}</option>`).join("")}</select>`;
  const sample = S.rows.slice(S.headerRow + 1, S.headerRow + 7);
  view.innerHTML = `
    <a class="back" href="#/import" id="back">‹ Choose another file</a>
    <p class="muted small">${esc(S.fileName)} · ${esc(acc?.name || "")} · ${S.rows.length - S.headerRow - 1} rows</p>
    <div class="card">
      <h3>Tell Ledger which column is which</h3>
      <label>Row with the column names<select id="mh">${S.rows.slice(0, 30).map((r, i) => `<option value="${i}" ${i === S.headerRow ? "selected" : ""}>Row ${i + 1}: ${esc(r.filter(Boolean).slice(0, 4).join(" | ").slice(0, 60))}</option>`).join("")}</select></label>
      <div class="grid2"><label>Date${colSel("md", m.date)}</label><label>Description${colSel("mds", m.desc)}</label></div>
      <label>Amounts are in<select id="mm"><option value="one" ${m.mode === "one" ? "selected" : ""}>One column (money in and out together)</option><option value="two" ${m.mode === "two" ? "selected" : ""}>Two columns (money out / money in)</option></select></label>
      <div id="mOne" class="grid2"><label>Amount${colSel("ma", m.amount)}</label>
        <label>Money out is shown as<select id="mo"><option value="neg" ${!m.outPositive ? "selected" : ""}>Negative (−) numbers</option><option value="pos" ${m.outPositive ? "selected" : ""}>Positive numbers (card statements)</option></select></label></div>
      <div id="mTwo" class="grid2"><label>Money out (debit)${colSel("mdb", m.debit, true)}</label><label>Money in (credit)${colSel("mcr", m.credit, true)}</label></div>
      <label>Dates are written<select id="mf"><option value="d" ${m.dayFirst ? "selected" : ""}>Day first (05/12/2026 = 5 Dec)</option><option value="m" ${!m.dayFirst ? "selected" : ""}>Month first (12/05/2026 = 5 Dec)</option></select></label>
    </div>
    <div class="card"><h3>Preview</h3><div id="prev"></div></div>
    <button class="btn wide" id="go">Continue</button>`;
  const read = () => {
    Object.assign(m, { date: +$("#md").value, desc: +$("#mds").value, mode: $("#mm").value, amount: +$("#ma").value, debit: +$("#mdb").value, credit: +$("#mcr").value, outPositive: $("#mo").value === "pos", dayFirst: $("#mf").value === "d" });
    $("#mOne").hidden = m.mode !== "one"; $("#mTwo").hidden = m.mode !== "two";
    $("#prev").innerHTML = sample.map(r => { const x = toEntry(r, m); return `<div class="barlab small" style="padding:4px 0;border-bottom:1px solid var(--line)"><span>${x?.date ? esc(dayLabel(x.date)) : `<span class="err">no date</span>`} · ${esc((r[m.desc] || "").slice(0, 40))}</span><b class="${x?.amount > 0 ? "in" : "out"}">${x && x.amount != null ? esc(fmtMoney(x.amount, acc?.currency)) : "—"}</b></div>`; }).join("") || `<div class="empty small">No rows under the header.</div>`;
  };
  view.querySelectorAll("select").forEach(s => s.onchange = () => {
    if (s.id === "mh") { S.headerRow = +s.value; S.map = defaults(S.rows[S.headerRow]); return me.render(view); }
    read();
  });
  read();
  $("#back").onclick = e => { e.preventDefault(); S.step = "pick"; S.rows = []; me.render(view); };
  $("#go").onclick = () => {
    if (m.date < 0 || m.desc < 0) return toast("Choose the date and description columns");
    buildItems(); if (!S.items.length) return toast("No rows could be read. Check the columns and date order.");
    S.step = "review"; me.render(view); scrollTo(0, 0);
  };
}

// One statement row → { date, desc, amount (+ in, − out) }.
function toEntry(r, m) {
  const date = parseDate(r[m.date], m.dayFirst), desc = (r[m.desc] || "").replace(/\s+/g, " ").trim();
  let amount = null;
  if (m.mode === "one") { const v = parseAmount(r[m.amount]); if (v != null) amount = m.outPositive ? -v : v; }
  else {
    const out = m.debit >= 0 ? parseAmount(r[m.debit]) : null, inn = m.credit >= 0 ? parseAmount(r[m.credit]) : null;
    if (out) amount = -Math.abs(out); else if (inn) amount = Math.abs(inn);
  }
  return { date, desc, amount };
}

// ---------- 3. review ----------
function buildItems() {
  const acc = rec(S.accountId), m = S.map;
  const existing = all("txn").filter(t => t.accountId === acc.id || t.toAccountId === acc.id);
  const seen = new Set(existing.map(t => t.imp).filter(Boolean));
  const signed = t => t.type === "income" || (t.type === "transfer" && t.toAccountId === acc.id) ? (t.toAccountId === acc.id && t.toAmount != null ? +t.toAmount : +t.amount) : -t.amount;
  const byDayAmt = new Map();
  for (const t of existing) { const k = t.date + "|" + round2(signed(t)); byDayAmt.set(k, (byDayAmt.get(k) || 0) + 1); }
  // Category suggestions: what you chose last time for the same description.
  const learned = {};
  for (const t of all("txn").sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))) {
    if (!t.payee) continue;
    learned[norm(t.payee)] = t.type === "transfer" ? "t:" + (t.accountId === acc.id ? t.toAccountId : t.accountId) : t.categoryId || "";
  }
  const used = new Map(); S.items = []; S.bad = 0;
  for (const r of S.rows.slice(S.headerRow + 1)) {
    const e = toEntry(r, m);
    if (!e.date || !e.amount) { if (r.filter(Boolean).length >= 2) S.bad++; continue; }
    const imp = [acc.id, e.date, round2(e.amount), norm(e.desc)].join("|");
    const k = e.date + "|" + round2(e.amount), n = (used.get(k) || 0) + 1; used.set(k, n);
    const dup = seen.has(imp) || n <= (byDayAmt.get(k) || 0);
    S.items.push({ ...e, imp, dup, on: !dup, pick: learned[norm(e.desc)] ?? "" });
  }
  S.items.sort((a, b) => b.date.localeCompare(a.date));
}

function options(type, sel, selfId) {
  const tree = categoryTree(type);
  const cats = tree.map(mn => mn.subs.length
    ? `<optgroup label="${esc(mn.name)}">${mn.subs.map(s => `<option value="${esc(s.id)}" ${s.id === sel ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</optgroup>`
    : `<option value="${esc(mn.id)}" ${mn.id === sel ? "selected" : ""}>${esc(mn.name)}</option>`).join("");
  const tr = accounts().filter(a => !a.archived && a.id !== selfId).map(a => `<option value="t:${esc(a.id)}" ${"t:" + a.id === sel ? "selected" : ""}>${type === "expense" ? "→ " : "← "}${esc(a.name)}</option>`).join("");
  return `<option value="">— no category —</option>${cats}<optgroup label="Transfer ${type === "expense" ? "to" : "from"} account">${tr}</optgroup>`;
}

function reviewStep(view, me) {
  const acc = rec(S.accountId), items = S.items;
  const dups = items.filter(i => i.dup).length;
  view.innerHTML = `
    <a class="back" href="#/import" id="back">‹ Back to columns</a>
    <div class="note">${items.length} entries read from ${esc(S.fileName)}${dups ? ` · <b>${dups}</b> look already in Ledger and are unticked` : ""}${S.bad ? ` · ${S.bad} rows skipped (no date or amount)` : ""}. Check the categories, untick anything you don't want, then press Add.</div>
    <div class="row-btns top0"><button class="btn sec small" id="all">Tick all</button><button class="btn sec small" id="none">Untick all</button></div>
    <div class="card list" id="il">${items.map((it, i) => `
      <div class="irow ${it.dup ? "dup" : ""}">
        <label class="ichk"><input type="checkbox" data-on="${i}" ${it.on ? "checked" : ""}></label>
        <div class="imain"><div class="barlab"><span><b>${esc(it.desc || "(no description)")}</b></span><b class="${it.amount > 0 ? "in" : "out"}">${it.amount > 0 ? "+" : "−"}${esc(fmtMoney(Math.abs(it.amount), acc.currency))}</b></div>
          <small class="muted">${esc(dayLabel(it.date))}${it.dup ? " · already in Ledger?" : ""}</small>
          <select data-pick="${i}">${options(it.amount > 0 ? "income" : "expense", it.pick, acc.id)}</select></div>
      </div>`).join("")}</div>
    <button class="btn wide" id="add"></button>`;
  const count = () => { const n = items.filter(i => i.on).length; $("#add").textContent = `Add ${n} entr${n === 1 ? "y" : "ies"} to ${acc.name}`; $("#add").disabled = !n; };
  view.querySelectorAll("[data-on]").forEach(c => c.onchange = () => { items[+c.dataset.on].on = c.checked; count(); });
  view.querySelectorAll("[data-pick]").forEach(s => s.onchange = () => {
    const it = items[+s.dataset.pick]; it.pick = s.value;
    // Same description further down with no category yet: use the same choice.
    items.forEach((x, j) => { if (j !== +s.dataset.pick && !x.pick && norm(x.desc) === norm(it.desc) && Math.sign(x.amount) === Math.sign(it.amount)) { x.pick = s.value; const el = view.querySelector(`[data-pick="${j}"]`); if (el) el.value = s.value; } });
  });
  $("#all").onclick = () => { items.forEach(i => i.on = true); view.querySelectorAll("[data-on]").forEach(c => c.checked = true); count(); };
  $("#none").onclick = () => { items.forEach(i => i.on = false); view.querySelectorAll("[data-on]").forEach(c => c.checked = false); count(); };
  $("#back").onclick = e => { e.preventDefault(); S.step = "map"; me.render(view); };
  count();
  $("#add").onclick = () => {
    let n = 0;
    for (const it of items.filter(i => i.on)) {
      const amount = round2(Math.abs(it.amount)), base = { kind: "txn", date: it.date, payee: it.desc, note: "", imp: it.imp };
      if (it.pick.startsWith("t:")) {
        const other = rec(it.pick.slice(2)); if (!other) continue;
        const from = it.amount < 0 ? acc : other, to = it.amount < 0 ? other : acc;
        const fromAmt = from === acc ? amount : (from.currency === to.currency ? amount : round2(amount * rate(acc.currency) / (rate(from.currency) || 1)));
        put({ ...base, type: "transfer", amount: fromAmt, accountId: from.id, toAccountId: to.id, toAmount: from.currency === to.currency ? null : (to === acc ? amount : round2(amount * rate(acc.currency) / (rate(to.currency) || 1))), categoryId: null, aed: round2(fromAmt * rate(from.currency)) });
      } else {
        put({ ...base, type: it.amount < 0 ? "expense" : "income", amount, accountId: acc.id, toAccountId: null, toAmount: null, categoryId: it.pick || null, aed: round2(amount * rate(acc.currency)) });
      }
      n++;
    }
    saveProfile();
    S.step = "pick"; S.rows = []; S.items = [];
    toast(`Added ${n} entr${n === 1 ? "y" : "ies"}`);
    location.hash = "#/account/" + acc.id;
  };
}

// Remember the layout for this account (by column names, so it still works if columns move).
function saveProfile() {
  const h = S.rows[S.headerRow] || [], m = S.map, name = i => (i >= 0 ? h[i] : "") || "";
  put({ id: "imp-" + S.accountId, kind: "importProfile", accountId: S.accountId, headerRow: S.headerRow,
    date: m.date, dateName: name(m.date), desc: m.desc, descName: name(m.desc), mode: m.mode,
    amount: m.amount, amountName: name(m.amount), debit: m.debit, debitName: name(m.debit), credit: m.credit, creditName: name(m.credit),
    outPositive: m.outPositive, dayFirst: m.dayFirst });
}
