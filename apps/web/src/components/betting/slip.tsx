"use client";

import { CaretDown, CaretUp, X } from "@phosphor-icons/react";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { useBetting } from "@/components/betting/betting-store";
import { BtFace, Stakes } from "@/components/betting/bt-parts";
import { QuoteView, usePricing } from "@/components/betting/combo-quote";
import { initials } from "@/components/betting/parlay-card";
import { MIN_LEGS, legPic, legText, noRefusal, pricingLabel, type Side } from "@/lib/betting/combo";
import { priceText, takerFee, ticketTotal, totalText } from "@/lib/betting/price";

// The slip (the approved mock, owner, Dec 29): a green bar over every betting
// tab but My Bets, above the dock on the phone and in the corner on desktop.
// It says how many legs and what $10 would win, and opens in place. Each leg
// flips YES / NO (NO refused, with the reason, where Kalshi takes the event on
// YES only in a combo). Leg prices are before Kalshi's fee; what it wins is
// after it, one fee on the combo's own price. Nothing here bets.

function feeCents(v: number): string {
  return `${(Math.round(v * 10000) / 100).toFixed(2)}¢`;
}

export function Slip() {
  const { legs, unit, remove, clear, flip } = useBetting();
  const { phase, now, ask, busy } = usePricing(legs);
  const [open, setOpen] = useState(false);
  const [stake, setStake] = useState(10);
  const hidden = (usePathname() ?? "").startsWith("/betting/mybets");
  const n = legs.length;
  if (n === 0 || hidden) return null;

  const total = ticketTotal(legs.map((l) => l.a));
  const one = legs[0].a;
  const cost = total?.cost ?? (n === 1 && one !== undefined ? one + takerFee(one) : undefined);
  const games = new Set(legs.map((l) => l.game)).size;

  return (
    <>
      <div aria-hidden className="bt-spacer" />
      <aside data-testid="combo-sheet" aria-label="Your slip" aria-busy={busy} data-open={open ? "1" : "0"} className="bt-slip">
        <button type="button" data-testid="combo-sheet-toggle" aria-expanded={open} aria-controls="bt-slip-legs" onClick={() => setOpen(!open)}>
          <span data-testid="slip-head">{n} {n === 1 ? "leg" : "legs"}</span>
          <span className="flex items-center gap-2.5">
            {cost !== undefined && <b data-testid="slip-win">${stake} to win ${Math.floor(stake / cost + 1e-9).toLocaleString("en-US")}</b>}
            {open ? <CaretDown aria-hidden /> : <CaretUp aria-hidden />}
          </span>
        </button>

        {open && (
          <div id="bt-slip-legs">
            <ul data-testid="combo-legs">
              {legs.map((l) => {
                const why = noRefusal(l);
                const sides: { s: Side; face: string; p: number | undefined; off: string | null }[] = [
                  { s: "yes", face: "Yes", p: l.py ?? (l.side === "yes" ? l.a : undefined), off: null },
                  { s: "no", face: "No", p: l.pn ?? (l.side === "no" ? l.a : undefined), off: l.side === "no" ? null : why },
                ];
                return (
                  <li key={l.t} data-testid="combo-leg" data-side={l.side} className="bt-leg">
                    <BtFace img={legPic(l)} logo={l.logo} c={l.c} words={initials(l.label)} />
                    <span className="min-w-0">
                      <b>{legText(l)}</b>
                      <small>{l.game}</small>
                    </span>
                    <button type="button" onClick={() => { remove(l.t); if (n === 1) setOpen(false); }} disabled={busy}
                            aria-label={`Remove ${legText(l)}`}><X size={18} aria-hidden /></button>
                    <div role="group" aria-label={`Side for ${l.label}`} data-testid="slip-flip" className="bt-flip">
                      {sides.map((o) => {
                        const on = l.side === o.s;
                        return (
                          <button key={o.s} type="button" data-testid={`slip-side-${o.s}`} aria-pressed={on}
                                  disabled={busy || (!on && o.off !== null)} title={o.off ?? undefined}
                                  onClick={() => { if (!on) flip(l.t, o.s); }}>
                            {o.face} <span data-testid={on ? "slip-leg-price" : "slip-side-price"}>{priceText(o.p, unit)}</span>
                          </button>
                        );
                      })}
                    </div>
                    {l.yo && why && l.side === "yes" && (
                      <small data-testid="slip-no-refused" className="col-span-2 col-start-2">YES only: Kalshi won&apos;t take no on this one in a parlay.</small>
                    )}
                  </li>
                );
              })}
            </ul>

            <Stakes value={stake} onPick={setStake} />
            {n > 1 && games === 1 && (
              <p className="bt-note mt-3">{n === 2 ? "Both" : "All"} from one game, so they tend to land together. The real price can come in lower.</p>
            )}
            {legs.some((l) => l.a === undefined) && <p className="bt-note mt-3">One of these has no price. Tap it again on the board to read it.</p>}

            {n < MIN_LEGS
              ? <p className="bt-note mt-3">Add one more leg to make it a parlay.</p>
              : (
                <button type="button" onClick={ask} data-testid="combo-price" disabled={busy} className="bt-go">Get the real price</button>
              )}
            {phase.kind === "pricing" && (
              <p role="status" data-testid="combo-pricing" className="bt-note mt-3">{pricingLabel((now - phase.since) / 1000)}</p>
            )}
            {phase.kind === "error" && <p role="status" data-testid="combo-error" className="mt-3 text-sm text-danger">{phase.message}</p>}
            {phase.kind === "done" && phase.state.status === "answered" && <QuoteView id={phase.id} quote={phase.state.quote} legs={legs} />}
            {phase.kind === "done" && (phase.state.status === "refused" || phase.state.status === "failed") && (
              <p role="status" data-testid="combo-refused" data-status={phase.state.status} className="mt-3 text-sm">
                {phase.state.status === "refused" ? "Can't price this: " : "The pricer failed: "}{phase.state.reason}
              </p>
            )}

            {total && (
              <details className="bt-fold bt-math">
                <summary>The math</summary>
                <p className="bt-note">Leg prices before fee. Kalshi charges one fee on the whole ticket.</p>
                <dl>
                  <div><dt>Ticket price, before fee</dt><dd data-testid="slip-price">{priceText(total.price, unit)}</dd></div>
                  <div><dt>Kalshi&apos;s fee on $1</dt><dd data-testid="slip-fee">{feeCents(total.fee)}</dd></div>
                  <div><dt>{unit === "x" ? "Pays on $1, after fee" : "Costs, after fee"}</dt><dd data-testid="slip-total">{totalText(total, unit)}</dd></div>
                  <div><dt>Games</dt><dd data-testid="slip-games">{games === 1 ? "Same game" : `${games} games`}</dd></div>
                </dl>
              </details>
            )}
            <p className="flex items-center justify-between gap-3">
              <span className="bt-note">Nothing is placed from here.</span>
              <button type="button" onClick={() => { clear(); setOpen(false); }} data-testid="combo-clear" disabled={busy}
                      className="tap px-2 text-sm font-semibold disabled:opacity-50">Clear it</button>
            </p>
          </div>
        )}
      </aside>
    </>
  );
}
