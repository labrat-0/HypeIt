// Thin client for the HypeIt API. POST a URL, poll the job, get brand + shots.

const API = import.meta.env.VITE_API_URL ?? "https://hypeit-api.fly.dev";

export interface BrandData {
  title: string;
  description: string | null;
  themeColor: string | null;
  favicons: { href: string; rel: string; size: number }[];
  ogImage: string | null;
  dominantColors: string[];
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

/** Submit a URL, poll until the capture is done, resolve the result. */
export async function capture(url: string, onTick?: (s: string) => void): Promise<CaptureResult> {
  const { id } = await json(
    await fetch(`${API}/captures`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    })
  );

  // Poll up to ~100s (cold scraper wake + nav + settle).
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const job = await json(await fetch(`${API}/captures/${id}`));
    onTick?.(job.status);
    if (job.status === "done") return job.result as CaptureResult;
    if (job.status === "error") throw new Error(job.error || "capture failed");
  }
  throw new Error("capture timed out");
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

/** Phase 1 stub. Phase 2: server returns a signed token after a credit check. */
export async function recordExport(): Promise<void> {
  await fetch(`${API}/exports`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  }).catch(() => {});
}
