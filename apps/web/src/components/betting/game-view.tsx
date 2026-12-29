"use client";

import { X } from "@phosphor-icons/react";
import Link from "next/link";
import { useCallback, useMemo, useState, useTransition } from "react";

import { loadTab } from "@/app/(app)/betting/actions";
import { UnitSwitch, useBetting } from "@/components/betting/betting-store";
import { BtFace, Seg } from "@/components/betting/bt-parts";
import { ConsensusBar } from "@/components/betting/matchup";
import { initials } from "@/components/betting/parlay-card";
import { useFaces } from "@/components/betting/use-faces";
import { Disc, Halves } from "@/components/gameday/poster";
import { useStars } from "@/components/gameday/use-stars";
import { asOfLabel, comboLabel, dayLabel, edgeCents, parseConsensus, pct } from "@/lib/betting/board";
import { legFrom, noRefusal, sideOf } from "@/lib/betting/combo";
import { playerFace, type GameFaces } from "@/lib/betting/face-map";
import {
  OTHER_STAT, TABS, TAB_LABEL, boxTitle, byLine, byTeam, isLadder, isWinnerEvent, latestAsOf, mainIndex,
  marketLabel, marketTicker, orderBoxes, periodLabel, periodsOf, playerRows, rungLabel, rungWindow, sidesOf,
  singleLine, statLabel, tabKey, winnerConsensus,
  type GameMeta, type GameTabs, type Tab, type TabEvent, type TabMarket,
} from "@/lib/betting/game";
import { priceText } from "@/lib/betting/price";
import { cardTeams, inTickerOrder, type Team } from "@/lib/betting/teams";
import type { SlateRow } from "@/lib/gameday/slate";
import { posterColors, shortTeam } from "@/lib/gameday/teams";

// A game's own page (the approved mock, owner, Dec 29): the Game Day poster
// with the start or the score, who wins, then three tabs: Game lines, Players
// (a face for each), Halves and quarters. Each tab (and each Players stat)
// loads once through loadTab (db/079) and is cached for the life of the page;
// Refresh re-reads the one in view and shows its source time. Tapping a price
// puts its YES side in the slip (before fee; the slip flips it to NO; a
// claimed NO adds from its line). Only a claimed edge (books tier, fresh
// prices, db/078) uses the up colour.

type Loaded = { events: TabEvent[]; at: number };

type Ctx = { meta: GameMeta; names: Map<string, string>; tab: Tab; faces?: GameFaces };

function nameOf(ctx: Ctx, code: string | undefined): string {
  if (!code) return "";
  return ctx.names.get(code) ?? code;
}

const timeCT = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });

/** A leg's words in the slip: the player or side, the rung, the stat or market, and the period. */
function legLabel(ctx: Ctx, ev: TabEvent, m: TabMarket): string {
  const per = ev.pd ? `, ${periodLabel(ev.pd)}` : "";
  if (isWinnerEvent(ev)) return `${m.sj ?? marketLabel(m)} to win${per}`;
  if (ctx.tab === "players" && m.sj && typeof m.ln === "number") {
    return `${m.sj} ${rungLabel(m, "players")} ${m.st ? statLabel(m.st).toLowerCase() : ""}`.trim()
      + (m.v ? ` (${m.v})` : "");
  }
  return `${marketLabel(m)}${per}`;
}

function claimedYes(m: TabMarket) {
  const q = parseConsensus(m);
  return !!q && q.ec && q.e > 0 && q.sd === "y";
}

type Pic = { pic?: string; logo?: boolean; c?: string };

