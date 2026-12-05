// Start-up: first-time setup, lock screen, auto-lock, and screen routes.
import * as idb from "./idb.js";
import * as auth from "./auth.js";
import { createVault, unlockWithPassword, unlockWithRecovery, rewrapPassword, newRecoveryKey, decryptJSON, headerOf } from "./crypto.js";
import { S, emptyData, onChange } from "./data.js";
import * as session from "./session.js";
import { $, esc, uid, toast, debounce } from "./util.js";
import { mountShell, render, openSheet, closeSheet } from "./ui.js";
import { actions, VERSION } from "./actions.js";
import { homeView, moreView, soon } from "./views/home.js";
import { txnsView, openTxnForm } from "./views/txns.js";
import { accountsView, accountView } from "./views/accounts.js";
import { settingsView, categoriesView } from "./views/settings.js";
import { stocksView, stockView } from "./views/stocks.js";
import { budgetsView } from "./views/budgets.js";
import { loansView } from "./views/loans.js";
import { zakahView } from "./views/zakah.js";
import { reportsView } from "./views/reports.js";
import { recurringView } from "./views/recurring.js";
import { networthView, ensureSnapshots } from "./views/networth.js";
import { importView } from "./views/import.js";
import { xlimportView } from "./views/xlimport.js";
import { tradeImportView } from "./views/tradeimport.js";

const AUTO_LOCK_MS = 5 * 60e3;
const routes = {
  home: homeView, txns: txnsView, accounts: accountsView, account: accountView, more: moreView,
  settings: settingsView, categories: categoriesView,
  stocks: stocksView, stock: stockView,
  budgets: budgetsView, recurring: recurringView, networth: networthView, import: importView, xlimport: xlimportView, tradeimport: tradeImportView, loans: loansView, reports: reportsView, zakah: zakahView
};

// ---------- full-screen panels (before the app is unlocked) ----------
function screen(html) {
  document.body.className = "";
  document.body.innerHTML = `<div class="gate"><div class="gate-card"><div class="logo">Ledger</div>${html}</div></div><div id="toast"></div>`;
  const f = document.querySelector(".gate [autofocus]"); if (f) setTimeout(() => f.focus(), 50);
}
function busy(btn, text) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = text; }
function unbusy(btn) { btn.disabled = false; btn.textContent = btn.dataset.label || btn.textContent; }

async function boot() {
  S.demo = new URLSearchParams(location.search).has("demo");
  idb.init(S.demo ? "ledger-demo" : "ledger");
  S.deviceId = (await idb.get("deviceId")) || (await (async () => { const id = uid(); await idb.set("deviceId", id); return id; })());
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(r => r.update()).catch(() => {});
    // A new version took over: reload now if locked, otherwise as soon as the app locks.
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController) return;
      if (!S.dk) location.reload(); else { updateReady = true; toast("A new version is ready. It loads next time Ledger locks."); }
    });
  }
  session.initRemote();

  const r = S.demo ? null : await auth.handleRedirect().catch(e => ({ error: e.message }));
  if (r?.tokens) session.takeTokens(r.tokens);
  const local = await idb.get("vault");

  if (!local) return welcome(r?.error && !r.silent ? r.error : "");

  // Renew the Microsoft sign-in quietly once a day, before unlocking (a redirect would otherwise lose the unlocked state).
  const rtExp = (await idb.get("rtExp")) || 0;
  const tried = +sessionStorage.getItem("ledger-silent") || 0;
  if (!S.demo && !r && navigator.onLine && rtExp < Date.now() + 30 * 60e3 && Date.now() - tried > 10 * 60e3) {
    sessionStorage.setItem("ledger-silent", Date.now());
    return auth.startSignIn({ silent: true });
  }
  lockScreen(local);
}

// ---------- first time on this device ----------
function welcome(error = "") {
  const connected = S.demo || !!session.tokens.access;
  screen(`
    <h1>${connected ? "Checking your OneDrive…" : "Welcome"}</h1>
    ${connected ? `<p class="muted">One moment.</p>` : `
      <p>Your ledger is kept in your own OneDrive, locked with a password only you know.</p>
      <p class="muted small">Sign in with the Microsoft account you use for OneDrive. Ledger can only see its own folder (OneDrive › Apps › Ledger).</p>
      ${error ? `<p class="err">${esc(error)}</p>` : ""}
      <button class="btn wide" id="connect">Connect OneDrive</button>`}`);
  if (!connected) { $("#connect").onclick = () => auth.startSignIn(); return; }
  checkRemote();
}

