"use client";

import { useEffect, useRef, useState } from "react";

import { comboStatus, priceCombo } from "@/app/(app)/betting/actions";
import { useWags } from "@/components/wags/wags-provider";
import {
  ageLabel, comboStatusLabel, costLabel, legTierLabel, pricesStale, probLabel, quotedLegs, ratioLabel, seLabel,
  type ComboLeg, type ComboState, type Quote,
} from "@/lib/betting/combo";

// Combo pricing (Chat 8 Phase 3; db/076, db/077), unchanged underneath: ask
// the worker (a combo_requests row; the price_combo job answers on its next
// poll), poll for the answer showing the time waited, and show the quote: the
// naive product, the correlated fair p (± its Monte Carlo SE), the ratio,
// whether Kalshi takes it as one combo, each leg's quoted p, tier and price
// age; "prior" when any pair's rho is a prior or borrowed, "unmodeled pair"
// when a pair had no row (0). Read-only: nothing here bets (CLAUDE.md §1).

const POLL_MS = 1500;
const GIVE_UP_S = 120;

export type Phase =
  | { kind: "idle" }
  | { kind: "asking" }
  | { kind: "pricing"; id: number; since: number }
  | { kind: "done"; id: number; state: ComboState }
  | { kind: "error"; message: string };

/** Ask for a price and poll it; a different set of legs makes the last price stale. */
export function usePricing(legs: readonly ComboLeg[]) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [now, setNow] = useState(() => Date.now());
  const key = legs.map((l) => `${l.t}:${l.side}`).join("|");
  const asked = useRef<string | null>(null);

  useEffect(() => {
    if (asked.current !== null && asked.current !== key) {
      asked.current = null;
      setPhase({ kind: "idle" });
    }
  }, [key]);

  const pricing = phase.kind === "pricing" ? phase : null;
  useEffect(() => {
    if (!pricing) return;
    let stop = false;
    const tick = setInterval(() => setNow(Date.now()), 500);
    const poll = async () => {
      while (!stop) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        if (stop) return;
        const res = await comboStatus(pricing.id);
        if (stop) return;
        if (!res.ok) {
          setPhase({ kind: "error", message: res.error });
          return;
        }
        if (res.state.status !== "queued") {
          setPhase({ kind: "done", id: pricing.id, state: res.state });
          return;
        }
        if ((Date.now() - pricing.since) / 1000 > GIVE_UP_S) {
          setPhase({ kind: "error", message: "Still pricing after 2 minutes. The worker may be down; try again later." });
          return;
        }
      }
    };
    void poll();
    return () => {
      stop = true;
      clearInterval(tick);
    };
  }, [pricing]);

  const ask = async () => {
    asked.current = key;
    setPhase({ kind: "asking" });
    const res = await priceCombo(legs.map((l) => ({ t: l.t, side: l.side })));
    if (!res.ok) {
      setPhase({ kind: "error", message: res.error });
      return;
    }
    const since = Date.now();
    setNow(since);
    setPhase({ kind: "pricing", id: res.id, since });
  };

  return { phase, now, ask, busy: phase.kind === "asking" || phase.kind === "pricing" };
}

function Chip({ children, testId, title }: { children: React.ReactNode; testId: string; title?: string }) {
  return (
    <span data-testid={testId} title={title}
          className="inline-flex min-h-6 items-center whitespace-nowrap rounded-pill bg-surface-3 px-2.5 text-xs">
      {children}
    </span>
  );
}

export function QuoteView({ id, quote, legs }: { id: number; quote: Quote; legs: readonly ComboLeg[] }) {
  const wags = useWags();
  const quoted = quotedLegs(quote);
  const mc = quote.blocks.some((b) => b.method === "monte_carlo");
  return (
    <div data-testid="combo-quote" data-status={quote.combo_status} className="mt-3">
      <p><b className="bt-serif text-3xl">{probLabel(quote.fair_p)}</b> <span className="bt-note">real chance all of it hits</span></p>
      <dl className="bt-facts">
        <div>
          <dt>Chance, counting how the legs move together</dt>
          <dd data-testid="combo-fair">{probLabel(quote.fair_p)}{mc && <span data-testid="combo-se" className="ml-1 font-normal text-text-muted">{seLabel(quote.se)}</span>}</dd>
        </div>
        <div><dt>If the legs had nothing to do with each other</dt><dd data-testid="combo-naive">{probLabel(quote.naive_p)}</dd></div>
        <div><dt>The first over the second</dt><dd data-testid="combo-ratio">{ratioLabel(quote)}</dd></div>
        <div>
          <dt title="Each leg's price plus its own fee, multiplied. Kalshi charges one fee on a combo.">Cost of $1 bought leg by leg, fees in</dt>
          <dd data-testid="combo-cost">{costLabel(quote.kalshi_naive_cost)}</dd>
        </div>
      </dl>
      <p data-testid="combo-status" className="mt-2 text-sm text-text">{comboStatusLabel(quote)}</p>
      <p className="mt-2 flex flex-wrap gap-2">
        {pricesStale(quote) && (
          <Chip testId="combo-prices-stale" title="A leg's Kalshi price is over 20 minutes old. Still priced; re-price before acting on it.">
            prices stale
          </Chip>
        )}
        {quote.prior_pairs > 0 && (
          <Chip testId="combo-prior" title="At least one correlation here is a prior or borrowed from another market, not a measurement.">
            prior
          </Chip>
        )}
        {quote.unmodeled_pairs > 0 && (
          <Chip testId="combo-unmodeled" title="No correlation row for this pair: priced as independent (0).">
            unmodeled pair{quote.unmodeled_pairs > 1 ? ` ×${quote.unmodeled_pairs}` : ""}
          </Chip>
        )}
      </p>
      <ul className="mt-2 divide-y divide-border border-t border-border">
        {legs.map((l) => {
          const q = quoted.get(l.t);
          return (
            <li key={l.t} data-testid="combo-quoted-leg" className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 text-sm">
              <span className="min-w-0 flex-1 text-text">
                {l.side === "no" ? "NOT " : ""}{l.label}
              </span>
              <span className="tabular-nums text-text-muted">{q ? probLabel(q.p) : "—"}</span>
              {q && <Chip testId="combo-leg-tier">{legTierLabel(q.tier)}</Chip>}
              {q && (
                <span data-testid="combo-leg-age" data-stale={q.stale_k ? "1" : "0"}
                      className={`basis-full text-xs ${q.stale_k ? "text-text" : "text-text-muted"}`}>
                  {ageLabel(q.age_s)}{q.stale_k ? ", stale" : ""}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-text-muted">
        A fair price isn&apos;t a profit or a pick.
      </p>
      <button type="button" data-testid="combo-ask-wags"
              onClick={() => wags.open({ label: `Parlay price #${id}`, pillar: "combos", slug: String(id) })}
              className="tap mt-2 inline-flex items-center rounded-pill bg-surface-3 px-4 text-sm font-semibold">
        Ask Wags about this
      </button>
    </div>
  );
}
