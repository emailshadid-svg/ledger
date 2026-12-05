// Small shared helpers.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export const esc = s => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const uid = () => (crypto.randomUUID ? crypto.randomUUID()
  : [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join(""));

const pad = n => String(n).padStart(2, "0");
export const isoDate = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
export const today = () => isoDate(new Date());
export const monthKey = date => String(date).slice(0, 7);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthLabel = key => MONTHS[+key.slice(5, 7) - 1] + " " + key.slice(0, 4);
export const dayLabel = date => {
  const d = new Date(date + "T00:00:00");
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
};

export function fmtNum(n, decimals) {
  const v = Number(n) || 0;
  const d = decimals ?? (Math.abs(v % 1) > 0.0001 ? 2 : 0);
  return v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}
export const fmtMoney = (n, ccy = "AED", decimals) => (n < 0 ? "−" : "") + ccy + " " + fmtNum(Math.abs(n), decimals);
export const fmtAED = (n, decimals = 0) => fmtMoney(n, "AED", decimals);
export const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

export function toast(msg) {
  let t = $("#toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add("on");
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.remove("on"), 2600);
}

export function debounce(fn, ms) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
