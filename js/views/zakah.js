// Zakah: calculate 2.5% of what you own whenever you choose, save it as that Hijri year's Zakah due,
// and compare with what you paid (expenses in the "Zakah" category) in the same Hijri year.
import { $, esc, fmtAED, today, dayLabel, round2, toast } from "../util.js";
import { all, rec, accounts, balances, rate, settings, put, remove, positions, categories, typeLabel } from "../data.js";
import { openSheet, closeSheet, confirmSheet } from "../ui.js";
import { openTxnForm } from "./txns.js";

const RATE = 0.025;
const hijriFmt = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", { year: "numeric" });
export const hijriYear = date => parseInt(hijriFmt.format(new Date(date + "T12:00:00")), 10);
const zakahCategory = () => categories("expense").find(c => c.name.trim().toLowerCase() === "zakah") || null;

// Zakah paid per Hijri year (AED).
function paidByYear() {
  const cat = zakahCategory(), out = {};
  if (!cat) return out;
  for (const t of all("txn")) if (t.type === "expense" && t.categoryId === cat.id) {
    const y = hijriYear(t.date); out[y] = (out[y] || 0) + (+t.aed || 0);
  }
  return out;
}
const records = () => all("zakah").sort((a, b) => b.hijri - a.hijri);

// Everything that could count: each account's value today in AED (brokers include their shares).
function wealthItems() {
  const bal = balances(), shares = {};
  for (const p of positions().list) shares[p.accountId] = (shares[p.accountId] || 0) + p.value;
  return accounts().map(a => {
    const v = ((bal[a.id] || 0) + (shares[a.id] || 0)) * rate(a.currency);
    return { id: a.id, name: a.name, type: a.type, aed: round2(v), on: !!a.zakah };
  }).filter(i => Math.abs(i.aed) >= 0.01);
}

export const zakahView = {
  title: "Zakah",
  render(view) {
    const year = hijriYear(today()), paid = paidByYear(), recs = records();
    const cur = recs.find(r => r.hijri === year);
    const due = cur ? +cur.due : 0, paidNow = paid[year] || 0;
    const years = [...new Set([...recs.map(r => r.hijri), ...Object.keys(paid).map(Number)])].sort((a, b) => b - a);
    view.innerHTML = `
      <div class="kpi big"><small>Zakah for ${year} AH</small>
        <b>${cur ? esc(fmtAED(due)) : "Not calculated yet"}</b>
        <small>${cur ? (cur.source === "excel" ? "from your old Excel" : `calculated ${esc(dayLabel(cur.date))} on ${esc(fmtAED(cur.total))}`) : "Press Calculate when you're ready, e.g. in Ramadan."}</small></div>
      <div class="kpis">
        <div class="kpi"><small>Paid in ${year} AH</small><b class="in">${esc(fmtAED(paidNow))}</b></div>
        <div class="kpi"><small>${paidNow > due && cur ? "Paid more than due" : "Still to pay"}</small><b class="${cur && due - paidNow > 0.5 ? "out" : ""}">${cur ? esc(fmtAED(Math.abs(due - paidNow))) : "—"}</b></div>
      </div>
      <div class="row-btns top0"><button class="btn" id="calc">${cur ? "Recalculate" : "Calculate Zakah"}</button><button class="btn sec" id="pay">+ Record payment</button></div>
      ${!zakahCategory() ? `<div class="note">There's no expense category called "Zakah", so payments can't be found. Add one under Settings › Categories.</div>` : ""}
      <div class="grouphead"><span>History</span></div>
      <div class="card list">${years.length ? years.map(y => {
        const r = recs.find(x => x.hijri === y), p = paid[y] || 0;
        return `<button class="accrow" data-year="${y}"><span><b>${y} AH</b><small>${r ? "due " + esc(fmtAED(+r.due)) : "not calculated"} · paid ${esc(fmtAED(p))}</small></span>
          <b class="${r && +r.due - p > 0.5 ? "out" : "in"}">${r ? (+r.due - p > 0.5 ? esc(fmtAED(+r.due - p)) + " left" : "paid") : esc(fmtAED(p))}</b></button>`;
      }).join("") : `<div class="empty small">No Zakah calculated or paid yet.</div>`}</div>
      <p class="muted small">Payments are expenses in the Zakah category, counted in the Hijri year they were paid.</p>`;
    $("#calc").onclick = () => openCalc(cur);
    $("#pay").onclick = () => { const c = zakahCategory(); if (!c) return toast('Add a "Zakah" expense category first'); openTxnForm(null, { type: "expense", categoryId: c.id, payee: "Zakah" }); };
    view.querySelectorAll("[data-year]").forEach(b => b.onclick = () => openYear(+b.dataset.year));
  }
};

