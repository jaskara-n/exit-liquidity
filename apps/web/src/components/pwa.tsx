"use client";

import { useEffect, useState } from "react";

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferredPrompt: InstallPromptEvent | null = null;
const INSTALL_CHANGED = "pwa:install-changed";

export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIos(): boolean {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac with a touch screen.
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes("Mac") && navigator.maxTouchPoints > 1);
}

/** Registers the service worker and keeps the browser's install prompt for later. */
export function PwaSetup() {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    const onPrompt = (event: Event) => {
      event.preventDefault();
      deferredPrompt = event as InstallPromptEvent;
      window.dispatchEvent(new Event(INSTALL_CHANGED));
    };
    const onInstalled = () => {
      deferredPrompt = null;
      window.dispatchEvent(new Event(INSTALL_CHANGED));
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  return null;
}

/** "Install app" button; renders nothing when the browser offers no install. iOS Safari gets a hint. */
export function InstallApp() {
  const [available, setAvailable] = useState(false);
  const [iosHint, setIosHint] = useState(false);

  useEffect(() => {
    const update = () => {
      setAvailable(deferredPrompt !== null);
      setIosHint(isIos() && !isStandalone());
    };
    update();
    window.addEventListener(INSTALL_CHANGED, update);
    return () => window.removeEventListener(INSTALL_CHANGED, update);
  }, []);

  async function install() {
    const event = deferredPrompt;
    if (!event) return;
    await event.prompt();
    await event.userChoice.catch(() => undefined);
    deferredPrompt = null;
    setAvailable(false);
  }

  if (available) {
    return (
      <button className="button secondary" onClick={install}>
        Install app
      </button>
    );
  }
  if (iosHint) return <p className="muted small">Install: Share → Add to Home Screen</p>;
  return null;
}
