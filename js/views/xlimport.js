// Import from the old Excel workbook, on this device only. It reads the workbook together with a small
// settings file the user keeps on their own computer (account names and rules; never part of this code).
// Nothing is saved until the user has checked the summary and pressed Import.
import { $, esc, uid, round2, toast, fmtNum, today, isoDate } from "../util.js";
import { all, rec, accounts, categories, rate, putMany } from "../data.js";
import { parseWorkbook, parseXLSX, serialToISO, parseDate, parseAmount } from "../importer.js";
import { hijriYear } from "./zakah.js";

const st = { step: "pick", plan: null, err: "" };
const key = s => String(s ?? "").trim().toLowerCase();
const num = v => { const s = String(v ?? "").trim(); if (!s) return null; const n = Number(s); return isFinite(n) ? n : parseAmount(s); };
const toISO = v => {
  v = String(v ?? "").trim(); if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  if (/^\d+(\.\d+)?$/.test(v)) return +v > 1000 && +v < 80000 ? serialToISO(+v) : null;
  return parseDate(v);
};
const hMonth = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", { month: "numeric" });
// First day of Ramadan in a Gregorian year.
function ramadanStart(y) {
  for (let d = new Date(y, 0, 1, 12); d.getFullYear() === y; d.setDate(d.getDate() + 1)) if (parseInt(hMonth.format(d), 10) === 9) return isoDate(d);
  return null;
}
// How an entry changes each account's balance (same rules as data.balances).
function effect(t, bal) {
  const a = +t.amount || 0;
  if (t.type === "expense") bal[t.accountId] = (bal[t.accountId] || 0) - a;
  else if (t.type === "income" || t.type === "adjust") bal[t.accountId] = (bal[t.accountId] || 0) + a;
  else if (t.type === "transfer") {
    bal[t.accountId] = (bal[t.accountId] || 0) - a;
    bal[t.toAccountId] = (bal[t.toAccountId] || 0) + (t.toAmount != null ? +t.toAmount : a);
  }
}

