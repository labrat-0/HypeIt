// Marketing landing at "/". Terminal/dev-tool brutalism in monochrome zinc —
// matches the studio. The hero visual is a CSS replica of what the tool makes.

const STUDIO = "/studio";

export default function Landing() {
  const d = (ms: number) => ({ animationDelay: `${ms}ms` });

  return (
    <div className="grain min-h-screen overflow-x-hidden">
      {/* Atmosphere */}
      <div className="grid-bg pointer-events-none fixed inset-0 opacity-60" />
      <div className="pointer-events-none fixed left-1/2 top-[-10%] h-[60vh] w-[60vw] -translate-x-1/2 rounded-full bg-zinc-700/20 blur-[140px]" />

      <div className="relative mx-auto max-w-6xl px-5">
        {/* Nav */}
        <nav className="flex items-center justify-between py-6">
          <span className="font-display text-xl font-extrabold tracking-tight">
            Hype<span className="rounded bg-zinc-100 px-1 text-zinc-950">It</span>
          </span>
          <a
            href={STUDIO}
            className="font-mono text-xs text-zinc-400 transition hover:text-zinc-100"
          >
            launch studio →
          </a>
        </nav>

        {/* Hero */}
        <header className="grid items-center gap-10 pb-24 pt-12 lg:grid-cols-[1.05fr_0.95fr] lg:pt-20">
          <div>
            <p className="reveal go font-mono text-xs uppercase tracking-[0.25em] text-zinc-500" style={d(0)}>
              <span className="text-zinc-300">~/ship</span> · pwa · no signup
            </p>
            <h1 className="reveal go mt-5 font-display text-5xl font-extrabold leading-[0.95] tracking-tight sm:text-6xl lg:text-7xl" style={d(80)}>
              Don't just<br />ship it.{" "}
              <span className="relative whitespace-nowrap">
                <span className="bg-zinc-100 px-2 text-zinc-950">HypeIt</span>
                <span className="ml-1 inline-block w-3 animate-blink bg-zinc-100 align-middle" style={{ height: "0.9em" }} />
              </span>
            </h1>
            <p className="reveal go mt-6 max-w-md font-mono text-sm leading-relaxed text-zinc-400" style={d(160)}>
              Paste a URL. Get a gorgeous, platform-ready device mockup in seconds.
              Zero design skills. Nothing uploaded — it all renders in your browser.
            </p>
            <div className="reveal go mt-8 flex flex-wrap items-center gap-3" style={d(240)}>
              <a
                href={STUDIO}
                className="group inline-flex items-center gap-2 bg-zinc-100 px-6 py-3 font-mono text-sm font-bold text-zinc-950 transition hover:bg-white"
              >
                Open the studio
                <span className="transition group-hover:translate-x-0.5">→</span>
              </a>
              <span className="font-mono text-xs text-zinc-500">free · install to home screen</span>
            </div>
          </div>

          {/* Hero visual: browser + phone frames, like the product output. */}
          <div className="reveal go relative mx-auto h-[360px] w-full max-w-md" style={d(200)}>
            <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-zinc-700/40 to-zinc-950" />
            {/* Browser window */}
            <div className="animate-float absolute left-2 top-8 w-[78%] -rotate-3 rounded-xl border border-zinc-700/60 bg-zinc-900 shadow-2xl shadow-black/60">
              <div className="flex items-center gap-1.5 border-b border-zinc-800 px-3 py-2">
                <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
              </div>
              <div className="space-y-2 p-4">
                <div className="h-2 w-2/3 rounded bg-zinc-700" />
                <div className="h-2 w-1/2 rounded bg-zinc-800" />
                <div className="mt-3 h-16 rounded bg-zinc-800/70" />
                <div className="h-2 w-3/4 rounded bg-zinc-800" />
              </div>
            </div>
            {/* Phone */}
            <div className="animate-float absolute bottom-2 right-2 w-[40%] rotate-6 rounded-[1.5rem] border-[3px] border-zinc-800 bg-zinc-900 p-1.5 shadow-2xl shadow-black/70" style={{ animationDelay: "1.5s" }}>
              <div className="space-y-1.5 rounded-[1.1rem] bg-zinc-950 p-3">
                <div className="h-1.5 w-1/2 rounded bg-zinc-700" />
                <div className="h-10 rounded bg-zinc-800/80" />
                <div className="h-1.5 w-2/3 rounded bg-zinc-800" />
                <div className="h-1.5 w-1/3 rounded bg-zinc-800" />
              </div>
            </div>
          </div>
        </header>

        {/* How it works */}
        <section className="border-y border-zinc-900 py-10">
          <div className="grid gap-px overflow-hidden rounded-lg border border-zinc-900 bg-zinc-900 sm:grid-cols-3">
            {[
              ["01", "paste", "Drop any public URL into the studio."],
              ["02", "capture", "We screenshot it + pull brand colors and logo."],
              ["03", "hype", "Frame it, pick a platform, export the PNG."],
            ].map(([n, t, desc]) => (
              <div key={n} className="bg-zinc-950 p-6">
                <div className="font-mono text-xs text-zinc-600">{n}</div>
                <div className="mt-2 font-display text-xl font-bold">{t}</div>
                <p className="mt-2 font-mono text-xs leading-relaxed text-zinc-500">{desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Features */}
        <section className="py-20">
          <h2 className="font-display text-3xl font-extrabold tracking-tight">
            Built for builders who ship.
          </h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[
              ["Per-platform output", "Twitter 16:9, Product Hunt 2:1, Instagram 1:1 — each composed for its frame, never just squished."],
              ["Three frames", "Phone, browser window, or isolate a single region for a macro feature shot."],
              ["Auto brand match", "Gradient from the site's real colors + logo auto-filled from its favicon."],
              ["Nothing uploaded", "Capture happens server-side; compositing + export run in your browser. No image ever stored."],
              ["Installable PWA", "Add it to your phone's home screen. Works like a native app."],
              ["No signup to try", "Open the studio and export. No account wall in the way."],
            ].map(([t, desc]) => (
              <div
                key={t}
                className="group rounded-lg border border-zinc-900 bg-zinc-900/30 p-5 transition hover:border-zinc-700 hover:bg-zinc-900/60"
              >
                <div className="font-mono text-sm font-bold text-zinc-100">{t}</div>
                <p className="mt-2 font-mono text-xs leading-relaxed text-zinc-500">{desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* CTA */}
        <section className="relative mb-20 overflow-hidden rounded-2xl border border-zinc-800 bg-gradient-to-br from-zinc-900 to-zinc-950 p-12 text-center">
          <h2 className="font-display text-4xl font-extrabold tracking-tight sm:text-5xl">
            Stop screenshotting. Start hyping.
          </h2>
          <a
            href={STUDIO}
            className="mt-8 inline-flex items-center gap-2 bg-zinc-100 px-8 py-3.5 font-mono text-sm font-bold text-zinc-950 transition hover:bg-white"
          >
            Open the studio →
          </a>
        </section>

        {/* Footer */}
        <footer className="border-t border-zinc-900 py-8 font-mono text-xs text-zinc-600">
          <div className="flex flex-col items-center justify-between gap-3 sm:flex-row mb-3">
            <span>
              Hype<span className="text-zinc-300">It</span> — don't just ship it.
            </span>
            <span>built solo · no tracking · runs in your browser</span>
          </div>
          <div className="text-center text-zinc-700">
            Open source · MIT ·{" "}
            <a href="https://github.com/labrat-0/HypeIt" target="_blank" rel="noopener noreferrer" className="text-zinc-600 hover:text-zinc-400 underline">
              GitHub
            </a>
          </div>
        </footer>
      </div>
    </div>
  );
}
