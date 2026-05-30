import { useState } from "react";
import { requestMagic, logout, syncBilling, fetchMe, startCheckout, type Account } from "../lib/auth";

// Compact header auth control. Signed out: a "Sign in" button that expands an
// email field and requests a magic link. Signed in: email + plan chip + sign out.
export function AuthBar({ account, onChange }: { account: Account | null; onChange: (a: Account | null) => void }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");
  const [devLink, setDevLink] = useState<string | null>(null);

  async function send() {
    setError("");
    setState("sending");
    try {
      const { devLink } = await requestMagic(email);
      setDevLink(devLink ?? null);
      setState("sent");
    } catch (e) {
      setError(String((e as Error).message));
      setState("idle");
    }
  }

  const [restoring, setRestoring] = useState(false);
  const [upgrading, setUpgrading] = useState(false);

  async function upgrade() {
    setError("");
    setUpgrading(true);
    try {
      window.location.href = await startCheckout();
    } catch (e) {
      setError(String((e as Error).message || e));
      setUpgrading(false);
    }
  }

  async function restore() {
    setError("");
    setRestoring(true);
    try {
      const plan = await syncBilling();
      if (plan === "pro") onChange(await fetchMe());
      else setError("No active subscription found. If you just paid, give it a minute and try again.");
    } finally {
      setRestoring(false);
    }
  }

  if (account) {
    return (
      <div className="flex items-center gap-1 sm:gap-2 text-[11px] sm:text-xs flex-wrap justify-end">
        {account.plan === "free" && (
          <button onClick={upgrade} disabled={upgrading} className="rounded bg-amber-400/90 px-1.5 sm:px-2 py-0.5 font-bold uppercase tracking-wide text-amber-950 transition hover:bg-amber-300 text-[10px] sm:text-xs whitespace-nowrap disabled:opacity-50">
            {upgrading ? "..." : "Upgrade"}
          </button>
        )}
        {account.plan === "free" && (
          <button onClick={restore} disabled={restoring} className="rounded border border-zinc-700 px-1.5 sm:px-2 py-0.5 sm:py-1 text-zinc-400 transition hover:border-zinc-500 hover:text-zinc-100 text-[10px] sm:text-xs whitespace-nowrap disabled:opacity-50" title="Already paid? Restore your Pro access">
            {restoring ? "…" : "Restore"}
          </button>
        )}
        <span className={`rounded px-1 sm:px-1.5 py-0.5 font-bold uppercase tracking-wide text-[10px] sm:text-xs ${account.plan === "pro" ? "bg-amber-400/90 text-amber-950" : "bg-zinc-800 text-zinc-400"}`}>
          {account.plan}
        </span>
        <span className="hidden sm:inline max-w-[120px] truncate text-zinc-400" title={account.email}>{account.email}</span>
        <button onClick={() => { logout(); onChange(null); }} className="rounded border border-zinc-800 px-1.5 sm:px-2 py-0.5 sm:py-1 text-zinc-400 transition hover:border-zinc-600 hover:text-zinc-100 text-[10px] sm:text-xs whitespace-nowrap">
          Sign out
        </button>
        {error && <span className="basis-full text-right text-[10px] text-red-400">{error}</span>}
      </div>
    );
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="rounded-md border border-zinc-700 px-2 sm:px-2.5 py-0.5 sm:py-1 text-[10px] sm:text-xs font-semibold text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-900 whitespace-nowrap">
        Sign in
      </button>
    );
  }

  return (
    <div className="flex flex-col items-end gap-1">
      {state === "sent" ? (
        <div className="text-right text-xs text-zinc-300">
          <span>Check your email for a sign-in link.</span>
          {devLink && (
            <a href={devLink} className="ml-1 underline text-amber-300" title="test-mode link">open link</a>
          )}
        </div>
      ) : (
        <div className="flex items-center gap-1">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && email && send()}
            placeholder="you@email.com"
            className="w-44 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
          />
          <button onClick={send} disabled={!email || state === "sending"} className="rounded-md border border-zinc-700 px-2 py-1 text-xs font-semibold text-zinc-200 transition hover:border-zinc-500 disabled:opacity-50">
            {state === "sending" ? "…" : "Send link"}
          </button>
        </div>
      )}
      {error && <span className="text-[10px] text-red-400">{error}</span>}
    </div>
  );
}
