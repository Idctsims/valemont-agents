"use client";

import { useSyncExternalStore } from "react";

import Link from "next/link";

// "Seen these?" above For you while the seen-it pass has titles left
// (Chat 4 Phase 4). "Not now" hides it on this device until more of the pass
// is answered elsewhere; the pass itself stays open from Settings.

const KEY = "vm-seen-pass-dismissed";
const listeners = new Set<() => void>();

function subscribe(fn: () => void) {
  listeners.add(fn);
  window.addEventListener("storage", fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", fn);
  };
}

function readDismissed(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null; // storage blocked: just show it
  }
}

function dismiss(left: number) {
  try {
    window.localStorage.setItem(KEY, String(left));
  } catch {
    // storage blocked: nothing to remember
  }
  listeners.forEach((fn) => fn());
}

export function SeenBanner({ left, total }: { left: number; total: number }) {
  // Hidden only when this browser dismissed it at this same count.
  const dismissedAt = useSyncExternalStore(subscribe, readDismissed, () => null);
  if (dismissedAt === String(left) || left === 0) return null;
  const started = left < total;
  return (
    <aside data-testid="seen-banner" className="scr-ask">
      <p>{started ? `Seen it? ${left} left.` : `Seen any of these ${total}?`}</p>
      <Link href="/screening/seen" data-testid="seen-start">{started ? "Carry on" : "Start"}</Link>
      <button type="button" data-testid="seen-dismiss" onClick={() => dismiss(left)}>Not now</button>
    </aside>
  );
}
