// Encryption for the vault. Everything uses the browser's built-in Web Crypto (no outside code).
//
// A random 256-bit data key encrypts the data (AES-GCM). That data key is stored twice, each copy
// encrypted ("wrapped") by a key derived from a secret:
//   - your password   (PBKDF2-SHA256, 600,000 rounds)
//   - your recovery key (PBKDF2-SHA256, 100,000 rounds; the key itself is 160 random bits)
// Neither secret is ever stored or sent anywhere.

const te = new TextEncoder(), td = new TextDecoder();
const PW_ITER = 600000, RK_ITER = 100000;

export const b64e = bytes => { let s = ""; const b = new Uint8Array(bytes); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
export const b64d = str => Uint8Array.from(atob(str), c => c.charCodeAt(0));
const rand = n => crypto.getRandomValues(new Uint8Array(n));

async function kek(secret, salt, iterations) {
  const base = await crypto.subtle.importKey("raw", te.encode(secret), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function seal(key, bytes) {
  const iv = rand(12);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes);
  return { iv: b64e(iv), ct: b64e(ct) };
}
async function open(key, box) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64d(box.iv) }, key, b64d(box.ct)));
}
const importDataKey = raw => crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);

// Recovery key: 20 random bytes as 32 base32 characters, in groups of 4.
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function newRecoveryKey() {
  const bytes = rand(20); let bits = "", out = "";
  for (const b of bytes) bits += b.toString(2).padStart(8, "0");
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out.match(/.{4}/g).join("-");
}
export const normalizeRecovery = s => String(s).toUpperCase().replace(/[^A-Z2-7]/g, "");

async function wrapAll(raw, password, recovery) {
  const salt = rand(16), rsalt = rand(16);
  return {
    format: "ledger-vault", v: 1,
    iter: PW_ITER, salt: b64e(salt), wrapP: await seal(await kek(password, salt, PW_ITER), raw),
    riter: RK_ITER, rsalt: b64e(rsalt), wrapR: await seal(await kek(normalizeRecovery(recovery), rsalt, RK_ITER), raw),
    updatedAt: Date.now()
  };
}

// New vault: returns the header (safe to store) and the data key (memory only).
export async function createVault(password, recovery) {
  const raw = rand(32);
  return { header: await wrapAll(raw, password, recovery), dk: await importDataKey(raw) };
}

async function rawFromPassword(header, password) {
  return open(await kek(password, b64d(header.salt), header.iter), header.wrapP);
}
async function rawFromRecovery(header, recovery) {
  return open(await kek(normalizeRecovery(recovery), b64d(header.rsalt), header.riter), header.wrapR);
}

// Both throw if the secret is wrong.
export async function unlockWithPassword(header, password) { return importDataKey(await rawFromPassword(header, password)); }
export async function unlockWithRecovery(header, recovery) { return importDataKey(await rawFromRecovery(header, recovery)); }

// New password: the data key stays the same, so data on other devices still opens.
// Works with either the current password or the recovery key as proof.
export async function rewrapPassword(header, proof, newPassword, { useRecovery = false } = {}) {
  const raw = useRecovery ? await rawFromRecovery(header, proof) : await rawFromPassword(header, proof);
  const salt = rand(16);
  return { ...header, salt: b64e(salt), iter: PW_ITER, wrapP: await seal(await kek(newPassword, salt, PW_ITER), raw), updatedAt: Date.now() };
}
export async function rewrapRecovery(header, password, newRecovery) {
  const raw = await rawFromPassword(header, password);
  const rsalt = rand(16);
  return { ...header, rsalt: b64e(rsalt), riter: RK_ITER, wrapR: await seal(await kek(normalizeRecovery(newRecovery), rsalt, RK_ITER), raw), updatedAt: Date.now() };
}

// Data: JSON → gzip → AES-GCM.
async function gzip(bytes) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()); }
async function gunzip(bytes) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()); }

export async function encryptJSON(dk, obj) { return { z: "gzip", ...(await seal(dk, await gzip(te.encode(JSON.stringify(obj))))) }; }
export async function decryptJSON(dk, box) {
  let bytes = await open(dk, box);
  if (box.z === "gzip") bytes = await gunzip(bytes);
  return JSON.parse(td.decode(bytes));
}
export const headerOf = vault => { const { data, ...h } = vault; return h; };
