"use client";

import Link from "next/link";
import { useState } from "react";

import { Segmented } from "@/components/betting/segmented";
import {
  PERIODS, clock, dayName, legWords, missWords, money, price, signedMoney, stateLine, statusWord, subtitle, ticketWords, title,
  type MyBet, type MyBetsPage, type Period,
} from "@/lib/betting/my-bets";

// My Bets (docs/superpowers/specs/2026-12-28-my-bets-kalshi-design.md §5): the
// owner's real Kalshi bets and what they made. Real money, so a loss is in the
// loss colour. Every figure is the database's; nothing is added up here.

const PERIOD: Record<Period, string> = { week: "This week", month: "Month", all: "All time" };
const NONE: Record<Period, string> = {
  week: "No bet has finished this week.", month: "No bet has finished this month.", all: "No bet has finished yet.",
};
const plColour = (x: number) => (x < 0 ? "text-danger" : "text-text");

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-border py-2 last:border-b-0">
      <dt className="text-sm text-text-muted">{k}</dt>
      <dd className="text-right font-mono text-sm tabular-nums text-text">{v}</dd>
    </div>
  );
}

function BetRow({ b }: { b: MyBet }) {
  const sub = subtitle(b);
  const from = ticketWords(b.ticket);
  const open = b.st === "open";
  return (
    <li data-testid="my-bet" data-bet={b.k} data-status={b.st} className="border-b border-border last:border-b-0">
      <details className="group">
        <summary className="tap flex cursor-pointer list-none items-start justify-between gap-3 py-3">
          <span className="min-w-0">
            <span className="block text-pretty font-semibold text-text">{title(b)}</span>
            {sub && <span className="block text-sm text-text-muted">{sub}</span>}
            {from && <span className="block text-sm text-text-muted">{from.text}</span>}
            {b.note && (
              <span data-testid="my-bet-check" className="label-mono mt-1 inline-block rounded-tile bg-danger-fill px-1.5 text-danger">Check on Kalshi</span>
            )}
          </span>
          <span className="shrink-0 text-right">
            {open ? (
              <span className="block font-mono text-sm tabular-nums text-text">{money(b.risk ?? 0)} → {money(b.win ?? 0)}</span>
            ) : (
              <span data-testid="my-bet-pl" className={`block font-mono text-base tabular-nums ${b.pl == null ? "text-text-muted" : plColour(b.pl)}`}>
                {b.pl == null ? "Not counted" : signedMoney(b.pl)}
              </span>
            )}
            <span className="block text-xs text-text-muted">
              {open ? "if it hits" : `${statusWord(b.st)} · ${money(b.staked)} → ${money(b.back)}`}
            </span>
          </span>
        </summary>
        <div className="pb-4" data-testid="my-bet-details">
          {b.note && <p className="mb-2 text-sm text-text">{b.note}.</p>}
          {b.combo && (
            <>
              <p className="text-sm text-text-muted">{missWords(b.miss)}</p>
              {b.legs?.length ? (
                <ul className="mt-1">
                  {b.legs.map((l) => {
                    const w = legWords(l);
                    return (
                      <li key={`${l.m}-${l.s}`} className="flex gap-3 border-b border-border py-2 last:border-b-0">
                        <span className="w-8 shrink-0 font-mono text-sm text-text-muted">{w.side}</span>
                        <span className="min-w-0 break-words text-sm text-text">{w.text}
                          {w.game && <span className="block text-text-muted">{w.game}</span>}</span>
                      </li>
                    );
                  })}
                </ul>
              ) : <p className="mt-1 text-sm text-text-muted">Kalshi didn&apos;t give this combo&apos;s legs.</p>}
            </>
          )}
          <dl className="mt-1">
            <Row k="Contracts" v={b.n.toLocaleString("en-US", { maximumFractionDigits: 2 })} />
            <Row k="Average price" v={price(b.px)} />
            <Row k="Staked, fees in" v={money(b.staked)} />
            <Row k="Fees" v={money(b.fees)} />
            {b.back > 0 && <Row k="Got back" v={money(b.back)} />}
            {b.made != null && <Row k="Made so far by selling part" v={signedMoney(b.made)} />}
            {b.o && <Row k="Placed" v={clock(b.o)} />}
            {b.c && <Row k={b.st === "sold" ? "Sold" : "Settled"} v={clock(b.c)} />}
          </dl>
          {from?.href && (
            <Link href={from.href} className="tap mt-1 inline-flex items-center text-sm font-semibold text-accent-ink">See that day&apos;s tickets</Link>
          )}
        </div>
      </details>
    </li>
  );
}

