import Link from "next/link";

import type { BriefExtras } from "@/lib/brief/extras";
import { daySteps } from "@/lib/brief/steps";
import { briefDay, type Brief } from "@/lib/brief/types";

import { AskWagsAboutThis, BriefLabel } from "./brief-parts";
import { DayStep, Skyline } from "./day";

// /brief and /brief/[date]: the brief as a day (the approved mock, owner, Dec
// 29). Scroll and it goes from sunrise to night, each thing where it falls.

const SHOWN = 4;
const weekday = (day: string) => new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

function Past({ rows }: { rows: Brief[] }) {
  return (
    <ul className="day-past">
      {rows.map((b) => (
        <li key={b.id}><Link href={`/brief/${b.date}`}><b>{briefDay(b.date)}</b><span>{b.body.headline}</span></Link></li>
      ))}
    </ul>
  );
}

export function BriefPage({ brief, history, day, isToday, extras }: { brief: Brief | null; history: Brief[]; day: string; isToday: boolean; extras: BriefExtras | null }) {
  const past = history.filter((b) => b.date !== day);
  return (
    <article data-testid="brief-page" aria-label={`Morning brief, ${briefDay(day)}`} className="scene day">
      <section className="day-step day-dawn">
        <span aria-hidden className="day-sun" />
        <Skyline n={14} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/art/brief/cup.svg" alt="" className="day-cup" />
        <span aria-hidden className="day-v font-display">V</span>
        <div className="day-copy" data-testid={brief ? undefined : "brief-empty"}>
          <h1>{isToday ? "Morning, boss" : weekday(day)}</h1>
          {brief ? (
            <>
              <p data-testid="brief-headline">{brief.body.headline}</p>
              <BriefLabel brief={brief} withDate={!isToday} />
            </>
          ) : (
            <p>{isToday ? "Today’s brief isn’t in yet. It’s written at 6:15 and sent at 9:45." : `No brief for ${briefDay(day)}.`}</p>
          )}
        </div>
      </section>

      {brief && extras && daySteps(brief.body).map((s, i) => <DayStep key={i} step={s} x={extras} />)}

      <section className="day-step day-night">
        <Skyline n={15} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/art/wags-toast.svg" alt="" className="day-wags" />
        <div className="day-copy">
          <h2>{brief ? "That’s the day" : "Nothing to read yet"}</h2>
          {brief && <AskWagsAboutThis />}
          {!isToday && <Link href="/brief" className="day-go day-quiet">Today’s brief</Link>}
          {past.length > 0 && (
            <div data-testid="brief-history">
              <h3>Past mornings</h3>
              <Past rows={past.slice(0, SHOWN)} />
              {past.length > SHOWN && (
                <details>
                  <summary>All {past.length} mornings</summary>
                  <Past rows={past.slice(SHOWN)} />
                </details>
              )}
            </div>
          )}
        </div>
      </section>
    </article>
  );
}
