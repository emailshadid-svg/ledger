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
  ["broker", "Broker"], ["asset", "Gold & assets"], ["loan", "Money lent"]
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
export function balances() {
  const bal = {};
  for (const a of all("account")) bal[a.id] = +a.opening || 0;
  for (const t of all("txn")) {
    const amt = +t.amount || 0;
    if (t.type === "expense") bal[t.accountId] = (bal[t.accountId] || 0) - amt;
    else if (t.type === "income") bal[t.accountId] = (bal[t.accountId] || 0) + amt;
    else if (t.type === "transfer") {
      bal[t.accountId] = (bal[t.accountId] || 0) - amt;
      bal[t.toAccountId] = (bal[t.toAccountId] || 0) + (t.toAmount != null ? +t.toAmount : amt);
    }
  }
  for (const k in bal) bal[k] = round2(bal[k]);
  return bal;
}
export function netWorth() {
  const bal = balances(); let total = 0;
  for (const a of all("account")) total += (bal[a.id] || 0) * rate(a.currency);
  return total;
}

// ---- writing ----
export function onChange(fn) { S.listeners.add(fn); return () => S.listeners.delete(fn); }
function changed() { for (const fn of S.listeners) fn(); }

export function put(r) {
  const out = { ...r, id: r.id || uid(), updatedAt: Math.max(Date.now(), (S.data.records[r.id]?.updatedAt || 0) + 1), dev: S.deviceId };
  if (!out.createdAt && out.kind !== "settings") out.createdAt = Date.now();
  S.data.records[out.id] = out; changed(); return out;
}
export function remove(id) {
  const old = S.data.records[id]; if (!old) return;
  S.data.records[id] = { id, kind: old.kind, deleted: true, updatedAt: Math.max(Date.now(), (old.updatedAt || 0) + 1), dev: S.deviceId };
  changed();
}
export const isUsedAccount = id => all("txn").some(t => t.accountId === id || t.toAccountId === id);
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
