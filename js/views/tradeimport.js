// Import trades from a broker file (CSV) made on this device. Columns:
// seq, broker, date, type (buy/sell/deposit/withdrawal/settlement/open/close/other), symbol, qty, price, fees, amount, balance, source, ref
// Buys and sells become trades in the broker account. The other rows only give the statement's cash balance,
// which is used to set the account's opening cash and to add year-end balance adjustments, so the broker's cash
// in Ledger matches the statement. Nothing is saved until Import is pressed.
import { $, esc, uid, round2, toast, fmtNum, isoDate } from "../util.js";
import { all, rec, accounts, brokers, tradeCash, cashAccountOf, putMany } from "../data.js";
import { parseCSV } from "../importer.js";

const st = { step: "pick", rows: null, plan: null, err: "", map: {}, move: {}, sym: {}, open: {} };
const key = s => String(s ?? "").trim().toLowerCase();
const n = v => { const x = parseFloat(String(v ?? "").replace(/,/g, "")); return isFinite(x) ? x : null; };
const dayBefore = d => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() - 1); return isoDate(x); };
const TRADE = new Set(["buy", "sell"]);

// How an entry changes one account's cash.
function effectOn(t, id) {
  const a = +t.amount || 0;
  if (t.kind === "trade") return cashAccountOf(t) === id ? tradeCash(t) : 0;
  if (t.type === "expense") return t.accountId === id ? -a : 0;
  if (t.type === "income" || t.type === "adjust") return t.accountId === id ? a : 0;
  if (t.type === "transfer") return (t.accountId === id ? -a : 0) + (t.toAccountId === id ? (t.toAmount != null ? +t.toAmount : a) : 0);
  return 0;
}

export const tradeImportView = {
  title: "Import trades",
  render(view) {
    if (st.step === "review" && st.rows) return review(view, this);
    view.innerHTML = `<a class="back" href="#/stocks">‹ Stocks</a>
      <div class="card"><h3>Import trades from a broker file</h3>
        <p class="muted small">Choose the trades file (CSV) made from your broker statements. It's read on this device only. Nothing is saved until you've checked the summary and pressed Import.</p>
        <label>Trades file<input type="file" id="tf" accept=".csv,text/csv"></label>
        ${st.err ? `<div class="note">${esc(st.err)}</div>` : ""}
        <div class="row-btns"><button class="btn" id="go">Read the file</button></div></div>`;
    $("#go").onclick = async () => {
      const f = $("#tf").files[0]; if (!f) return toast("Choose the file");
      try {
        const raw = parseCSV(await f.text()), head = (raw[0] || []).map(key);
        const need = ["broker", "date", "type", "symbol", "qty", "price", "fees", "amount", "balance"];
        if (!need.every(h => head.includes(h))) throw new Error("This isn't a trades file (columns broker, date, type, symbol, qty, price, fees, amount, balance are needed).");
        const c = h => head.indexOf(h);
        st.rows = raw.slice(1).map((r, i) => ({
          seq: head.includes("seq") ? +r[c("seq")] || 0 : i + 1, broker: r[c("broker")].trim(), date: r[c("date")].trim(), type: key(r[c("type")]),
          symbol: String(r[c("symbol")] || "").trim().toUpperCase(), qty: n(r[c("qty")]), price: n(r[c("price")]), fees: n(r[c("fees")]),
          amount: n(r[c("amount")]), balance: n(r[c("balance")]), source: head.includes("source") ? r[c("source")] : "", ref: head.includes("ref") ? r[c("ref")] : "", line: i + 2
        })).filter(r => r.broker && /^\d{4}-\d{2}-\d{2}$/.test(r.date))
          .sort((a, b) => a.broker.localeCompare(b.broker) || a.date.localeCompare(b.date) || a.seq - b.seq);
        if (!st.rows.length) throw new Error("No rows found in the file.");
        // Default broker accounts: an existing broker whose name contains the broker's name, else a new one.
        st.map = {}; st.move = {}; st.sym = {}; st.open = {};
        for (const b of [...new Set(st.rows.map(r => r.broker))]) {
          const m = brokers().find(a => key(a.name).includes(key(b)));
          st.map[b] = m ? m.id : "new";
        }
        st.step = "review"; st.err = "";
      } catch (e) { st.err = e.message || String(e); }
      this.render(view);
    };
  }
};

