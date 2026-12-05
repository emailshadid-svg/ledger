// Settings: sync, currencies, categories, security, this device.
import { $, esc, toast, round2 } from "../util.js";
import { S, settings, put, remove, categoryTree, categories, isUsedCategory, rec, startFresh, FRESH_KINDS } from "../data.js";
import { sync, syncNow, saveLocal, forgetDevice } from "../session.js";
import { rewrapPassword, rewrapRecovery, newRecoveryKey } from "../crypto.js";
import { openSheet, closeSheet, confirmSheet } from "../ui.js";
import { actions, VERSION } from "../actions.js";

const STATUS = { idle: "Not synced yet", syncing: "Syncing…", synced: "Synced", offline: "Offline. Changes are saved on this device and will sync later.", reconnect: "Microsoft sign-in has expired. Reconnect to resume syncing.", error: "Problem syncing" };

const statusHTML = () => `${esc(STATUS[sync.status] || sync.status)}${sync.error ? ` <span class="muted">(${esc(sync.error)})</span>` : ""}`;
// Keep the Sync card current while Settings is open.
sync.listeners.add(() => { const p = document.getElementById("syncStat"); if (p) p.innerHTML = statusHTML(); });

export const settingsView = {
  title: "Settings",
  render(view) {
    const st = settings();
    const last = sync.last ? new Date(sync.last).toLocaleString() : "never on this visit";
    view.innerHTML = `
      <div class="card"><h3>Sync</h3>
        <p id="syncStat">${statusHTML()}</p>
        <p class="muted small">Last synced: ${esc(last)}. ${S.demo ? "Demo mode: data stays in this browser only." : "Your encrypted file is in OneDrive › Apps › Ledger."}</p>
        <div class="row-btns"><button class="btn sec" id="syncNow">Sync now</button>${sync.status === "reconnect" ? `<button class="btn" id="reconn">Reconnect OneDrive</button>` : ""}</div>
      </div>
      <div class="card"><h3>Currencies & exchange rates</h3>
        <p class="muted small">1 unit = how many ${esc(st.base)}. Used to show totals in ${esc(st.base)}; entries keep the AED value from the day they were added.</p>
        <div id="rates">${Object.entries(st.rates).map(([c, r]) => `<div class="raterow"><b>${esc(c)}</b><input type="number" step="0.0001" inputmode="decimal" data-c="${esc(c)}" value="${r}"><button class="iconbtn" data-del="${esc(c)}" title="Remove ${esc(c)}">✕</button></div>`).join("")}</div>
        <div class="raterow"><input id="nc" placeholder="Code, e.g. EGP" maxlength="5"><input id="nr" type="number" step="0.0001" inputmode="decimal" placeholder="Rate"><button class="btn sec" id="addc">Add</button></div>
        <div class="row-btns"><button class="btn" id="saveRates">Save rates</button></div>
      </div>
      <div class="card"><h3>Categories</h3><p class="muted small">Add, rename, hide or remove expense and income categories.</p>
        <a class="btn sec" href="#/categories">Manage categories</a></div>
      <div class="card"><h3>Security</h3>
        <p class="muted small">The app locks itself after 5 minutes without use, and whenever it's closed.</p>
        <div class="row-btns"><button class="btn sec" id="chpw">Change password</button><button class="btn sec" id="newrk">New recovery key</button><button class="btn sec" id="lockNow">Lock now</button></div>
      </div>
      <div class="card"><h3>This device</h3>
        <p class="muted small">Removes the locked copy from this device only. Your data stays safe in OneDrive; sign in again to get it back.</p>
        <button class="btn danger-ghost" id="forget">Remove data from this device</button></div>
      <div class="card"><h3>Move in old data</h3><p class="muted small">One-time import of your old Excel workbook, read on this device only.</p>
        <a class="btn sec" href="#/xlimport">Import from my old Excel</a></div>
      <div class="card"><h3>Start fresh</h3>
        <p class="muted small">Deletes all accounts, entries, stocks, budgets, recurring payments, Zakah records and net worth snapshots, on all your devices. Keeps your password, recovery key, categories, exchange rates and nisab.</p>
        <button class="btn danger-ghost" id="fresh">Delete all my data and start fresh</button></div>
      <p class="muted small center">Ledger ${VERSION}${S.demo ? " · demo mode" : ""}</p>`;
    $("#syncNow").onclick = () => { syncNow(); toast("Syncing…"); };
    if ($("#reconn")) $("#reconn").onclick = () => actions.reconnect();
    $("#lockNow").onclick = () => actions.lock();
    $("#addc").onclick = () => {
      const c = $("#nc").value.trim().toUpperCase(), r = +$("#nr").value;
      if (!/^[A-Z]{3,5}$/.test(c) || !(r > 0)) return toast("Enter a code like EGP and a rate");
      put({ ...st, rates: { ...st.rates, [c]: r } }); toast("Added " + c);
    };
    $("#rates").onclick = e => {
      const c = e.target.closest("[data-del]")?.dataset.del; if (!c) return;
      const rates = { ...st.rates }; delete rates[c]; put({ ...st, rates }); toast("Removed " + c);
    };
    $("#saveRates").onclick = () => {
      const rates = { ...st.rates };
      view.querySelectorAll("#rates input[data-c]").forEach(i => { const v = +i.value; if (v > 0) rates[i.dataset.c] = round2(v * 10000) / 10000; });
      put({ ...st, rates }); toast("Rates saved");
    };
    $("#chpw").onclick = changePassword;
    $("#newrk").onclick = newRecovery;
    $("#fresh").onclick = () => {
      const n = Object.values(S.data.records).filter(r => !r.deleted && FRESH_KINDS.includes(r.kind)).length;
      const s = openSheet(`<h2>Delete all your data?</h2>
        <p>This deletes <b>${n}</b> records (accounts, entries, stocks, budgets and so on) on <b>all your devices</b>. It can't be undone from inside Ledger.</p>
        <p class="muted small">Your password, recovery key, categories, exchange rates and nisab are kept.</p>
        <label>Type DELETE to confirm<input id="frc" autocomplete="off" autocapitalize="characters"></label>
        <div class="row-btns"><button class="btn danger" id="frok" disabled>Delete everything</button><button class="btn sec" id="frx">Cancel</button></div>`);
      $("#frc").oninput = e => { $("#frok").disabled = e.target.value.trim().toUpperCase() !== "DELETE"; };
      $("#frx").onclick = closeSheet;
      $("#frok").onclick = () => { const k = startFresh(); closeSheet(); toast(`Deleted ${k} records. Ledger is empty and ready.`); location.hash = "#/accounts"; };
    };
    $("#forget").onclick = async () => {
      if (await confirmSheet("Remove data from this device?", "The copy on this device is deleted. Your OneDrive copy is not touched.", "Remove")) {
        await forgetDevice(); location.reload();
      }
    };
  }
};

