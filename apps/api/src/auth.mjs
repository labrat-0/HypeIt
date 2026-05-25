// Magic-link auth + sessions, token-based (Bearer). Web and API live on different
// domains, so a Bearer token in the Authorization header is used instead of a
// cross-site cookie (which Safari/ITP block). Raw tokens are random and only their
// SHA-256 hash is stored; the raw value is returned to the client exactly once.

import { randomBytes, createHash } from "node:crypto";
import { query } from "./db.mjs";

const sha = (s) => createHash("sha256").update(s).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");

export async function upsertUser(email) {
  const e = email.trim().toLowerCase();
  await query(`INSERT INTO users (email) VALUES ($1) ON CONFLICT (email) DO NOTHING`, [e]);
  const { rows } = await query(`SELECT id, email FROM users WHERE email = $1`, [e]);
  return rows[0];
}

// Issue a 15-minute magic token for an email; returns the raw token (emailed).
export async function createMagicToken(email) {
  const token = newToken();
  await query(
    `INSERT INTO magic_tokens (token_hash, email, expires_at) VALUES ($1, $2, now() + interval '15 minutes')`,
    [sha(token), email.trim().toLowerCase()]
  );
  return token;
}

// Validate + single-use consume a magic token. Returns the email or null.
export async function consumeMagicToken(token) {
  const { rows } = await query(
    `UPDATE magic_tokens SET used = true
       WHERE token_hash = $1 AND used = false AND expires_at > now()
       RETURNING email`,
    [sha(token)]
  );
  return rows[0]?.email ?? null;
}

// Create a 30-day session for a user; returns the raw session token.
export async function createSession(userId) {
  const token = newToken();
  await query(
    `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '30 days')`,
    [sha(token), userId]
  );
  return token;
}

export async function destroySession(token) {
  await query(`DELETE FROM sessions WHERE token_hash = $1`, [sha(token)]);
}

// Resolve the Bearer token to a user + current plan, or null. plan is "pro" when
// an active, non-expired subscription exists, else "free".
export async function sessionUser(req) {
  const h = req.headers.authorization || "";
  if (!h.startsWith("Bearer ")) return null;
  const token = h.slice(7).trim();
  if (!token) return null;
  const { rows } = await query(
    `SELECT u.id, u.email,
            s.status AS sub_status, s.current_period_end
       FROM sessions sess
       JOIN users u ON u.id = sess.user_id
       LEFT JOIN subscriptions s ON s.user_id = u.id
      WHERE sess.token_hash = $1 AND sess.expires_at > now()`,
    [sha(token)]
  );
  const r = rows[0];
  if (!r) return null;
  const active = r.sub_status === "active" && (!r.current_period_end || new Date(r.current_period_end) > new Date());
  return { id: r.id, email: r.email, plan: active ? "pro" : "free" };
}

// Email delivery. Uses Resend when RESEND_API_KEY is set; otherwise logs the link
// to the server console (test/dev). FROM_EMAIL must be on a verified domain.
export async function sendMagicLink(email, link) {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.log(JSON.stringify({ scope: "auth", event: "magic-link-dev", email, link }));
    return;
  }
  const from = process.env.FROM_EMAIL || "HypeIt <login@hypeit.app>";
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: email,
      subject: "Your HypeIt sign-in link",
      html: `<p>Click to sign in to HypeIt:</p><p><a href="${link}">${link}</a></p><p>Link expires in 15 minutes.</p>`,
    }),
  });
  if (!res.ok) throw new Error(`email send failed: ${res.status}`);
}
