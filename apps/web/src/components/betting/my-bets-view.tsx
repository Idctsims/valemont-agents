"use client";

import { CaretDown } from "@phosphor-icons/react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { LegBlocks, LegItem, MoneyLine, doneBlocks, openBlocks, plColour, useLive } from "@/components/betting/bet-pieces";
import { startText } from "@/components/betting/parlay-card";
import { Segmented } from "@/components/betting/segmented";
import {
  PAGE_BETS, PERIODS, SHOWS, betTitle, byCloseness, curvePoints, dayName, doneLine, money, openNote, shortDay, signedMoney, standing,
  stateLine, subject, type BetDay, type BetDetail, type DoneBet, type MyBetsHome, type Period, type Show,
} from "@/lib/betting/my-bets";
import type { GameLive } from "@/lib/betting/parlays";

// My Bets (the approved mock, design-mocks/my-bets-mock.html): the owner's real
// Kalshi bets and what they made. The profit line falls in small steps and jumps
// on a win; every bet shows one block per leg. Every figure is the database's.

const PERIOD: Record<Period, string> = { week: "Week", month: "Month", all: "All" };
const SHOW: Record<Show, string> = { all: "All", won: "Won", cash: "Cashed out", lost: "Lost" };
const NONE: Record<Show, string> = { all: "No bet has finished yet.", won: "No bet has won yet.", cash: "You haven't cashed one out yet.", lost: "No bet has lost." };
const OPEN_ROWS = 4;

const betHref = (k: string) => `/betting/mybets/${encodeURIComponent(k)}`;
const listHref = (show: Show, limit: number) => {
  const q = new URLSearchParams({ ...(show !== "all" ? { show } : {}), ...(limit > PAGE_BETS ? { n: String(limit) } : {}) }).toString();
  return `/betting/mybets${q ? `?${q}` : ""}`;
};

function Profit({ page }: { page: MyBetsHome }) {
  const [period, setPeriod] = useState<Period>("all");
  const [at, setAt] = useState<number | null>(null);
  const t = page.totals[period];
  const pts = useMemo(() => curvePoints(page.curve, page.today, period), [page.curve, page.today, period]);
  const line = useMemo(() => pts.map((p, i) => ({ x: (i + 0.5) / pts.length, y: p.v })), [pts]);
  const best = pts.reduce((a, p, i) => ((p.up ?? 0) > (pts[a]?.up ?? 0) ? i : a), 0);
  const bestUp = pts[best]?.up;
  const wins = pts.flatMap((p, i) => (p.up ? [i] : []));
  // Every winning day gets a dot while there is room for them; over a long stretch, the best one.
  const dots = (pts.length <= 35 ? wins : bestUp ? [best] : []).map((i) => ({ i, tone: "hit" as const }));
  const read = at === null ? undefined : pts[at];
  const when = read ? `Through ${dayName(read.d)}, ${signedMoney(read.pl)} that day`
    : period === "week" ? "Last 7 days" : period === "month" ? "Last 30 days" : `Since ${shortDay(pts[0].d)}`;
  return (
    <section aria-label="Profit" data-testid="my-bets-total" data-period={period}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div>
          <p data-testid="my-bets-pl" className="font-display text-display tabular-nums text-text lg:text-4xl">{signedMoney(read ? read.v : t.pl)}</p>
          <p aria-live="off" className="mt-1.5 text-sm text-text-muted">{when}</p>
        </div>
        <div className="w-full sm:w-auto">
          <Segmented label="Profit over" options={PERIODS} value={period} name={(p) => PERIOD[p]} testid="my-bets-period"
                     onChange={(p) => { setPeriod(p); setAt(null); }} />
        </div>
      </div>
      {t.n > 0 ? (
        <>
          <MoneyLine points={line} steps dots={dots} tag={bestUp ? { i: best, text: `${signedMoney(bestUp)} win` } : undefined}
                     left={shortDay(pts[0].d)} right="Today" zero="Even" onRead={setAt} className="mt-3 h-56 lg:h-72"
                     label={`Profit over time, ${signedMoney(t.pl)} in all`} />
          <p data-testid="my-bets-flow" className="mt-2 text-sm text-text-muted">
            You put in {money(t.staked)} on {t.n} bet{t.n === 1 ? "" : "s"} and got {money(t.back)} back.
          </p>
        </>
      ) : <p className="mt-4 text-lg text-text">No bet finished in this time.</p>}
    </section>
  );
}

