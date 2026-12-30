"use client";

import { useEffect, useState } from "react";

import { parlayDetails } from "@/app/(app)/betting/parlays/actions";
import { useBetting } from "@/components/betting/betting-store";
import { Stakes } from "@/components/betting/bt-parts";
import { LegRow, clock } from "@/components/betting/parlay-card";
import { KalshiPanel } from "@/components/betting/parlay-kalshi";
import { Segs, legsNow, whereText, winText, type LegNow } from "@/components/betting/ticket-tile";
import { useWags } from "@/components/wags/wags-provider";
import type { KalshiLink, Placement } from "@/lib/betting/kalshi-link";
import type { ParlayDetails } from "@/lib/betting/parlay-data";
import { TIER_NAME, splitLabel, stage, usd, type GameLive, type ParlayGame, type ParlayTicket } from "@/lib/betting/parlays";

// One ticket, open (the approved mock, owner, Dec 29): what a stake wins, a
// bar per leg, Kalshi and Share, then the legs: playing, later, finished. The
// legs are on screen at once; the rest (the Kalshi link, how it was priced,
// the price against the close, and the selection log as recorded, verbatim)
// is read on open. Nothing here bets (CLAUDE.md §1).

function pct(x: number | undefined, digits = 1): string {
  return typeof x === "number" ? `${(x * 100).toFixed(digits)}%` : "–";
}
function signedPct(x: number | undefined): string {
  return typeof x === "number" ? `${x < 0 ? "−" : "+"}${Math.abs(x * 100).toFixed(1)}%` : "–";
}

function Fact({ k, v, testId }: { k: string; v: React.ReactNode; testId?: string }) {
  return <div><dt>{k}</dt><dd data-testid={testId}>{v}</dd></div>;
}

function resultText(t: ParlayTicket): string | null {
  if (t.outcome === "miss") return `Missed. The practice bet was ${usd(t.stake)}.`;
  if (t.outcome) return `${t.outcome === "hit" ? "Hit" : "Partly hit"}. The practice bet was ${usd(t.stake)} and it paid ${usd(t.paid ?? 0)}.`;
  return t.lost ? "Missed: Kalshi settled a leg as lost. It goes on the record after the last game." : null;
}

/** Playing now, Later, Finished: a leg that is in while its game goes on is still playing. */
function groupLegs(legs: LegNow[]): [string, LegNow[]][] {
  const over = (l: LegNow) => l.leg.res !== undefined || l.live?.state === "post";
  const pre = (l: LegNow) => !over(l) && l.st.state === "pre";
  return ([["Playing now", legs.filter((l) => !over(l) && !pre(l))], ["Later", legs.filter(pre)], ["Finished", legs.filter(over)]] as [string, LegNow[]][])
    .filter(([, ls]) => ls.length > 0);
}

