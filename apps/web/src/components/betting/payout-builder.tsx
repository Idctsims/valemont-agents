"use client";

import { X } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";

import { askPayout, payoutStatus } from "@/app/(app)/betting/actions";
import { requestPayoutKalshiLink } from "@/app/(app)/betting/parlays/actions";
import { useBetting } from "@/components/betting/betting-store";
import { Checklist, LinkButton, type ChecklistLeg } from "@/components/betting/parlay-kalshi";
import {
  chanceWords, dollars, expText, parseAmounts, ticketLegs, warns, type PayoutState, type PayoutTicket,
} from "@/lib/betting/payout";
import { cents, rowWords } from "@/lib/betting/singles";

// "Bet $X to win $Y" (E1; owner, Nov 25; docs/payout_target.md): the green bar
// on the Parlays tab (the approved mock, owner, Dec 29). The worker (db/094's build_payout job) answers with up to 3
// tickets that pay back at least the target (or the nearest it can reach),
// each with its chance to hit and its expected return; Load into slip puts one
// in the slip, which re-quotes it live. Open on Kalshi (db/106) gets
// the combo's page from the worker, or lists each leg's Kalshi page. A
// suggestion: nothing bets; the owner buys on Kalshi, or not, by hand.

const POLL_MS = 1500;
const GIVE_UP_S = 90;

type Phase =
  | { kind: "idle" }
  | { kind: "asking" }
  | { kind: "building"; id: number; since: number; stake: number; payout: number }
  | { kind: "done"; id: number; state: PayoutState; stake: number; payout: number }
  | { kind: "error"; message: string };

/** Open the ticket on Kalshi (db/106): the one-tap combo when it fits one, and the leg checklist always. */
function OnKalshi({ t, requestId, index }: { t: PayoutTicket; requestId: number; index: number }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" data-testid="payout-kalshi-open" onClick={() => setOpen(true)}
              className="tap mt-2 inline-flex w-full items-center justify-center font-semibold text-accent-ink">
        Open on Kalshi
      </button>
    );
  }
  const legs: ChecklistLeg[] = t.legs.map((l) => {
    const w = rowWords({ ...l, fee: 0, mult: 0, combo: l.yo ? "yes_only" : undefined });
    return { m: l.m, side: l.side, e: l.e, label: `${w.title}${w.detail ? `: ${w.detail}` : ""}` };
  });
  return (
    <div className="mt-3" data-testid="payout-kalshi">
      {t.legs.length < 2 ? null
        : t.combo === "fits"
          ? <LinkButton request={() => requestPayoutKalshiLink(requestId, index)} initial={null} />
          : <p className="text-sm text-on-pace">{t.combo_reason ?? "Won't go in as one Kalshi combo"}: build it leg by leg.</p>}
      <Checklist legs={legs} title={legs.length < 2 ? "Its market on Kalshi" : undefined} />
    </div>
  );
}

function Ticket({ t, stake, onLoad, requestId, index }: {
  t: PayoutTicket; stake: number; onLoad: () => void; requestId: number; index: number;
}) {
  return (
    <li data-testid="payout-ticket" data-legs={t.k} className="bt-card">
      <p>
        <b className="bt-serif text-3xl" data-testid="payout-pays">{dollars(t.contracts)}</b>{" "}
        <span className="bt-note">back on {dollars(stake)}, {t.k === 1 ? "one bet" : `${t.k} legs`}</span>
      </p>
      <p>Chance to hit: <span data-testid="payout-chance">{chanceWords(t.fair)}</span> <span className="bt-note">({(t.fair * 100).toFixed(1)}%)</span></p>
      <p className="bt-note">
        Expected return <span data-testid="payout-exp">{expText(t.exp)}</span> of the stake, after the fee
        {t.combo !== "fits" && <>. <span className="text-on-pace">{t.combo_reason ?? "Won't go in as one Kalshi combo"}</span></>}
      </p>
      <ul className="mt-2">
        {t.legs.map((l) => {
          const w = rowWords({ ...l, fee: 0, mult: 0, combo: l.yo ? "yes_only" : undefined });
          return (
            <li key={`${l.m}-${l.side}`} className="flex items-start justify-between gap-3 border-t border-surface-3 py-2.5">
              <span className="min-w-0">
                <b className="block font-semibold">{w.title}{w.detail && w.game ? `: ${w.detail}` : ""}</b>
                <span className="bt-note block">{w.game ?? w.detail}</span>
              </span>
              <span className="bt-note shrink-0 text-right">
                {cents(l.ask).replace("+", "")}{l.tier !== "kalshi" && <span className="block">{l.tier === "books" ? "books price it" : "ESPN prices it"}</span>}
              </span>
            </li>
          );
        })}
      </ul>
      <button type="button" data-testid="payout-load" onClick={onLoad} className="bt-go">Put it in my slip</button>
      <OnKalshi t={t} requestId={requestId} index={index} />
    </li>
  );
}

