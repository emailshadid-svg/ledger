// Where the encrypted vault file lives: OneDrive › Apps › Ledger › vault.json
// (or a pretend store in this browser for demo mode).
const G = "https://graph.microsoft.com/v1.0/me/drive/special/approot";

export class AuthNeeded extends Error { constructor() { super("Microsoft sign-in needed"); this.name = "AuthNeeded"; } }

export class OneDriveRemote {
  constructor(getToken) { this.getToken = getToken; }
  async req(url, opt = {}) {
    const token = await this.getToken();
    let r;
    try { r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: "Bearer " + token } }); }
    catch { throw new Error("Couldn't reach OneDrive (" + (opt.method || "GET") + ")"); }
    if (r.status === 401) throw new AuthNeeded();
    return r;
  }
  // -> {exists:false} | {exists:true, eTag, text}
  async get() {
    const m = await this.req(G + ":/vault.json?select=id,eTag,size,@microsoft.graph.downloadUrl");
    if (m.status === 404) return { exists: false };
    if (!m.ok) throw new Error("OneDrive read failed (" + m.status + ")");
    const meta = await m.json();
    let c;
    try { c = await fetch(meta["@microsoft.graph.downloadUrl"], { cache: "no-store" }); }
    catch { throw new Error("Couldn't download from " + new URL(meta["@microsoft.graph.downloadUrl"]).hostname); }
    if (!c.ok) throw new Error("OneDrive download failed (" + c.status + ")");
    return { exists: true, eTag: meta.eTag, text: await c.text() };
  }
  // eTag null = create (fails if it already exists). -> {ok, eTag} | {conflict:true}
  async put(text, eTag) {
    const url = G + ":/vault.json:/content" + (eTag ? "" : "?@microsoft.graph.conflictBehavior=fail");
    const headers = { "Content-Type": "application/json" };
    if (eTag) headers["If-Match"] = eTag;
    const r = await this.req(url, { method: "PUT", headers, body: text });
    if (r.status === 412 || r.status === 409) return { conflict: true };
    if (!r.ok) throw new Error("OneDrive save failed (" + r.status + ")");
    return { ok: true, eTag: (await r.json()).eTag };
  }
  async backup(text, name) {
    const r = await this.req(G + ":/backups/" + name + ":/content", { method: "PUT", headers: { "Content-Type": "application/json" }, body: text });
    return r.ok;
  }
}

export class DemoRemote {
  key = "ledger-demo-remote";
  read() { return JSON.parse(localStorage.getItem(this.key) || "null"); }
  async get() { const v = this.read(); return v ? { exists: true, eTag: v.eTag, text: v.text } : { exists: false }; }
  async put(text, eTag) {
    const v = this.read();
    if ((v && v.eTag !== eTag) || (!v && eTag)) return { conflict: true };
    const nt = String(Date.now()) + Math.random();
    localStorage.setItem(this.key, JSON.stringify({ eTag: nt, text }));
    return { ok: true, eTag: nt };
  }
  async backup() { return true; }
}
