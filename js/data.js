// The dataset: a set of records, each with an id, a kind and an updatedAt time.
// Devices merge record by record (newest edit wins), and deletions are kept as markers
// so a delete on the phone also removes the entry on the laptop.
import { uid, round2 } from "./util.js";

export const S = {
  data: null, header: null, dk: null, deviceId: "", demo: false,
  listeners: new Set()
};

export const ACCOUNT_TYPES = [
  ["bank", "Bank"], ["cash", "Cash"], ["card", "Credit card"], ["deposit", "Deposit / bond"],
  ["broker", "Broker"], ["asset", "Gold & assets"], ["loan", "Owed to me"]
];
export const typeLabel = t => (ACCOUNT_TYPES.find(x => x[0] === t) || [, t])[1];

export function emptyData() {
  const data = { v: 1, records: {} };
  const now = Date.now();
  const add = rec => { data.records[rec.id] = { ...rec, updatedAt: now, dev: "seed" }; return rec.id; };
  add({ id: "settings", kind: "settings", base: "AED", rates: { USD: 3.68, JOD: 5.198, QAR: 1.1, CAD: 2.89, EUR: 4.0, GBP: 4.6, SAR: 0.98 } });
  let order = 0;
  for (const [main, subs] of DEFAULT_EXPENSE) {
    const pid = add({ id: uid(), kind: "category", type: "expense", name: main, parentId: null, order: order++ });
    subs.forEach((s, i) => add({ id: uid(), kind: "category", type: "expense", name: s, parentId: pid, order: i }));
  }
  const ipid = add({ id: uid(), kind: "category", type: "income", name: "Income", parentId: null, order: 0 });
  DEFAULT_INCOME.forEach((s, i) => add({ id: uid(), kind: "category", type: "income", name: s, parentId: ipid, order: i }));
  return data;
}

// Categories from the old spreadsheet's lists (personal ones are added during migration).
const DEFAULT_EXPENSE = [
  ["Utilities", ["Electric & Water", "Municipality Fee", "Gas", "Telephone", "Drinking water", "House Service Charge"]],
  ["Household necessities", ["Household/Repairs", "Furniture", "Maid", "Garden maintenance", "Personal Care (Husband + Wife)", "Hair/Nail Care", "Laundry/Dry Clean"]],
  ["Food", ["Groceries", "Restaurant Meals", "Inviting others"]],
  ["Transportation", ["Gas/Auto Expenses", "Insurance", "Parking, Washing, Fine", "Car Maintenance", "Registration", "Taxi"]],
  ["Medical", ["Health Insurance", "Doctors, Dentists,Prescriptions"]],
  ["Education", ["School Tuition-Non Payable", "School Tuition-Payable", "Education (Others)"]],
  ["Cloting", ["Clothing/Shoes"]],
  ["Other expenses", ["Rent", "Child Care", "Membership (Netflix, Amazon etc)", "Entertaiment", "Sport", "Government", "Travel", "Donation", "Gifts/Charity", "Zakah", "Bank Charges", "Expenses Reimbursable", "other"]]
];
const DEFAULT_INCOME = ["Salary", "Stock Profit", "Rent Investment", "Perdime", "Others (Bonus, Tickets)", "Reimbursed", "Loan Paid Back", "Buy/Sell Property", "Bank Profit"];

// ---- reading ----
export const rec = id => { const r = S.data.records[id]; return r && !r.deleted ? r : null; };
export const all = kind => Object.values(S.data.records).filter(r => r.kind === kind && !r.deleted);
export const settings = () => rec("settings");
export const rate = ccy => (!ccy || ccy === settings().base) ? 1 : (+settings().rates[ccy] || 0);
export const currencies = () => [settings().base, ...Object.keys(settings().rates)];

const TYPE_ORDER = ACCOUNT_TYPES.map(t => t[0]);
export const accounts = () => all("account").sort((a, b) =>
  TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || a.name.localeCompare(b.name));

export const categories = type => all("category").filter(c => !type || c.type === type);
export function categoryTree(type) {
  const cats = categories(type).filter(c => !c.hidden);
  const mains = cats.filter(c => !c.parentId).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name));
  return mains.map(m => ({ ...m, subs: cats.filter(c => c.parentId === m.id).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name)) }));
}
export function categoryName(id, { full = false } = {}) {
  const c = rec(id); if (!c) return "";
  const p = c.parentId && rec(c.parentId);
  return full && p ? p.name + " › " + c.name : c.name;
}
export const mainCategoryOf = id => { const c = rec(id); return c && c.parentId ? rec(c.parentId) : c; };