function OpenBet({ d, live, now }: { d: BetDetail; live: Record<string, GameLive>; now: number }) {
  const s = standing(d, live, now);
  const note = openNote(s, (at) => startText(at, now));
  const rows = (s.playing.length ? s.playing : s.later).slice(0, s.playing.length ? OPEN_ROWS : 2);
  return (
    <li data-testid="my-bet" data-bet={d.bet.k} data-status="open" className="rounded-inner border border-border bg-surface px-4 pt-4">
      <h3 className="font-display text-2xl text-text"><Link href={betHref(d.bet.k)} className="hover:underline">{betTitle(d.bet)}</Link></h3>
      <div className="mt-3"><LegBlocks blocks={openBlocks(s)} label={note} /></div>
      <p className="mt-2 text-sm text-text-muted">{d.bet.combo ? note : subject(d.bet)}</p>
      {d.bet.note && <Check />}
      <ul className="mt-1">{rows.map(([l, st]) => <LegItem key={`${l.m}-${l.side}`} leg={l} st={st} d={d} live={live} now={now} />)}</ul>
      <Link href={betHref(d.bet.k)} data-testid="my-bet-open"
            className="tap mt-1 flex items-center border-t border-border text-sm font-semibold text-accent-ink">
        {d.legs.length > 1 ? `See all ${d.legs.length} legs` : "See the bet"}
      </Link>
    </li>
  );
}

function Check() {
  return <p data-testid="my-bet-check" className="mt-1 text-sm font-semibold text-danger">Check this one on Kalshi</p>;
}

const amount = (b: DoneBet) => (b.pl == null ? "Not counted" : signedMoney(b.pl));
const blocksLabel = (b: DoneBet) => `${b.hit ?? 0} of ${b.n} legs hit`;

function UpCard({ b }: { b: DoneBet }) {
  return (
    <li data-testid="my-bet" data-bet={b.k} data-status={b.st}>
      <Link href={betHref(b.k)} className="my-1.5 block rounded-inner border border-border bg-surface px-4 py-3.5 transition-colors hover:border-text-muted">
        <span className="flex items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="block font-semibold text-text">{b.g === "won" ? "Won" : "Cashed out"}</span>
            <span className="block text-sm text-text-muted">{doneLine(b)}</span>
          </span>
          <span data-testid="my-bet-pl" className={`shrink-0 font-mono text-xl font-semibold tabular-nums ${b.pl == null ? "text-text-muted" : plColour(b.pl)}`}>{amount(b)}</span>
        </span>
        {b.note && <Check />}
        {!!b.n && <span className="mt-2.5 block"><LegBlocks blocks={doneBlocks(b.n, b.hit ?? 0, b.missed ?? 0, false)} label={blocksLabel(b)} /></span>}
      </Link>
    </li>
  );
}

function LostRow({ b }: { b: DoneBet }) {
  const known = !!b.n && (b.hit ?? 0) + (b.missed ?? 0) === b.n;
  return (
    <li data-testid="my-bet" data-bet={b.k} data-status={b.st} className="border-t border-border">
      <Link href={betHref(b.k)} className={`tap items-center gap-3 py-2 text-sm hover:bg-surface-2 ${b.n ? "grid grid-lost" : "flex justify-between"}`}>
        {!!b.n && <LegBlocks size="sm" blocks={doneBlocks(b.n, b.hit ?? 0, b.missed ?? 0, true)} label={blocksLabel(b)} />}
        <span className="min-w-0 text-text-muted">
          {known ? `${b.hit} of ${b.n} hit` : b.n ? `${b.n} legs` : subject(b)}
          {b.note && <span className="block font-semibold text-danger">Check this one on Kalshi</span>}
        </span>
        <span data-testid="my-bet-pl" className="font-mono tabular-nums text-text">{amount(b)}</span>
      </Link>
    </li>
  );
}