export function TicketDetails({ t, games, live, now, initial, onPlaced, onShare }: {
  t: ParlayTicket;
  games: Record<string, ParlayGame>;
  live: Record<string, GameLive>;
  now: number;
  /** Already read (no fetch). */
  initial?: ParlayDetails;
  /** The owner marked the ticket placed on Kalshi, or undid it (the card says so). */
  onPlaced?: (id: number, placed: boolean) => void;
  onShare: () => void;
}) {
  const id = t.id;
  const [state, setState] = useState<{ d?: ParlayDetails; link?: KalshiLink | null; placement?: Placement | null; error?: string }>({ d: initial });
  const [stake, setStake] = useState(10);
  const [copied, setCopied] = useState(false);
  const { put } = useBetting();
  const wags = useWags();

  useEffect(() => {
    if (initial) return;
    let on = true;
    parlayDetails(id).then((res) => {
      if (on) setState(res.ok ? { d: res.ticket, link: res.link, placement: res.placement } : { error: res.error });
    }, () => { if (on) setState({ error: "Couldn't open the ticket." }); });
    return () => { on = false; };
  }, [id, initial]);

  const { d } = state;
  const legs = legsNow(t, games, live, now);
  const where = whereText(t), result = resultText(t), done = !!t.outcome || !!t.lost;
  const copy = () => {
    for (const l of d?.legs ?? []) {
      const [label, game] = splitLabel(l.label ?? l.m);
      put({ t: l.m, side: l.side, label, game: game ?? "", sport: d?.sport });
    }
    setCopied(true);
  };
  const share = <button type="button" data-testid="parlay-share-this" onClick={onShare}>Share</button>;

  return (
    <div data-testid="parlay-details" data-id={id}>
      <h1>{winText(t, stake)}</h1>
      <p className="mt-2 text-text-muted">{TIER_NAME[t.tier]}, {where.toLowerCase()}, {t.legs.length} legs</p>
      {result && <p data-testid="details-result" className="mt-1 font-semibold">{result}</p>}
      <Segs legs={legs} />

      {d ? (
        <KalshiPanel ticketId={id} legs={d.legs} link={state.link ?? null} placement={state.placement ?? null} over={!!t.outcome}
                     onPlaced={onPlaced} share={share} />
      ) : state.error ? (
        <p role="alert" className="text-sm text-danger">{state.error}</p>
      ) : (
        <div className="bt-ways"><p aria-busy="true" className="grid min-h-12 place-items-center text-sm text-text-muted">Opening…</p>{share}</div>
      )}
      {!done && <Stakes value={stake} onPick={setStake} />}

      {groupLegs(legs).map(([name, ls]) => (
        <section key={name} aria-label={name}>
          <h2>{name}</h2>
          <ul className="bt-legs">
            {ls.map((l, i) => <LegRow key={i} leg={l.leg} game={l.game} live={l.live} now={now} sport={t.scope === "cross_sport" ? undefined : t.sport} />)}
          </ul>
        </section>
      ))}

      {d && (
        <div className="mt-4">
          {stage(t, now) === "pre" && (
            <button type="button" onClick={copy} data-testid="parlay-copy" disabled={copied} className="bt-link tap">
              {copied ? "In your slip" : "Put these legs in my slip"}
            </button>
          )}
          <details className="bt-fold" data-testid="parlay-pricing">
            <summary>How it was priced</summary>
            <dl className="bt-facts">
              <Fact k="Practice bet" v={usd(d.stake)} />
              <Fact k="Pays if all hit" v={usd(d.pays)} />
              <Fact k={`Our chance all ${d.legs.length} hit`} v={pct(d.fair)} testId="details-fair" />
              <Fact k="The chance the price says" v={pct(d.scored)} />
              <Fact k="Paid over our number" v={signedPct(d.rel)} />
              <Fact k="Fee, inside the bet" v={usd(d.fee * d.pays)} />
              {d.eq && !/^pending/.test(d.eq) && <Fact k="Expected combo quote" v={d.eq} />}
              {!!d.prior && <Fact k="Leg pairs we had to estimate" v={`${d.prior} of ${d.pairs}`} />}
              <Fact k="On Kalshi" v={d.combo === "fits" ? "Fits as one parlay" : "Build it by hand"} />
            </dl>
            {d.fill && <p className="bt-note mt-2">The price is a guess ({d.fill}): the only mixed-game sample is 2025 NFL.</p>}
          </details>
          <details className="bt-fold" data-testid="parlay-close">
            <summary>Price against the close</summary>
            <dl className="bt-facts">
              {d.close?.status === "captured" ? (
                <>
                  <Fact k="Against the last price before the start" testId="details-clv"
                        v={`${signedPct(d.close.clv_pct)} (${(d.close.clv ?? 0) >= 0 ? "+" : "−"}${Math.abs(d.close.clv ?? 0).toFixed(4)})`} />
                  <Fact k="How old those prices were" testId="details-ages"
                        v={d.close.age_med != null ? `median ${d.close.age_med} min, max ${d.close.age_max} min` : "not recorded"} />
                </>
              ) : (
                <Fact k="Against the last price before the start" testId="details-clv"
                      v={d.close?.status === "missed" ? `missed: ${(d.close.reason ?? "").replace(/^unavailable: /, "")}` : "read once the last game starts"} />
              )}
            </dl>
            <p className="bt-note mt-2">Above zero means the price got better after we picked. That&apos;s a good sign, not profit.</p>
          </details>
          <details className="bt-fold" data-testid="parlay-log">
            <summary>Why these legs</summary>
            <ol className="flex flex-col gap-2 pb-2">
              {d.reasons.map((r, i) => <li key={i} className="text-sm leading-relaxed text-text-muted">{r}</li>)}
            </ol>
          </details>
          <button type="button" data-testid="parlay-ask-wags" className="bt-link tap"
                  onClick={() => wags.open({ label: `Parlays, ${TIER_NAME[t.tier]} ${where}`, pillar: "parlays" })}>
            Ask Wags about the parlays
          </button>
          <p className="bt-note mt-3">Picked at {clock(d.at)} under rules {d.rv}, before any game started, and never changed.</p>
        </div>
      )}
    </div>
  );
}
