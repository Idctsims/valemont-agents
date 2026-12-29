"use client";

import { CaretDown } from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";

import { readBetLegs, setAlertStep } from "@/app/(app)/betting/mybets/actions";
import { LegItem, MoneyLine, plColour, useLive, useNight } from "@/components/betting/bet-pieces";
import { ItemFace, LegFaces, blankFaces, doneFaces, openFaces } from "@/components/betting/leg-faces";
import { LiveGraph, Told, useLines } from "@/components/betting/live-graph";
import { startText } from "@/components/betting/parlay-card";
import { RefreshBets } from "@/components/betting/refresh-bets";
import { Segmented } from "@/components/betting/segmented";
import {
  ALERT_STEPS, alertWords, clockAt, livePage, lostToday, pct, playWords, pricedAt, type AlertStep, type LiveBet, type LivePage, type Night, type Ride,
} from "@/lib/betting/live-bets";
import { addUp, diedAt, drawn, lastBy, putIn, secs, timesPut, valueAt, type GraphBet, type Lines, type Tonight as TonightData } from "@/lib/betting/live-graph";
import {
  PAGE_BETS, PERIODS, SHOWS, betTitle, byCloseness, curvePoints, dayName, doneLine, money, openNote, shortDay, signedMoney,
  stateLine, subject, type BetDay, type BetDetail, type BetLeg, type DoneBet, type MyBetsHome, type Period, type Show,
} from "@/lib/betting/my-bets";
import { type GameLive } from "@/lib/betting/parlays";

// My Bets (the approved mock, design-mocks/my-bets-mock.html): the owner's real
// Kalshi bets and what they made. The profit line falls in small steps and jumps
// on a win; every bet shows its legs as faces. While a leg of an open bet is playing, the
// page opens on what the bets are worth right now (design-mocks/live-mock.html).
// Every figure is the database's.

const PERIOD: Record<Period, string> = { week: "Week", month: "Month", all: "All" };
const SHOW: Record<Show, string> = { all: "All", won: "Won", cash: "Cashed out", lost: "Lost" };
const NONE: Record<Show, string> = { all: "No bet has finished yet.", won: "No bet has won yet.", cash: "You haven't cashed one out yet.", lost: "No bet has lost." };

const betHref = (k: string) => `/betting/mybets/${encodeURIComponent(k)}`;
const listHref = (show: Show, limit: number) => {
  const q = new URLSearchParams({ ...(show !== "all" ? { show } : {}), ...(limit > PAGE_BETS ? { n: String(limit) } : {}) }).toString();
  return `/betting/mybets${q ? `?${q}` : ""}`;
};

