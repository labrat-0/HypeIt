import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import Landing from "./Landing.tsx";
import "./index.css";

// Tiny path-based route (SPA fallback serves index.html for any path).
const Page = window.location.pathname.startsWith("/studio") ? App : Landing;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Page />
  </StrictMode>
);

// Register the service worker (installable PWA + offline shell).
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