function openCalc(existing) {
  const items = wealthItems(), st = settings();
  const groups = {};
  for (const i of items) (groups[typeLabel(i.type)] ||= []).push(i);
  openSheet(`
    <h2>Calculate Zakah</h2>
    <p class="muted small">Values today in AED. Ticked items are counted; the ticks start from each account's "Counts for Zakah" setting and you can change them for this calculation. Shares are at the prices last entered in Stocks.</p>
    <form id="zf">
      ${Object.entries(groups).map(([g, list]) => `<h3 style="margin:14px 0 4px">${esc(g)}</h3>${list.map(i => `
        <label class="check zrow"><input type="checkbox" data-z="${esc(i.id)}" ${i.on ? "checked" : ""}><span>${esc(i.name)}</span><b class="${i.aed < 0 ? "out" : ""}">${esc(fmtAED(i.aed))}</b></label>`).join("")}`).join("") || `<div class="empty small">No accounts with a balance.</div>`}
      <label>Other zakatable wealth not in Ledger (AED)<input id="zextra" type="number" inputmode="decimal" step="any" placeholder="0"></label>
      <label>Nisab (AED)<input id="znisab" type="number" inputmode="decimal" step="any" value="${esc(st.nisab ?? "")}" placeholder="e.g. value of 85 g of gold"></label>
      <div class="card zsum" id="zsum"></div>
      <label>Zakah due (AED)<input id="zdue" type="number" inputmode="decimal" step="0.01"></label>
      <p class="hint">2.5% of the total is filled in; change it if you calculate differently.</p>
      <div class="row-btns"><button class="btn" type="submit">Save for ${hijriYear(today())} AH</button><button class="btn sec" type="button" id="zx">Cancel</button></div>
    </form>`);
  let touched = false;
  const calc = () => {
    let total = +$("#zextra").value || 0;
    document.querySelectorAll("[data-z]").forEach(c => { if (c.checked) total += items.find(i => i.id === c.dataset.z).aed; });
    const nisab = +$("#znisab").value || 0, below = nisab && total < nisab;
    const due = below || total <= 0 ? 0 : round2(total * RATE);
    $("#zsum").innerHTML = `<div class="barlab"><span>Total counted</span><b>${esc(fmtAED(total))}</b></div>
      <div class="barlab"><span>2.5%</span><b>${esc(fmtAED(total * RATE, 2))}</b></div>
      ${below ? `<p class="small warnc">Below the nisab, so no Zakah is due.</p>` : !nisab ? `<p class="small muted">Enter the nisab to check the total is above it.</p>` : ""}`;
    if (!touched) $("#zdue").value = due;
    return total;
  };
  $("#zf").oninput = e => { if (e.target.id === "zdue") touched = true; calc(); };
  calc();
  $("#zx").onclick = closeSheet;
  $("#zf").onsubmit = async e => {
    e.preventDefault();
    const total = round2(calc()), due = round2($("#zdue").value || 0), year = hijriYear(today());
    const nisab = $("#znisab").value === "" ? null : +$("#znisab").value;
    if ((st.nisab ?? null) !== nisab) put({ ...st, nisab });
    const picked = [...document.querySelectorAll("[data-z]")].filter(c => c.checked).map(c => { const i = items.find(x => x.id === c.dataset.z); return { name: i.name, aed: i.aed }; });
    const extra = +$("#zextra").value || 0; if (extra) picked.push({ name: "Other wealth", aed: round2(extra) });
    if (existing && !(await confirmSheet(`Replace ${year} AH?`, `This replaces the Zakah saved on ${dayLabel(existing.date)} (${fmtAED(+existing.due)}).`, "Replace", false))) return;
    put({ ...(existing || {}), kind: "zakah", hijri: year, date: today(), total, due, nisab, items: picked });
    closeSheet(); toast(`Zakah for ${year} AH saved`);
  };
}

function openYear(y) {
  const r = records().find(x => x.hijri === y), cat = zakahCategory();
  const pays = cat ? all("txn").filter(t => t.type === "expense" && t.categoryId === cat.id && hijriYear(t.date) === y).sort((a, b) => a.date.localeCompare(b.date)) : [];
  const paid = pays.reduce((s, t) => s + (+t.aed || 0), 0);
  openSheet(`
    <h2>Zakah ${y} AH</h2>
    ${r && r.source === "excel" ? `<div class="kv"><span>From</span><b>your old Excel (Zakah History)</b><span class="kvt">Zakah due</span><b>${esc(fmtAED(+r.due))}</b></div>`
      : r ? `<div class="kv"><span>Calculated</span><b>${esc(dayLabel(r.date))}</b><span>Total counted</span><b>${esc(fmtAED(r.total))}</b>
      ${r.nisab ? `<span>Nisab</span><b>${esc(fmtAED(r.nisab))}</b>` : ""}<span class="kvt">Zakah due</span><b>${esc(fmtAED(+r.due))}</b></div>
      <details style="margin-top:10px"><summary class="muted">What was counted</summary><div class="kv" style="margin-top:8px">${(r.items || []).map(i => `<span>${esc(i.name)}</span><b>${esc(fmtAED(i.aed))}</b>`).join("")}</div></details>`
      : `<p class="muted">Not calculated for this year.</p>`}
    <h3 style="margin-top:16px">Payments · ${esc(fmtAED(paid))}</h3>
    ${pays.length ? `<div class="kv">${pays.map(t => `<span>${esc(dayLabel(t.date))}${t.payee && t.payee !== "Zakah" ? " · " + esc(t.payee) : ""}</span><b>${esc(fmtAED(+t.aed))}</b>`).join("")}</div>` : `<p class="muted small">No payments recorded.</p>`}
    <div class="row-btns">${r ? `<button class="btn danger-ghost" id="zdel">Delete calculation</button>` : ""}<button class="btn sec" id="zc">Close</button></div>`);
  $("#zc").onclick = closeSheet;
  if (r) $("#zdel").onclick = async () => { if (await confirmSheet(`Delete the ${y} AH calculation?`, "Payments stay as they are.")) { remove(r.id); toast("Deleted"); } };
}
