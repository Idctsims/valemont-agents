"use client";

import { X } from "@phosphor-icons/react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { pollLive, pollSummary } from "@/app/(app)/gameday/actions";
import { TeamLogo } from "@/components/betting/matchup";
import { Networks } from "@/components/gameday/game-row";
import { Disc, Halves, Score } from "@/components/gameday/poster";
import { useStars } from "@/components/gameday/use-stars";
import { useWags } from "@/components/wags/wags-provider";
import type { Team } from "@/lib/betting/teams";
import { serviceFor } from "@/lib/gameday/services";
import { faceUrl, type Star } from "@/lib/gameday/stars";
import { posterColors } from "@/lib/gameday/teams";
import {
  POLL_SECONDS, applyPatches, clockWords, dateLabel, isLive, kalshiUrl, liveClock, startLabel, statusLabel, tvItems, type SlateRow,
} from "@/lib/gameday/slate";
import type { GameSummary, Play, Side, StatGroup } from "@/lib/gameday/summary";

// One team game (the approved mock, owner, Dec 29): the two teams' colours
// with a star on each and the score or the start between them, then cards:
// where to watch with Ask Wags and Kalshi, football's field and last play
// while it is on, and pill tabs (Overview, Player stats, Team stats, Every
// play). ESPN's summary is read on open and every SUMMARY_SECONDS while the
// game is on (espn.ts); with none (a test row, ESPN down) the header falls
// back to the database's score and poll.

const SUMMARY_SECONDS = 30;

export type KalshiInfo = { state: string | null; reason: string | null; ticker: string | null; series: string | null };
export type StripGame = { id: number; away: Team; home: Team; row: SlateRow };

type Tab = "overview" | "players" | "team" | "plays";

/** The database row with ESPN's fresher score and status laid over it. */
function merged(row: SlateRow, s: GameSummary | null): SlateRow {
  if (!s) return row;
  const status = s.state === "in" ? (row.status === "delayed" ? "delayed" : "live")
    : s.state === "post" ? "final" : row.status;
  const scored = s.state === "in" || s.state === "post";
  return {
    ...row,
    status,
    detail: s.state === "pre" ? row.detail : (s.detail ?? row.detail),
    score: scored ? { ...row.score, away: s.away.score ?? row.score?.away, home: s.home.score ?? row.score?.home } : row.score,
  };
}

