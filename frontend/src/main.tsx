import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import "./styles/tokens.css";
import "./styles/global.css";

function registerAirShareServiceWorker() {
  const swUrl = `${import.meta.env.BASE_URL}sw.js`;
  navigator.serviceWorker
    .register(swUrl, { scope: import.meta.env.BASE_URL })
    .then((reg) => {
      reg.update().catch(() => {});
    })
    .catch(() => {
      // Ignore service worker registration errors in restricted contexts
    });
}

if (import.meta.env.PROD && typeof window !== "undefined" && "serviceWorker" in navigator) {
  if (document.readyState === "complete") {
    registerAirShareServiceWorker();
  } else {
    window.addEventListener("load", registerAirShareServiceWorker, { once: true });
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
