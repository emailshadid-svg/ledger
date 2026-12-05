// Stocks: central profit and loss for all brokers, one stock's detail, trade form and price updates.
import { $, esc, fmtNum, fmtMoney, fmtAED, today, dayLabel, round2, toast } from "../util.js";
import { rec, all, rate, put, remove, balances, stocks, brokers, trades, tradeCash, positions, isUsedStock, TRADE_TYPES } from "../data.js";
import { openSheet, closeSheet, confirmSheet } from "../ui.js";
import { payFromOptions } from "./accounts.js";

const fmtPrice = n => n == null ? "—" : fmtNum(n, Math.abs(n * 100 % 1) > 1e-6 ? 3 : 2);
const fmtQty = n => fmtNum(n, Math.abs(n % 1) > 1e-6 ? 2 : 0);
const pl = (n, d = 0) => `<b class="${n > 0.005 ? "in" : n < -0.005 ? "out" : ""}">${n > 0.005 ? "+" : ""}${esc(fmtAED(n, d))}</b>`;
const aed = p => rate(p.currency); // positions are in their broker's currency

// Sum positions into AED totals.
function sum(list) {
  const t = { realized: 0, unrealized: 0, dividends: 0, fees: 0, otherFees: 0, value: 0, cost: 0, total: 0 };
  for (const p of list) for (const k in t) t[k] += (p[k] || 0) * aed(p);
  return t;
}