function Profit({ page, refresh }: { page: MyBetsHome; refresh?: React.ReactNode }) {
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
        {refresh}
        <div className="w-full">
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

const pOf = (x: LiveBet, l: BetLeg) => x.now?.l[`${l.m}:${l.side}`];

/** What a bet is worth, beside what Kalshi would pay for it this minute. */
function Foot({ x }: { x: LiveBet }) {
  if (x.fate === "won") return <p className="border-t border-hit px-4 py-3 text-sm text-text">Kalshi pays when the games are final</p>;
  if (!x.now) return null;
  return (
    <p data-testid="my-bet-worth" className="flex flex-wrap justify-between gap-x-4 rounded-b-inner bg-surface-2 px-4 py-3 text-sm text-text">
      <span>{x.now.w === undefined ? "Can't be priced right now" : <>Worth <b className="font-semibold tabular-nums">{money(x.now.w)}</b></>}</span>
      {x.now.x === undefined ? <span className="text-text-muted">No offer posted</span>
        : <span>Kalshi pays now <b className="font-semibold tabular-nums">{money(x.now.x)}</b></span>}
    </p>
  );
}

/** An open bet: its chance, its legs, and the legs most likely to lose it. The whole card opens it. */
function OpenBet({ x, live, now, ready }: { x: LiveBet; live: Record<string, GameLive>; now: number; ready: boolean }) {
  const { d, s, fate } = x, b = d.bet, won = fate === "won";
  const note = openNote(s, (at) => startText(at, now));
  const from = s.playing.length ? s.playing : s.later;
  const rows = won ? [] : from.slice(0, 2);
  return (
    <li data-testid="my-bet" data-bet={b.k} data-status="open" data-fate={fate}
        className={`relative rounded-inner border transition-colors ${won ? "border-hit bg-pick" : "border-border bg-surface hover:border-text-muted"}`}>
      <div className="px-4 pb-3 pt-4">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="font-display text-2xl text-text">
            <Link href={betHref(b.k)} data-testid="my-bet-open" className="after:absolute after:inset-0 after:rounded-inner">
              {won ? `Won ${money(b.win ?? 0)}` : betTitle(b)}
            </Link>
          </h3>
          {!won && x.now?.c !== undefined && (
            <p data-testid="my-bet-chance" className="shrink-0 font-display text-2xl tabular-nums text-text">{pct(x.now.c)}<span className="sr-only"> chance</span></p>
          )}
        </div>
        <div className="mt-3.5"><LegFaces items={openFaces(s)} label={note} d={d} live={live} ready={ready} /></div>
        <p className="mt-2 text-sm text-text-muted">{b.combo ? note : subject(b)}</p>
        {b.note && <Check />}
        {rows.length > 0 && <ul className="mt-1">{rows.map(([l, st]) => <LegItem key={`${l.m}-${l.side}`} leg={l} st={st} d={d} live={live} now={now} p={pOf(x, l)} />)}</ul>}
      </div>
      <Foot x={x} />
    </li>
  );
}

// --------------------------------------------------------------------------- while games are on

const NO_LINES: Lines = {};

/** What the open bets have been worth tonight, with the ones that already lost still in it. */
function useTonight(page: LivePage, night: Night | null, tonight: TonightData | null, now: number) {
  const lines = useLines(tonight?.lines ?? NO_LINES, night?.bets);
  return useMemo(() => {
    if (!tonight) return null;
    const had = new Set(tonight.plays.map((p) => p.id));
    const plays = [...tonight.plays, ...(night?.night ?? []).filter((p) => !had.has(p.id))].sort((a, b) => a.at - b.at);
    const on = page.bets.filter((x) => x.now?.w !== undefined || x.fate === "won"), all = [...on, ...page.out];
    const open = all.map(({ d, fate }): GraphBet => ({
      k: d.bet.k, put: putIn(d.bet), opened: secs(d.bet.o), ...(fate === "out" ? { died: diedAt(d.legs, d.bet.miss ?? 0, plays, now) } : {}),
    }));
    // One that has only just closed can be in both lists.
    const bets = [...open, ...tonight.lost.filter((b) => !open.some((o) => o.k === b.k))];
    const starts = [...all.flatMap((x) => x.d.legs.map((l) => l.start)).filter((t) => t !== undefined && t >= tonight.from), plays[0]?.at];
    const points = drawn(addUp(bets, lines, tonight.from), starts, { t: now, v: page.worth });
    return points && { points, plays, put: bets.reduce((n, b) => n + b.put, 0), lost: bets.length - on.length, paid: tonight.paid };
  }, [page, night, tonight, lines, now]);
}

function Hero({ page, night, tonight, lost, live, now, refresh }: {
  page: LivePage; night: Night | null; tonight: TonightData | null; lost: BetDetail[]; live: Record<string, GameLive>; now: number; refresh: React.ReactNode;
}) {
  const [at, setAt] = useState<number | null>(null);
  const n = page.bets.length - page.unpriced;
  const g = useTonight(page, night, tonight, now);
  const legs = useMemo(() => [...[...page.bets, ...page.out].map((x) => x.d), ...lost].flatMap((d) => d.legs.map((leg) => ({ d, leg }))), [page, lost]);
  const v = g && at !== null ? valueAt(g.points, at) : page.worth;
  const back = g !== null && at !== null;
  const play = g ? lastBy(g.plays, at ?? now) : night?.night[0];
  return (
    <section aria-label="Right now" data-testid="live-now">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
        <p data-testid="live-worth" className="font-display text-display tabular-nums text-text">{n ? money(v) : "No price yet"}</p>
        {refresh}
      </div>
      <p data-testid="live-say" className="mt-1.5 min-h-14 max-w-measure text-lg text-text-muted">
        {back ? `At ${pricedAt(at, now)}, ${timesPut(v, g.put)}.` : (
          <>
            {n > 0 && `What your ${n === 1 ? "open bet is" : `${n} open bets are`} worth right now. You put in ${money(g ? g.put : page.staked)}`}
            {n > 0 && (g && g.lost > 0 ? `, counting ${g.lost === 1 ? "1 bet" : `${g.lost} bets`} that lost tonight.` : ".")}
            {g && g.paid > 0 && ` ${g.paid === 1 ? "1 bet that already finished isn't" : `${g.paid} bets that already finished aren't`} in this.`}
            {page.unpriced > 0 && ` ${page.unpriced === 1 ? "1 bet" : `${page.unpriced} bets`} can't be priced right now.`}
          </>
        )}
      </p>
      {page.stale !== undefined && (
        <p role="alert" data-testid="live-stale" className="mt-1.5 font-semibold text-danger">Prices were last read at {pricedAt(page.stale, now)}. They may be out of date.</p>
      )}
      {g && n > 0 && <div className="mt-2"><LiveGraph points={g.points} put={g.put} plays={g.plays} legs={legs} live={live} running label="What your bets have been worth tonight" at={at} onAt={setAt} /></div>}
      <Told play={play} now={now} legs={legs} live={live} none={back ? "Nothing had moved your bets yet." : "Updates as each play happens."} testid="live-last" />
    </section>
  );
}

function Riding({ ride, live, now }: { ride: Ride[]; live: Record<string, GameLive>; now: number }) {
  return (
    <section aria-labelledby="live-ride">
      <h2 id="live-ride" className="font-display text-2xl text-text">Most riding on</h2>
      <ul data-testid="live-ride" className="mt-1">
        {ride.map((r) => (
          <LegItem key={`${r.leg.m}-${r.leg.side}`} leg={r.leg} st={r.st} d={r.d} live={live} now={now} end={(
            <span className="block text-right"><b className="block font-mono text-lg font-semibold tabular-nums text-text">{money(r.v)}</b>
              <span className="text-xs text-text-muted">in {r.n} bet{r.n === 1 ? "" : "s"}</span></span>
          )} />
        ))}
      </ul>
    </section>
  );
}

const PLAYS = 6;

function Tonight({ night, bets }: { night: Night; bets: LiveBet[] }) {
  const [all, setAll] = useState(false);
  const legs = bets.flatMap((x) => x.d.legs.map((leg) => ({ d: x.d, leg })));
  return (
    <section aria-labelledby="live-tonight">
      <h2 id="live-tonight" className="font-display text-2xl text-text">Tonight so far</h2>
      {night.night.length === 0 && <p className="mt-2 text-text-muted">Nothing has moved your bets yet.</p>}
      <ol data-testid="live-tonight" className="mt-1.5">
        {night.night.slice(0, all ? undefined : PLAYS).map((p) => {
          const w = playWords(p, legs);
          return (
            <li key={p.id} className="flex items-baseline gap-3 border-b border-border py-2.5 text-text">
              <time dateTime={new Date(p.at * 1000).toISOString()} className="w-16 shrink-0 text-sm tabular-nums text-text-muted">{clockAt(p.at)}</time>
              <span className="min-w-0 flex-1">{w.text}{w.detail && <span className="block text-sm text-text-muted">{w.detail}</span>}</span>
              <span className={`shrink-0 font-mono font-semibold tabular-nums ${plColour(p.d)}`}>{signedMoney(p.d)}</span>
            </li>
          );
        })}
      </ol>
      {!all && night.night.length > PLAYS && (
        <button type="button" onClick={() => setAll(true)} className="tap text-sm font-semibold text-accent-ink">Show all {night.night.length}</button>
      )}
    </section>
  );
}

/** Bets that can no longer win, until Kalshi closes them and they join the history. */
function Out({ page, home }: { page: LivePage; home: MyBetsHome }) {
  const lost = lostToday(home);
  if (!page.out.length && !lost) return null;
  return (
    <section aria-labelledby="live-out" className="mt-3.5 rounded-inner border border-border px-4 py-3">
      <h3 id="live-out" className="font-semibold text-text">Out today</h3>
      <ul data-testid="live-out">
        {page.out.map(({ d, s }) => (
          <li key={d.bet.k} data-testid="my-bet" data-bet={d.bet.k} data-status="open" data-fate="out">
            <Link href={betHref(d.bet.k)} className="tap flex items-center justify-between gap-4 text-sm text-text-muted hover:underline">
              <span>{d.bet.combo ? openNote({ ...s, playing: [], later: [...s.later, ...s.playing] }, () => "").replace(/, next game $/, "") : subject(d.bet)}</span>
              <span className="font-mono tabular-nums text-text">{signedMoney(-(d.bet.risk ?? d.bet.staked))}</span>
            </Link>
          </li>
        ))}
        {lost && (
          <li><a href="#my-bets-history" className="tap flex items-center justify-between gap-4 text-sm text-text-muted hover:underline">
            <span>{lost.n} finished bet{lost.n === 1 ? "" : "s"} lost</span><span className="font-mono tabular-nums text-text">{signedMoney(lost.pl)}</span>
          </a></li>
        )}
      </ul>
    </section>
  );
}

function Check() {
  return <p data-testid="my-bet-check" className="mt-1 text-sm font-semibold text-danger">Check this one on Kalshi</p>;
}

const amount = (b: DoneBet) => (b.pl == null ? "Not counted" : signedMoney(b.pl));
const legsLabel = (b: DoneBet) => `${b.hit ?? 0} of ${b.n} legs hit`;
type DoneProps = { b: DoneBet; d?: BetDetail; live: Record<string, GameLive> };

function UpCard({ b, d, live }: DoneProps) {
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
        {!!b.n && <div className="mt-3"><LegFaces items={d ? doneFaces(d.legs, false) : blankFaces(b.n, b.hit ?? 0, b.missed ?? 0, false)} label={legsLabel(b)} ready={false} d={d} live={live} /></div>}
      </Link>
    </li>
  );
}

const MISSED = 4;

/** A lost bet on one line: the legs that lost it. */
function LostRow({ b, d, live }: DoneProps) {
  const known = !!b.n && (b.hit ?? 0) + (b.missed ?? 0) === b.n;
  const missed = d ? doneFaces(d.legs.filter((l) => l.res === 0), true) : blankFaces(b.missed ?? 0, 0, b.missed ?? 0, true);
  const shown = missed.length > MISSED ? missed.slice(0, MISSED - 1) : missed;
  return (
    <li data-testid="my-bet" data-bet={b.k} data-status={b.st} className="border-t border-border">
      <Link href={betHref(b.k)} className={`tap items-center gap-3 py-2 text-sm hover:bg-surface-2 ${b.n ? "grid grid-lost" : "flex justify-between"}`}>
        {!!b.n && (
          <span role="img" aria-label={`${missed.length} missed`} className="flex items-center gap-1">
            {shown.map((i) => <span key={i.key} className="w-7.5 shrink-0"><ItemFace item={i} badge={false} d={d} live={live} /></span>)}
            {shown.length < missed.length && <span className="pl-0.5 text-text-muted">+{missed.length - shown.length}</span>}
          </span>
        )}
        <span className="min-w-0 text-text-muted">
          {known ? `${b.hit} of ${b.n} hit` : b.n ? `${b.n} legs` : subject(b)}
          {b.note && <span className="block font-semibold text-danger">Check this one on Kalshi</span>}
        </span>
        <span data-testid="my-bet-pl" className="font-mono tabular-nums text-text">{amount(b)}</span>
      </Link>
    </li>
  );
}

/** The legs of the bets on screen, read once each. */
function useLegs(bets: DoneBet[], wanted: boolean): Record<string, BetDetail> {
  const [got, setGot] = useState<Record<string, BetDetail>>({});
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const ks = wanted ? bets.filter((b) => b.n && !asked.current.has(b.k)).map((b) => b.k) : [];
    if (!ks.length) return;
    ks.forEach((k) => asked.current.add(k));
    void readBetLegs(ks).catch(() => null).then((r) => {
      if (r?.ok) setGot((old) => ({ ...old, ...Object.fromEntries(r.bets.map((d) => [d.bet.k, d])) }));
    });
  }, [bets, wanted]);
  return got;
}