/** Ask the worker for tickets and poll for the answer (the slip's usePricing, for payouts). */
function usePayout() {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [now, setNow] = useState(() => Date.now());

  const building = phase.kind === "building" ? phase : null;
  useEffect(() => {
    if (!building) return;
    let stop = false;
    const tick = setInterval(() => setNow(Date.now()), 500);
    const poll = async () => {
      while (!stop) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        if (stop) return;
        const res = await payoutStatus(building.id);
        if (stop) return;
        if (!res.ok) { setPhase({ kind: "error", message: res.error }); return; }
        if (res.state.status !== "queued") {
          setPhase({ kind: "done", id: building.id, state: res.state, stake: building.stake, payout: building.payout });
          return;
        }
        if ((Date.now() - building.since) / 1000 > GIVE_UP_S) {
          setPhase({ kind: "error", message: "Still building after 90 seconds. The worker may be down; try again later." });
          return;
        }
      }
    };
    void poll();
    return () => { stop = true; clearInterval(tick); };
  }, [building]);

  const build = async (stake: number, payout: number) => {
    setPhase({ kind: "asking" });
    const res = await askPayout(stake, payout);
    if (!res.ok) { setPhase({ kind: "error", message: res.error }); return; }
    const since = Date.now();
    setNow(since);
    setPhase({ kind: "building", id: res.id, since, stake, payout });
  };

  return { phase, now, build, busy: phase.kind === "asking" || phase.kind === "building" };
}

export function PayoutBuilder() {
  const { load } = useBetting();
  const sheet = useRef<HTMLDialogElement>(null);
  const [stake, setStake] = useState("10");
  const [payout, setPayout] = useState("100");
  const { phase, now, build, busy } = usePayout();
  const amounts = parseAmounts(stake, payout);
  const ok = !("error" in amounts);
  const building = phase.kind === "building" ? phase : null;

  // A finished build opens its answer once.
  const answer = phase.kind === "done" && phase.state.status === "answered" ? phase.state.answer : null;
  useEffect(() => {
    if (answer && !sheet.current?.open) sheet.current?.showModal();
  }, [answer]);
  const mult = ok ? amounts.payout / amounts.stake : 0;

  return (
    <>
      <form data-testid="payout-form" aria-label="Build a ticket to a payout" aria-busy={busy} className="bt-build"
            onSubmit={(e) => { e.preventDefault(); if (ok) void build(amounts.stake, amounts.payout); }}>
        <div>
          <label>Bet $<input inputMode="decimal" value={stake} onChange={(e) => setStake(e.target.value)} data-testid="payout-stake" aria-label="Bet, in dollars" /></label>{" "}
          <label>to win $<input inputMode="decimal" value={payout} onChange={(e) => setPayout(e.target.value)} data-testid="payout-back" aria-label="To win, in dollars" /></label>
        </div>
        <button type="submit" disabled={!ok || busy} data-testid="payout-build">
          {phase.kind === "asking" ? "Asking…" : building ? `Building, ${Math.round((now - building.since) / 1000)} s` : "Build it"}
        </button>
        <p data-testid="payout-multiple">
          {ok ? <>{mult.toFixed(mult < 10 ? 1 : 0)}× your money back if it hits</> : amounts.error}
        </p>
        {ok && warns(amounts.stake, amounts.payout) && (
          <p role="note" data-testid="payout-warn">This is the longshot corner. Tickets this cheap lose the most, on average, of anything on Kalshi.</p>
        )}
        {phase.kind === "error" && <p role="alert">{phase.message}</p>}
        {phase.kind === "done" && phase.state.status === "failed" && <p role="alert">{phase.state.reason}</p>}
        {answer && <p><button type="button" data-testid="payout-again" onClick={() => sheet.current?.showModal()}>See what it built</button></p>}
      </form>
      <dialog ref={sheet} aria-label="What it built" data-testid="payout-sheet" className="bt-sheet"
              onClick={(e) => { if (e.target === sheet.current) sheet.current?.close(); }}>
        {phase.kind === "done" && answer && (
          <div data-testid="payout-answer" data-nearest={answer.nearest ? "1" : "0"}>
            <button type="button" onClick={() => sheet.current?.close()} aria-label="Close" className="bt-shut"><X size={20} aria-hidden /></button>
            <h1>{answer.tickets.length === 0 ? "Nothing to build" : `$${phase.stake.toLocaleString("en-US")} to win $${phase.payout.toLocaleString("en-US")}`}</h1>
            <p className="bt-note mb-4 mt-2">
              {answer.tickets.length === 0
                ? "Nothing on the board can be built right now."
                : answer.nearest
                  ? `Can't reach ${dollars(phase.payout)} on ${dollars(phase.stake)} here. The closest it can build:`
                  : `${answer.tickets.length === 1 ? "A ticket" : `${answer.tickets.length} tickets`} paying at least ${dollars(phase.payout)}, best chance first`}
            </p>
            <ul className="grid gap-3">
              {answer.tickets.map((t, i) => (
                <Ticket key={`${phase.id}-${i}`} t={t} stake={phase.stake} requestId={phase.id} index={i}
                        onLoad={() => { load(ticketLegs(t)); sheet.current?.close(); }} />
              ))}
            </ul>
            <p className="bt-note mt-4">
              Built from prices in the last 20 minutes; Kalshi prices the whole ticket again when you ask. Nothing is placed from here.
            </p>
          </div>
        )}
      </dialog>
    </>
  );
}