function Day({ d, open: startOpen }: { d: BetDay; open: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const up = d.bets.filter((b) => b.g !== "lost");
  const lost = byCloseness(d.bets.filter((b) => b.g === "lost"));
  const solo = up.length === 0;
  return (
    <section aria-label={dayName(d.d)} data-testid="my-bets-day" data-day={d.d}>
      {!solo && (
        <h3 className="flex items-baseline justify-between gap-4 pb-1 pt-5 font-semibold text-text">
          <span>{dayName(d.d)}</span><span className="font-mono tabular-nums">{signedMoney(d.pl)}</span>
        </h3>
      )}
      {up.length > 0 && <ul>{up.map((b) => <UpCard key={b.k} b={b} />)}</ul>}
      {lost.length > 0 && (
        <>
          <button type="button" aria-expanded={open} data-testid="my-bets-lost" onClick={() => setOpen(!open)}
                  className={`flex min-h-12 w-full items-center justify-between gap-4 text-left ${solo ? "border-b border-border text-text" : "text-text-muted"}`}>
            <span className="flex items-center gap-2.5">
              {solo && <span className="font-semibold">{dayName(d.d)}</span>}
              <span className="text-text-muted">{d.lost_n} lost</span>
              <CaretDown size={14} aria-hidden className={`text-text-muted transition-transform ${open ? "rotate-180" : ""}`} />
            </span>
            <span className="font-mono tabular-nums">{signedMoney(d.lost_pl)}</span>
          </button>
          {open && <ul>{lost.map((b) => <LostRow key={b.k} b={b} />)}</ul>}
        </>
      )}
    </section>
  );
}

function History({ page, show, limit }: { page: MyBetsHome; show: Show; limit: number }) {
  return (
    <section aria-labelledby="my-bets-history">
      <h2 id="my-bets-history" className="font-display text-2xl text-text">History</h2>
      <nav aria-label="Show" className="mt-3 flex flex-wrap gap-1.5">
        {SHOWS.map((s) => (
          <Link key={s} href={listHref(s, PAGE_BETS)} replace scroll={false} data-testid={`my-bets-show-${s}`} aria-current={s === show ? "true" : undefined}
                className={`tap inline-flex items-center gap-1.5 whitespace-nowrap rounded-pill border px-3 text-sm ${
                  s === show ? "border-accent bg-accent text-on-accent" : "border-border text-text hover:border-text-muted"}`}>
            {SHOW[s]} <span className="font-mono text-xs tabular-nums">{page.counts[s]}</span>
          </Link>
        ))}
      </nav>
      {page.days.length === 0 && <p className="mt-5 text-text-muted">{NONE[show]}</p>}
      <div className="mt-1">{page.days.map((d) => <Day key={`${show}-${d.d}`} d={d} open={show === "lost"} />)}</div>
      {page.more && (
        <Link href={listHref(show, limit + 120)} replace scroll={false} data-testid="my-bets-older"
              className="tap mt-2 flex items-center border-t border-border text-sm font-semibold text-accent-ink">Show older days</Link>
      )}
    </section>
  );
}

function Fact({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <li className="flex items-baseline justify-between gap-4 border-b border-border py-3 text-text">
      <span>{k}</span><span className="whitespace-nowrap font-mono tabular-nums">{children}</span>
    </li>
  );
}

function StandsOut({ f }: { f: MyBetsHome["facts"] }) {
  return (
    <section aria-labelledby="my-bets-facts">
      <h2 id="my-bets-facts" className="font-display text-2xl text-text">What stands out</h2>
      <ul data-testid="my-bets-facts" className="mt-1.5">
        {f.near_of > 0 && <Fact k="Lost by a single leg">{f.near} of {f.near_of}</Fact>}
        {f.cash_n > 0 && <Fact k={`Profit from ${f.cash_n} cash-out${f.cash_n === 1 ? "" : "s"}`}>{signedMoney(f.cash_pl)}</Fact>}
        {f.best && (
          <Fact k={`Best bet${f.best.n ? `, ${f.best.n} leg${f.best.n === 1 ? "" : "s"}` : ""}`}>
            <Link href={betHref(f.best.k)} className="text-accent-ink hover:underline">{signedMoney(f.best.pl)}</Link>
          </Fact>
        )}
        <Fact k="Kalshi fees paid">{money(f.fees)}</Fact>
      </ul>
    </section>
  );
}

export function MyBetsView({ page, show, limit }: { page: MyBetsHome; show: Show; limit: number }) {
  const { live, now } = useLive(page.open, page.as_of);
  const state = stateLine(page.state, page.as_of);
  const empty = page.open.length === 0 && page.counts.all === 0;
  return (
    <div data-testid="my-bets-page" data-state={page.state.s}>
      <h1 className="sr-only">My Bets</h1>
      {empty ? (
        <p data-testid="my-bets-empty" className="text-lg text-text">
          {page.state.s === "connected" ? "No Kalshi bets yet. Each one shows up here a few minutes after you place it."
            : "Your bets show up here once Kalshi has been read."}
        </p>
      ) : page.counts.all > 0 && <Profit page={page} />}
      <p data-testid="my-bets-state" role={state.bad ? "alert" : undefined}
         className={`mt-2 text-sm ${state.bad ? "font-semibold text-danger" : "text-text-muted"}`}>{state.text}</p>
      {page.checks > 0 && (
        <p data-testid="my-bets-checks" className="mt-2 text-sm font-semibold text-danger">
          {page.checks === 1 ? "1 bet doesn't" : `${page.checks} bets don't`} match Kalshi&apos;s own figures.
          {page.uncounted > 0 && ` ${page.uncounted === page.checks ? (page.checks === 1 ? "It isn't" : "They aren't") : `${page.uncounted} of them ${page.uncounted === 1 ? "isn't" : "aren't"}`} in the total.`}
        </p>
      )}
      {!empty && (
        <div className="mt-9 grid gap-9 lg:grid-bets lg:items-start lg:gap-x-14">
          <div className="flex min-w-0 flex-col gap-9 lg:col-start-2">
          {page.open.length > 0 && (
            <section aria-labelledby="my-bets-open">
              <h2 id="my-bets-open" className="font-display text-2xl text-text">Open now</h2>
              <ul className="mt-3.5 flex flex-col gap-3.5">
                {page.open.map((d) => <OpenBet key={d.bet.k} d={d} live={live} now={now} />)}
              </ul>
            </section>
          )}
          {page.counts.all > 0 && <StandsOut f={page.facts} />}
          </div>
          <div className="min-w-0 lg:col-start-1 lg:row-start-1"><History page={page} show={show} limit={limit} /></div>
        </div>
      )}
    </div>
  );
}
