import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import Landing from "./Landing.tsx";
import "./index.css";

// Tiny path-based route (SPA fallback serves index.html for any path).
const path = window.location.pathname;
const root = createRoot(document.getElementById("root")!);
const render = (Page: React.ComponentType) => root.render(<StrictMode><Page /></StrictMode>);

// /test is a DEV-only visual sandbox — dynamically imported so it's dead-code-
// eliminated from the production bundle (import.meta.env.DEV is statically false).
if (import.meta.env.DEV && path.startsWith("/test")) {
  import("./dev/TestSandbox.tsx").then((m) => render(m.default));
} else {
  render(path.startsWith("/studio") ? App : Landing);
}

// Register the service worker (installable PWA + offline shell).
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
