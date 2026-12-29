"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { pollNight } from "@/app/(app)/betting/mybets/actions";
import { pricedAt } from "@/lib/betting/live-bets";

// My Bets' refresh (design-mocks/betting-header-icons-mock.html): reads the page
// again. The time beside it is when the bets were last updated, not when it was tapped.

type State = "" | "busy" | "done" | "failed";

export function RefreshBets({ updated, now }: { /** Epoch seconds. */ updated?: number; now: number }) {
  const router = useRouter();
  const [state, setState] = useState<State>("");
  const [reading, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const say = (s: State, ms: number) => { setState(s); timer.current = setTimeout(() => setState(""), ms); };
  // The page has been read again once the transition lets go.
  const [was, setWas] = useState(false);
  if (was !== reading) {
    setWas(reading);
    if (!reading && state === "busy") setState("done");
  }
  useEffect(() => {
    if (state !== "done") return;
    const t = setTimeout(() => setState(""), 1400);
    return () => clearTimeout(t);
  }, [state]);
  const tap = async () => {
    if (state === "busy") return;
    clearTimeout(timer.current);
    setState("busy");
    const r = await pollNight().catch(() => null);                 // offline: say so, and keep the page
    if (!r?.ok) return say("failed", 4000);
    start(() => router.refresh());
  };
  return (
    <button type="button" onClick={() => void tap()} data-testid="my-bets-refresh" data-state={state} aria-label="Refresh my bets"
            className="group ml-auto inline-flex min-h-11 shrink-0 items-center gap-2.5 whitespace-nowrap text-sm text-text-muted">
      <span aria-live="polite" className={state === "failed" ? "font-semibold text-danger" : undefined}>
        {state === "busy" ? "Updating" : state === "done" ? "Up to date" : state === "failed" ? "Didn't update" : updated ? `Updated ${pricedAt(updated, now)}` : ""}
      </span>
      <span className={`grid size-9.5 place-items-center rounded-pill border transition group-active:scale-95 ${
        state === "done" ? "border-accent bg-accent text-on-accent" : "border-border bg-surface text-accent-ink group-hover:border-accent-ink"}`}>
        <svg viewBox="0 0 24 24" aria-hidden fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
             className={`size-4.75 stroke-current ${state === "busy" ? "animate-spin" : ""}`}>
          <path d={state === "done" ? "M5 12.5l4.5 4.5L19 7.5" : "M19.5 12a7.5 7.5 0 1 1-2.3-5.4L19.5 9M19.5 4.5V9H15"} />
        </svg>
      </span>
    </button>
  );
}
