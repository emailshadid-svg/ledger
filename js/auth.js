// Microsoft sign-in (authorization code + PKCE), no outside libraries.
// The app asks only for its own OneDrive app folder (Files.ReadWrite.AppFolder).
const CLIENT_ID = "0b99b260-bb16-46be-a71e-5e6832e6f996"; // public app ID, not a secret
const AUTHORITY = "https://login.microsoftonline.com/consumers/oauth2/v2.0";
const SCOPES = "Files.ReadWrite.AppFolder offline_access";
const REDIRECT = location.origin + location.pathname;
export const RT_LIFETIME = 24 * 3600e3; // Microsoft limits browser-app refresh tokens to 24 hours

const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const randomString = n => b64url(crypto.getRandomValues(new Uint8Array(n)));

export async function startSignIn({ silent = false } = {}) {
  const verifier = randomString(64), state = randomString(16);
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  sessionStorage.setItem("ledger-pkce", JSON.stringify({ verifier, state, silent }));
  const p = new URLSearchParams({
    client_id: CLIENT_ID, response_type: "code", redirect_uri: REDIRECT, scope: SCOPES,
    response_mode: "query", code_challenge: challenge, code_challenge_method: "S256", state
  });
  if (silent) p.set("prompt", "none");
  location.assign(AUTHORITY + "/authorize?" + p);
}

function tokensFrom(j, rtExp) {
  return { access: j.access_token, accessExp: Date.now() + (j.expires_in - 120) * 1000, refresh: j.refresh_token, rtExp };
}

// Call once on load. Returns null (no sign-in result), {tokens}, or {error, silent}.
export async function handleRedirect() {
  const q = new URLSearchParams(location.search);
  if (!q.has("code") && !q.has("error")) return null;
  const saved = JSON.parse(sessionStorage.getItem("ledger-pkce") || "null");
  sessionStorage.removeItem("ledger-pkce");
  history.replaceState(null, "", REDIRECT + location.hash);
  if (q.get("error")) return { error: q.get("error_description") || q.get("error"), code: q.get("error"), silent: !!saved?.silent };
  if (!saved || saved.state !== q.get("state")) return { error: "The sign-in reply didn't match. Please try again.", silent: false };
  const r = await fetch(AUTHORITY + "/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, grant_type: "authorization_code", code: q.get("code"),
      redirect_uri: REDIRECT, code_verifier: saved.verifier, scope: SCOPES })
  });
  const j = await r.json();
  if (!j.access_token) return { error: j.error_description || j.error || "Sign-in failed", silent: !!saved.silent };
  return { tokens: tokensFrom(j, Date.now() + RT_LIFETIME) };
}

export async function refresh(refreshToken, rtExp) {
  const r = await fetch(AUTHORITY + "/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, grant_type: "refresh_token", refresh_token: refreshToken, scope: SCOPES })
  });
  const j = await r.json();
  if (!j.access_token) return null;
  return tokensFrom({ ...j, refresh_token: j.refresh_token || refreshToken }, rtExp);
}