// ---------- work out what would be added ----------
function buildPlan() {
  const names = [...new Set(st.rows.map(r => r.broker))];
  const newAccs = [], acc = {};
  for (const b of names) {
    if (st.map[b] === "new") { const a = { id: "new:" + b, kind: "account", name: b + " Stocks", type: "broker", currency: "AED", opening: 0, zakah: false, archived: false, note: "" }; newAccs.push(a); acc[b] = a; }
    else acc[b] = rec(st.map[b]);
  }
  // Stocks: reuse by symbol, else create.
  const stockBy = {}, newStocks = [];
  for (const s of all("stock")) stockBy[key(s.symbol)] = s;
  const stockFor = sym => { const k = key(sym); if (!k) return null; if (!stockBy[k]) { stockBy[k] = { id: uid(), kind: "stock", symbol: sym.toUpperCase(), name: "", price: null, priceDate: null }; newStocks.push(stockBy[k]); } return stockBy[k]; };

  const done = new Set(all("trade").map(t => t.imp).filter(Boolean));
  const seen = {}, trades = [], noSym = [];
  for (const r of st.rows.filter(r => TRADE.has(r.type))) {
    const sym = r.symbol || st.sym[r.line] || "";
    if (!sym) { noSym.push(r); continue; }
    if (sym === "-") continue; // chosen: skip
    const q = Math.abs(r.qty || 0), amt = Math.abs(r.amount || 0); if (!(q > 0)) continue;
    let price = Math.abs(r.price || 0), fee = round2(r.type === "buy" ? amt - q * price : q * price - amt);
    if (!(price > 0)) { price = amt / q; fee = 0; }
    const base = ["tr", r.broker, r.date, r.type, sym, q, amt].join("|"); seen[base] = (seen[base] || 0) + 1;
    const imp = base + "|" + seen[base];
    trades.push({ kind: "trade", type: r.type, date: r.date, accountId: acc[r.broker].id, cashAccountId: "", stockId: stockFor(sym).id, qty: q, price: round2(price * 1e6) / 1e6, fee,
      note: r.source ? "From " + r.source + (r.ref ? " " + r.ref : "") : "", imp, dup: done.has(imp), _broker: r.broker, _sym: sym });
  }
  // Shares sold that were never bought in the file: held from before (opening holdings), per broker and stock.
  const short = {};
  const existing = all("trade");
  for (const b of names) {
    const list = [...existing.filter(t => t.accountId === acc[b].id), ...trades.filter(t => !t.dup && t._broker === b)].sort((x, y) => x.date.localeCompare(y.date));
    const held = {}, first = {};
    for (const t of list) {
      const k = t._sym || rec(t.stockId)?.symbol || t.stockId; first[k] ||= t.date;
      if (t.type === "buy") held[k] = (held[k] || 0) + (+t.qty || 0);
      else if (t.type === "sell") { held[k] = (held[k] || 0) - (+t.qty || 0); if (held[k] < -1e-9) { const s = short[b + "|" + k] ||= { broker: b, sym: k, stockId: t.stockId, qty: 0, date: dayBefore(first[k]) }; s.qty = Math.max(s.qty, -held[k]); } }
    }
  }
  const opens = Object.values(short).map(s => {
    const k = s.broker + "|" + s.sym, cost = n(st.open[k]);
    const imp = "tropen|" + k;
    return { kind: "trade", type: "buy", date: s.date, accountId: acc[s.broker].id, cashAccountId: "", stockId: s.stockId, qty: round2(s.qty * 1e4) / 1e4,
      price: cost != null && s.qty ? cost / s.qty : 0, fee: 0, preHeld: true, note: "Shares held from before this broker's statement", imp, dup: done.has(imp), _broker: s.broker, _open: true, _k: k };
  });

  // Moving older entries: entries in a broker account dated before its first row in the file go to another account.
  const moves = [];
  for (const b of names) {
    const to = st.move[b]; if (!to || st.map[b] === "new") continue;
    const from = acc[b].id, start = st.rows.find(r => r.broker === b).date;
    for (const t of all("txn")) if (t.date < start && (t.accountId === from || t.toAccountId === from)) moves.push({ ...t, accountId: t.accountId === from ? to : t.accountId, toAccountId: t.toAccountId === from ? to : t.toAccountId });
  }

  // Cash: opening from the statement, then compare at each year-end and at the end of each statement period.
  const checks = [], adjusts = [], openings = {};
  const doneAdj = new Set(all("txn").map(t => t.imp).filter(Boolean));
  for (const b of names) {
    const a = acc[b], rows = st.rows.filter(r => r.broker === b && r.balance != null);
    if (!rows.length) continue;
    // statement windows: from an "open" row to the next "close" row; without them the whole file is one window
    const wins = []; let cur = null;
    for (const r of rows) {
      if (r.type === "open") { cur = { start: r.date, open: r.balance, rows: [] }; wins.push(cur); }
      else { if (!cur) { cur = { start: r.date, open: null, rows: [] }; wins.push(cur); } cur.rows.push(r); if (r.type === "close") cur = null; }
    }
    // entries in this account after the import (existing, moved, new trades)
    const movedIds = new Set(moves.map(m => m.id));
    const entries = [
      ...all("txn").filter(t => !movedIds.has(t.id)), ...moves,
      ...all("trade"), ...trades.filter(t => !t.dup), ...opens.filter(t => !t.dup)
    ].filter(t => effectOn(t, a.id) !== 0).sort((x, y) => x.date.localeCompare(y.date));
    const first = wins[0];
    let opening = +a.opening || 0;
    if (first.open != null && !entries.some(t => t.date < first.start)) { opening = first.open; openings[a.id] = opening; }
    let fix = 0;
    const cashAt = d => opening + fix + entries.filter(t => t.date <= d).reduce((s, t) => s + effectOn(t, a.id), 0);
    for (const w of wins) {
      const end = w.rows.length ? w.rows[w.rows.length - 1].date : w.start;
      const pts = [];
      for (let y = +w.start.slice(0, 4); y <= +end.slice(0, 4); y++) { const d = y + "-12-31"; if (d >= w.start && d < end) pts.push(d); }
      pts.push(end);
      for (const p of pts) {
        const before = w.rows.filter(r => r.date <= p);
        const stmt = before.length ? before[before.length - 1].balance : w.open; if (stmt == null) continue;
        const led = round2(cashAt(p)), d = round2(led - stmt);
        const imp = "trclose|" + a.id + "|" + p;
        checks.push({ broker: b, acc: a, date: p, ledger: led, stmt, diff: d });
        if (Math.abs(d) >= 0.01) {
          fix = round2(fix - d);
          adjusts.push({ kind: "txn", type: "adjust", date: p, payee: "Balance adjustment", note: `Matches the ${b} statement`, amount: -d, accountId: a.id, toAccountId: null, toAmount: null, categoryId: null, aed: -d, imp, dup: doneAdj.has(imp) });
        }
      }
    }
  }
  const deposits = st.rows.filter(r => r.type === "deposit").length, settlements = st.rows.filter(r => r.type === "settlement").length;
  return { names, acc, newAccs, newStocks, trades, noSym, opens, moves, checks, adjusts, openings, deposits, settlements };
}