function changePassword() {
  const s = openSheet(`<h2>Change password</h2><form id="pf">
    <label>Current password<input type="password" id="p0" required autocomplete="current-password" autofocus></label>
    <label>New password<input type="password" id="p1" required minlength="8" autocomplete="new-password"></label>
    <label>Repeat new password<input type="password" id="p2" required minlength="8" autocomplete="new-password"></label>
    <p class="hint">At least 8 characters. Your other devices will ask for the new password after they sync.</p>
    <div class="row-btns"><button class="btn" type="submit">Change</button><button class="btn sec" type="button" id="px">Cancel</button></div></form>`);
  $("#px").onclick = closeSheet;
  $("#pf").onsubmit = async e => {
    e.preventDefault();
    if ($("#p1").value !== $("#p2").value) return toast("New passwords don't match");
    try { S.header = await rewrapPassword(S.header, $("#p0").value, $("#p1").value); }
    catch { return toast("Current password is wrong"); }
    await saveLocal(); syncNow(); closeSheet(); toast("Password changed");
  };
}
function newRecovery() {
  openSheet(`<h2>New recovery key</h2><p class="muted">Your old recovery key will stop working.</p><form id="rf">
    <label>Password<input type="password" id="r0" required autocomplete="current-password" autofocus></label>
    <div class="row-btns"><button class="btn" type="submit">Create new key</button><button class="btn sec" type="button" id="rx">Cancel</button></div></form>`);
  $("#rx").onclick = closeSheet;
  $("#rf").onsubmit = async e => {
    e.preventDefault();
    const key = newRecoveryKey();
    try { S.header = await rewrapRecovery(S.header, $("#r0").value, key); }
    catch { return toast("Password is wrong"); }
    await saveLocal(); syncNow(); closeSheet();
    await actions.showRecoveryKey(key, { inSheet: true });
  };
}