export const xlimportView = {
  title: "Import from old Excel",
  render(view) {
    if (st.step === "review" && st.plan) return review(view, this);
    view.innerHTML = `<a class="back" href="#/settings">‹ Settings</a>
      <div class="card"><h3>Import from my old Excel</h3>
        <p class="muted small">Choose your Excel workbook (.xlsx) and your import settings file (ledger-import-map.json). Both are read on this device only and nothing is uploaded. Nothing is saved until you've checked the summary and pressed Import.</p>
        <label>Excel workbook<input type="file" id="xf" accept=".xlsx"></label>
        <label>Import settings file<input type="file" id="mf" accept=".json,application/json"></label>
        <label>Older copy of the workbook (optional)<input type="file" id="of" accept=".xlsx"></label>
        <label>Import up to year (optional, e.g. 2020)<input type="number" id="uy" min="2014" max="2030" placeholder="all years"></label>
        <p class="hint">If some rows lost their account in the newer workbook, an older copy fills them in from the same rows.</p>
        ${st.err ? `<div class="note">${esc(st.err)}</div>` : ""}
        <div class="row-btns"><button class="btn" id="go">Read the files</button></div>
      </div>
      <div class="card"><h3>Closing balances 2014–2025</h3>
        <p class="muted small">Loads the year-end balances exactly as they are in the closing form, using the settings file above. Stock Cash is left out (it will be fixed later). No entries are changed.</p>
        <label>Settings file (ledger-import-map.json)<input type="file" id="cmf" accept=".json,application/json"></label>
        <label>Closing form (Closing 2025.xlsx)<input type="file" id="cf" accept=".xlsx"></label>
        <div class="row-btns"><button class="btn sec" id="cgo">Read closing form</button></div>
        <div id="cres"></div>
      </div>`;
    $("#cgo").onclick = async () => {
      const cf = $("#cf").files[0], mf = $("#cmf").files[0];
      if (!cf || !mf) { $("#cres").innerHTML = `<div class="note">Choose both files first: the settings file and the closing form.</div>`; return; }
      $("#cres").innerHTML = `<p class="small muted">Reading…</p>`;
      try {
        const map = JSON.parse(await mf.text());
        if (map.format !== "ledger-excel-map") throw new Error("That isn't a Ledger import settings file.");
        const sh = map.sheets || {};
        const rows = await parseXLSX(await cf.arrayBuffer());
        if (!rows || !rows.length) throw new Error("The closing form has no rows.");
        // Stock Cash is left out for now; the year-end totals are built the same way as the Excel import.
        const map2 = { ...map, accounts: Object.fromEntries(Object.entries(map.accounts || {}).filter(([k]) => key(k) !== "stock cash")) };
        const wb = { [sh.transactions]: [], [sh.yearEnds]: rows, [sh.zakahHistory]: [] };
        const plan = buildPlan(map2, wb, null);
        // Every account is kept with its exact closing value. AED is taken as it is; USD and JOD use Excel's rate for that year;
        // CAD and QAR use the rates in Settings (Excel's totals never converted them).
        const snaps = plan.snaps.map(s => {
          const items = s.items.map(i => i.currency === "AED" ? { ...i, aed: round2(i.value) } : i);
          return { ...s, items, total: round2(items.reduce((t, i) => t + i.aed, 0)), source: "closing", takenOn: today() };
        }).filter(s => s.items.length);
        if (!snaps.length) throw new Error("No year-end balances were found in the closing form.");
        $("#cres").innerHTML = `<p class="small">${snaps.length} year-ends ready (${snaps[0].month.slice(0, 4)} to ${snaps[snaps.length - 1].month.slice(0, 4)}). Stock Cash is left out. Canadian and Qatari accounts are included, converted at the rates in Settings.</p>
          <div class="row-btns"><button class="btn" id="csave">Save closing balances</button></div>`;
        $("#csave").onclick = () => { putMany(snaps); toast(`Saved ${snaps.length} year-ends. See Net worth › Year-end.`); };
      } catch (e) { $("#cres").innerHTML = `<div class="note">${esc(e.message || String(e))}</div>`; }
    };
    $("#go").onclick = async () => {
      const xf = $("#xf").files[0], mf = $("#mf").files[0];
      if (!xf || !mf) return toast("Choose both files");
      $("#go").disabled = true; $("#go").textContent = "Reading…";
      try {
        let map;
        try { map = JSON.parse(await mf.text()); } catch { throw new Error("The settings file can't be read. Check you picked ledger-import-map.json."); }
        if (map.format !== "ledger-excel-map") throw new Error("That isn't a Ledger import settings file.");
        const sh = map.sheets || {};
        let wb;
        try { wb = await parseWorkbook(await xf.arrayBuffer(), [sh.transactions, sh.yearEnds, sh.zakahHistory]); }
        catch (e) { throw new Error("The workbook can't be read. If it's open in Excel, close it and try again. (" + (e.message || e) + ")"); }
        if (!wb[sh.transactions]) throw new Error(`There's no sheet called "${sh.transactions}" in this workbook.`);
        let oldRows = null; const of = $("#of").files[0];
        if (of) {
          try { oldRows = (await parseWorkbook(await of.arrayBuffer(), [sh.transactions]))[sh.transactions]; }
          catch (e) { throw new Error("The older copy can't be read. If it's open in Excel, close it and try again."); }
          if (!oldRows) throw new Error(`The older copy has no sheet called "${sh.transactions}".`);
        }
        st.plan = buildPlan(map, wb, oldRows, +$("#uy").value || null); st.step = "review"; st.err = "";
      } catch (e) { st.err = e.message || String(e); }
      this.render(view);
    };
  }
};