function Odd({ ctx, ev, m, face, big = false, wide = false, pic }: {
  ctx: Ctx; ev: TabEvent; m: TabMarket; face: string; big?: boolean; wide?: boolean; pic?: Pic;
}) {
  const { unit, legs, tick } = useBetting();
  const ticker = marketTicker(ev, m);
  const label = legLabel(ctx, ev, m);
  if (m.s) {
    return (
      <span data-testid="board-market" data-payout="scalar" title="This one pays a share of $1 that grows with the stat. It can't go in a parlay."
            className="bt-scale">
        <span>{/\$1 at .*/.exec(face)?.[0] ?? face}</span>
        <span data-testid="scales-chip">Scales</span>
      </span>
    );
  }
  // A tap adds YES; tapping a market already in the slip (either side) takes it out.
  const side = sideOf(legs, ticker);
  const on = side !== null;
  return (
    <button type="button" data-testid={big ? "ml-pick" : "board-market"} data-payout="binary" data-ticker={ticker}
            data-claimed={claimedYes(m) ? "1" : "0"} data-side={side ?? undefined} data-wide={big || wide ? "" : undefined} aria-pressed={on}
            aria-label={`${label}: ${priceText(m.a, unit)}${side === "no" ? ", in the slip on no" : on ? ", in the slip" : ""}`}
            onClick={() => tick(legFrom({ t: ticker, label, game: ctx.meta.title, sport: ctx.meta.sport ?? undefined, tm: m.tm, ...pic },
                                        side ?? "yes", m, ev.y === true))}
            className="bt-price">
      <small data-testid="market-label">{side === "no" && "No, "}{face}{m.v && `, ${m.v}`}</small>
      <b data-testid="market-price">{priceText(m.a, unit)}</b>
    </button>
  );
}

/** The line under a box's title: whose line is the main one, or that the prices are Kalshi's own. */
function SayLine({ ctx, main }: { ctx: Ctx; main: TabMarket | null }) {
  const q = main ? parseConsensus(main) : null;
  return q && q.t !== "k" ? (
    <p data-testid="box-consensus" data-tier={q.t} className="bt-note">
      {q.t === "b" ? `${q.n ?? 0} books have the line` : "ESPN's book has the line"} at {rungLabel(main!, ctx.tab)}, and say {pct(q.p)}
    </p>
  ) : <p data-testid="box-consensus" data-tier="k" className="bt-note">No sportsbook line here, just Kalshi&apos;s prices.</p>;
}

/** Claimed edges in a box, in words; the up colour, and only for a claim (db/078). A claimed NO is
 *  added to the slip from here in one tap (owner, Nov 15): the board's tap is always YES. */
function Claims({ ctx, ev, ms }: { ctx: Ctx; ev: TabEvent; ms: readonly TabMarket[] }) {
  const { legs, put, unit } = useBetting();
  const claims = ms.flatMap((m) => {
    const q = parseConsensus(m);
    return q && q.ec && q.e > 0 ? [{ m, q }] : [];
  });
  if (claims.length === 0) return null;
  return (
    <ul data-testid="box-claims" className="grid gap-1 text-sm">
      {claims.map(({ m, q }) => {
        const ticker = marketTicker(ev, m);
        const leg = legFrom({ t: ticker, label: legLabel(ctx, ev, m), game: ctx.meta.title, sport: ctx.meta.sport ?? undefined,
                              tm: m.tm }, "no", m, ev.y === true);
        const why = q.sd === "n" ? noRefusal(leg) : null;
        const inSlip = sideOf(legs, ticker) === "no";
        return (
          <li key={m.x} data-testid="box-claim" data-side={q.sd === "n" ? "no" : "yes"} data-ticker={ticker}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold text-hit">
            <span>Has an edge of {edgeCents(q.e).replace("+", "")} on {q.sd === "n" ? "no" : "yes"}: {rungLabel(m, ctx.tab)}</span>
            {q.sd === "n" && (why ? (
              <span className="font-normal text-text-muted">{why}.</span>
            ) : (
              <button type="button" data-testid="claim-add-no" aria-pressed={inSlip} disabled={inSlip} onClick={() => put(leg)} className="bt-add">
                {inSlip ? "In your slip" : `Add no, ${priceText(leg.a, unit)}`}
              </button>
            ))}
          </li>
        );
      })}
    </ul>
  );
}

