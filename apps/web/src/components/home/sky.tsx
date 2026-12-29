"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { isLive, liveClock, statusLabel, type SlateRow } from "@/lib/gameday/slate";
import {
  FIRST, LAST, clockWords, gameLine, gameTitle, hourAt, lay, litAt, margin, onArc, skyAt, skyGames, until, type SkyEvent,
} from "@/lib/home/day";

import { useLiveSlate } from "./live-slate";
import { TeamLogo, splitVars } from "./team-logo";

// Home's sky (the approved mock, owner, Dec 29): the hour paints it, tonight's
// games ride its arc as logos, and a big one that goes live opens its cover
// out of its own logo. The slider looks ahead in the day and back.

export type Tonight = { name: string; href: string; poster: string; line: string };

const TOWERS: [number, number, number][] = [
  [0, 60, 90], [70, 44, 150], [122, 56, 110], [190, 36, 190], [236, 70, 130], [318, 40, 220], [368, 60, 160], [440, 50, 100],
  [500, 42, 240], [552, 64, 140], [628, 38, 200], [676, 80, 120], [768, 44, 180], [822, 60, 95], [892, 40, 165], [942, 58, 115],
];
const ARC = "M" + Array.from({ length: 41 }, (_, i) => {
  const p = onArc(FIRST + (i / 40) * (LAST - FIRST));
  return `${(p.x * 10).toFixed(0)} ${(p.y * 5).toFixed(0)}`;
}).join("L");

export function Sky({ day, weekday, tonight }: { day: string; weekday: string; tonight: Tonight | null }) {
  const { rows, now } = useLiveSlate();
  const real = hourAt(now);
  const [peek, setPeek] = useState<number | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [shut, setShut] = useState<string | null>(null);
  const t = peek ?? real;

  const events = useMemo(() => {
    const games = skyGames(rows, day).map((r) => ({
      key: `g${r.id}`, hour: Math.min(hourAt(Date.parse(r.at)), LAST), title: gameTitle(r), line: gameLine(r), href: `/gameday/${r.id}`, game: r,
    }));
    return lay([
      ...games,
      ...(tonight ? [{ key: "title", hour: 23, title: tonight.name, line: tonight.line, href: tonight.href, poster: tonight.poster }] : []),
    ]);
  }, [rows, day, tonight]);

  // The best game that is on takes over by itself; late at night, the title.
  const best = skyGames(rows, day).find(isLive);
  const auto = best ? `g${best.id}` : real >= 23 && tonight ? "title" : null;
  const openKey = picked ?? (peek === null && auto !== shut ? auto : null);
  const open = events.find((e) => e.key === openKey) ?? null;
  const next = events.find((e) => (peek === null && e.game ? e.game.status === "scheduled" && e.hour > t - 1 : e.hour > t)) ?? null;

  const { under, over, mix } = skyAt(t);
  const sun = onArc(t);

  return (
    <>
      <section aria-label="Today" data-testid="home-sky" className="scene sky">
        <div aria-hidden className={`sky-paint sky-${under}`} />
        <div aria-hidden className={`sky-paint sky-${over}`} style={{ opacity: mix }} />
        <svg viewBox="0 0 1000 500" preserveAspectRatio="none" aria-hidden className="sky-city">
          <path d={ARC} className="sky-arc" />
          <g className="sky-towers">
            {TOWERS.map(([x, w, h]) => <rect key={x} x={x} y={500 - h * 0.55 - 34} width={w} height="400" />)}
            <rect y="440" width="1000" height="60" />
          </g>
          <g className="sky-windows" style={{ opacity: litAt(t) }}>
            {TOWERS.flatMap(([x, w, h], j) =>
              [0, 1, 2, 3].map((k) => (
                <rect key={`${x}-${k}`} x={x + 8 + ((j * 13 + k * 17) % (w - 16))} y={500 - h * 0.55 - 22 + k * 14} width="5" height="6" />
              )),
            )}
          </g>
        </svg>
        <div aria-hidden className={`sky-orb ${t > 18.6 ? "sky-moon" : ""}`} style={{ left: `${sun.x}%`, top: `${sun.y}%` }} />

        {events.map((e) => {
          const at = onArc(e.hour);
          const on = e.game ? peek === null && isLive(e.game) : t >= e.hour;
          const past = e.game ? e.game.status === "final" : false;
          return (
            <button
              key={e.key}
              type="button"
              aria-label={`${e.title}, ${e.game ? (statusLabel(e.game) ?? e.line) : e.line}`}
              aria-expanded={openKey === e.key}
              onClick={() => setPicked(e.key)}
              className={`sky-event ${on ? "sky-on" : ""} ${past ? "sky-past" : ""}`}
              style={{ left: `${Math.min(94, Math.max(6, at.x))}%`, top: `calc(${at.y}% - ${e.lift * 3.6}rem)` }}
            >
              <EventFace e={e} />
            </button>
          );
        })}

        <Cover e={open} />
        <div className="sky-title">
          <h1 className="font-display">{weekday}</h1>
          <p>{clockWords(t)}</p>
        </div>
        {(open || peek !== null) && (
          <button
            type="button"
            className="sky-back"
            onClick={() => {
              setPicked(null);
              setPeek(null);
              setShut(open ? auto : null);
            }}
          >
            {open ? "Back to the sky" : "Back to now"}
          </button>
        )}
        <input
          type="range"
          min={FIRST}
          max={LAST}
          step={0.05}
          value={Math.min(LAST, Math.max(FIRST, t))}
          aria-label="Time of day"
          aria-valuetext={clockWords(t)}
          onChange={(e) => {
            setPicked(null);
            setPeek(Number(e.target.value));
          }}
          className="sky-scrub"
        />
      </section>

      <NextCard e={next} from={t} />
    </>
  );
}

