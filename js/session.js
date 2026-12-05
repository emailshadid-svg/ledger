// Unlocking, saving on this device, Microsoft tokens, and syncing with OneDrive.
import * as idb from "./idb.js";
import * as auth from "./auth.js";
import { encryptJSON, decryptJSON, headerOf } from "./crypto.js";
import { OneDriveRemote, DemoRemote, AuthNeeded } from "./remote.js";
import { S, merge, onChange } from "./data.js";
import { today, debounce } from "./util.js";

export const tokens = { access: null, accessExp: 0, refresh: null, rtExp: 0 };
export const sync = { status: "idle", last: 0, error: "", listeners: new Set() };
let remote = null;

export function initRemote() { remote = S.demo ? new DemoRemote() : new OneDriveRemote(getAccessToken); return remote; }
export const getRemote = () => remote;

function setStatus(status, error = "") {
  sync.status = status; sync.error = error;
  if (status === "synced") sync.last = Date.now();
  for (const fn of sync.listeners) fn();
}

// ---- tokens ----
export function takeTokens(t) { Object.assign(tokens, t); }
export async function saveTokens() {
  if (!S.dk || !tokens.refresh) return;
  await idb.set("tokens", await encryptJSON(S.dk, { refresh: tokens.refresh, rtExp: tokens.rtExp }));
  await idb.set("rtExp", tokens.rtExp);
}
export async function getAccessToken() {
  if (S.demo) return "demo";
  if (tokens.access && tokens.accessExp > Date.now()) return tokens.access;
  if (!tokens.refresh && S.dk) {
    const box = await idb.get("tokens");
    if (box) { const t = await decryptJSON(S.dk, box); tokens.refresh = t.refresh; tokens.rtExp = t.rtExp; }
  }
  if (!tokens.refresh || tokens.rtExp < Date.now()) throw new AuthNeeded();
  let nt;
  try { nt = await auth.refresh(tokens.refresh, tokens.rtExp); }
  catch (e) { throw new Error("Couldn't reach Microsoft sign-in (" + (e.message || e) + ")"); }
  if (!nt) { tokens.refresh = null; throw new AuthNeeded(); }
  Object.assign(tokens, nt); await saveTokens();
  return tokens.access;
}

// ---- this device ----
export async function saveLocal() {
  if (!S.dk) return;
  const data = S.data, header = S.header;
  await idb.set("vault", { ...header, data: await encryptJSON(S.dk, data) });
}
const saveLocalSoon = debounce(() => saveLocal().catch(e => console.warn("local save", e)), 300);

// Start a session with an unlocked key and data.
export async function begin(dk, header, data) {
  S.dk = dk; S.header = header; S.data = data;
  await saveLocal(); await saveTokens();
  startTimers();
}
export function end() {
  S.dk = null; S.data = null; S.header = null;
  tokens.access = null; tokens.refresh = null; tokens.accessExp = 0;
  stopTimers();
}

let unsub = null, interval = null;
function startTimers() {
  unsub = onChange(() => { saveLocalSoon(); scheduleSync(2500); });
  interval = setInterval(() => syncNow(), 60000);
  addEventListener("online", onOnline);
  scheduleSync(300);
}
function stopTimers() { unsub?.(); unsub = null; clearInterval(interval); removeEventListener("online", onOnline); clearTimeout(timer); }
const onOnline = () => scheduleSync(500);

// ---- sync ----
let timer = null, running = false, again = false;
export function scheduleSync(ms = 2000) { clearTimeout(timer); timer = setTimeout(syncNow, ms); }

export async function syncNow() {
  if (!S.dk || !remote) return;
  if (running) { again = true; return; }
  running = true;
  try {
    if (!navigator.onLine) { setStatus("offline"); return; }
    setStatus("syncing");
    for (let attempt = 0; attempt < 4; attempt++) {
      const rem = await remote.get();
      if (!S.dk) return; // locked meanwhile
      let needUpload = !rem.exists;
      if (rem.exists) {
        const rv = JSON.parse(rem.text);
        const rheader = headerOf(rv);
        const rdata = await decryptJSON(S.dk, rv.data);
        if (!S.dk) return;
        const m = merge(S.data, rdata);           // no awaits between reading and replacing S.data
        S.data = m.data;
        if ((rheader.updatedAt || 0) > (S.header.updatedAt || 0)) S.header = rheader; // password changed on another device
        needUpload = m.remoteChanged || (S.header.updatedAt || 0) > (rheader.updatedAt || 0);
        if (m.localChanged) for (const fn of sync.listeners) fn("data");
      }
      if (needUpload) {
        if (rem.exists) await backupOnce(rem.text);
        const text = JSON.stringify({ ...S.header, data: await encryptJSON(S.dk, S.data) });
        const r = await remote.put(text, rem.exists ? rem.eTag : null);
        if (r.conflict) continue; // someone else saved first: fetch again and merge
      }
      await saveLocal();
      setStatus("synced");
      return;
    }
    setStatus("error", "Couldn't finish syncing. Will try again.");
  } catch (e) {
    if (e instanceof AuthNeeded) setStatus("reconnect");
    else if (!navigator.onLine) setStatus("offline");
    else { console.warn(e); setStatus("error", e.message || String(e)); }
  } finally {
    running = false;
    if (again) { again = false; scheduleSync(500); }
  }
}
async function backupOnce(text) {
  const day = today();
  if ((await idb.get("lastBackup")) === day) return;
  if (await remote.backup(text, "vault-" + day + ".json")) await idb.set("lastBackup", day);
}

// Remove this device's copy (the OneDrive copy stays).
export async function forgetDevice() { end(); await idb.wipe(); }