function Chips({ label, testId, items, value, onPick }: {
  label: string; testId: string; items: { v: string; face: string }[]; value: string; onPick: (v: string) => void;
}) {
  return (
    <div role="group" aria-label={label} data-testid={testId} className="bt-chips">
      {items.map((it) => (
        <button key={it.v} type="button" data-testid={`${testId}-chip`} data-value={it.v} aria-pressed={value === it.v} onClick={() => onPick(it.v)}>
          {it.face}
        </button>
      ))}
    </div>
  );
}

function Ladder({ ctx, ev, ms, keyId }: { ctx: Ctx; ev: TabEvent; ms: TabMarket[]; keyId: string }) {
  const [all, setAll] = useState(false);
  const rows = byLine(ms);
  const main = mainIndex(rows);
  const [lo, hi] = all ? [0, rows.length] : rungWindow(rows.length, main);
  const mainIsBooks = /^[be]/.test(rows[main]?.q ?? "");
  return (
    <div className="grid gap-3">
      <SayLine ctx={ctx} main={mainIsBooks ? rows[main] : null} />
      <div className="bt-rungs">
        {rows.slice(lo, hi).map((m) => (
          <div key={m.x} className="grid" data-main={rows.indexOf(m) === main && mainIsBooks ? "" : undefined}>
            <Odd ctx={ctx} ev={ev} m={m} face={rungLabel(m, ctx.tab)} />
          </div>
        ))}
      </div>
      {rows.length > 10 && (
        <button type="button" data-testid={all ? undefined : "ladder-all"} onClick={() => setAll(!all)} aria-controls={keyId}
                className="bt-link tap justify-self-start">{all ? "Show fewer" : `All ${rows.length} lines`}</button>
      )}
    </div>
  );
}

function MarketBox({ ctx, ev, title }: { ctx: Ctx; ev: TabEvent; title: string }) {
  const groups = byTeam(ev.m);
  const teams = [...groups.keys()];
  const ladder = isLadder(ev.m);
  const [team, setTeam] = useState(() => {
    if (!ladder || teams.length < 2) return teams[0] ?? "";
    return ev.m[mainIndex(ev.m)]?.tm ?? teams[0];
  });
  const id = `box-${ev.e}`;
  return (
    <section data-testid="board-event" data-event={ev.e} id={id} className="bt-card">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
        <h2>{title}</h2>
        {ev.c && (
          <span data-testid="combo-chip" data-yes-only={ev.y ? "true" : undefined} data-size-max={ev.sm ?? undefined}
                title={ev.sm !== undefined ? `A Kalshi parlay may use at most ${ev.sm} of these` : undefined} className="bt-note">
            {comboLabel(ev).replace("Combo", "Goes in a parlay").replaceAll(" · ", ", ")}
          </span>
        )}
      </div>
      {ladder && teams.length > 1 && (
        <Chips label="Team" testId="box-team" value={team} onPick={setTeam}
               items={teams.map((t) => ({ v: t, face: t ? nameOf(ctx, t) : "Other" }))} />
      )}
      <div className="grid gap-3">
        {ev.m.some((m) => m.st === "spread") && <p className="bt-note">Wins by more than the number</p>}
        {ladder ? (
          <Ladder key={team} ctx={ctx} ev={ev} ms={teams.length > 1 ? (groups.get(team) ?? []) : ev.m} keyId={id} />
        ) : (
          <>
            <SayLine ctx={ctx} main={ev.m.find((m) => /^[be]/.test(m.q ?? "")) ?? null} />
            <div className="bt-tiles">
              {[...ev.m].sort((x, y) => (x.tm ?? "").localeCompare(y.tm ?? "")).map((m) => (
                <Odd key={m.x} ctx={ctx} ev={ev} m={m} face={marketLabel(m)} wide />
              ))}
            </div>
          </>
        )}
        <Claims ctx={ctx} ev={ev} ms={ev.m} />
      </div>
    </section>
  );
}