export const txns = () => all("txn").sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));

// Balance of every account in its own currency.
export function balances(upTo = "") { // upTo: only entries on or before this date
  const bal = {};
  for (const a of all("account")) bal[a.id] = +a.opening || 0;
  for (const t of all("txn")) {
    if (upTo && t.date > upTo) continue;
    const amt = +t.amount || 0;
    if (t.type === "expense") bal[t.accountId] = (bal[t.accountId] || 0) - amt;
    else if (t.type === "income") bal[t.accountId] = (bal[t.accountId] || 0) + amt;
    else if (t.type === "adjust") bal[t.accountId] = (bal[t.accountId] || 0) + amt; // signed
    else if (t.type === "transfer") {
      bal[t.accountId] = (bal[t.accountId] || 0) - amt;
      bal[t.toAccountId] = (bal[t.toAccountId] || 0) + (t.toAmount != null ? +t.toAmount : amt);
    }
  }
  for (const t of all("trade")) { if (upTo && t.date > upTo) continue; const c = cashAccountOf(t); bal[c] = (bal[c] || 0) + tradeCash(t); }
  for (const k in bal) bal[k] = round2(bal[k]);
  return bal;
}
export function netWorth() {
  const bal = balances(); let total = 0;
  for (const a of all("account")) total += (bal[a.id] || 0) * rate(a.currency);
  for (const p of positions().list) total += p.value * rate(p.currency);
  return total;
}

// ---- stocks ----
// A trade is a buy, sell, dividend or fee in one broker account, in that account's currency.
// Shares are recorded once per stock (symbol, name, latest price) and shared by both brokers.
export const TRADE_TYPES = [["buy", "Buy"], ["sell", "Sell"], ["dividend", "Dividend"], ["fee", "Fee"]];
export const stocks = () => all("stock").sort((a, b) => a.symbol.localeCompare(b.symbol));
export const brokers = () => accounts().filter(a => a.type === "broker");
// The account a trade's money comes from or goes to: the broker's own cash, or a bank account it pays from.
export const cashAccountOf = t => (t.cashAccountId && rec(t.cashAccountId)) ? t.cashAccountId : t.accountId;
export const trades = () => all("trade").sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
export function tradeCash(t) {
  if (t.preHeld) return 0; // shares held from before a broker statement: paid for earlier, outside Ledger
  const q = +t.qty || 0, p = +t.price || 0, f = +t.fee || 0;
  if (t.type === "buy") return -(q * p + f);
  if (t.type === "sell") return q * p - f;
  if (t.type === "dividend") return +t.amount || 0;
  if (t.type === "fee") return -(+t.amount || 0);
  return 0;
}

// Average cost for each broker and stock, fees included, working through trades oldest first.
// With a year, realized profit, dividends and fees count only that year's trades.
// Returns { list: one entry per broker + stock, bad: id of a sale of more shares than were held }.
export function positions({ year = "", list = all("trade") } = {}) {
  const map = {}; let bad = null;
  const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0));
  for (const t of sorted) {
    const k = t.accountId + "|" + (t.stockId || "");
    const p = map[k] ||= { accountId: t.accountId, stockId: t.stockId || "", qty: 0, cost: 0, realized: 0, dividends: 0, fees: 0, otherFees: 0 };
    const inYear = !year || t.date.slice(0, 4) === year;
    const q = +t.qty || 0, pr = +t.price || 0, f = +t.fee || 0;
    if (t.type === "buy") { p.qty += q; p.cost += q * pr + f; if (inYear) p.fees += f; }
    else if (t.type === "sell") {
      if (q > p.qty + 1e-9) bad ||= t.id;
      const costSold = p.qty > 0 ? p.cost / p.qty * Math.min(q, p.qty) : 0;
      if (inYear) { p.realized += q * pr - f - costSold; p.fees += f; }
      p.cost -= costSold; p.qty -= Math.min(q, p.qty);
      if (p.qty < 1e-9) { p.qty = 0; p.cost = 0; }
    }
    else if (t.type === "dividend") { if (inYear) p.dividends += +t.amount || 0; }
    else if (t.type === "fee") { if (inYear) { p.fees += +t.amount || 0; p.otherFees += +t.amount || 0; } }
  }
  const out = Object.values(map).map(p => {
    const s = rec(p.stockId), a = rec(p.accountId);
    const priced = !!s && s.price != null && s.price !== "";
    const value = priced ? p.qty * +s.price : p.qty > 0 ? p.cost : 0; // unpriced holdings count at cost
    const unrealized = priced && p.qty > 0 ? value - p.cost : 0;
    return { ...p, currency: a?.currency || "AED", avg: p.qty > 0 ? p.cost / p.qty : 0, price: priced ? +s.price : null,
      value, unrealized, total: p.realized + unrealized + p.dividends - p.otherFees };
  });
  return { list: out, bad };
}