// ---- categories ----
export const categoriesView = {
  title: "Categories",
  render(view) {
    const section = (type, label) => `<div class="grouphead"><span>${label}</span><button class="btn sec small" data-addmain="${type}">+ Main category</button></div>
      <div class="card list">${categoryTree(type).map(m => `
        <div class="catmain"><button class="catname" data-edit="${esc(m.id)}"><b>${esc(m.name)}</b></button><button class="btn sec small" data-addsub="${esc(m.id)}">+ Sub</button></div>
        ${m.subs.map(sub => `<button class="catsub" data-edit="${esc(sub.id)}">${esc(sub.name)}</button>`).join("")}`).join("")}
      </div>`;
    const hidden = categories().filter(c => c.hidden);
    view.innerHTML = `<a class="back" href="#/settings">‹ Settings</a>${section("expense", "Expense categories")}${section("income", "Income categories")}
      ${hidden.length ? `<details class="archived"><summary>Hidden categories (${hidden.length})</summary><div class="card list">${hidden.map(c => `<button class="catsub" data-edit="${esc(c.id)}">${esc(c.name)}</button>`).join("")}</div></details>` : ""}`;
    view.onclick = e => {
      const t = e.target.closest("[data-addmain],[data-addsub],[data-edit]"); if (!t) return;
      if (t.dataset.addmain) editCategory({ type: t.dataset.addmain, parentId: null });
      else if (t.dataset.addsub) { const p = rec(t.dataset.addsub); editCategory({ type: p.type, parentId: p.id }); }
      else editCategory(rec(t.dataset.edit));
    };
  }
};
function editCategory(c) {
  const editing = !!c.id;
  openSheet(`<h2>${editing ? "Edit category" : c.parentId ? "New sub-category" : "New main category"}</h2>
    ${c.parentId ? `<p class="muted">Under ${esc(rec(c.parentId)?.name || "")}</p>` : ""}
    <form id="cf"><label>Name<input id="cn" required value="${esc(c.name || "")}" autofocus></label>
    ${editing ? `<label class="check"><input type="checkbox" id="ch" ${c.hidden ? "checked" : ""}> Hidden (not offered for new entries)</label>` : ""}
    <div class="row-btns"><button class="btn" type="submit">Save</button>${editing ? `<button class="btn danger-ghost" type="button" id="cdel">Delete</button>` : ""}<button class="btn sec" type="button" id="cx">Cancel</button></div></form>`);
  $("#cx").onclick = closeSheet;
  $("#cf").onsubmit = e => {
    e.preventDefault();
    const name = $("#cn").value.trim(); if (!name) return;
    put({ ...c, kind: "category", name, hidden: editing ? $("#ch").checked : false }); closeSheet(); toast("Saved");
  };
  if (editing) $("#cdel").onclick = async () => {
    if (isUsedCategory(c.id)) { toast("It's in use, so hide it instead"); return; }
    if (await confirmSheet("Delete " + c.name + "?", "It will be removed on all your devices.")) { remove(c.id); toast("Deleted"); }
  };
}
