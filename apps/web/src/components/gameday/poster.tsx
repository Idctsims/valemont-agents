"use client";

import { FlagCheckered, Golf, TennisBall, type Icon } from "@phosphor-icons/react";
import Link from "next/link";
import { useState } from "react";

import { serviceFor } from "@/lib/gameday/services";
import {
  LEAGUES, clockWords, followedLine, isLive, kindOf, leaderLine, statusLabel, timeSlot, tvItems, type SlateRow,
} from "@/lib/gameday/slate";
import { faceUrl, type Star } from "@/lib/gameday/stars";
import { posterColors, shortTeam, slateTeam } from "@/lib/gameday/teams";

// One event as a poster (the approved mock, owner, Dec 29): the two teams'
// colours on a slant with a star on each, the logos and the live score up
// top, and the time, the channel and the matchup along the foot. A team
// without a star shows its logo large. Golf, F1, tennis and fights have no
// two teams: one ground in the sport's colour with its mark.

export type PosterSize = "s" | "w" | "xl" | "solo";
export type Pair = [Star | null, Star | null] | undefined;

/** A star's photo as ESPN gives it, or the team's logo large when there is none or it won't load. */
function Half({ side, star, logo }: { side: "a" | "h"; star: Star | null | undefined; logo?: string }) {
  const [bad, setBad] = useState(false);
  return (
    <span aria-hidden className={`gm-half gm-half-${side}`}>
      {star && !bad
        // eslint-disable-next-line @next/next/no-img-element
        ? <img key={star.p} className="gm-star" src={faceUrl(star.p)} alt="" loading="lazy" decoding="async" onError={() => setBad(true)} />
        // eslint-disable-next-line @next/next/no-img-element
        : logo && <img className="gm-big" src={logo} alt="" loading="lazy" decoding="async" />}
    </span>
  );
}

export function Halves({ row, stars }: { row: SlateRow; stars: Pair }) {
  const logo = (i: 0 | 1) => slateTeam(row.tm?.[i], (i ? row.home : row.away) ?? "", !!i).logo;
  return (
    <>
      <Half side="a" star={stars?.[0]} logo={logo(0)} />
      <Half side="h" star={stars?.[1]} logo={logo(1)} />
    </>
  );
}

export function Disc({ logo, name }: { logo?: string; name: string }) {
  return (
    <span aria-hidden className="gm-disc">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {logo ? <img src={logo} alt="" /> : name.slice(0, 1)}
    </span>
  );
}

/** A score that pops when the live poll changes it. */
export function Score({ value, testId }: { value: number | string | undefined; testId: string }) {
  const [prev, setPrev] = useState(value);
  const [bumps, setBumps] = useState(0);
  if (value !== prev) {
    setPrev(value);
    setBumps((n) => n + 1);
  }
  return <span key={bumps} data-testid={testId} className={bumps > 0 ? "animate-score-pop" : undefined}>{value ?? ""}</span>;
}

/** The channel to turn to: one of his own services first, in gold, else the first listed. */
function Channel({ tv }: { tv: readonly string[] | null | undefined }) {
  const items = tvItems(tv, serviceFor);
  const it = items.find((x) => x.service) ?? items[0];
  return (
    <span data-testid="game-tv">
      {!it ? "Not listed" : it.service
        ? <span data-testid="service-mark" data-service={it.service} title={`On your ${it.service}`} aria-label={`${it.name}, on your ${it.service}`}>{it.name}</span>
        : <span data-testid="network">{it.name.replace("NBA League Pass", "League Pass")}</span>}
    </span>
  );
}

const MARKS: Record<string, Icon> = { pga: Golf, atp: TennisBall, wta: TennisBall };

export function SportMark({ league }: { league: string }) {
  if (league === "f1" || league === "ufc") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img aria-hidden className="gm-mark" src={`https://a.espncdn.com/i/teamlogos/leagues/500-dark/${league}.png`} alt="" loading="lazy" />;
  }
  const M = MARKS[league] ?? FlagCheckered;
  return <M aria-hidden weight="fill" className="gm-mark" />;
}

export function Poster({ row, size = "s", stars, dayName }: { row: SlateRow; size?: PosterSize; stars?: Pair; dayName?: string }) {
  const live = isLive(row);
  const kind = kindOf(row.league);
  const teams = kind === "game" && row.home && row.away
    ? [slateTeam(row.tm?.[0], row.away, false), slateTeam(row.tm?.[1], row.home, true)]
    : null;
  const scored = !!row.score && (live || row.status === "final" || row.status === "suspended");
  const when = teams && live ? clockWords(row) : timeSlot(row);
  const rank = (n: number | undefined) => (n != null ? <small>No. {n} </small> : null);

  return (
    <li data-testid="game-row" data-id={row.id} data-league={row.league} data-status={row.status} data-size={size}
        data-bama={row.bama ? "true" : undefined}>
      <Link href={`/gameday/${row.id}`} className="gm-poster" style={teams ? posterColors(row.tm?.[0], row.tm?.[1]) : undefined}
            data-sport={teams ? undefined : row.league}>
        {teams ? <Halves row={row} stars={stars} /> : <SportMark league={row.league} />}
        {teams && (
          <span className="gm-top">
            {teams.map((t, i) => (
              <span key={i}>
                <Disc logo={t.logo} name={t.city} />
                {scored && <Score value={i ? row.score?.home : row.score?.away} testId={i ? "score-home" : "score-away"} />}
              </span>
            ))}
          </span>
        )}
        <span className="gm-foot">
          <span className="gm-when">
            <span>
              {live && <><i aria-hidden className="gm-dot" />Live, </>}
              {dayName && `${dayName}, `}
              <span data-testid="game-start">{when}</span>
            </span>
            <Channel tv={row.tv} />
            {row.test && <span>test</span>}
          </span>
          {teams ? (
            <span className="gm-name">
              <span data-testid="team-name">{rank(row.ar)}{shortTeam(row.league, teams[0])}</span>{" "}
              <span data-testid="team-name">{row.neutral ? "vs" : "at"} {rank(row.hr)}{shortTeam(row.league, teams[1])}</span>
            </span>
          ) : (
            <>
              <span className="gm-name">{row.title ?? LEAGUES[row.league]?.label}</span>
              {row.session && row.session !== when && <span className="gm-line">{row.session}</span>}
              {scored && row.score?.leader?.name && (
                <span data-testid="score-leader" className="gm-line">
                  Leader: {kind === "golf_round" ? leaderLine(row.score.leader) : row.score.leader.name}
                </span>
              )}
              {scored && kind === "golf_round" && (row.score?.followed ?? []).map((g) => (
                <span key={g.name} className="gm-line">{followedLine(g)}</span>
              ))}
              {scored && row.score?.sets && <span className="gm-line">{row.score.sets.map((s) => s.join("–")).join("  ")}</span>}
            </>
          )}
        </span>
        {live && statusLabel(row) && <span className="sr-only">{statusLabel(row)}</span>}
      </Link>
    </li>
  );
}