async function checkRemote() {
  try {
    const rem = await session.getRemote().get();
    if (rem.exists) return unlockScreen(JSON.parse(rem.text), { first: true });
    createPassword();
  } catch (e) {
    screen(`<h1>Couldn't reach OneDrive</h1><p class="err">${esc(e.message)}</p><button class="btn wide" id="retry">Try again</button>`);
    $("#retry").onclick = () => e.name === "AuthNeeded" ? auth.startSignIn() : checkRemote();
  }
}

function createPassword() {
  screen(`
    <h1>Choose your password</h1>
    <p class="muted">You'll type it each time you open Ledger, on every device. It never leaves your devices, so nobody else can open your data.</p>
    <form id="cp">
      <label>Password<input type="password" id="pw1" required minlength="8" autocomplete="new-password" autofocus></label>
      <label>Repeat password<input type="password" id="pw2" required minlength="8" autocomplete="new-password"></label>
      <p class="hint">At least 8 characters. A short sentence is easy to remember and hard to guess.</p>
      <button class="btn wide" type="submit">Continue</button>
    </form>`);
  $("#cp").onsubmit = async e => {
    e.preventDefault();
    if ($("#pw1").value !== $("#pw2").value) return toast("Passwords don't match");
    const btn = e.submitter; busy(btn, "Setting up…");
    const key = newRecoveryKey();
    const { header, dk } = await createVault($("#pw1").value, key);
    await showRecoveryKey(key);
    btn && unbusy(btn);
    screen(`<h1>Creating your ledger…</h1><p class="muted">Saving the locked file to OneDrive.</p>`);
    const data = emptyData();
    try {
      const { encryptJSON } = await import("./crypto.js");
      const put = await session.getRemote().put(JSON.stringify({ ...header, data: await encryptJSON(dk, data) }), null);
      if (put.conflict) { toast("A ledger already exists in OneDrive"); return checkRemote(); }
    } catch (err) {
      screen(`<h1>Couldn't save to OneDrive</h1><p class="err">${esc(err.message)}</p><button class="btn wide" id="retry">Start again</button>`);
      $("#retry").onclick = () => location.reload(); return;
    }
    await enterApp(dk, header, data);
    location.hash = "#/accounts";
  };
}

// Show the recovery key and wait until the user confirms they saved it.
function showRecoveryKey(key, { inSheet = false } = {}) {
  return new Promise(resolve => {
    const html = `
      <h2>Your recovery key</h2>
      <p>If you ever forget your password, this key is the <b>only</b> way to open your data. Write it down or print it, and keep it somewhere safe (not on this device).</p>
      <div class="rkey" id="rk">${esc(key)}</div>
      <div class="row-btns"><button class="btn sec" type="button" id="rkCopy">Copy</button><button class="btn sec" type="button" id="rkPrint">Print</button></div>
      <label class="check"><input type="checkbox" id="rkOk"> I have written down or printed my recovery key</label>
      <button class="btn wide" id="rkDone" disabled>Continue</button>`;
    if (inSheet) openSheet(html); else screen(html);
    $("#rkOk").onchange = e => { $("#rkDone").disabled = !e.target.checked; };
    $("#rkCopy").onclick = async () => { try { await navigator.clipboard.writeText(key); toast("Copied. Paste it somewhere safe, then clear your clipboard."); } catch { toast("Select the key and copy it"); } };
    $("#rkPrint").onclick = () => {
      const w = open("", "_blank", "width=600,height=400");
      if (!w) return toast("Allow pop-ups to print");
      w.document.write(`<title>Ledger recovery key</title><body style="font-family:sans-serif;padding:40px"><h2>Ledger recovery key</h2><p>Keep this safe. It unlocks your ledger if you forget your password.</p><p style="font:600 24px monospace;letter-spacing:2px">${esc(key)}</p><p>Created ${new Date().toLocaleDateString()}</p></body>`);
      w.document.close(); w.focus(); w.print();
    };
    $("#rkDone").onclick = () => { if (inSheet) closeSheet(); resolve(); };
  });
}
actions.showRecoveryKey = showRecoveryKey;