// ---------- work out everything that would be added, without saving ----------
function buildPlan(map, wb, oldRows = null, untilYear = null) {
  const sh = map.sheets, start = map.startDate || "2020-01-01", openY = +(map.openingYear || 2019), curYear = +today().slice(0, 4);
  // Optional: import only up to and including this year (rows of later years are left for a later run).
  const lastY = Math.min(curYear - 1, untilYear || curYear - 1), endDate = lastY + "-12-31";

  // Year-end balances per Excel account name: { key: { name, vals: { year: value } } }
  const ye = {}, yeRows = wb[sh.yearEnds] || [];
  if (yeRows.length) {
    const cols = {};
    yeRows[0].forEach((h, i) => { if (/^\d{4}$/.test(String(h).trim())) cols[i] = +String(h).trim(); });
    for (const r of yeRows.slice(1)) {
      const k = key(r[0]); if (!k) continue;
      const vals = {};
      for (const i in cols) { const v = num(r[i]); if (v != null) vals[cols[i]] = round2(v); }
      ye[k] = { name: String(r[0]).trim(), vals };
    }
  }

  // Excel's own AED totals per year (the block under the accounts: AED, US $ To AED, JOR JD To AED, Total AED).
  // They are used so each year-end total matches the Excel summary.
  const xlTot = {}, totName = { "aed": "AED", "us $ to aed": "USD", "jor jd to aed": "JOD", "total aed": "TOTAL" };
  const colsT = {};
  if (yeRows.length) yeRows[0].forEach((h, i) => { if (/^\d{4}$/.test(String(h).trim())) colsT[i] = +String(h).trim(); });
  for (const r of yeRows) {
    const n = totName[String(r[0] ?? "").trim().toLowerCase()]; if (!n) continue;
    xlTot[n] = {};
    for (const i in colsT) { const v = num(r[i]); if (v != null) xlTot[n][colsT[i]] = round2(v); }
  }

  // Accounts: reuse one with the same name, otherwise create it with the opening balance from the year before the start.
  const existing = accounts(), created = [];
  const mkAcc = (def, opening) => {
    const ex = existing.find(a => key(a.name) === key(def.name));
    if (ex) return ex;
    const a = { id: uid(), kind: "account", name: def.name, type: def.type, currency: def.currency, opening: round2(opening || 0),
      zakah: !!def.zakah, archived: !!def.archived, note: "" };
    created.push(a); existing.push(a); return a;
  };
  const accBy = {}; // Excel name key → account
  const checks = []; // accounts compared with the year-end sheet
  for (const [xn, def] of Object.entries(map.accounts || {})) {
    const a = mkAcc(def, ye[key(xn)]?.vals[openY]);
    accBy[key(xn)] = a;
    if (ye[key(xn)]) checks.push({ acc: a, keys: [key(xn)] });
  }
  const hold = map.holding;
  if (hold) {
    const names = (hold.names || []).map(key);
    const a = mkAcc(hold.account, names.reduce((s, k) => s + (ye[k]?.vals[openY] || 0), 0));
    names.forEach(k => accBy[k] = a);
    if (names.some(k => ye[k])) checks.push({ acc: a, keys: names.filter(k => ye[k]) });
  }
  for (const def of map.newAccounts || []) mkAcc(def, 0);
  const skip = new Set((map.skipAccounts || []).map(key)), zk = key(map.zakahAccount || "Zakah");
  const yeIgnored = Object.keys(ye).filter(k => !accBy[k] && !skip.has(k) && k !== zk).map(k => ye[k].name);
  // Optional "Zakah set aside" account: the Excel "Zakah" account works as an envelope. Money moved in is set aside;
  // money paid out of it to a person or charity is the Zakah payment.
  const zHold = map.zakahHolding ? mkAcc(map.zakahHolding, ye[zk]?.vals[openY]) : null;
  if (zHold) { accBy[zk] = zHold; if (ye[zk]) checks.push({ acc: zHold, keys: [zk] }); }

  // Categories
  const cats = categories().slice(), createdCats = [];
  const findCat = (name, type) => { const k = key(name), l = cats.filter(c => c.type === type && key(c.name) === k); return l.find(c => c.parentId) || l[0] || null; };
  for (const c of map.newCategories || []) {
    if (findCat(c.name, c.type)) continue;
    const parent = c.parent ? cats.find(x => x.type === c.type && !x.parentId && key(x.name) === key(c.parent)) : null;
    const n = { id: uid(), kind: "category", type: c.type, name: c.name, parentId: parent ? parent.id : null, order: 99 };
    createdCats.push(n); cats.push(n);
  }
  const catMap = Object.fromEntries(Object.entries(map.categoryMap || {}).map(([k, v]) => [key(k), v]));
  const catFor = (name, type) => findCat(name, type) || (catMap[key(name)] ? findCat(catMap[key(name)], type) : null);
  const zakahCat = findCat(map.zakahCategory || "Zakah", "expense");

  // Transaction rows
  const rows = wb[sh.transactions], head = (rows[0] || []).map(key);
  const col = (n, d) => { const i = head.indexOf(n); return i >= 0 ? i : d; };
  const C = { date: col("date", 0), sub: col("expenses/income", 3), payee: col("beneficiary", 4), value: col("value", 5), type: col("type", 6),
    from: col("from account", 7), to: col("to account", 8), loan: col("loan beneficiary", 9), comment: col("comment", 11) };
  const done = new Set(all("txn").map(t => t.imp).filter(Boolean));
  const items = [], review = [], unknownAcc = {}, unknownCat = {}, unknownType = {};
  const n = { rows: 0, early: 0, empty: 0, emptyAmt: 0, skipped: 0, same: 0, negative: 0, cross: 0, filled: 0 };
  // Optional older copy of the workbook: an empty account (or type) is filled from the same row there
  // (same date, value and beneficiary, and type when there is one).
  const oldIdx = new Map(), oldIdx2 = new Map();
  if (oldRows) {
    const oh = (oldRows[0] || []).map(key), oc = (nm, d) => { const i = oh.indexOf(nm); return i >= 0 ? i : d; };
    const O = { date: oc("date", 0), payee: oc("beneficiary", 4), value: oc("value", 5), type: oc("type", 6), from: oc("from account", 7), to: oc("to account", 8) };
    const push = (m, k, e) => { if (!m.has(k)) m.set(k, []); m.get(k).push(e); };
    for (const r of oldRows.slice(1)) {
      const d = toISO(r[O.date]), v = round2(num(r[O.value]) || 0); if (!d || !v) continue;
      const e = { type: String(r[O.type] || "").trim(), from: String(r[O.from] || "").trim(), to: String(r[O.to] || "").trim() };
      const k2 = d + "|" + v + "|" + key(r[O.payee]);
      push(oldIdx, k2 + "|" + key(e.type), e); push(oldIdx2, k2, e);
    }
  }
  const needs = (t, f, to) => t === "expense" || t === "income" ? !f && !to : t === "transfer" ? !f || !to : !t;
  const acct = name => { const k = key(name); if (!k) return null; if (skip.has(k)) return "skip"; if (k === zk) return zHold || "zakah"; return accBy[k] || "unknown"; };
  const isAcc = a => a && typeof a === "object";
  const unknownRows = {}; let cur = null; // the rows behind each unknown account name, shown on request
  const bump = (o, k) => {
    k = String(k ?? "").trim() || "(blank)"; o[k] = (o[k] || 0) + 1;
    if (o === unknownAcc && cur) { const l = (unknownRows[k] ||= []); if (l[l.length - 1] !== cur) l.push(cur); }
  };

  for (const r of rows.slice(1)) {
    n.rows++;
    const date = toISO(r[C.date]), value = round2(num(r[C.value]) || 0);
    if (!date) { n.empty++; if (value) n.emptyAmt++; continue; }
    if (date < start) { n.early++; continue; }
    if (date > endDate) continue;
    if (!value) { n.empty++; continue; }
    if (oldRows) {
      const t0 = key(r[C.type]), f0 = String(r[C.from] || "").trim(), to0 = String(r[C.to] || "").trim();
      if (needs(t0, f0, to0)) {
        const k2 = date + "|" + value + "|" + key(r[C.payee]);
        const e = (t0 ? oldIdx.get(k2 + "|" + t0) : oldIdx2.get(k2))?.find(x => x.type && !needs(key(x.type), x.from, x.to));
        if (e) { if (!t0) r[C.type] = e.type; if (!f0) r[C.from] = e.from; if (!to0) r[C.to] = e.to; n.filled++; }
      }
    }
    const type = key(r[C.type]), sub = String(r[C.sub] || "").trim(), payee = String(r[C.payee] || "").trim();
    const note = [r[C.comment], r[C.loan] ? "For: " + String(r[C.loan]).trim() : ""].filter(Boolean).join(" · ");
    const imp = "xl|" + r.r, base = { kind: "txn", date, payee, note, imp, toAccountId: null, toAmount: null, categoryId: null };
    const from = acct(r[C.from]), to = acct(r[C.to]);
    cur = { row: r.r, date, type: r[C.type], from: r[C.from], to: r[C.to], sub, payee, loan: r[C.loan], value };
    const add = t => { t.dup = done.has(t.imp); items.push(t); };

    const transfer = (from, to) => {
      if (from.id === to.id) { n.same++; return; }
      const [f, t] = value < 0 ? [to, from] : [from, to], amt = Math.abs(value);
      if (f.currency !== t.currency) n.cross++;
      add({ ...base, type: "transfer", amount: amt, accountId: f.id, toAccountId: t.id, toAmount: f.currency !== t.currency ? amt : null, aed: round2(amt * rate(f.currency)) });
    };
    if (from === "skip" || to === "skip") { n.skipped++; continue; }
    if (map.adjustCategory && key(sub) === key(map.adjustCategory)) {
      if (from === "unknown") bump(unknownAcc, r[C.from]);
      if (to === "unknown") bump(unknownAcc, r[C.to]);
      if (!isAcc(from) && !isAcc(to)) continue;
      if (isAcc(from)) add({ ...base, type: "adjust", payee: "Balance adjustment", amount: -value, accountId: from.id, imp: imp + "|a", aed: round2(-value * rate(from.currency)) });
      if (isAcc(to)) add({ ...base, type: "adjust", payee: "Balance adjustment", amount: value, accountId: to.id, imp: imp + "|b", aed: round2(value * rate(to.currency)) });
      continue;
    }
    if (zHold && (type === "zakah" || from === zHold || to === zHold)) {
      const F = r[C.from] ? from : null, T = r[C.to] ? to : null;
      if (F === "unknown") bump(unknownAcc, r[C.from]);
      if (T === "unknown") bump(unknownAcc, r[C.to]);
      if (isAcc(F) && isAcc(T)) transfer(F, T);
      else if (isAcc(F) && !T) add({ ...base, type: "expense", amount: value, accountId: F.id, payee: payee || "Zakah", categoryId: zakahCat ? zakahCat.id : null, aed: round2(value * rate(F.currency)) });
      else if (!F && isAcc(T)) review.push({ ...base, value, acc: T, how: T === zHold ? "in" : "type", choice: T === zHold ? "back" : "pay", dup: done.has(imp), sub });
      continue;
    }
    if (type === "zakah" || from === "zakah" || to === "zakah") {
      const kind = type === "zakah" ? "type" : to === "zakah" ? "to" : "from";
      const a = kind === "from" ? (isAcc(to) ? to : null) : (isAcc(from) ? from : isAcc(to) ? to : null);
      review.push({ ...base, value, acc: a, how: kind, choice: !a ? "skip" : kind === "from" ? "skip" : "pay", dup: done.has(imp), sub });
      continue;
    }
    if (type === "expense" || type === "income") {
      const a = type === "expense" ? (r[C.from] ? from : to) : (r[C.to] ? to : from);
      if (!isAcc(a)) { bump(unknownAcc, type === "expense" ? (r[C.from] || r[C.to]) : (r[C.to] || r[C.from])); continue; }
      const cat = catFor(sub, type);
      if (!cat) bump(unknownCat, `${sub || "(blank)"} (${type})`);
      if (value < 0) n.negative++;
      add({ ...base, type, amount: value, accountId: a.id, categoryId: cat ? cat.id : null, aed: round2(value * rate(a.currency)) });
      continue;
    }
    if (type === "transfer") {
      if (!isAcc(from) || !isAcc(to)) { if (!isAcc(from)) bump(unknownAcc, r[C.from]); if (!isAcc(to)) bump(unknownAcc, r[C.to]); continue; }
      transfer(from, to);
      continue;
    }
    bump(unknownType, r[C.type]);
  }

  // Zakah History sheet → each year's Zakah due, in the Hijri year of that year's Ramadan.
  const zh = []; let zKept = 0;
  for (const r of (wb[sh.zakahHistory] || []).slice(1)) {
    const y = parseInt(r[0], 10), due = num(r[1]);
    if (!(y > 1900) || due == null) continue;
    const date = ramadanStart(y); if (!date) continue;
    const hijri = hijriYear(date), ex = all("zakah").find(z => z.hijri === hijri);
    if (ex && ex.source !== "excel") { zKept++; continue; }
    zh.push({ ...(ex || {}), id: ex?.id || "zakah-xl-" + hijri, kind: "zakah", hijri, date, due: round2(due), total: null, nisab: null, items: [], source: "excel", year: y });
  }

  // Year-end net worth from the year-end sheet. Each currency is converted at Excel's own rate for that year
  // (its AED total divided by the balances in that currency); the total is Excel's Total AED for that year.
  const snaps = [], years = new Set();
  for (const k in ye) if (accBy[k]) for (const y in ye[k].vals) if (+y <= lastY) years.add(+y);
  for (const y of [...years].sort()) {
    const list = [];
    for (const [k, row] of Object.entries(ye)) {
      const v = row.vals[y], a = accBy[k]; if (v == null || !a) continue;
      const it = list.find(i => i.id === a.id);
      if (it) it.value = round2(it.value + v); else list.push({ id: a.id, name: a.name, type: a.type, currency: a.currency, value: v });
    }
    const nat = {};
    list.forEach(i => nat[i.currency] = (nat[i.currency] || 0) + i.value);
    list.forEach(i => {
      const t = xlTot[i.currency]?.[y], r = t != null && Math.abs(nat[i.currency]) >= 0.005 ? t / nat[i.currency] : rate(i.currency);
      i.aed = round2(i.value * r);
    });
    const shown = list.filter(i => Math.abs(i.aed) >= 0.01); if (!shown.length) continue;
    // Keep a year-end the app made itself; replace one that came from an Excel file or a closing form (so re-reading works).
    const ex = rec("snap-" + y + "-12"); if (ex && !ex.estimated && ex.source !== "excel" && ex.source !== "closing") continue;
    const xt = xlTot.TOTAL?.[y];
    const total = xt != null ? xt : round2(shown.reduce((s, i) => s + i.aed, 0));
    snaps.push({ id: "snap-" + y + "-12", kind: "snapshot", month: y + "-12", date: y + "-12-31", total, items: shown, estimated: false, source: "excel", takenOn: today() });
  }

  const checkYears = []; for (let y = +start.slice(0, 4); y <= lastY; y++) if (checks.some(c => c.keys.some(k => ye[k].vals[y] != null))) checkYears.push(y);
  return { doneImp: done, created, createdCats, items, review, n, unknownAcc, unknownRows, unknownCat, unknownType, ye, checks, checkYears, zh, zKept, snaps, yeIgnored, zakahCat, start, xlTot };
}

