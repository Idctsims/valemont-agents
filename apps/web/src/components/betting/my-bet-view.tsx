"use client";

import { CaretLeft } from "@phosphor-icons/react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { LegBlocks, LegItem, MoneyLine, doneBlocks, openBlocks, plColour, useLive, useNight } from "@/components/betting/bet-pieces";
import { startText } from "@/components/betting/parlay-card";
import type { BetNow, Night } from "@/lib/betting/live-bets";
import { byChance, fate, holdWords, pct, pricedAt, withNow } from "@/lib/betting/live-bets";
import type { WorthPoint } from "@/lib/betting/bet-worth-points";
import { comboKalshiUrl } from "@/lib/betting/kalshi-link";
import {
  betSentence, betTitle, cashVerdict, clock, countLegs, kalshiTickers, missWords, money, openNote, price, signedMoney, standing, ticketWords,
  type BetDetail, type BetLeg,
} from "@/lib/betting/my-bets";
import type { LegLive } from "@/lib/betting/parlays";

// One real bet (the approved mock's second screen): how it stands or how it
// ended, every leg, and what was paid. Nothing here trades: the owner cashes
// out on Kalshi, by hand.

type Row = [BetLeg, LegLive | undefined];

function Group({ title, rows, d, live, now, at }: { title: string; rows: Row[]; at?: BetNow } & Omit<Parameters<typeof LegItem>[0], "leg" | "st">) {
  if (!rows.length) return null;
  return (
    <section aria-label={title} data-testid="bet-legs" className="mt-4">
      <h3 className="text-sm font-semibold text-text-muted">{title}</h3>
      <ul>{rows.map(([l, st]) => <LegItem key={`${l.m}-${l.side}`} leg={l} st={st} d={d} live={live} now={now} p={at?.l[`${l.m}:${l.side}`]} />)}</ul>
    </section>
  );
}

function doneGroups(d: BetDetail): { title: string; rows: Row[] }[] {
  const { bet: b, legs } = d;
  const row = (l: BetLeg): Row => [l, undefined];
  const closed = b.c ? Date.parse(b.c) / 1000 : undefined;
  if (b.st === "sold" && closed !== undefined && legs.every((l) => l.res === undefined || l.at !== undefined)) {
    const after = (l: BetLeg) => l.at === undefined || l.at > closed;
    return [{ title: "Settled after you cashed out", rows: legs.filter(after).map(row) },
      { title: "Settled before you cashed out", rows: legs.filter((l) => !after(l)).map(row) }];
  }
  return [{ title: "Missed", rows: legs.filter((l) => l.res === 0).map(row) }, { title: "Hit", rows: legs.filter((l) => l.res === 1).map(row) },
    { title: "Neither", rows: legs.filter((l) => l.res !== 0 && l.res !== 1).map(row) }];
}

export function WorthChart({ points, open, asOf, tracked }: { points: WorthPoint[]; open: boolean; asOf: string; tracked: boolean }) {
  const first = points[0].t, last = points[points.length - 1].t, span = Math.max(1, last - first);
  const line = points.map((p) => ({ x: (p.t - first) / span, y: p.v }));
  const best = points.reduce((a, p, i) => (p.v > points[a].v ? i : a), 0), end = points.length - 1;
  const now = Math.floor(Date.parse(asOf) / 1000);
  return (
    <section aria-label={open ? "What it has been worth" : "What it was worth"} data-testid="bet-worth">
      <h2 className="font-display text-2xl text-text">{open ? "What it has been worth" : "What it was worth"}</h2>
      <MoneyLine points={line} className="h-44 lg:h-56" left={startText(first, now)} right={open ? "Now" : startText(last, now)}
                 label={`Worth ${money(points[best].v)} at its best, ${money(points[end].v)} at the end`}
                 dots={[{ i: end, tone: points[end].v > 0 ? "hit" : "miss" }, ...(best !== end ? [{ i: best, tone: "ink" as const }] : [])]}
                 tag={{ i: best, text: `${money(points[best].v)}${best !== end ? " at its best" : open ? " now" : ""}` }} />
      <p className="mt-1 text-xs text-text-muted">{tracked ? "Worked out from each leg's own price on Kalshi." : "At the last price it traded for on Kalshi."}</p>
    </section>
  );
}