function relDay(day: string, today: string): string {
  const d = (Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000;
  if (d === 0) return "Today";
  if (d === -1) return "Yesterday";
  if (d === 1) return "Tomorrow";
  return dateLabel(day);
}

function Football() {
  return <span aria-label="Has the ball" role="img" className="gm-ball" />;
}

/** Between the two teams: the score and the clock in play, the start before, Final after. */
function Middle({ row, today, scored }: { row: SlateRow; today: string; scored: boolean }) {
  const live = isLive(row);
  const status = statusLabel(row);
  return (
    <div className="gm-mid">
      <strong>
        {scored ? (
          <>
            <Score value={row.score?.away} testId="event-score-away" /> <i>to</i> <Score value={row.score?.home} testId="event-score-home" />
          </>
        ) : status ?? (row.tbd ? "TBD" : startLabel(row).replace(/ [AP]M$/, ""))}
      </strong>
      {live ? (
        <small data-testid="game-clock"><i aria-hidden className="gm-dot" />{clockWords(row)}</small>
      ) : (
        <small data-testid="event-when">
          {scored ? `${status}, ` : status || row.tbd ? "" : `${startLabel(row).slice(-2)}, `}
          {scored || (!status && !row.tbd) ? relDay(row.day, today).replace(/^(Today|Tomorrow|Yesterday)$/, (d) => d.toLowerCase()) : relDay(row.day, today)}
        </small>
      )}
    </div>
  );
}

/** Two star cards: who to watch before the game, who is doing the most in it. */
function Stars({ pair, live, done }: { pair: [Star | null, Star | null]; live: boolean; done: boolean }) {
  if (!pair[0] || !pair[1]) return null;
  return (
    <section data-testid="game-stars" className="gm-card">
      <h2>{live ? "Doing the most" : done ? "Who showed up" : "Who to watch"}</h2>
      <div className="gm-stars">
        {pair.map((p, i) => (
          <div key={i}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <span data-side={i ? "h" : "a"}><img src={faceUrl(p!.p)} alt="" /></span>
            <b>{p!.n}</b>
            <small>{p!.l}</small>
          </div>
        ))}
      </div>
    </section>
  );
}

const BARS = [
  "Total Yards", "Passing", "Rushing", "Turnovers", "Rebounds", "Assists", "Points in Paint", "Fast Break Points",
  "Shots", "Hits", "Blocked Shots", "Power Play Goals", "SHOTS", "ON GOAL", "Possession", "Corner Kicks",
];

/** The few numbers worth a bar, each split by the two teams' shares. */
function Bars({ s, over }: { s: GameSummary; over: boolean }) {
  const rows = BARS.flatMap((l) => s.teamStats.filter((t) => t.label === l))
    .map((t) => ({ ...t, a: Number(t.away.replace(/%$/, "")), h: Number(t.home.replace(/%$/, "")) }))
    .filter((t) => Number.isFinite(t.a) && Number.isFinite(t.h) && t.a + t.h > 0).slice(0, 4);
  if (!rows.length) return null;
  return (
    <section data-testid="game-bars" className="gm-card">
      <h2>{over ? "How it went" : "So far"}</h2>
      {rows.map((t) => (
        <div key={t.label} className="gm-bar">
          <b>{t.away}</b><span>{t.label.charAt(0) + t.label.slice(1).toLowerCase()}</span><b>{t.home}</b>
          <i aria-hidden style={{ "--v": `${Math.round((t.a / (t.a + t.h)) * 100)}%` } as React.CSSProperties} />
        </div>
      ))}
    </section>
  );
}

/** The field: each end zone in its team's colour, the ball at its spot, the line to gain. */
function Field({ s, away, home, abbrs }: {
  s: NonNullable<GameSummary["situation"]>; away: Team; home: Team; abbrs: [string, string];
}) {
  const pos = (x: number) => `${10 + x * 0.8}%`;
  return (
    <div data-testid="game-field">
      <p data-testid="game-down" className="text-center text-sm text-text">{s.text}</p>
      <div className="relative mt-3 h-6" role="img" aria-label={`Ball on ${s.text.split(" at ")[1] ?? "the field"}`}>
        <div className="absolute inset-0 flex overflow-hidden rounded-tile bg-band">
          <i className="block h-full w-1/10 bg-team opacity-80"
             style={{ "--vm-team": away.color ?? "var(--vm-accent)" } as React.CSSProperties} />
          <span className="flex-1" />
          <i className="block h-full w-1/10 bg-team opacity-80"
             style={{ "--vm-team": home.color ?? "var(--vm-text-muted)" } as React.CSSProperties} />
        </div>
        {[30, 50, 70].map((m) => (
          <i key={m} aria-hidden className="absolute inset-y-1 w-px bg-border" style={{ left: `${m}%` }} />
        ))}
        {s.toGo != null && (
          <i aria-hidden className="absolute -inset-y-0.5 w-0.5 rounded-pill bg-accent-strong" style={{ left: pos(s.toGo) }} />
        )}
        <i aria-hidden className="absolute top-1/2 h-3 w-5 -translate-x-1/2 -translate-y-1/2 rounded-pill border border-text bg-wood"
           style={{ left: pos(s.x) }} />
      </div>
      <p className="mt-1.5 flex justify-between text-xs text-text-muted">
        <span>{abbrs[0]}</span><span>20</span><span>50</span><span>20</span><span>{abbrs[1]}</span>
      </p>
    </div>
  );
}

function LastPlay({ play, team }: { play: Play; team?: Team }) {
  return (
    <div data-testid="last-play" className="gm-last">
      {team?.logo && <span className="mt-0.5"><TeamLogo team={team} size="sm" /></span>}
      <p className="text-sm text-text">
        {play.clock && <span className="tabular-nums text-text-muted">{play.clock} </span>}
        {play.text}
      </p>
    </div>
  );
}

function KalshiButton({ k }: { k: KalshiInfo }) {
  if (k.state === "linked" && k.ticker && k.series) {
    return (
      <a data-testid="kalshi-link" href={kalshiUrl(k.series, k.ticker)} target="_blank" rel="noopener noreferrer" title={k.ticker}>
        See it on Kalshi
      </a>
    );
  }
  const label = k.state === "not_listed" ? "Not listed yet" : k.state === "not_linked" || k.state === "out_of_scope" ? "Not linked" : "Not checked yet";
  return (
    <span className="gm-off">
      <span aria-hidden>Kalshi: </span>
      <span data-testid="kalshi-state" data-state={k.state ?? "unchecked"}>{label}</span>
      {k.reason && <span data-testid="kalshi-reason" className="sr-only">{k.reason}</span>}
    </span>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h2>{children}</h2>;
}

function LineScore({ s }: { s: GameSummary }) {
  const cell = (v: string | undefined) => <td className="w-9 py-1.5 text-center tabular-nums">{v ?? "-"}</td>;
  return (
    <table data-testid="line-score" className="w-full text-base">
      <thead className="text-text-muted">
        <tr>
          <th scope="col" className="py-1.5 text-left font-normal">Team</th>
          {s.periods.map((p) => <th key={p} scope="col" className="w-9 py-1.5 text-center font-normal">{p}</th>)}
          <th scope="col" className="w-11 py-1.5 text-center font-normal">T</th>
        </tr>
      </thead>
      <tbody className="text-text">
        {(["away", "home"] as const).map((side) => (
          <tr key={side}>
            <th scope="row" className="py-1.5 text-left font-normal">{s[side].abbr}</th>
            {s.periods.map((_, i) => <td key={i} className="w-9 py-1.5 text-center tabular-nums">{s[side].lines[i] ?? "-"}</td>)}
            {cell(s[side].score)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Leaders({ s, teams }: { s: GameSummary; teams: Record<Side, Team> }) {
  const cats = [...new Set(s.leaders.map((l) => l.category))];
  if (!cats.length) return null;
  return (
    <section data-testid="game-leaders" className="gm-card">
      <Heading>Leaders</Heading>
      <ul className="divide-y divide-border">
        {cats.map((c) => (
          <li key={c} className="py-3">
            <p className="text-sm text-text-muted">{c}</p>
            <div className="mt-1.5 grid grid-cols-2 gap-4">
              {(["away", "home"] as const).map((side) => {
                const l = s.leaders.find((x) => x.category === c && x.side === side);
                return (
                  <div key={side} className={`flex min-w-0 items-start gap-2 ${side === "home" ? "flex-row-reverse text-right" : ""}`}>
                    {teams[side].logo && <TeamLogo team={teams[side]} size="sm" />}
                    {l ? (
                      <span className="min-w-0">
                        <span className="block truncate text-base text-text">{l.name}</span>
                        <span className="block text-sm tabular-nums text-text-muted">{l.line}</span>
                      </span>
                    ) : <span className="text-sm text-text-muted">—</span>}
                  </div>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PlayList({ plays, s, teams, testId }: { plays: Play[]; s: GameSummary; teams: Record<Side, Team>; testId: string }) {
  return (
    <ul data-testid={testId}>
      {plays.map((p, i) => {
        // A period's heading over its first play (the list is in order: newest first, or game order).
        const head = p.period && p.period !== plays[i - 1]?.period ? p.period : null;
        return (
          <li key={i}>
            {head && (
              <p className="mt-4 flex justify-between border-b border-border pb-1.5 text-sm text-text-muted">
                <span>{head}</span>
                <span className="flex gap-4"><span className="w-9 text-center">{s.away.abbr}</span><span className="w-9 text-center">{s.home.abbr}</span></span>
              </p>
            )}
            <div className="flex gap-3 border-b border-border py-2.5">
              <span className="w-5.5 shrink-0">{p.side && teams[p.side].logo && <TeamLogo team={teams[p.side]} size="sm" />}</span>
              <div className="min-w-0 flex-1">
                {p.type && p.scoring && <p className="text-sm text-text">{p.type}{p.clock ? `, ${p.clock}` : ""}</p>}
                <p className={`text-sm ${p.scoring ? "text-text-muted" : "text-text"}`}>
                  {!p.scoring && p.clock && <span className="tabular-nums text-text-muted">{p.clock} </span>}
                  {p.text}
                </p>
              </div>
              {p.away != null && p.home != null && (p.scoring || testId === "scoring-summary") ? (
                <span className="flex shrink-0 gap-4 text-base tabular-nums text-text">
                  <span className="w-9 text-center">{p.away}</span><span className="w-9 text-center">{p.home}</span>
                </span>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function PlayerStats({ s, teams }: { s: GameSummary; teams: Record<Side, Team> }) {
  const [side, setSide] = useState<Side>("away");
  const groups: StatGroup[] = s.players[side];
  return (
    <div data-testid="player-stats" className="gm-card gm-full">
      <div role="tablist" className="grid grid-cols-2 border-b border-border">
        {(["away", "home"] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={side === t} onClick={() => setSide(t)}
                  className={`tap -mb-px border-b-2 text-base ${side === t ? "border-text text-text" : "border-transparent text-text-muted"}`}>
            {teams[t].nick && teams[t].city.length > 14 ? teams[t].nick : teams[t].city}
          </button>
        ))}
      </div>
      {groups.length === 0 && <p className="mt-6 text-base text-text-muted">No player stats yet.</p>}
      {groups.map((g) => (
        <section key={g.name} className="mt-6">
          <Heading>{g.name}</Heading>
          <div className="scroll-row mt-2 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-text-muted">
                <tr className="border-b border-border">
                  <th scope="col" className="sticky left-0 bg-surface py-2 pr-3 text-left font-normal">Player</th>
                  {g.labels.map((l) => <th key={l} scope="col" className="px-1.5 py-2 text-right font-normal">{l}</th>)}
                </tr>
              </thead>
              <tbody className="text-text">
                {g.rows.map((r, i) => (
                  <tr key={i} className="border-b border-border">
                    <th scope="row" className="sticky left-0 whitespace-nowrap bg-surface py-2.5 pr-2 text-left text-base font-normal">
                      {r.jersey && <span className="mr-2 inline-block w-5 text-right tabular-nums text-text-muted">{r.jersey}</span>}
                      {r.name}
                    </th>
                    {r.stats.map((v, j) => <td key={j} className="whitespace-nowrap px-1.5 py-2.5 text-right tabular-nums">{v}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}

function TeamStats({ s, teams }: { s: GameSummary; teams: Record<Side, Team> }) {
  return (
    <div data-testid="team-stats" className="gm-card gm-full">
      <div className="flex items-center justify-between border-b border-border pb-3">
        {teams.away.logo ? <TeamLogo team={teams.away} size="sm" /> : <span>{s.away.abbr}</span>}
        <span className="text-sm text-text-muted">Team stats</span>
        {teams.home.logo ? <TeamLogo team={teams.home} size="sm" /> : <span>{s.home.abbr}</span>}
      </div>
      <ul>
        {s.teamStats.map((t) => (
          <li key={t.label} className="grid grid-cols-3 border-b border-border py-2.5 text-base">
            <span className="tabular-nums text-text">{t.away}</span>
            <span className="text-center text-sm text-text-muted">{t.label}</span>
            <span className="text-right tabular-nums text-text">{t.home}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function GameView({
  initial, initialSummary, teams, names, ranks, leagueLabel, eid, today, kalshi, venue, neutral, tv, strip, children,
}: {
  initial: SlateRow;
  initialSummary: GameSummary | null;
  teams: Record<Side, Team>;
  names: Record<Side, string>;
  ranks: Partial<Record<Side, number>>;
  leagueLabel: string;
  eid?: string;
  today: string;
  kalshi: KalshiInfo;
  venue: string | null;
  neutral: boolean;
  tv: string[];
  strip: StripGame[];
  /** The page's own sections under Overview (Your bets). */
  children?: React.ReactNode;
}) {
  const [row, setRow] = useState(initial);
  const [summary, setSummary] = useState(initialSummary);
  const [polls, setPolls] = useState(0);
  const [tab, setTab] = useState<Tab>("overview");
  const rowRef = useRef(row);
  useEffect(() => {
    rowRef.current = row;
  }, [row]);

  const shown = useMemo(() => merged(row, summary), [row, summary]);
  const live = isLive(shown);
  // Poll while the game is on, or due within the hour (it may have started).
  // eslint-disable-next-line react-hooks/purity
  const hot = useMemo(() => live || (shown.status === "scheduled" && Date.parse(shown.at) - Date.now() < 3_600_000 && Date.parse(shown.at) - Date.now() > -6 * 3_600_000), [live, shown]);

  const poll = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    if (initialSummary) {
      const res = await pollSummary(rowRef.current.id);
      if (res.ok && res.summary) setSummary(res.summary);
    } else {
      const res = await pollLive([rowRef.current.id]);
      if (res.ok) setRow((cur) => applyPatches([cur], res.rows)[0]);
    }
    setPolls((n) => n + 1);
  }, [initialSummary]);

  useEffect(() => {
    if (!hot) return;
    const id = window.setInterval(poll, (initialSummary ? SUMMARY_SECONDS : POLL_SECONDS) * 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [hot, poll, initialSummary]);

  const scored = !!shown.score && (live || shown.status === "final" || shown.status === "suspended");
  const over = shown.status === "final";
  const s = summary;
  const wags = useWags();
  const starRow = useMemo(() => [{ ...initial, eid }], [initial, eid]);
  const stars = useStars(starRow);
  const pair = eid ? stars[eid] : undefined;
  const services = tvItems(tv, serviceFor).filter((t) => t.service);
  const tabs: [Tab, string][] = [
    ["overview", "Overview"],
    ...(s && (s.players.away.length || s.players.home.length) ? [["players", "Player stats"] as [Tab, string]] : []),
    ...(s && s.teamStats.length ? [["team", "Team stats"] as [Tab, string]] : []),
    ...(s && s.plays.length ? [["plays", "Every play"] as [Tab, string]] : []),
  ];
  const lastTeam = s?.lastPlay?.side ? teams[s.lastPlay.side] : undefined;
  const where = s?.venue ?? venue;
  const line = (side: Side) => {
    const rank = ranks[side] ?? s?.[side].rank;
    return [rank != null ? `No. ${rank}` : null, s?.[side].record].filter(Boolean).join(", ");
  };
  const fact = (label: string, value: React.ReactNode, testId?: string) => value ? (
    <div><dt>{label}</dt><dd data-testid={testId}>{value}</dd></div>
  ) : null;

  return (
    <div data-testid="game-view" style={posterColors(initial.tm?.[0], initial.tm?.[1])}>
      <header data-testid="event-score" data-status={shown.status} data-polling={hot ? "true" : "false"} data-polls={polls} className="gm-hero">
        <Halves row={shown} stars={pair} />
        <Link href="/gameday" aria-label="Back to Game Day" className="gm-close"><X size={20} weight="bold" aria-hidden /></Link>
        {shown.test && <span className="gm-test">test</span>}
        <div className="gm-match">
          {(["away", "home"] as const).map((side) => (
            <div key={side} style={{ order: side === "away" ? 0 : 2 }}>
              <Disc logo={teams[side].logo} name={names[side]} />
              <b data-testid="team-name">{names[side]}{live && s?.situation?.offense === side && <Football />}</b>
              {line(side) && <small>{line(side)}</small>}
            </div>
          ))}
          <Middle row={shown} today={today} scored={scored} />
          {!scored && <span data-testid="event-score-away" hidden />}
          {!scored && <span data-testid="event-score-home" hidden />}
        </div>
      </header>

      <div className="gm-body">
        <div className="gm-card gm-cta">
          <div data-testid="detail-watch">
            <small>{over ? "It was on" : "Watch it on"}</small>
            <b><Networks tv={tv} testId="detail-tv" /></b>
            {services.length > 0 && !over && (
              <span className="gm-have">
                {services[0].service === services[0].name ? "You have this one" : `You can stream it on ${services[0].service}`}
              </span>
            )}
          </div>
          <button type="button" data-testid="game-ask-wags" onClick={() => wags.open({ label: `Game Day · ${names.away} at ${names.home}`.slice(0, 120) })}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icons/pages/wags.svg" alt="" /> Ask Wags
          </button>
          <div data-testid="detail-kalshi"><KalshiButton k={kalshi} /></div>
          {kalshi.reason && kalshi.state !== "linked" && <p className="gm-note" aria-hidden>{kalshi.reason}</p>}
        </div>

        {live && s && (s.situation || s.lastPlay) && (
          <section className="gm-card gm-full">
            <h2>Right now</h2>
            {s.situation && <Field s={s.situation} away={teams.away} home={teams.home} abbrs={[s.away.abbr, s.home.abbr]} />}
            {s.lastPlay && <LastPlay play={s.lastPlay} team={lastTeam} />}
            {s.situation?.drive && <p className="gm-note">Current drive: {s.situation.drive}</p>}
          </section>
        )}

        {tabs.length > 1 && (
          <div role="tablist" aria-label="Game" className="gm-days gm-full scroll-row">
            {tabs.map(([t, label]) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} data-testid={`game-tab-${t}`} onClick={() => setTab(t)}>{label}</button>
            ))}
          </div>
        )}

        {tab === "overview" && (
          <>
            {s && (shown.status !== "scheduled" || s.away.lines.length > 0) && (
              <section className="gm-card"><h2>The score</h2><LineScore s={s} /></section>
            )}
            {s && <Bars s={s} over={over} />}
            {s && s.scoring.length > 0 && (
              <section className="gm-card">
                <h2>How they scored</h2>
                <PlayList plays={s.scoring} s={s} teams={teams} testId="scoring-summary" />
              </section>
            )}
            {pair && <Stars pair={pair} live={live} done={over} />}
            {s && <Leaders s={s} teams={teams} />}
            <section data-testid="detail-venue" className="gm-card">
              <h2>The game</h2>
              <dl>
                {s?.note ? fact("What it is", s.note) : fact("League", leagueLabel)}
                {s?.favorite && fact("Favorite", `${names[s.favorite.side]} by ${s.favorite.by}`)}
                {fact("Where", where ?? "Not listed")}
                {neutral && fact("Field", "Neutral site", "detail-neutral")}
                {fact("Crowd", s?.attendance?.toLocaleString("en-US"))}
                {fact("Weather", s?.weather)}
                {fact("Times", "Central")}
              </dl>
            </section>
            {children}
          </>
        )}
        {tab === "players" && s && <PlayerStats s={s} teams={teams} />}
        {tab === "team" && s && <TeamStats s={s} teams={teams} />}
        {tab === "plays" && s && <div className="gm-card gm-full"><PlayList plays={s.plays} s={s} teams={teams} testId="play-by-play" /></div>}

        {strip.length > 1 && (
          <section className="gm-full gm-more">
            <h2>More {leagueLabel} that day</h2>
            <nav aria-label="Other games" data-testid="game-strip" className="scroll-row">
              {strip.map((g) => {
                const on = g.id === shown.id;
                const r = on ? shown : g.row;
                const gl = isLive(r);
                const sc = !!r.score && (gl || r.status === "final");
                const c = gl ? liveClock(r) : null;
                return (
                  <Link key={g.id} href={`/gameday/${g.id}`} aria-current={on ? "page" : undefined}>
                    {g.away.logo ? <TeamLogo team={g.away} size="sm" /> : <span className="text-sm">{g.row.away}</span>}
                    {sc && <b>{r.score?.away}</b>}
                    <span data-live={gl || undefined}>{c ? `${c.period}${c.clock ? ` ${c.clock}` : ""}` : statusLabel(r) ?? startLabel(r)}</span>
                    {sc && <b>{r.score?.home}</b>}
                    {g.home.logo ? <TeamLogo team={g.home} size="sm" /> : <span className="text-sm">{g.row.home}</span>}
                  </Link>
                );
              })}
            </nav>
          </section>
        )}
      </div>
    </div>
  );
}