function EventFace({ e }: { e: SkyEvent }) {
  // eslint-disable-next-line @next/next/no-img-element
  if (e.poster) return <img src={e.poster} alt="" className="sky-poster" />;
  const home = e.game?.tm?.[1];
  return <TeamLogo logo={home?.logo} name={home?.nick ?? e.title} dark={false} className="size-full" />;
}

function Cover({ e }: { e: SkyEvent | null }) {
  // The last one stays drawn while it closes back into its logo.
  const [last, setLast] = useState(e);
  if (e && e !== last) setLast(e);
  const show = e ?? last;
  const at = show ? onArc(show.hour) : { x: 50, y: 50 };
  const place = { "--cx": `${at.x}%`, "--cy": `calc(${at.y}% - ${(show?.lift ?? 0) * 3.6}rem)` } as React.CSSProperties;
  return (
    <div className={`cover ${e ? "cover-open" : ""}`} style={place} inert={!e}>
      {show?.game && <GameCover r={show.game} href={show.href} line={show.line} />}
      {show?.poster && (
        <Link href={show.href} className="absolute inset-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={show.poster} alt="" className="cover-poster" />
          <span className="cover-words">
            <strong className="font-display">{show.title}</strong>
            <span>{show.line}</span>
          </span>
        </Link>
      )}
    </div>
  );
}

function GameCover({ r, href, line }: { r: SlateRow; href: string; line: string }) {
  const [a, h] = r.tm!;
  const scored = r.score?.away != null && r.score?.home != null && r.status !== "scheduled";
  const live = isLive(r);
  const c = liveClock(r);
  return (
    <Link href={href} data-testid="home-cover" className="split cover-game" style={splitVars(a.color, h.color)}>
      <TeamLogo logo={a.logo} name={a.nick ?? ""} className="cover-a" />
      <TeamLogo logo={h.logo} name={h.nick ?? ""} className="cover-b" />
      {scored && <b className="cover-na font-display">{r.score!.away}</b>}
      {scored && <b className="cover-nb font-display">{r.score!.home}</b>}
      <span className="cover-words">
        <strong className="font-display">{(scored && margin(r)) || gameTitle(r)}</strong>
        <span className={live ? "is-live" : ""}>
          {live ? [c.period, c.clock].filter(Boolean).join(", ") : (statusLabel(r) ?? line)}
          {live && r.tv?.[0] ? `, on ${r.tv[0]}` : ""}
        </span>
      </span>
    </Link>
  );
}

function NextCard({ e, from }: { e: SkyEvent | null; from: number }) {
  if (!e) return <div className="h-4" />;
  return (
    <Link href={e.href} data-testid="home-next" className="next-card">
      <span className={e.poster ? "next-poster" : "next-logo"}><EventFace e={e} /></span>
      <span className="min-w-0">
        <span className="block text-sm text-text-muted">{e.hour > from ? `Next, in ${until(from, e.hour)}` : "Next"}</span>
        <strong className="block font-display text-2xl font-normal text-text">{e.title}</strong>
        <span className="block text-sm text-text">{e.line}</span>
      </span>
    </Link>
  );
}