// ---------- summary ----------
function review(view, me) {
  const p = st.plan = buildPlan();
  const fresh = p.trades.filter(t => !t.dup);
  const by = {}; for (const t of fresh) { const k = t._broker + " " + t.date.slice(0, 4); (by[k] ||= { buy: 0, sell: 0 })[t.type]++; }
  const brokerOpts = (sel, except) => brokers().filter(a => a.id !== except).map(a => `<option value="${esc(a.id)}" ${sel === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("");
  const syms = [...new Set(p.trades.map(t => t._sym))].sort();
  view.innerHTML = `<a class="back" href="#/stocks">‹ Stocks</a>
    <div class="note">Nothing is saved yet. Check this summary, then press <b>Import</b> at the bottom.</div>
    <div class="card"><h3>Broker accounts</h3>
      ${p.names.map(b => {
        const start = st.rows.find(r => r.broker === b).date;
        const existing = st.map[b] !== "new";
        const nOld = existing ? all("txn").filter(t => t.date < start && (t.accountId === st.map[b] || t.toAccountId === st.map[b])).length : 0;
        return `<label>${esc(b)} trades go to<select data-map="${esc(b)}"><option value="new" ${!existing ? "selected" : ""}>New broker account "${esc(b)} Stocks"</option>${brokerOpts(st.map[b])}</select></label>
          ${nOld ? `<label>${nOld} older entries in ${esc(p.acc[b].name)} are dated before ${esc(start)} (this broker's first statement). Move them to<select data-move="${esc(b)}"><option value="">Keep them here</option>${brokerOpts(st.move[b], st.map[b])}${p.newAccs.filter(a => a.name !== b + " Stocks").map(a => `<option value="${esc(a.id)}" ${st.move[b] === a.id ? "selected" : ""}>${esc(a.name)} (new)</option>`).join("")}</select></label>` : ""}`;
      }).join("")}
      <p class="hint">The cash of each broker account follows its statement: the opening cash comes from the statement, and where Ledger's cash differs at a year-end or at the end of a statement, a balance adjustment is added.</p>
    </div>
    <div class="card"><h3>What will be added</h3><div class="kv">
      ${p.newAccs.length ? `<span>New broker accounts</span><b>${p.newAccs.length}</b>` : ""}
      <span>New stocks</span><b>${p.newStocks.length}</b>
      <span>Trades</span><b>${fmtNum(fresh.length)}</b>
      ${p.trades.length - fresh.length ? `<span>Already imported before</span><b>${p.trades.length - fresh.length}</b>` : ""}
      ${p.moves.length ? `<span>Older entries moved to the other broker</span><b>${p.moves.length}</b>` : ""}
      <span>Cash balance adjustments</span><b>${p.adjusts.filter(a => !a.dup).length}</b>
    </div>
    <p class="small muted">Money moved in or out of the brokers (${p.deposits} transfers in, ${p.settlements} settlements with the bank) isn't added as entries: the bank side comes from your bank records, and the adjustments keep each broker's cash right.</p>
    ${p.newStocks.length ? `<details><summary class="muted small">New stocks</summary><p class="small">${esc(p.newStocks.map(s => s.symbol).join(", "))}</p></details>` : ""}</div>
    ${p.noSym.length ? `<div class="card"><h3 class="warnc">Trades without a stock name</h3>${p.noSym.map(r => `<div class="irow"><div><b>${esc(r.date)}</b> · ${esc(r.broker)} · ${esc(r.type)} ${esc(fmtNum(r.qty || 0))} shares at ${esc(fmtNum(r.price || 0, 3))}</div>
      <select data-sym="${r.line}"><option value="">Choose…</option>${syms.map(s => `<option ${st.sym[r.line] === s ? "selected" : ""}>${esc(s)}</option>`).join("")}<option value="-" ${st.sym[r.line] === "-" ? "selected" : ""}>Don't import</option></select></div>`).join("")}</div>` : ""}
    ${p.opens.length ? `<div class="card"><h3 class="warnc">Shares held from before</h3>
      <p class="small">These were sold without being bought in the file, so you held them before the statement starts (for example shares from an IPO, or bought earlier). They're added as a holding just before the first trade. Enter what they cost you in total, if you know it; left empty, they count at zero cost, so the whole sale shows as profit.</p>
      ${p.opens.map(o => `<label>${esc(rec(o.stockId)?.symbol || p.newStocks.find(s => s.id === o.stockId)?.symbol || "")} at ${esc(p.acc[o._broker].name)}: ${esc(fmtNum(o.qty))} shares before ${esc(o.date)} · total cost (AED)<input type="number" step="any" inputmode="decimal" data-open="${esc(o._k)}" value="${esc(st.open[o._k] ?? "")}" placeholder="unknown"></label>`).join("")}
      <p class="hint">These holdings don't take cash from the broker account: the money was paid before the statement.</p></div>` : ""}
    <div class="card"><h3>Cash check</h3>
      ${p.checks.length ? `<div class="hscroll"><table class="chk"><tr><th>Account</th><th>Date</th><th>Ledger</th><th>Statement</th><th>Adjustment</th></tr>
        ${p.checks.map(c => `<tr><td>${esc(c.acc.name)}</td><td>${esc(c.date)}</td><td>${esc(fmtNum(c.ledger, 2))}</td><td>${esc(fmtNum(c.stmt, 2))}</td><td class="${Math.abs(c.diff) < 0.01 ? "in" : "warnc"}">${Math.abs(c.diff) < 0.01 ? "✓" : esc(fmtNum(-c.diff, 2))}</td></tr>`).join("")}</table></div>`
        : `<p class="small muted">The file has no statement balances to compare.</p>`}</div>
    ${Object.keys(by).length ? `<details class="card"><summary><b>Trades per year</b></summary><div class="hscroll"><table class="chk"><tr><th>Broker / year</th><th>Buys</th><th>Sells</th></tr>
      ${Object.entries(by).sort().map(([k, c]) => `<tr><td>${esc(k)}</td><td>${c.buy}</td><td>${c.sell}</td></tr>`).join("")}</table></div></details>` : ""}
    <div class="row-btns"><button class="btn" id="imp">Import</button><button class="btn sec" id="cancel">Cancel</button></div>`;

  view.querySelectorAll("[data-map]").forEach(s => s.onchange = () => { st.map[s.dataset.map] = s.value; me.render(view); });
  view.querySelectorAll("[data-move]").forEach(s => s.onchange = () => { st.move[s.dataset.move] = s.value; me.render(view); });
  view.querySelectorAll("[data-sym]").forEach(s => s.onchange = () => { st.sym[s.dataset.sym] = s.value; me.render(view); });
  view.querySelectorAll("[data-open]").forEach(i => i.onchange = () => { st.open[i.dataset.open] = i.value; me.render(view); });
  $("#cancel").onclick = () => { st.step = "pick"; st.rows = null; me.render(view); };
  $("#imp").onclick = () => {
    if (p.noSym.some(r => !st.sym[r.line])) return toast("Choose a stock (or Don't import) for each trade without a name");
    // New accounts get real ids; everything that pointed to "new:<broker>" follows.
    const ids = {}; for (const a of p.newAccs) ids[a.id] = uid();
    const fixId = v => ids[v] || v;
    const strip = ({ dup, _broker, _sym, _open, _k, ...t }) => t;
    const accRecs = p.newAccs.map(a => ({ ...a, id: ids[a.id], opening: p.openings[a.id] ?? 0 }));
    for (const [id, o] of Object.entries(p.openings)) if (!ids[id]) { const a = rec(id); if (a) accRecs.push({ ...a, opening: o }); }
    const t0 = Date.now();
    const tradeRecs = [...p.opens, ...p.trades].filter(t => !t.dup).map((t, i) => {
      const r = strip({ ...t, accountId: fixId(t.accountId), createdAt: t0 + i }); // keeps same-day trades in file order
      return r;
    });
    const recs = [...accRecs, ...p.newStocks, ...tradeRecs,
      ...p.moves.map(m => ({ ...m, accountId: fixId(m.accountId), toAccountId: m.toAccountId ? fixId(m.toAccountId) : m.toAccountId })),
      ...p.adjusts.filter(a => !a.dup).map(a => strip({ ...a, accountId: fixId(a.accountId), imp: a.imp.replace(/^trclose\|new:[^|]*/, "trclose|" + fixId(a.accountId)) }))];
    $("#imp").disabled = true; $("#imp").textContent = "Importing…";
    putMany(recs);
    st.step = "pick"; st.rows = null;
    toast(`Imported ${fmtNum(tradeRecs.length)} trades`);
    location.hash = "#/stocks";
  };
}