// ---- writing ----
export function onChange(fn) { S.listeners.add(fn); return () => S.listeners.delete(fn); }
function changed() { for (const fn of S.listeners) fn(); }

export function put(r) {
  const out = { ...r, id: r.id || uid(), updatedAt: Math.max(Date.now(), (S.data.records[r.id]?.updatedAt || 0) + 1), dev: S.deviceId };
  if (!out.createdAt && out.kind !== "settings") out.createdAt = Date.now();
  S.data.records[out.id] = out; changed(); return out;
}
// Many records at once (e.g. an import): one refresh at the end instead of one per record.
export function putMany(list) {
  const now = Date.now(), out = [];
  for (const r of list) {
    const o = { ...r, id: r.id || uid(), updatedAt: Math.max(now, (S.data.records[r.id]?.updatedAt || 0) + 1), dev: S.deviceId };
    if (!o.createdAt && o.kind !== "settings") o.createdAt = now;
    S.data.records[o.id] = o; out.push(o);
  }
  changed(); return out;
}
export function remove(id) {
  const old = S.data.records[id]; if (!old) return;
  S.data.records[id] = { id, kind: old.kind, deleted: true, updatedAt: Math.max(Date.now(), (old.updatedAt || 0) + 1), dev: S.deviceId };
  changed();
}
export const isUsedAccount = id => all("txn").some(t => t.accountId === id || t.toAccountId === id) || all("trade").some(t => t.accountId === id || t.cashAccountId === id);
export const isUsedStock = id => all("trade").some(t => t.stockId === id);
export const isUsedCategory = id => all("txn").some(t => t.categoryId === id) || all("category").some(c => c.parentId === id);

// ---- merging two copies ----
const newer = (a, b) => (a.updatedAt || 0) > (b.updatedAt || 0) || ((a.updatedAt || 0) === (b.updatedAt || 0) && String(a.dev) > String(b.dev));
export function merge(local, remote) {
  const out = { v: 1, records: {} }; let localChanged = false, remoteChanged = false;
  const ids = new Set([...Object.keys(local.records), ...Object.keys(remote.records)]);
  for (const id of ids) {
    const l = local.records[id], r = remote.records[id];
    let win;
    if (!l) { win = r; localChanged = true; }
    else if (!r) { win = l; remoteChanged = true; }
    else if (newer(l, r)) { win = l; if (l.updatedAt !== r.updatedAt || l.dev !== r.dev) remoteChanged = true; }
    else { win = r; if (l.updatedAt !== r.updatedAt || l.dev !== r.dev) localChanged = true; }
    out.records[id] = win;
  }
  return { data: out, localChanged, remoteChanged };
}

// ---- budgets ----
// One monthly amount (in AED) per category; a main category's budget covers all of its sub-categories.
export const budgets = () => all("budget").filter(b => rec(b.categoryId));
export const budgetOf = catId => budgets().find(b => b.categoryId === catId) || null;
export function setBudget(catId, amount) {
  const old = budgetOf(catId);
  if (!(amount > 0)) { if (old) remove(old.id); return; }
  if (old && +old.amount === amount) return;
  put({ ...(old || {}), kind: "budget", categoryId: catId, amount });
}
// Spending in AED between two dates (inclusive), by category id; main categories include their sub-categories.
export function spending(from, to) {
  const out = {};
  for (const t of all("txn")) {
    if (t.type !== "expense" || t.date < from || t.date > to) continue;
    const c = rec(t.categoryId), v = +t.aed || 0;
    const id = c ? c.id : "none";
    out[id] = (out[id] || 0) + v;
    if (c && c.parentId) out[c.parentId] = (out[c.parentId] || 0) + v;
  }
  return out;
}

// ---- start fresh ----
// Deletes everything except settings and categories (deletions sync to every device).
export const FRESH_KINDS = ["account", "txn", "trade", "stock", "budget", "recurring", "zakah", "snapshot", "importProfile"];
export function startFresh() {
  let n = 0; const now = Date.now();
  for (const [id, r] of Object.entries(S.data.records)) {
    if (r.deleted || !FRESH_KINDS.includes(r.kind)) continue;
    S.data.records[id] = { id, kind: r.kind, deleted: true, updatedAt: Math.max(now, (r.updatedAt || 0) + 1), dev: S.deviceId };
    n++;
  }
  changed(); return n;
}
