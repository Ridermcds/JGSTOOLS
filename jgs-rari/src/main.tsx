import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles/liquid-glass.css";

// Release-mode WebView hardening: block DevTools shortcuts and non-input context menus.
if (!import.meta.env.DEV) {
  window.addEventListener(
    "contextmenu",
    (e) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable;
      if (!isEditable) {
        e.preventDefault();
      }
    },
    { capture: true }
  );

  window.addEventListener(
    "keydown",
    (e) => {
      const key = e.key.toUpperCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;
      const blocked =
        key === "F12" ||
        (ctrlOrMeta && e.shiftKey && ["I", "J", "C"].includes(key)) ||
        (ctrlOrMeta && key === "U");
      if (blocked) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    { capture: true }
  );
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
