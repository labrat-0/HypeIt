// Postgres (Neon) connection + schema migration. Optional: when DATABASE_URL is
// unset the whole auth/billing surface is disabled (endpoints 503) and the rest
// of the API runs exactly as before — so deploying this scaffold can't break prod.

import pg from "pg";

const url = process.env.DATABASE_URL;
export const dbEnabled = Boolean(url);

// Neon (and any non-local host) require TLS; local docker Postgres does not.
const isLocal = !!url && /@(localhost|127\.0\.0\.1)/.test(url);

export const pool = dbEnabled
  ? new pg.Pool({ connectionString: url, max: 5, ssl: isLocal ? false : { rejectUnauthorized: false } })
  : null;

export function query(text, params) {
  return pool.query(text, params);
}

// Idempotent schema. Run once on boot. magic_tokens/sessions store only SHA-256
// hashes of the raw tokens — the raw value is shown to the client exactly once.
export async function migrate() {
  if (!dbEnabled) return;
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email       text UNIQUE NOT NULL,
      created_at  timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS magic_tokens (
      token_hash  text PRIMARY KEY,
      email       text NOT NULL,
      expires_at  timestamptz NOT NULL,
      used        boolean NOT NULL DEFAULT false
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash  text PRIMARY KEY,
      user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at  timestamptz NOT NULL,
      created_at  timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS subscriptions (
      user_id              uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      status               text NOT NULL DEFAULT 'none',
      plan                 text,
      dodo_customer_id     text,
      dodo_subscription_id text,
      current_period_end   timestamptz,
      updated_at           timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS export_usage (
      user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day      date NOT NULL,
      count    integer NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, day)
    );
  `);
  // Enable RLS with no policies. Supabase auto-exposes the public schema over
  // PostgREST with a public anon key; without RLS those roles could read these
  // tables. RLS-on + no-policy denies all PostgREST access; our connection uses
  // the table-owner (postgres) role, which bypasses RLS, so the API is unaffected.
  for (const t of ["users", "magic_tokens", "sessions", "subscriptions", "export_usage"]) {
    await query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
  }
}