// The entries a Zakah review row turns into, with the user's current choice.
function reviewEntry(z, zakahCat) {
  if (z.choice === "skip" || !z.acc) return null;
  const amt = Math.abs(z.value), { acc, how, value, sub, dup, choice, ...base } = z;
  return { ...base, type: z.choice === "pay" ? "expense" : "income", amount: amt, accountId: acc.id, payee: z.payee || "Zakah",
    categoryId: z.choice === "pay" && zakahCat ? zakahCat.id : null, aed: round2(amt * rate(acc.currency)), dup };
}

// ---------- summary ----------
function review(view, me) {
  const p = st.plan, n = p.n;
  const fresh = p.items.filter(i => !i.dup), dups = p.items.length - fresh.length + p.review.filter(z => z.dup).length;
  const byYear = {};
  for (const t of fresh) { const y = t.date.slice(0, 4); (byYear[y] ||= { expense: 0, income: 0, transfer: 0, adjust: 0 })[t.type]++; }
  const list = o => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, c]) => `<li>${esc(k)} <span class="muted">(${c})</span></li>`).join("");
  const unk = Object.keys(p.unknownAcc).length, unkCat = Object.keys(p.unknownCat).length, unkType = Object.keys(p.unknownType).length;
  const KIND = { type: 'Type "Zakah"', to: "Moved to Zakah", from: "Moved from Zakah", in: "Into Zakah set aside, no account given" };

  view.innerHTML = `<a class="back" href="#/settings">‹ Settings</a>
    <div class="note">Nothing is saved yet. Check this summary, then press <b>Import</b> at the bottom.</div>
    <div class="card"><h3>What will be added</h3>
      <div class="kv">
        <span>New accounts</span><b>${p.created.length}</b>
        <span>New categories</span><b>${p.createdCats.length}</b>
        <span>Entries from ${esc(p.start.slice(0, 4))} on</span><b>${fmtNum(fresh.length)}</b>
        <span>Zakah entries (see the list below)</span><b>${p.review.filter(z => !z.dup && reviewEntry(z, p.zakahCat)).length}</b>
        <span>Zakah due per year (Zakah History)</span><b>${p.zh.length}</b>
        <span>Year-end net worth (Start-Close Year)</span><b>${p.snaps.length}</b>
      </div>
      ${p.created.length ? `<details><summary class="muted small">Accounts to create</summary><ul class="small">${p.created.map(a => `<li>${esc(a.name)} <span class="muted">(${esc(a.currency)}${a.archived ? ", archived" : ""}) opening ${esc(fmtNum(a.opening, 2))}</span></li>`).join("")}</ul></details>` : ""}
      ${p.createdCats.length ? `<details><summary class="muted small">Categories to create</summary><ul class="small">${p.createdCats.map(c => `<li>${esc(c.name)}</li>`).join("")}</ul></details>` : ""}
    </div>
    <div class="card"><h3>Rows left out</h3>
      <div class="kv">
        <span>Rows read</span><b>${fmtNum(n.rows)}</b>
        ${n.filled ? `<span>Missing accounts filled in from the older copy</span><b>${fmtNum(n.filled)}</b>` : ""}
        <span>Before ${esc(p.start.slice(0, 4))} (covered by the opening balances)</span><b>${fmtNum(n.early)}</b>
        <span>Empty rows</span><b>${fmtNum(n.empty)}</b>
        ${n.emptyAmt ? `<span class="warnc">Rows with an amount but no date</span><b class="warnc">${n.emptyAmt}</b>` : ""}
        ${n.skipped ? `<span>Rows using skipped accounts</span><b>${n.skipped}</b>` : ""}
        ${n.same ? `<span>Transfers to the same account</span><b>${n.same}</b>` : ""}
        ${dups ? `<span>Already imported before</span><b>${fmtNum(dups)}</b>` : ""}
      </div>
      ${n.negative ? `<p class="small muted">${n.negative} expense/income rows have a negative amount (refunds); they're kept as they are.</p>` : ""}
      ${n.cross ? `<p class="small muted">${n.cross} transfers are between different currencies; the same amount is used on both sides, as in Excel.</p>` : ""}
    </div>
    ${unk ? `<div class="card"><h3 class="warnc">Accounts not in your settings file</h3><p class="small">Rows using these names are left out. Add them to ledger-import-map.json and read the files again, or ignore them.</p>${Object.entries(p.unknownAcc).sort((a, b) => b[1] - a[1]).map(([k, c]) => `<details><summary class="small">${esc(k)} <span class="muted">(${c}) · show rows</span></summary><div class="hscroll"><table class="chk"><tr><th>Row</th><th>Date</th><th>Type</th><th>From</th><th>To</th><th>Expenses/Income</th><th>Beneficiary</th><th>Loan ben.</th><th>Value</th></tr>${(p.unknownRows[k] || []).map(x => `<tr><td>${x.row}</td><td>${esc(x.date)}</td><td>${esc(x.type)}</td><td>${esc(x.from)}</td><td>${esc(x.to)}</td><td>${esc(x.sub)}</td><td>${esc(x.payee)}</td><td>${esc(x.loan)}</td><td>${esc(fmtNum(x.value, 2))}</td></tr>`).join("")}</table></div></details>`).join("")}</div>` : ""}
    ${unkCat ? `<div class="card"><h3>Categories not found</h3><p class="small muted">These rows are imported without a category; you can set it later.</p><ul class="small">${list(p.unknownCat)}</ul></div>` : ""}
    ${unkType ? `<div class="card"><h3 class="warnc">Unknown types</h3><p class="small">Rows with these types are left out.</p><ul class="small">${list(p.unknownType)}</ul></div>` : ""}
    ${p.yeIgnored.length ? `<p class="small muted">Not used from Start-Close Year: ${esc(p.yeIgnored.join(", "))}.</p>` : ""}
    ${p.review.length ? `<div class="card"><h3>Zakah entries to check</h3>
      <p class="small muted">Rows that involve Zakah but aren't ordinary expenses. Payments count toward that year's Zakah.</p>
      <div class="list">${p.review.map((z, i) => `<div class="irow"><div><b>${esc(z.date)}</b> · ${esc(z.payee || z.sub || "")}<br><small class="muted">${KIND[z.how]}${z.acc ? " · " + esc(z.acc.name) : ""} · ${esc(fmtNum(z.value, 2))}${z.dup ? " · already imported" : ""}</small>
        ${z.how === "from" ? `<br><small class="warnc">Money came back from Zakah. Choose what it was.</small>` : ""}</div>
        <select data-z="${i}" ${z.acc && !z.dup ? "" : "disabled"}><option value="pay" ${z.choice === "pay" ? "selected" : ""}>Zakah payment</option><option value="back" ${z.choice === "back" ? "selected" : ""}>Money back (income)</option><option value="skip" ${z.choice === "skip" ? "selected" : ""}>Don't import</option></select></div>`).join("")}</div></div>` : ""}
    <div class="card"><h3>Year-end check</h3><div id="chk"></div></div>
    ${p.zh.length ? `<details class="card"><summary><b>Zakah due per year</b></summary><div class="kv" style="margin-top:8px">${p.zh.map(z => `<span>${z.year} (Ramadan ${z.hijri} AH)</span><b>${esc(fmtNum(z.due, 2))}</b>`).join("")}</div>${p.zKept ? `<p class="small muted">${p.zKept} year(s) already calculated in Ledger are kept.</p>` : ""}</details>` : ""}
    ${Object.keys(byYear).length ? `<details class="card"><summary><b>Entries per year</b></summary><div class="hscroll"><table class="chk"><tr><th>Year</th><th>Expenses</th><th>Income</th><th>Transfers</th><th>Adjust.</th></tr>
      ${Object.entries(byYear).sort().map(([y, c]) => `<tr><td>${y}</td><td>${c.expense}</td><td>${c.income}</td><td>${c.transfer}</td><td>${c.adjust}</td></tr>`).join("")}</table></div></details>` : ""}
    <div class="row-btns"><button class="btn" id="imp">Import</button><button class="btn sec" id="cancel">Cancel</button></div>`;

  // Year-end check. Where an account (other than a broker) doesn't match Excel at a year-end, a balance adjustment
  // on 31 December closes the gap, as "Balance Closing" did in Excel. Brokers are left to the stocks import.
  let closing = [];
  const drawCheck = () => {
    const bal = {}, fix = {};
    for (const c of p.checks) { bal[c.acc.id] = +c.acc.opening || 0; fix[c.acc.id] = 0; }
    const entries = [...p.items, ...p.review.map(z => reviewEntry(z, p.zakahCat)).filter(Boolean)].sort((a, b) => a.date.localeCompare(b.date));
    const at = {}; let i = 0;
    for (const y of p.checkYears) {
      const end = y + "-12-31";
      while (i < entries.length && entries[i].date <= end) effect(entries[i++], bal);
      at[y] = { ...bal };
    }
    closing = [];
    let ok = 0, total = 0;
    const rows = p.checks.map(c => `<tr><td>${esc(c.acc.name)}</td>${p.checkYears.map(y => {
      const ex = c.keys.reduce((s, k) => p.ye[k].vals[y] != null ? (s ?? 0) + p.ye[k].vals[y] : s, null);
      if (ex == null) return `<td class="muted">–</td>`;
      total++;
      const led = (at[y][c.acc.id] || 0) + fix[c.acc.id], d = round2(led - ex);
      if (Math.abs(d) < 0.01) { ok++; return `<td class="in">✓</td>`; }
      const tip = `Ledger ${fmtNum(led, 2)} · Excel ${fmtNum(ex, 2)}`;
      if (c.acc.type === "broker") return `<td class="out" title="${esc(tip)} · left for the stocks import">${d > 0 ? "+" : "−"}${esc(fmtNum(Math.abs(d), 0))}</td>`;
      fix[c.acc.id] = round2(fix[c.acc.id] - d);
      closing.push({ kind: "txn", type: "adjust", date: y + "-12-31", payee: "Balance adjustment", note: "Year-end closing to match the old Excel",
        amount: -d, accountId: c.acc.id, toAccountId: null, toAmount: null, categoryId: null, aed: round2(-d * rate(c.acc.currency)),
        imp: "xlclose|" + c.acc.id + "|" + y, dup: p.doneImp.has("xlclose|" + c.acc.id + "|" + y) });
      return `<td class="warnc" title="${esc(tip)} · adjusted by ${esc(fmtNum(-d, 2))}">${d > 0 ? "+" : "−"}${esc(fmtNum(Math.abs(d), 0))} adj.</td>`;
    }).join("")}</tr>`).join("");
    const nAdj = closing.filter(t => !t.dup).length;
    // Year totals in AED, before the adjustments above: Excel's Total AED against Ledger's balances at that year-end,
    // each currency converted at Excel's rate for that year. Canadian and Qatari accounts are left out, as Excel's total leaves them out.
    const totRows = p.checkYears.map(y => {
      const exNat = {}, ledNat = {};
      for (const c of p.checks) {
        const ex = c.keys.reduce((s, k) => p.ye[k].vals[y] != null ? (s ?? 0) + p.ye[k].vals[y] : s, null);
        if (ex == null) continue;
        const cur = c.acc.currency;
        exNat[cur] = (exNat[cur] || 0) + ex;
        ledNat[cur] = (ledNat[cur] || 0) + (at[y][c.acc.id] || 0);
      }
      let led = 0, covered = false;
      for (const cur in ledNat) {
        const t = p.xlTot[cur]?.[y];
        if (t == null || !exNat[cur]) continue;
        covered = true; led += ledNat[cur] * t / exNat[cur];
      }
      const xt = p.xlTot.TOTAL?.[y];
      return { y, xt, led: covered ? round2(led) : null };
    });
    const sumRows = totRows.filter(r => r.xt != null).map(r => {
      if (r.led == null) return `<tr><td>${r.y}</td><td>${esc(fmtNum(r.xt, 0))}</td><td class="muted">–</td><td class="muted">–</td></tr>`;
      const d = round2(r.led - r.xt), cls = Math.abs(d) < 1 ? "in" : "out";
      return `<tr><td>${r.y}</td><td>${esc(fmtNum(r.xt, 0))}</td><td>${esc(fmtNum(r.led, 0))}</td><td class="${cls}">${d > 0 ? "+" : d < 0 ? "−" : ""}${esc(fmtNum(Math.abs(d), 0))}</td></tr>`;
    }).join("");
    $("#chk").innerHTML = p.checkYears.length ? `<p class="small">${ok} of ${total} year-end balances match Excel. A number is that year's own gap between Ledger and Excel (in the account's currency, after any earlier adjustments); tap or hover it for both values.</p>
      ${closing.length ? `<p class="small"><b class="warnc">adj.</b> = a balance adjustment on 31 December makes that year-end match Excel exactly (${nAdj} to add). Broker accounts aren't adjusted; their shares come in with the stocks import.</p>` : ""}
      <div class="hscroll"><table class="chk"><tr><th>Account</th>${p.checkYears.map(y => `<th>${y}</th>`).join("")}</tr>${rows}</table></div>
      ${sumRows ? `<p class="small">Year totals in AED, before the adjustments above (Excel's Total AED against Ledger's balances, Excel's rate for each year). Years before 2020 have no entries in Ledger, so they can't be checked here.</p>
      <div class="hscroll"><table class="chk"><tr><th>Year-end</th><th>Excel total</th><th>Ledger total</th><th>Difference</th></tr>${sumRows}</table></div>` : ""}` : `<p class="small muted">No year-end balances to compare.</p>`;
  };
  drawCheck();
  view.querySelectorAll("[data-z]").forEach(s => s.onchange = () => { p.review[+s.dataset.z].choice = s.value; drawCheck(); });
  $("#chk").onclick = e => { const td = e.target.closest("td[title]"); if (td) toast(td.title); };
  $("#cancel").onclick = () => { st.step = "pick"; st.plan = null; me.render(view); };
  $("#imp").onclick = () => {
    const strip = ({ dup, ...t }) => t;
    const recs = [...p.created, ...p.createdCats, ...fresh.map(strip),
      ...p.review.filter(z => !z.dup).map(z => reviewEntry(z, p.zakahCat)).filter(Boolean).map(strip),
      ...closing.filter(t => !t.dup).map(strip),
      ...p.zh.map(({ year, ...z }) => ({ ...z, note: `From the Zakah History sheet (${year})` })), ...p.snaps];
    $("#imp").disabled = true; $("#imp").textContent = "Importing…";
    putMany(recs);
    st.step = "pick"; st.plan = null;
    toast(`Imported ${fmtNum(recs.length)} records`);
    location.hash = "#/accounts";
  };
}