export function MyBetsView({ page }: { page: MyBetsPage }) {
  const [period, setPeriod] = useState<Period>("week");
  const t = page.totals[period];
  const state = stateLine(page.state, page.as_of);
  const empty = page.open.length === 0 && page.days.length === 0;
  return (
    <section aria-labelledby="my-bets-h" data-testid="my-bets-page" data-state={page.state.s} className="max-w-3xl">
      <p className="label-mono text-text-muted">Real money</p>
      <h1 id="my-bets-h" className="mt-1 font-display text-3xl text-text">My Bets</h1>
      <p data-testid="my-bets-state" role={state.bad ? "alert" : undefined}
         className={`mt-2 text-sm ${state.bad ? "font-semibold text-danger" : "text-text-muted"}`}>{state.text}</p>
      {empty ? (
        <p data-testid="my-bets-empty" className="mt-6 border-t border-border pt-4 text-lg text-text">
          {page.state.s === "connected" ? "No Kalshi bets yet. Each one shows up here a few minutes after you place it."
            : "Your bets show up here once Kalshi has been read."}
        </p>
      ) : (
        <>
          <div className="mt-6">
            <Segmented label="Totals for" options={PERIODS} value={period} name={(p) => PERIOD[p]} testid="my-bets-period" onChange={setPeriod} />
          </div>
          <div className="mt-5" data-testid="my-bets-total" data-period={period}>
            {page.checks > 0 && (
              <p data-testid="my-bets-checks" className="mb-3 text-sm font-semibold text-danger">
                {page.checks === 1 ? "1 bet doesn't" : `${page.checks} bets don't`} match Kalshi&apos;s own figures.
                {page.uncounted > 0 && ` ${page.uncounted === page.checks ? (page.checks === 1 ? "It isn't" : "They aren't") : `${page.uncounted} of them ${page.uncounted === 1 ? "isn't" : "aren't"}`} in the total.`}
              </p>
            )}
            {t.n === 0 ? <p className="text-lg text-text">{NONE[period]}</p> : (
              <>
                <p data-testid="my-bets-pl" className={`font-display text-4xl ${plColour(t.pl)}`}>{signedMoney(t.pl)}</p>
                <p className="mt-1 text-sm text-text-muted">after {money(t.fees)} in fees</p>
                <p className="mt-2 text-sm text-text">
                  Staked {money(t.staked)} · Got back {money(t.back)} · {t.n} finished, {t.won} made money
                </p>
              </>
            )}
          </div>
          {page.open.length > 0 && (
            <section aria-labelledby="my-bets-open" className="mt-8">
              <header className="flex items-baseline justify-between gap-4 border-b border-text pb-2">
                <h2 id="my-bets-open" className="font-semibold text-text">Open · {page.open.length}</h2>
                <span className="font-mono text-sm tabular-nums text-text-muted">{money(page.risk)} at risk</span>
              </header>
              <ul>{page.open.map((b) => <BetRow key={b.k} b={b} />)}</ul>
            </section>
          )}
          {page.days.map((d) => (
            <section key={d.d} aria-label={dayName(d.d)} className="mt-8" data-testid="my-bets-day" data-day={d.d}>
              <header className="flex items-baseline justify-between gap-4 border-b border-text pb-2">
                <h2 className="font-semibold text-text">{dayName(d.d)}</h2>
                <span className={`font-mono text-sm tabular-nums ${plColour(d.pl)}`}>{signedMoney(d.pl)}</span>
              </header>
              <ul>{d.bets.map((b) => <BetRow key={b.k} b={b} />)}</ul>
            </section>
          ))}
          {page.more && <p className="mt-6 text-sm text-text-muted">Older bets aren&apos;t listed here. The totals include them.</p>}
        </>
      )}
    </section>
  );
}
