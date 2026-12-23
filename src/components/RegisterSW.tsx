"use client";

import { useEffect } from "react";

/** Enregistre le service worker PWA (installation hors-ligne de l'interface). */
export default function RegisterSW() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      /* échec silencieux : l'application reste utilisable en ligne */
    });
  }, []);
  return null;
}