const f = { broker: "", year: "" };
export const stocksView = {
  title: "Stocks",
  render(view) {
    const bks = brokers();
    if (!bks.length) {
      view.innerHTML = `<div class="note">Add your broker accounts first: go to <a href="#/accounts">Accounts</a>, press <b>+ Add account</b>, choose type <b>Broker</b> (for example "ADIB" and "Al Ansari Stocks") and enter the cash currently in each. Or <a href="#/tradeimport">import trades from a broker file</a>.</div>`;
      return;
    }
    if (f.broker && !rec(f.broker)) f.broker = "";
    const years = [...new Set(all("trade").map(t => t.date.slice(0, 4)))].sort().reverse();
    const pos = positions({ year: f.year }).list.filter(p => !f.broker || p.accountId === f.broker);
    const tot = sum(pos);
    const bal = balances();
    const cash = bks.filter(b => !f.broker || b.id === f.broker).reduce((s, b) => s + (bal[b.id] || 0) * rate(b.currency), 0);
    const curYear = today().slice(0, 4);
    const showUnreal = !f.year || f.year === curYear;

    // one line per stock, brokers added together
    const byStock = {};
    for (const p of pos) { if (!p.stockId) continue; (byStock[p.stockId] ||= []).push(p); }
    const rows = Object.entries(byStock).map(([id, ps]) => {
      const s = rec(id), t = sum(ps), qty = ps.reduce((n, p) => n + p.qty, 0);
      return { s, t, qty, avg: qty ? t.cost / qty : 0 };
    }).filter(r => r.s).sort((a, b) => (b.qty > 0) - (a.qty > 0) || b.t.value - a.t.value || Math.abs(b.t.total) - Math.abs(a.t.total));
    const held = rows.filter(r => r.qty > 0), closed = rows.filter(r => r.qty <= 0);
    const stale = held.filter(r => r.s.price == null || r.s.price === "").length;

    view.innerHTML = `
      <div class="filters f2">
        <select id="sb"><option value="">All brokers</option>${bks.map(b => `<option value="${esc(b.id)}" ${f.broker === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select>
        <select id="sy"><option value="">Since the start</option>${years.map(y => `<option ${f.year === y ? "selected" : ""}>${y}</option>`).join("")}</select>
      </div>
      <div class="row-btns top0"><button class="btn" id="addTrade">+ Trade</button><button class="btn sec" id="prices">Update prices</button><a class="btn sec" href="#/tradeimport">Import trades</a></div>
      <div class="kpi big"><small>Total profit / loss${f.year ? " in " + esc(f.year) : " since the start"}</small>${pl(f.year && !showUnreal ? tot.total - tot.unrealized : tot.total)}
        <small>${showUnreal ? "sales + shares still held + dividends" : "sales + dividends in " + esc(f.year)}${tot.otherFees ? " − other fees" : ""}, in AED</small></div>
      <div class="kpis">
        <div class="kpi"><small>From sales</small>${pl(tot.realized)}</div>
        <div class="kpi"><small>On shares held${showUnreal ? "" : " (now)"}</small>${pl(tot.unrealized)}</div>
        <div class="kpi"><small>Dividends</small>${pl(tot.dividends)}</div>
        <div class="kpi"><small>Fees paid</small><b>${esc(fmtAED(tot.fees))}</b></div>
      </div>
      <div class="kpis">
        <div class="kpi"><small>Shares worth now</small><b>${esc(fmtAED(tot.value))}</b></div>
        <div class="kpi"><small>Cash at broker${f.broker ? "" : "s"}</small><b>${esc(fmtAED(cash))}</b></div>
      </div>
      ${stale ? `<div class="note">${stale} stock${stale > 1 ? "s have" : " has"} no price yet, so ${stale > 1 ? "they are" : "it is"} valued at cost. Press <b>Update prices</b>.</div>` : ""}
      ${!f.broker && bks.length > 1 ? `<div class="grouphead"><span>By broker</span></div><div class="card list">${bks.map(b => {
        const t = sum(positions({ year: f.year }).list.filter(p => p.accountId === b.id));
        return `<button class="accrow" data-broker="${esc(b.id)}"><span><b>${esc(b.name)}</b><small>shares ${esc(fmtAED(t.value))} · cash ${esc(fmtMoney(bal[b.id] || 0, b.currency, 0))}</small></span>${pl(showUnreal ? t.total : t.total - t.unrealized)}</button>`;
      }).join("")}</div>` : ""}
      <div class="grouphead"><span>Shares held</span><span>${held.length}</span></div>
      <div class="card list">${held.length ? held.map(stockRow).join("") : `<div class="empty small">No shares held. Record a purchase with <b>+ Trade</b>.</div>`}</div>
      ${closed.length ? `<div class="grouphead"><span>Sold completely</span><span>${closed.length}</span></div><div class="card list">${closed.map(stockRow).join("")}</div>` : ""}`;

    function stockRow(r) {
      const sub = r.qty > 0
        ? `${fmtQty(r.qty)} shares · avg ${fmtPrice(r.avg)} · price ${fmtPrice(r.s.price == null || r.s.price === "" ? null : +r.s.price)}`
        : "no shares left";
      return `<button class="accrow" data-stock="${esc(r.s.id)}"><span><b>${esc(r.s.symbol)}</b><small>${esc(r.s.name ? r.s.name + " · " : "")}${esc(sub)}</small></span>${pl(showUnreal ? r.t.total : r.t.total - r.t.unrealized)}</button>`;
    }
    $("#sb").onchange = e => { f.broker = e.target.value; this.render(view); };
    $("#sy").onchange = e => { f.year = e.target.value; this.render(view); };
    $("#addTrade").onclick = () => openTradeForm(null, { accountId: f.broker });
    $("#prices").onclick = openPrices;
    view.querySelectorAll("[data-stock]").forEach(b => b.onclick = () => location.hash = "#/stock/" + b.dataset.stock);
    view.querySelectorAll("[data-broker]").forEach(b => b.onclick = () => { f.broker = b.dataset.broker; this.render(view); scrollTo(0, 0); });
  }
};

export const stockView = {
  title: "Stock",
  render(view, id) {
    const s = rec(id);
    if (!s) { view.innerHTML = `<div class="empty">This stock no longer exists. <a href="#/stocks">Back to stocks</a></div>`; return; }
    document.getElementById("title").textContent = s.symbol;
    const pos = positions().list.filter(p => p.stockId === id);
    const list = trades().filter(t => t.stockId === id);
    const priced = s.price != null && s.price !== "";
    const block = (label, p, ccy) => `<div class="card"><h3>${esc(label)}</h3><div class="kv">
      <span>Shares</span><b>${esc(fmtQty(p.qty))}</b>
      ${p.qty > 0 ? `<span>Average cost</span><b>${esc(fmtPrice(p.qty ? p.cost / p.qty : 0))}</b>
      <span>Cost of shares held</span><b>${esc(fmtMoney(p.cost, ccy, 0))}</b>
      <span>Worth now</span><b>${esc(fmtMoney(p.value, ccy, 0))}</b>
      <span>On shares held</span>${pl(p.unrealized * rate(ccy))}` : ""}
      <span>From sales</span>${pl(p.realized * rate(ccy))}
      <span>Dividends</span>${pl(p.dividends * rate(ccy))}
      <span>Fees paid</span><b>${esc(fmtMoney(p.fees, ccy, 0))}</b>
      <span class="kvt">Total profit / loss</span>${pl(p.total * rate(ccy))}</div></div>`;
    let blocks = pos.map(p => block(rec(p.accountId)?.name || "Broker", p, p.currency)).join("");
    if (pos.length > 1) {
      const t = sum(pos), qty = pos.reduce((n, p) => n + p.qty, 0);
      blocks = block("All brokers (AED)", { ...t, qty, fees: t.fees }, "AED") + blocks;
    }
    view.innerHTML = `
      <a class="back" href="#/stocks">‹ Stocks</a>
      <div class="kpi big"><small>${esc(s.name || s.symbol)}</small><b>${priced ? esc(fmtPrice(+s.price)) : "No price yet"}</b>
        <small>${priced && s.priceDate ? "price on " + esc(dayLabel(s.priceDate)) : "enter a price to value your shares"}</small></div>
      <div class="row-btns"><button class="btn" id="tHere">+ Trade</button><button class="btn sec" id="pHere">Update price</button><button class="btn sec" id="eHere">Edit stock</button></div>
      ${blocks || `<div class="empty">No trades for this stock yet.</div>`}
      <div class="grouphead"><span>Trades</span><span>${list.length}</span></div>
      <div class="card list" id="tl"></div>`;
    const tl = $("#tl"); tl.innerHTML = tradeListHTML(list, { showStock: false }); wireTradeList(tl);
    $("#tHere").onclick = () => openTradeForm(null, { stockId: id, accountId: pos.find(p => p.qty > 0)?.accountId });
    $("#pHere").onclick = () => openPrices(id);
    $("#eHere").onclick = () => openStockForm(s);
  }
};

// ---------- trade list (also used on a broker's account screen) ----------
export function tradeListHTML(list, { showStock = true, showBroker = true } = {}) {
  if (!list.length) return `<div class="empty small">No trades yet.</div>`;
  let html = "", day = "";
  for (const t of list) {
    if (t.date !== day) { day = t.date; html += `<div class="dayhead">${esc(dayLabel(day))}</div>`; }
    const s = rec(t.stockId), a = rec(t.accountId), ccy = a?.currency || "AED";
    const sym = s?.symbol || "";
    const title = t.type === "buy" ? `Buy ${fmtQty(+t.qty)} ${showStock ? sym : "shares"}`
      : t.type === "sell" ? `Sell ${fmtQty(+t.qty)} ${showStock ? sym : "shares"}`
      : t.type === "dividend" ? `Dividend${showStock && sym ? " · " + sym : ""}`
      : `Fee${showStock && sym ? " · " + sym : ""}`;
    const sub = [(t.type === "buy" || t.type === "sell") ? "at " + fmtPrice(+t.price) + (+t.fee ? " · fee " + fmtNum(+t.fee, 2) : "") : "",
      showBroker ? a?.name : "", t.note].filter(Boolean).join(" · ");
    const cashAmt = tradeCash(t);
    html += `<button class="txrow" data-trade="${esc(t.id)}"><span class="txmain"><b>${esc(title)}</b><small>${esc(sub)}</small></span>
      <span class="txamt ${cashAmt >= 0 ? "in" : "out"}">${cashAmt >= 0 ? "+" : "−"}${esc(fmtMoney(Math.abs(cashAmt), ccy))}</span></button>`;
  }
  return html;
}
export function wireTradeList(root) {
  root.onclick = e => { const b = e.target.closest("[data-trade]"); if (b) openTradeForm(rec(b.dataset.trade)); };
}

// ---------- add / edit a trade ----------
export function openTradeForm(t, preset = {}) {
  const editing = !!t;
  const bks = brokers().filter(b => !b.archived || b.id === t?.accountId);
  if (!bks.length) { toast("Add a broker account first (Accounts › + Add account › type Broker)"); return; }
  t = t || { type: "buy", date: today(), accountId: preset.accountId || bks[0].id, stockId: preset.stockId || "", qty: "", price: "", fee: "", amount: "" };
  if (!t.accountId) t.accountId = bks[0].id;
  let type = t.type;
  const stockOpts = sel => `<option value="">— choose —</option>${stocks().map(s => `<option value="${esc(s.id)}" ${sel === s.id ? "selected" : ""}>${esc(s.symbol)}${s.name ? " · " + esc(s.name) : ""}</option>`).join("")}<option value="new">＋ New stock…</option>`;
  openSheet(`
    <h2>${editing ? "Edit trade" : "New trade"}</h2>
    <div class="seg" id="tseg">${TRADE_TYPES.map(([k, l]) => `<button type="button" data-t="${k}">${l}</button>`).join("")}</div>
    <form id="tf" autocomplete="off">
      <div class="grid2">
        <label>Date<input id="td" type="date" required value="${esc(t.date)}"></label>
        <label>Broker<select id="ta">${bks.map(b => `<option value="${esc(b.id)}" ${t.accountId === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select></label>
      </div>
      <label id="tcLab">Paid from<select id="tc"></select></label>
      <label id="tsLab">Stock<select id="ts">${stockOpts(t.stockId)}</select></label>
      <div class="grid2" id="newStock" hidden>
        <label>Symbol<input id="nsy" placeholder="e.g. EMAAR" autocapitalize="characters"></label>
        <label>Company name<input id="nsn" placeholder="optional"></label>
      </div>
      <div id="qp">
        <div class="grid2">
          <label>Shares<input id="tq" type="number" inputmode="decimal" step="any" min="0" value="${esc(t.qty)}"></label>
          <label>Price per share<input id="tp" type="number" inputmode="decimal" step="any" min="0" value="${esc(t.price)}"></label>
        </div>
        <label>Fees (commission, VAT, etc.)<input id="tfee" type="number" inputmode="decimal" step="any" min="0" value="${esc(t.fee)}" placeholder="0"></label>
      </div>
      <label id="amtLab">Amount<input id="tam" type="number" inputmode="decimal" step="any" min="0" value="${esc(t.amount)}"></label>
      <p class="hint" id="thint"></p>
      <label>Note<input id="tn" value="${esc(t.note || "")}" placeholder="optional"></label>
      <div class="row-btns"><button class="btn" type="submit">Save</button>
        ${editing ? `<button class="btn danger-ghost" type="button" id="tdel">Delete</button>` : ""}
        <button class="btn sec" type="button" id="tx">Cancel</button></div>
    </form>`);

  const held = () => {
    const others = all("trade").filter(x => x.id !== t.id && x.date <= $("#td").value);
    return positions({ list: others }).list.find(p => p.accountId === $("#ta").value && p.stockId === $("#ts").value);
  };
  const ccy = () => rec($("#ta").value)?.currency || "AED";
  let cashSel = editing ? (t.cashAccountId || "") : (rec(t.accountId)?.payFrom || "");
  const fillCash = () => {
    const b = rec($("#ta").value), opts = payFromOptions(ccy(), b?.id);
    if (cashSel && !opts.some(o => o.id === cashSel)) cashSel = "";
    $("#tc").innerHTML = `<option value="">${esc(b?.name || "Broker")} cash</option>` + opts.map(o => `<option value="${esc(o.id)}" ${cashSel === o.id ? "selected" : ""}>${esc(o.name)}</option>`).join("");
  };
  const cashName = () => $("#tc").selectedOptions[0]?.text || "broker cash";
  fillCash();
  const update = () => {
    document.querySelectorAll("#tseg button").forEach(b => b.className = b.dataset.t === type ? "on " + ({ buy: "expense", sell: "income", dividend: "income", fee: "expense" })[type] : "");
    const trade = type === "buy" || type === "sell";
    $("#qp").hidden = !trade; $("#amtLab").hidden = trade;
    $("#tsLab").firstChild.textContent = type === "fee" ? "Stock (optional)" : "Stock";
    $("#newStock").hidden = $("#ts").value !== "new";
    $("#tcLab").firstChild.textContent = type === "buy" || type === "fee" ? "Paid from" : "Received into";
    $("#amtLab").firstChild.textContent = type === "dividend" ? `Dividend received (${ccy()})` : `Fee paid (${ccy()})`;
    let hint = "";
    if (trade) {
      const q = +$("#tq").value || 0, p = +$("#tp").value || 0, fe = +$("#tfee").value || 0;
      if (q && p) hint = type === "buy" ? `Total paid from ${cashName()}: ${fmtMoney(q * p + fe, ccy(), 2)}` : `Received into ${cashName()}: ${fmtMoney(q * p - fe, ccy(), 2)}`;
      const h = $("#ts").value && $("#ts").value !== "new" ? held() : null;
      if (type === "sell") {
        hint += (hint ? " · " : "") + (h && h.qty > 0 ? `You held ${fmtQty(h.qty)} here at avg ${fmtPrice(h.avg)}` : "No shares of this stock held at this broker on that date");
        if (h && h.qty > 0 && q && p) { const prof = q * p - fe - h.avg * Math.min(q, h.qty); hint += ` · profit ${prof >= 0 ? "+" : "−"}${fmtMoney(Math.abs(prof), ccy(), 2)}`; }
      }
    } else if (type === "dividend") hint = `Paid into ${cashName()}.`;
    else hint = "For fees not part of a trade, e.g. custody or account fees.";
    $("#thint").textContent = hint;
  };
  document.querySelectorAll("#tseg button").forEach(b => b.onclick = () => { type = b.dataset.t; update(); });
  $("#tc").onchange = () => { cashSel = $("#tc").value; update(); };
  ["#ta", "#ts", "#td"].forEach(s => $(s).onchange = () => { if (s === "#ta") { cashSel = rec($("#ta").value)?.payFrom || ""; fillCash(); } update(); if (s === "#ts" && $("#ts").value === "new") $("#nsy").focus(); });
  ["#tq", "#tp", "#tfee"].forEach(s => $(s).oninput = update);
  update();
  $("#tx").onclick = closeSheet;

  $("#tf").onsubmit = e => {
    e.preventDefault();
    let stockId = $("#ts").value, newStock = null;
    if (stockId === "new") {
      const sym = $("#nsy").value.trim().toUpperCase();
      if (!sym) return toast("Enter the stock symbol");
      const existing = stocks().find(s => s.symbol.toUpperCase() === sym);
      if (existing) stockId = existing.id;
      else { newStock = { kind: "stock", symbol: sym, name: $("#nsn").value.trim(), price: null, priceDate: null }; stockId = "pending-new-stock"; }
    }
    if (!stockId && type !== "fee") return toast("Choose the stock");
    const trade = type === "buy" || type === "sell";
    const r = { ...(editing ? t : {}), kind: "trade", type, date: $("#td").value, accountId: $("#ta").value, cashAccountId: $("#tc").value, stockId: stockId || "", note: $("#tn").value.trim() };
    if (trade) {
      r.qty = +$("#tq").value; r.price = +$("#tp").value; r.fee = round2($("#tfee").value || 0); delete r.amount;
      if (!(r.qty > 0)) return toast("Enter the number of shares");
      if (!(r.price > 0)) return toast("Enter the price per share");
    } else {
      r.amount = round2($("#tam").value); delete r.qty; delete r.price; delete r.fee;
      if (!(r.amount > 0)) return toast("Enter the amount");
    }
    // Make sure no sale ever sells more shares than were held at that broker.
    const list = all("trade").filter(x => x.id !== t.id).concat([{ ...r, id: t.id || "new", createdAt: t.createdAt || Date.now() }]);
    if (positions({ list }).bad) return toast("That would sell more shares than you held at this broker on that date");
    if (newStock) r.stockId = put(newStock).id;
    put(r); closeSheet(); toast(editing ? "Saved" : "Trade added");
  };
  if (editing) $("#tdel").onclick = async () => {
    const list = all("trade").filter(x => x.id !== t.id);
    if (positions({ list }).bad) return toast("Can't delete: a later sale depends on these shares. Delete or change that sale first.");
    if (await confirmSheet("Delete this trade?", "It will be removed on all your devices.")) { remove(t.id); toast("Deleted"); }
  };
}

// ---------- prices ----------
function openPrices(onlyId) {
  const held = new Set(positions().list.filter(p => p.qty > 0).map(p => p.stockId));
  const list = stocks().filter(s => typeof onlyId === "string" ? s.id === onlyId : held.has(s.id));
  if (!list.length) return toast("No shares held, so there's nothing to price");
  openSheet(`
    <h2>Update prices</h2>
    <p class="muted small">Enter today's share prices from your broker app. Your shares are valued at these prices.</p>
    <form id="pf">${list.map(s => `<label>${esc(s.symbol)}${s.name ? " · " + esc(s.name) : ""}${s.priceDate ? ` <span class="muted">(last ${esc(dayLabel(s.priceDate))})</span>` : ""}
      <input type="number" inputmode="decimal" step="any" min="0" data-price="${esc(s.id)}" value="${s.price ?? ""}" ${list.length === 1 ? "autofocus" : ""}></label>`).join("")}
      <div class="row-btns"><button class="btn" type="submit">Save prices</button><button class="btn sec" type="button" id="px">Cancel</button></div></form>`);
  $("#px").onclick = closeSheet;
  $("#pf").onsubmit = e => {
    e.preventDefault(); let n = 0;
    document.querySelectorAll("[data-price]").forEach(i => {
      const s = rec(i.dataset.price), v = i.value === "" ? null : +i.value;
      if (v !== (s.price ?? null)) { put({ ...s, price: v, priceDate: v == null ? null : today() }); n++; }
    });
    closeSheet(); toast(n ? `Updated ${n} price${n > 1 ? "s" : ""}` : "No changes");
  };
}

// ---------- edit a stock ----------
function openStockForm(s) {
  openSheet(`
    <h2>Edit stock</h2>
    <form id="sf" autocomplete="off">
      <label>Symbol<input id="ssy" required value="${esc(s.symbol)}" autocapitalize="characters"></label>
      <label>Company name<input id="ssn" value="${esc(s.name || "")}"></label>
      <div class="row-btns"><button class="btn" type="submit">Save</button><button class="btn danger-ghost" type="button" id="sdel">Delete</button><button class="btn sec" type="button" id="sx">Cancel</button></div>
    </form>`);
  $("#sx").onclick = closeSheet;
  $("#sf").onsubmit = e => {
    e.preventDefault();
    const sym = $("#ssy").value.trim().toUpperCase();
    if (stocks().some(x => x.id !== s.id && x.symbol.toUpperCase() === sym)) return toast("Another stock has that symbol");
    put({ ...s, symbol: sym, name: $("#ssn").value.trim() }); closeSheet(); toast("Saved");
  };
  $("#sdel").onclick = async () => {
    if (isUsedStock(s.id)) return toast("This stock has trades. Delete its trades first.");
    if (await confirmSheet("Delete " + s.symbol + "?", "It will be removed on all your devices.")) { remove(s.id); location.hash = "#/stocks"; toast("Deleted"); }
  };
}
