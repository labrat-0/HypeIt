// Thin client for the HypeIt API. POST a URL, poll the job, get brand + shots.

const API = import.meta.env.VITE_API_URL ?? "https://hypeit-api.fly.dev";

export interface BrandData {
  title: string;
  description: string | null;
  themeColor: string | null;
  favicons: { href: string; rel: string; size: number }[];
  ogImage: string | null;
  dominantColors: string[];
  headline?: string | null;
  quality?: { textLen: number; heroImageArea: number; weakRender: boolean };
  links?: { href: string; label: string }[];
}

export interface CaptureResult {
  host: string;
  ms: number;
  brand: BrandData;
  shots: { mobile: string; desktop: string }; // data URLs
}

async function json(res: Response) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

function friendlyCaptureError(message: string): string {
  if (/publicly reachable|blocked host|blocked redirect/i.test(message)) {
    return "That URL is not publicly reachable from the capture worker.";
  }
  if (/page did not load/i.test(message)) {
    return message;
  }
  if (/timed out/i.test(message)) {
    return "The page took too long to render from the capture worker.";
  }
  if (/target closed|page\.capturescreenshot|protocol error/i.test(message)) {
    return "The page closed while the capture worker was taking a screenshot. Try again, or remove that URL from the batch if it keeps happening.";
  }
  if (/fetch failed|networkerror|failed to fetch/i.test(message)) {
    return "Could not reach the HypeIt API. Check the API deployment and CORS settings.";
  }
  return message;
}

// Submit a URL and poll until the job settles. The scraper's "busy" (429) is
// surfaced by the API as a job error (the POST is fire-and-forget, always 202),
// so transient queue-saturation shows up here as job.error === "busy".
async function captureOnce(url: string, onTick?: (s: string) => void): Promise<CaptureResult> {
  const { id } = await json(
    await fetch(`${API}/captures`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    })
  );

  // Poll up to ~4.5 minutes. Multi-URL batches sit behind a serial scraper
  // queue (~45s/job), especially while a cold Fly machine starts Chromium.
  for (let i = 0; i < 140; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const job = await json(await fetch(`${API}/captures/${id}`));
    onTick?.(job.status);
    if (job.status === "done") return job.result as CaptureResult;
    if (job.status === "error") throw new Error(job.error || "capture failed");
  }
  throw new Error("capture timed out");
}

/** Submit a URL, poll until the capture is done, resolve the result. Retries
 * once on a transient "busy" — the serial scraper queue can briefly saturate
 * when a multi-URL batch lands at once. */
export async function capture(url: string, onTick?: (s: string) => void): Promise<CaptureResult> {
  try {
    return await captureOnce(url, onTick);
  } catch (err) {
    const msg = String((err as Error).message || err);
    if (/\bbusy\b/i.test(msg)) {
      await new Promise((r) => setTimeout(r, 3000));
      try {
        return await captureOnce(url, onTick);
      } catch (err2) {
        throw new Error(friendlyCaptureError(String((err2 as Error).message || err2)));
      }
    }
    throw new Error(friendlyCaptureError(msg));
  }
}

/** Proxy a scraped favicon through the API to get a same-origin (untainted)
 * data URL. Returns null on any failure — logo auto-fill is best-effort. */
export async function fetchFavicon(url: string): Promise<string | null> {
  try {
    const res = await fetch(`${API}/favicon?url=${encodeURIComponent(url)}`);
    if (!res.ok) return null;
    const { dataUrl } = await res.json();
    return typeof dataUrl === "string" ? dataUrl : null;
  } catch {
    return null;
  }
}

import { getToken } from "./auth";

export type ExportClaim = { plan: "free" | "pro"; remaining: number | null };
/** Reason an export was refused: "auth" = sign in required, "limit" = free cap hit. */
export class ExportDenied extends Error {
  constructor(public reason: "auth" | "limit", message: string) {
    super(message);
  }
}

/** Claim one export against the server gate. Resolves with the plan + remaining
 * daily exports, or throws ExportDenied (sign in / over limit). */
export async function claimExport(): Promise<ExportClaim> {
  const token = getToken();
  const res = await fetch(`${API}/exports`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: "{}",
  });
  if (res.status === 401) throw new ExportDenied("auth", "Sign in to export.");
  if (res.status === 402) throw new ExportDenied("limit", "Exporting is a Pro feature — upgrade to download.");
  const body = await json(res);
  return { plan: body.plan, remaining: body.remaining ?? null };
}
