"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { pollLive } from "@/app/(app)/gameday/actions";
import { Poster, type PosterSize } from "@/components/gameday/poster";
import { useStars } from "@/components/gameday/use-stars";
import {
  FIVE, POLL_SECONDS, applyPatches, bigIds, isBig, pollIds, sectionize, type SlateRow,
} from "@/lib/gameday/slate";

// The posters (the approved mock, owner, Dec 29): a day at a time, today
// first with what is live on top, then the week's big games. The live poll
// (owner, 2026-11-04): every POLL_SECONDS while the tab is visible AND a row
// on screen is in play (or due to start), asking for those ids only; nothing
// otherwise, and never a Realtime subscription on the table. A hidden tab
// polls once on its return.

export function SlateView({ initial, today, all }: { initial: SlateRow[]; today: string; all: boolean }) {
  const [rows, setRows] = useState(initial);
  const [polls, setPolls] = useState(0);
  const [picked, setDay] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const rowsRef = useRef(rows);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  const sections = useMemo(() => sectionize(rows, today), [rows, today]);
  // Whether anything on screen is live or due: decides if the poll runs at all.
  // eslint-disable-next-line react-hooks/purity
  const hot = useMemo(() => pollIds(rows, Date.now()).length, [rows]);

  const poll = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    const ids = pollIds(rowsRef.current, Date.now());
    if (ids.length === 0) return;
    const res = await pollLive(ids);
    if (res.ok) {
      setRows((cur) => applyPatches(cur, res.rows));
      setError(null);
    } else {
      setError(res.error);
    }
    setPolls((n) => n + 1);
  }, []);

  useEffect(() => {
    if (hot === 0) return;
    const id = window.setInterval(poll, POLL_SECONDS * 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [hot, poll]);

  const days = [today, ...sections.week.map((d) => d.day)];
  const day = days.includes(picked) ? picked : today;
  const onToday = day === today;
  const later = onToday ? sections.tonight.filter((r) => r.status !== "final") : (sections.week.find((d) => d.day === day)?.rows ?? []);
  const done = onToday ? sections.tonight.filter((r) => r.status === "final") : [];
  const live = onToday ? sections.live : [];
  const five: readonly string[] = FIVE;
  const big = onToday ? sections.week.flatMap((d) => d.rows).filter((r) => isBig(r) && five.includes(r.league)).slice(0, 8) : [];
  const stars = useStars([...live, ...later, ...done, ...big]);

  const wall = (list: SlateRow[], size: (r: SlateRow, i: number) => PosterSize, when = false) => (
    <ul className="gm-wall">
      {list.map((r, i) => <Poster key={r.id} row={r} size={size(r, i)} stars={r.eid ? stars[r.eid] : undefined} dayName={when ? chip(r.day, today) : undefined} />)}
    </ul>
  );
  const wide = (list: SlateRow[]) => {
    const ids = bigIds(list);
    return (r: SlateRow): PosterSize => (ids.has(r.id) ? "w" : "s");
  };

  return (
    <div data-testid="gameday-slate" data-polling={hot > 0 ? "true" : "false"} data-polls={polls}>
      <nav aria-label="Days" data-testid="gameday-days" className="gm-days scroll-row">
        {days.map((d) => (
          <button key={d} type="button" data-testid="gameday-day" data-day={d} aria-current={d === day ? "date" : undefined} onClick={() => setDay(d)}>
            {chip(d, today)}
          </button>
        ))}
      </nav>

      {error && <p role="status" className="gm-note">{error} It will try again in a minute.</p>}

      {live.length > 0 && (
        <section aria-label="Live now" data-testid="section-live">
          <h2>Live now</h2>
          {wall(live, (r, i) => (i === 0 ? (live.length === 1 ? "solo" : live.length === 2 ? "w" : "xl") : live.length === 2 ? "w" : "s"))}
        </section>
      )}

      {onToday ? (
        <>
          {(later.length > 0 || (!live.length && !done.length)) && (
            <section aria-label="Later today" data-testid="section-tonight">
              <h2>{live.length || done.length ? "Later today" : "Today"}</h2>
              {later.length > 0 ? wall(later, wide(later)) : (
                <p data-testid="tonight-empty" className="gm-note">
                  {all ? "Nothing on today." : "None of your five are on today. All sports shows the rest."}
                </p>
              )}
            </section>
          )}
          {done.length > 0 && (
            <section aria-label="Finished" data-testid="section-done">
              <h2>Finished</h2>
              {wall(done, wide(done))}
            </section>
          )}
          {big.length > 0 && (
            <section aria-label="Big games this week" data-testid="section-week">
              <h2>Big games this week</h2>
              {wall(big, () => "s", true)}
            </section>
          )}
        </>
      ) : (
        <section aria-label={chip(day, today)} data-testid="section-day" data-day={day}>
          <h2>{longDay(day)}</h2>
          {wall(later, wide(later))}
          {all && <p className="gm-note">Days ahead show your five.</p>}
        </section>
      )}
    </div>
  );
}

const fmt = (day: string, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o }).format(new Date(`${day}T12:00:00Z`));

/** "Today", then "Wed 30". */
function chip(day: string, today: string): string {
  return day === today ? "Today" : `${fmt(day, { weekday: "short" })} ${fmt(day, { day: "numeric" })}`;
}

/** "Saturday, January 2". */
const longDay = (day: string) => fmt(day, { weekday: "long", month: "long", day: "numeric" });