// ---------- unlocking ----------
function lockScreen(vault) { unlockScreen(vault, { first: false }); }

function unlockScreen(vault, { first }) {
  let mode = "pw";
  const draw = () => {
    screen(`
      <h1>${first ? "Unlock your ledger" : "Locked"}</h1>
      ${first ? `<p class="muted">Found your ledger in OneDrive. Enter your password to open it on this device.</p>` : ""}
      <form id="uf">
        ${mode === "pw"
          ? `<label>Password<input type="password" id="upw" required autocomplete="current-password" autofocus></label>`
          : `<label>Recovery key<input id="urk" required placeholder="XXXX-XXXX-XXXX-…" autocapitalize="characters" autocomplete="off" autofocus></label>
             <label>New password<input type="password" id="unp1" required minlength="8" autocomplete="new-password"></label>
             <label>Repeat new password<input type="password" id="unp2" required minlength="8" autocomplete="new-password"></label>`}
        <button class="btn wide" type="submit">${mode === "pw" ? "Unlock" : "Unlock and set new password"}</button>
      </form>
      <button class="linkbtn" id="swap">${mode === "pw" ? "Forgot password? Use recovery key" : "Use password instead"}</button>
      ${S.demo ? `<p class="muted small center">Demo mode — data stays in this browser.</p>` : ""}`);
    $("#swap").onclick = () => { mode = mode === "pw" ? "rk" : "pw"; draw(); };
    $("#uf").onsubmit = async e => {
      e.preventDefault();
      const btn = e.submitter; busy(btn, "Unlocking…");
      let header = headerOf(vault), dk;
      try {
        if (mode === "pw") dk = await unlockWithPassword(header, $("#upw").value);
        else {
          if ($("#unp1").value !== $("#unp2").value) { unbusy(btn); return toast("New passwords don't match"); }
          dk = await unlockWithRecovery(header, $("#urk").value);
          header = await rewrapPassword(header, $("#urk").value, $("#unp1").value, { useRecovery: true });
        }
      } catch { unbusy(btn); toast(mode === "pw" ? "Wrong password" : "Wrong recovery key"); return; }
      let data;
      try { data = await decryptJSON(dk, vault.data); }
      catch { unbusy(btn); toast("Couldn't open the data on this device"); return; }
      await enterApp(dk, header, data);
    };
  };
  draw();
}

let renderSoon = null, updateReady = false;
async function enterApp(dk, header, data) {
  await session.begin(dk, header, data);
  try { ensureSnapshots(); } catch (e) { console.warn("snapshot", e); }
  document.body.className = "app";
  mountShell({ routes, add: () => openTxnForm() });
  $("#lockBtn").onclick = lock;
  renderSoon ||= debounce(() => { if (S.data) render(); }, 60);
  unsubRender?.(); unsubRender = onChange(renderSoon);
  if (!location.hash) location.hash = "#/home";
  armAutoLock();
}
let unsubRender = null;

// ---------- locking ----------
let lastActive = Date.now(), lockTimer = null, hiddenAt = 0;
const bump = () => { lastActive = Date.now(); };
function armAutoLock() {
  lastActive = Date.now();
  ["pointerdown", "keydown", "wheel", "touchstart"].forEach(ev => addEventListener(ev, bump, { passive: true }));
  clearInterval(lockTimer);
  lockTimer = setInterval(() => { if (S.dk && Date.now() - lastActive > AUTO_LOCK_MS) lock(); }, 10000);
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (S.dk && hiddenAt && Date.now() - hiddenAt > AUTO_LOCK_MS) lock();
});

async function lock({ reload = true } = {}) {
  if (!S.dk) return;
  clearInterval(lockTimer);
  try { await session.saveLocal(); } catch {}
  session.end(); unsubRender?.(); closeSheet();
  if (updateReady && reload) return location.reload(); // load the new version while locked
  const vault = await idb.get("vault");
  lockScreen(vault);
}
actions.lock = () => lock();
actions.reconnect = async () => { await lock({ reload: false }); auth.startSignIn(); };

boot().catch(e => {
  console.error(e);
  screen(`<h1>Something went wrong</h1><p class="err">${esc(e.message)}</p><button class="btn wide" id="reload">Reload</button>`);
  $("#reload").onclick = () => location.reload();
});
console.info("Ledger", VERSION);
