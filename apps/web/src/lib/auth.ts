// Client for the HypeIt auth API. Bearer-token sessions stored in localStorage
// (web and api are different origins, so a token beats a cross-site cookie).
// Phase 1: sign-in + plan readout only — no feature gating yet.

const API = import.meta.env.VITE_API_URL ?? "https://hypeit-api.fly.dev";
const KEY = "hype_token";

export interface Account {
  email: string;
  plan: "free" | "pro";
}

export const getToken = (): string | null => localStorage.getItem(KEY);
const setToken = (t: string) => localStorage.setItem(KEY, t);
const clearToken = () => localStorage.removeItem(KEY);

async function body(res: Response) {
  const b = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(b.error || `HTTP ${res.status}`);
  return b;
}

/** Request a magic sign-in link. In test mode the API returns devLink. */
export async function requestMagic(email: string): Promise<{ devLink?: string }> {
  return body(await fetch(`${API}/auth/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  }));
}

/** Exchange a magic token for a session; persists the session token. */
export async function verifyMagic(token: string): Promise<Account> {
  const d = await body(await fetch(`${API}/auth/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  }));
  setToken(d.token);
  return { email: d.email, plan: d.plan };
}

/** Resolve the stored session to an account, or null if signed out/expired. */
export async function fetchMe(): Promise<Account | null> {
  const t = getToken();
  if (!t) return null;
  const res = await fetch(`${API}/me`, { headers: { Authorization: `Bearer ${t}` } });
  if (!res.ok) {
    if (res.status === 401) clearToken();
    return null;
  }
  return res.json();
}

/** Create a Dodo checkout session for the signed-in user; returns the URL. */
export async function startCheckout(): Promise<string> {
  const d = await body(await fetch(`${API}/checkout`, {
    method: "POST",
    headers: { Authorization: `Bearer ${getToken()}` },
  }));
  return d.url;
}

/** Reconcile the signed-in user against Dodo by email and grant Pro if a paid
 * subscription exists. Self-heals missed webhooks / direct payment-link buys.
 * Returns the resulting plan, or null on failure. */
export async function syncBilling(): Promise<"free" | "pro" | null> {
  const t = getToken();
  if (!t) return null;
  try {
    const res = await fetch(`${API}/billing/sync`, {
      method: "POST",
      headers: { Authorization: `Bearer ${t}` },
    });
    if (!res.ok) return null;
    const d = await res.json();
    return d.plan ?? null;
  } catch {
    return null;
  }
}

export async function logout(): Promise<void> {
  const t = getToken();
  if (t) await fetch(`${API}/auth/logout`, { method: "POST", headers: { Authorization: `Bearer ${t}` } }).catch(() => {});
  clearToken();
}