function Day({ d, open: startOpen, asOf }: { d: BetDay; open: boolean; asOf: string }) {
  const [open, setOpen] = useState(startOpen);
  const [near, setNear] = useState(false);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!box.current) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); io.disconnect(); } }, { rootMargin: "200px" });
    io.observe(box.current);
    return () => io.disconnect();
  }, []);
  const { up, lost, shown } = useMemo(() => {
    const up = d.bets.filter((b) => b.g !== "lost"), lost = byCloseness(d.bets.filter((b) => b.g === "lost"));
    return { up, lost, shown: open ? [...up, ...lost] : up };
  }, [d, open]);
  const got = useLegs(shown, near);
  // Photos: every leg of a win, only the misses of a loss.
  const faces = useMemo(() => Object.values(got).map((x) => (x.bet.g === "lost" ? { ...x, legs: x.legs.filter((l) => l.res === 0) } : x)), [got]);
  const { live } = useLive(faces, asOf);
  const solo = up.length === 0;
  return (
    <section ref={box} aria-label={dayName(d.d)} data-testid="my-bets-day" data-day={d.d}>
      {!solo && (
        <h3 className="flex items-baseline justify-between gap-4 pb-1 pt-5 font-semibold text-text">
          <span>{dayName(d.d)}</span><span className="font-mono tabular-nums">{signedMoney(d.pl)}</span>
        </h3>
      )}
      {up.length > 0 && <ul>{up.map((b) => <UpCard key={b.k} b={b} d={got[b.k]} live={live} />)}</ul>}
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
          {open && <ul>{lost.map((b) => <LostRow key={b.k} b={b} d={got[b.k]} live={live} />)}</ul>}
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
      <div className="mt-1">{page.days.map((d) => <Day key={`${show}-${d.d}`} d={d} open={show === "lost"} asOf={page.as_of} />)}</div>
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

/** When the phone says a bet is worth a look (db/113). The owner decides, and sells by hand on Kalshi. */
function Alerts({ first }: { first: AlertStep }) {
  const [step, setStep] = useState(first);
  const [error, setError] = useState("");
  const [saving, start] = useTransition();
  const pick = (to: AlertStep) => {
    if (to === step || saving) return;
    const was = step;
    setStep(to);
    setError("");
    start(async () => {
      const r = await setAlertStep(to).catch(() => null);
      if (r?.ok) return;
      setStep(was);
      setError(r ? r.error : "You're offline. The alert setting didn't save.");
    });
  };
  return (
    <section aria-labelledby="my-bets-alerts" data-testid="my-bets-alerts" aria-busy={saving}>
      <h2 id="my-bets-alerts" className="font-display text-2xl text-text">Cash-out alerts</h2>
      <p aria-live="polite" className="mb-3 mt-1 text-sm text-text-muted">{alertWords(step)}</p>
      <Segmented label="Cash-out alerts" options={ALERT_STEPS} value={step} name={(s) => (s === "0" ? "Off" : `${s}x`)} testid="my-bets-alert" onChange={pick} />
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-danger">{error}</p>}
    </section>
  );
}

export function MyBetsView({ page, night: first, tonight, lost, alerts, show, limit }: {
  page: MyBetsHome; night: Night | null; tonight: TonightData | null; lost: BetDetail[]; alerts: AlertStep | null; show: Show; limit: number;
}) {
  const watched = useMemo(() => [...page.open, ...lost], [page.open, lost]);   // tonight's losses for their faces
  const { live, now, ready } = useLive(watched, page.as_of);
  const [on, setOn] = useState(false);
  const night = useNight(first, page.open.length > 0, on);
  const lp = useMemo(() => livePage(page.open, night, live, now), [page.open, night, live, now]);
  if (on !== lp.playing) setOn(lp.playing);
  const updated = Math.max(secs(page.state.at) ?? 0, ...Object.values(night?.bets ?? {}).map((b) => b.at));
  const refresh = <RefreshBets updated={updated || undefined} now={now} />;
  const state = stateLine(page.state, page.as_of);
  const empty = page.open.length === 0 && page.counts.all === 0;
  const bets = lp.bets.length > 0 && (
    <ul className="mt-3.5 flex flex-col gap-3.5">{lp.bets.map((x) => <OpenBet key={x.d.bet.k} x={x} live={live} now={now} ready={ready} />)}</ul>
  );
  const open = page.open.length > 0 && (
    <section aria-labelledby="my-bets-open">
      <h2 id="my-bets-open" className="font-display text-2xl text-text">{lp.playing ? "Your bets" : "Open now"}</h2>
      {bets}
      <Out page={lp} home={lp.playing ? page : { ...page, days: [] }} />
    </section>
  );
  const status = (
    <>
      <p data-testid="my-bets-state" role={state.bad ? "alert" : undefined}
         className={`mt-2 text-sm ${state.bad ? "font-semibold text-danger" : "text-text-muted"}`}>{state.text}</p>
      {page.checks > 0 && (
        <p data-testid="my-bets-checks" className="mt-2 text-sm font-semibold text-danger">
          {page.checks === 1 ? "1 bet doesn't" : `${page.checks} bets don't`} match Kalshi&apos;s own figures.
          {page.uncounted > 0 && ` ${page.uncounted === page.checks ? (page.checks === 1 ? "It isn't" : "They aren't") : `${page.uncounted} of them ${page.uncounted === 1 ? "isn't" : "aren't"}`} in the total.`}
        </p>
      )}
    </>
  );
  return (
    <div data-testid="my-bets-page" data-state={page.state.s} data-live={lp.playing}>
      <h1 className="sr-only">My Bets</h1>
      {lp.playing && (
        <div className="mb-12 border-b border-border pb-12">
          <Hero page={lp} night={night} tonight={tonight} lost={lost} live={live} now={now} refresh={refresh} />
          <div className="mt-8 grid gap-9 lg:grid-bets lg:items-start lg:gap-x-14">
            <div className="min-w-0">{open}</div>
            <div className="flex min-w-0 flex-col gap-9">
              <Riding ride={lp.ride} live={live} now={now} />
              {night && <Tonight night={night} bets={[...lp.bets, ...lp.out]} />}
            </div>
          </div>
        </div>
      )}
      {empty ? (
        <p data-testid="my-bets-empty" className="text-lg text-text">
          {page.state.s === "connected" ? "No Kalshi bets yet. Each one shows up here a few minutes after you place it."
            : "Your bets show up here once Kalshi has been read."}
        </p>
      ) : page.counts.all > 0 && <Profit page={page} refresh={lp.playing ? undefined : refresh} />}
      {!lp.playing && page.counts.all === 0 && <div className="flex">{refresh}</div>}
      {status}
      {!empty && (
        <div className="mt-9 grid gap-9 lg:grid-bets lg:items-start lg:gap-x-14">
          <div className="flex min-w-0 flex-col gap-9 lg:col-start-2">
            {!lp.playing && open}
            {alerts !== null && <Alerts first={alerts} />}
            {page.counts.all > 0 && <StandsOut f={page.facts} />}
          </div>
          <div className="min-w-0 lg:col-start-1 lg:row-start-1"><History page={page} show={show} limit={limit} /></div>
        </div>
      )}
    </div>
  );
}