function Fact({ k, children, tone = "text-text" }: { k: string; children: React.ReactNode; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-border py-3">
      <dt className="text-text">{k}</dt><dd className={`text-right font-mono tabular-nums ${tone}`}>{children}</dd>
    </div>
  );
}

function TheBet({ d }: { d: BetDetail }) {
  const b = d.bet, open = b.st === "open", from = ticketWords(b.ticket);
  return (
    <section aria-labelledby="bet-facts">
      <h2 id="bet-facts" className="font-display text-2xl text-text">The bet</h2>
      <dl data-testid="bet-facts" className="mt-1.5">
        {b.o && <Fact k="Placed">{clock(b.o)}</Fact>}
        <Fact k="You put in">{money(b.staked)}</Fact>
        {b.g !== "won" && <Fact k={open ? "Would pay" : "Would have paid"}>{money(b.win ?? b.n)}</Fact>}
        <Fact k="Price">{price(b.px)}{b.px != null && " a contract"}</Fact>
        <Fact k="Kalshi fee">{money(b.fees)}</Fact>
        {b.combo && <Fact k="Needs to hit">{missWords(b.miss)}</Fact>}
        {b.made != null && <Fact k="Made so far by selling part">{signedMoney(b.made)}</Fact>}
        {!open && <Fact k="You got back">{money(b.back)}</Fact>}
        {!open && b.c && <Fact k={b.st === "sold" ? "Cashed out" : "Settled"}>{clock(b.c)}</Fact>}
        {!open && <Fact k="Result" tone={b.pl == null ? "text-text-muted" : plColour(b.pl)}>{b.pl == null ? "Not counted" : signedMoney(b.pl)}</Fact>}
      </dl>
      {from && (from.href
        ? <Link href={from.href} className="tap mt-1 inline-flex items-center text-sm font-semibold text-accent-ink">{from.text}</Link>
        : <p className="mt-3 text-sm text-text-muted">{from.text}</p>)}
    </section>
  );
}

/** What it's worth beside what Kalshi would pay this minute. */
function Hold({ d, at, now }: { d: BetDetail; at: BetNow; now: number }) {
  const words = holdWords(d.bet, at);
  const big = "block font-display text-3xl tabular-nums text-text";
  return (
    <section aria-labelledby="bet-hold" data-testid="bet-hold">
      <h2 id="bet-hold" className="font-display text-2xl text-text">Cash out or hold</h2>
      <div className="mt-3 grid grid-cols-2 divide-x divide-border rounded-inner border border-border bg-surface text-sm text-text-muted">
        <p className="p-4"><b className={big}>{at.w === undefined ? "Unknown" : money(at.w)}</b>
          {at.c === undefined ? "Can't be priced right now" : `What it's worth: ${pct(at.c)} of ${money(d.bet.win ?? d.bet.n)}`}</p>
        <p className="p-4"><b className={big}>{at.x === undefined ? "None" : money(at.x)}</b>
          {at.x === undefined ? "No offer posted on Kalshi" : "Kalshi pays now, after its fee"}</p>
      </div>
      {words && <p data-testid="bet-hold-words" className="mt-2.5 rounded-inner bg-pick px-4 py-3.5 text-text">{words}</p>}
      {now - at.at > 12 * 60 && <p role="alert" className="mt-2 text-sm font-semibold text-danger">Prices were last read at {pricedAt(at.at, now)}. They may be out of date.</p>}
    </section>
  );
}