function Boxes({ ctx, events }: { ctx: Ctx; events: TabEvent[] }) {
  const ordered = orderBoxes(events);
  const series = new Map<string, number>();
  for (const e of ordered) series.set(e.sr, (series.get(e.sr) ?? 0) + 1);
  if (ordered.length === 0) return <p className="bt-empty">Nothing open here.</p>;
  return ordered.map((ev) => (
    <MarketBox key={ev.e} ctx={ctx} ev={ev} title={boxTitle(ev, ctx.meta.g, (series.get(ev.sr) ?? 0) > 1).replace(" · ", ", ")} />
  ));
}

function Players({ ctx, events }: { ctx: Ctx; events: TabEvent[] }) {
  const [side, setSide] = useState("all");
  const byTeamRows = playerRows(events);
  const teams = [...byTeamRows.keys()];
  const shown = side === "all" ? teams : teams.filter((t) => t === side);
  if (events.length === 0) return <p className="bt-empty">Nothing open for this stat.</p>;
  const pic = (name: string): Pic => {
    const f = playerFace(ctx.faces, name);
    return { ...(f.img ? { pic: f.img } : {}), ...(f.color ? { c: f.color } : {}) };
  };
  return (
    <>
      {teams.length > 1 && (
        <Chips label="Team" testId="players-team" value={side} onPick={setSide}
               items={[{ v: "all", face: "Both teams" }, ...teams.map((t) => ({ v: t, face: t ? nameOf(ctx, t) : "Other" }))]} />
      )}
      {shown.map((t) => {
        const rows = byTeamRows.get(t) ?? [];
        return (
          <section key={t || "none"} data-testid="players-team-box" data-team={t} className="bt-card">
            <h2>{t ? nameOf(ctx, t) : "No team"}</h2>
            {singleLine(rows) ? (
              <div className="bt-tiles">
                {rows.map((r) => <Odd key={r.name} ctx={ctx} ev={r.markets[0].ev} m={r.markets[0]} face={r.name} wide pic={pic(r.name)} />)}
              </div>
            ) : (
              <ul>
                {rows.map((r) => {
                  const f = pic(r.name);
                  return (
                    <li key={r.name} data-testid="player-row" className="bt-row">
                      <BtFace img={f.pic} c={f.c} words={initials(r.name)} />
                      <b>{r.name}</b>
                      <div>
                        {r.markets.map((m) => <Odd key={`${m.ev.e}-${m.x}`} ctx={ctx} ev={m.ev} m={m} face={rungLabel(m, "players")} pic={f} />)}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </>
  );
}

/** The poster: the two teams' colours with a star on each, and the start or the score between them. */
function Hero({ meta, teams }: { meta: GameMeta; teams: Team[] | null }) {
  const stars = useStars(meta.eid && meta.day && meta.league ? [{ eid: meta.eid, league: meta.league, day: meta.day }] : []);
  const pair = meta.eid ? stars[meta.eid] : undefined;
  const lg = meta.league ?? "";
  const back = (
    <Link href={meta.sport ? `/betting?sport=${encodeURIComponent(meta.sport)}` : "/betting"} data-testid="game-back"
          aria-label={`Back to the ${meta.sport ? `${meta.sport.toLowerCase()} ` : ""}board`} className="gm-close"><X size={20} aria-hidden /></Link>
  );
  const start = meta.startsAt && (
    <>
      <strong>{meta.live?.score ? <>{meta.live.score[0]} <i>to</i> {meta.live.score[1]}</> : timeCT(meta.startsAt).replace(/ [AP]M$/, "")}</strong>
      <small data-testid="game-start">
        {meta.live?.st === "live" && <i aria-hidden className="gm-dot" />}
        {meta.live ? meta.live.words : `${timeCT(meta.startsAt).slice(-2)}, ${dayLabel(meta.startsAt).split(",")[0]}`}
      </small>
    </>
  );
  if (!meta.sides || !teams || teams.length < 2) {
    return (
      <header className="flex items-start justify-between gap-3 px-4 lg:px-0">
        <div>
          <h1>{meta.title}</h1>
          <p className="bt-note mt-1">
            {meta.live ? meta.live.words : meta.startsAt && <span data-testid="game-start">{dayLabel(meta.startsAt)}, {timeCT(meta.startsAt)}</span>}
            {meta.test && " test"}
          </p>
        </div>
        {back}
      </header>
    );
  }
  const row = { tm: meta.sides, away: teams[0].city, home: teams[1].city } as unknown as SlateRow;
  const side = (i: 0 | 1) => (
    <div className={i ? "order-2" : undefined} data-testid="matchup-team">
      <Disc logo={teams[i].logo} name={teams[i].city} />
      <b data-testid="team-name">{shortTeam(lg, teams[i])}</b>
      <small>{teams[i].home ? "Home" : "Away"}</small>
    </div>
  );
  return (
    <header className="gm-hero" style={posterColors(meta.sides[0], meta.sides[1])}>
      <h1 className="sr-only">{meta.title}</h1>
      <Halves row={row} stars={pair && meta.hs ? [pair[1], pair[0]] : pair} />
      {meta.test && <span className="gm-test">test</span>}
      {back}
      <div className="gm-match">{side(0)}<div className="gm-mid">{start}</div>{side(1)}</div>
    </header>
  );
}

export function GameView({ meta, tabs, initial }: { meta: GameMeta; tabs: GameTabs; initial: TabEvent[] }) {
  const sides = useMemo(() => sidesOf(meta.title), [meta.title]);
  const names = useMemo(() => {
    const m = new Map<string, string>();
    if (sides) for (const s of [sides.a, sides.h]) m.set(s.code, s.name);
    return m;
  }, [sides]);
  const [tab, setTab] = useState<Tab>("lines");
  const firstStat = tabs.stats[0]?.st ?? (tabs.other > 0 ? OTHER_STAT : null);
  const [stat, setStat] = useState<string | null>(firstStat);
  const [period, setPeriod] = useState<string | null>(null);
  const [cache, setCache] = useState<Record<string, Loaded>>(() => ({ lines: { events: initial, at: Date.now() } }));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [loadingKey, setLoadingKey] = useState<string | null>(null);

  const load = useCallback((t: Tab, s: string | null, force = false) => {
    const key = tabKey(t, s);
    if (!force && cache[key]) return;
    if (t === "players" && s === null) return;
    setLoadingKey(key);
    start(async () => {
      const res = await loadTab(meta.g, t, s);
      if (res.ok) {
        setCache((c) => ({ ...c, [key]: { events: res.events, at: Date.now() } }));
        setError(null);
      } else {
        setError(res.error);
      }
      setLoadingKey(null);
    });
  }, [cache, meta.g]);

  const pickTab = (t: Tab) => {
    setTab(t);
    setError(null);
    load(t, t === "players" ? stat : null);
  };
  const pickStat = (s: string) => {
    setStat(s);
    setError(null);
    load("players", s);
  };

  const key = tabKey(tab, tab === "players" ? stat : null);
  const loaded = cache[key];
  const lines = cache.lines?.events ?? [];
  const winner = lines.find(isWinnerEvent);
  const faces = useFaces([meta.se]);
  const ctx: Ctx = { meta, names, tab, faces: meta.se ? faces[meta.se] : undefined };
  const count = { lines: tabs.lines, players: tabs.players, periods: tabs.periods };
  const statItems = [
    ...tabs.stats.map((s) => ({ v: s.st, face: statLabel(s.st) })),
    ...(tabs.other > 0 ? [{ v: OTHER_STAT, face: "Other" }] : []),
  ];
  const periods = loaded && tab === "periods" ? periodsOf(loaded.events) : [];
  const shownPeriod = period && periods.includes(period) ? period : periods[0] ?? null;
  const asof = loaded ? latestAsOf(loaded.events) : null;
  const busy = pending && loadingKey === key;


  const ms = winner ? inTickerOrder(meta.g, winner.m, (m) => m.x) : [];
  const teams = cardTeams({ tm: meta.tm, hs: meta.hs, t: meta.title, w: ms.map((m) => [m.x, m.b ?? null, m.a ?? null, null]) });
  const cons = winner ? winnerConsensus({ ...winner, m: ms }) : null;
  // The bar wears the poster's two colours, which never match (the Bulls and the Hawks are both red).
  const two = meta.sides && (posterColors(...meta.sides) as Record<string, string | undefined>);
  const sayer = (teams ?? ms.map((m, i): Team => ({ city: m.sj ?? m.x, home: i === 1 }))).slice(0, 2)
    .map((t, i) => { const color = two?.[i ? "--b" : "--a"] ?? t.color; return color ? { ...t, color } : t; });
  const short = (t: Team) => shortTeam(meta.league ?? "", t);

  return (
    <div data-testid="game-page" data-game={meta.g} className="bt-page bt-game-page">
      <article className="gameday gm-page">
        <Hero meta={meta} teams={teams} />
        <div className="gm-body">
          <section className="bt-card">
            <div className="mb-3 flex items-center justify-between gap-3"><h2 className="!mb-0">Who wins</h2><UnitSwitch /></div>
            {!winner ? <p className="bt-note">No bet on the winner is open.</p> : (
              <>
                <div className="bt-two" data-n={ms.length > 2 ? 3 : undefined}>
                  {ms.map((m, i) => {
                    const t = teams?.[i];
                    return <Odd key={m.x} ctx={ctx} ev={winner} m={m} big face={t && i < 2 ? short(t) : (m.sj ?? marketLabel(m))}
                                pic={t?.logo ? { pic: t.logo, logo: true, c: t.color } : undefined} />;
                  })}
                </div>
                {cons && cons.p.some((p) => p !== null) && <div className="mt-4"><ConsensusBar teams={sayer} p={cons.p} source={cons.source} /></div>}
                <div className="mt-2 empty:hidden"><Claims ctx={ctx} ev={winner} ms={ms} /></div>
              </>
            )}
          </section>

          <Seg label="Markets" testid="game-tab" options={TABS} value={tab} onChange={pickTab}
               name={(t) => ({ lines: TAB_LABEL.lines, players: TAB_LABEL.players, periods: "By period" })[t]}
               sub={(t) => `${count[t]} ${count[t] === 1 ? "bet" : "bets"}`} />
          {tab === "players" && statItems.length > 0 && stat !== null && (
            <Chips label="Stat" testId="stat" items={statItems} value={stat} onPick={pickStat} />
          )}
          {tab === "periods" && periods.length > 1 && shownPeriod && (
            <Chips label="Period" testId="period" value={shownPeriod} onPick={setPeriod} items={periods.map((p) => ({ v: p, face: periodLabel(p) }))} />
          )}

          <div data-testid="tab-panel" data-tab={tab} aria-busy={busy} className="bt-boxes">
            {error && <p role="status" className="text-sm text-danger">{error}</p>}
            {!loaded && busy && <p className="bt-empty">Loading the bets…</p>}
            {tab === "players" && stat === null && <p className="bt-empty">No player bets are open for this game yet.</p>}
            {loaded && tab === "lines" && <Boxes ctx={ctx} events={loaded.events.filter((e) => !isWinnerEvent(e))} />}
            {loaded && tab === "players" && stat !== null && <Players key={stat} ctx={ctx} events={loaded.events} />}
            {loaded && tab === "periods" && (
              periods.length === 0
                ? <p className="bt-empty">No bets on a half or quarter are open for this game yet.</p>
                : <Boxes ctx={ctx} events={loaded.events.filter((e) => e.pd === shownPeriod)} />
            )}
          </div>

          <p className="flex items-center justify-between gap-3">
            <span data-testid="tab-asof" className="bt-note">{asof ? `Prices ${asOfLabel(asof)}, before fee` : busy ? "Loading…" : ""}</span>
            <button type="button" data-testid="tab-refresh" disabled={busy} onClick={() => load(tab, tab === "players" ? stat : null, true)}
                    className="bt-link tap px-2 disabled:opacity-50">{busy ? "Refreshing…" : "Refresh"}</button>
          </p>
        </div>
      </article>
    </div>
  );
}