export function MyBetView({ d: raw, night: first, asOf, worth }: { d: BetDetail; night: Night | null; asOf: string; worth: React.ReactNode }) {
  const bets = useMemo(() => [raw], [raw]);
  const { live, now } = useLive(bets, asOf);
  const open = raw.bet.st === "open";
  const [on, setOn] = useState(false);
  const night = useNight(first, open, on);
  const at = open ? night?.bets[raw.bet.k] : undefined;
  const d = withNow(raw, at), b = d.bet;
  const s = standing(d, live, now);
  if (on !== s.playing.length > 0) setOn(s.playing.length > 0);
  s.playing.sort(byChance(at));
  const stands = open ? fate(b, s, at) : undefined;
  const title = stands === "won" ? `Won ${money(b.win ?? 0)}` : stands === "out" ? `Lost ${money(b.risk ?? b.staked)}`
    : at?.c !== undefined ? `${pct(at.c)} to win ${money(b.win ?? b.n)}` : betTitle(b);
  const c = countLegs(d.legs);
  const verdict = cashVerdict(d);
  const say = stands === "won" ? "Kalshi pays when the games are final." : open ? (b.combo ? openNote(s, (at) => startText(at, now)) : betSentence(d)).replace(/\.?$/, ".") : betSentence(d);
  const hold = stands === "on" && at && <Hold d={d} at={at} now={now} />;
  const kalshi = kalshiTickers(b.k);
  const groups = open
    ? [{ title: "Playing now", rows: s.playing }, { title: "Still to come", rows: s.later }, { title: "Already in", rows: s.over }]
    : doneGroups(d);
  return (
    <article data-testid="my-bet-page" data-bet={b.k} data-status={b.st}>
      <Link href="/betting/mybets" data-testid="bet-back" className="tap inline-flex items-center gap-1.5 text-sm font-semibold text-accent-ink">
        <CaretLeft size={16} aria-hidden /> My Bets
      </Link>
      <h1 data-testid="bet-title" className="mt-2 text-balance font-display text-4xl text-text">{title}</h1>
      <p data-testid="bet-say" className="mt-2.5 max-w-measure text-lg text-text-muted">{say}</p>
      {b.note && <p role="alert" data-testid="my-bet-check" className="mt-2 max-w-measure font-semibold text-danger">Check this one on Kalshi: {b.note}.</p>}
      {b.combo && c.n > 0 && (
        <div className="mt-4 max-w-3xl">
          <LegBlocks size="lg" blocks={open ? openBlocks(s) : doneBlocks(c.n, c.hit, c.missed, b.g === "lost")}
                     label={open ? say : `${c.hit} of ${c.n} legs hit`} />
        </div>
      )}
      {verdict && <p data-testid="bet-verdict" className="mt-4 max-w-3xl rounded-inner bg-pick px-4 py-3.5 text-text">{verdict}</p>}
      <div className="mt-8 grid gap-8 lg:grid-bets lg:grid-rows-lead lg:gap-x-14">
        {hold && <div className="lg:col-start-2 lg:row-start-1">{hold}</div>}
        <section aria-labelledby="bet-legs" className={hold ? "lg:col-start-1 lg:row-span-2 lg:row-start-1" : undefined}>
          <h2 id="bet-legs" className="font-display text-2xl text-text">{d.legs.length === 1 ? "What you bet on" : "Legs"}</h2>
          {d.legs.length === 0 && <p className="mt-2 text-text-muted">Kalshi didn&apos;t give this combo&apos;s legs.</p>}
          {groups.map((g) => <Group key={g.title} title={g.title} rows={g.rows} d={d} live={live} now={now} at={at} />)}
        </section>
        <div className={`flex min-w-0 flex-col gap-8 ${hold ? "lg:col-start-2" : ""}`}>
          {worth}
          <TheBet d={d} />
          <a href={comboKalshiUrl(kalshi.event, kalshi.market)} target="_blank" rel="noreferrer" data-testid="bet-kalshi"
             className="tap flex items-center justify-center rounded-inner bg-accent px-4 font-semibold text-on-accent">Open on Kalshi</a>
        </div>
      </div>
    </article>
  );
}
