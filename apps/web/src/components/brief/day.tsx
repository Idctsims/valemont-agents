import Link from "next/link";

import { TeamLogo, splitVars } from "@/components/home/team-logo";
import { PlaceArt } from "@/components/ventures/place-art";
import type { BriefExtras } from "@/lib/brief/extras";
import { findGame, type Game, type Step, type Ticket } from "@/lib/brief/steps";
import { tmdbImage } from "@/lib/tmdb/services";

// The brief's pictures, one per step of the day.

export function Skyline({ n, className = "" }: { n: number; className?: string }) {
  return (
    <span aria-hidden className={`day-city ${className}`}>
      {Array.from({ length: n }, (_, i) => <i key={i} style={{ height: `${18 + ((i * 47) % 74)}%` }} />)}
    </span>
  );
}

function Lines({ lines }: { lines: string[] }) {
  return lines.map((l, i) => <p key={i}>{l}</p>);
}

function TicketCard({ t }: { t: Ticket }) {
  const tone = { Safer: "day-safer", Mid: "day-mid", Lotto: "day-lotto" }[t.tier] ?? "day-mixed";
  return (
    <li className={`day-ticket ${tone}`}>
      <b>{t.tier}</b>
      <span className="day-dots" aria-label={`${t.hit} hit, ${t.missed} missed`}>
        {Array.from({ length: Math.min(12, t.hit + t.missed) }, (_, i) => <i key={i} className={i < t.hit ? "hit" : ""} />)}
      </span>
      <em className="font-display">{t.money}</em>
    </li>
  );
}

function GameCard({ g, slate }: { g: Game; slate: BriefExtras["slate"] }) {
  const row = findGame(slate, g);
  const [a, h] = row?.tm ?? [];
  const body = (
    <>
      {a ? <TeamLogo logo={a.logo} name={g.away} className="day-logo" /> : <span className="day-name font-display">{g.away}</span>}
      <span className="day-time font-display">{g.time}<small>{g.tv ?? g.league}</small></span>
      {h ? <TeamLogo logo={h.logo} name={g.home} className="day-logo" /> : <span className="day-name font-display">{g.home}</span>}
    </>
  );
  const name = `${g.away} against ${g.home}, ${g.time}${g.tv ? ` on ${g.tv}` : ""}`;
  return (
    <li>
      {row ? <Link href={`/gameday/${row.id}`} aria-label={name} className="day-game split" style={splitVars(a?.color, h?.color)}>{body}</Link> : <div aria-label={name} role="img" className="day-game split">{body}</div>}
    </li>
  );
}

function last(g: Game[]): string | null {
  const end = g.at(-1);
  const nick = (s: string) => s.split(" ").at(-1);
  return g.length > 1 && end ? `${nick(end.away)} and ${nick(end.home)} close it out at ${end.time}.` : null;
}

export function DayStep({ step, x }: { step: Step; x: BriefExtras }) {
  switch (step.kind) {
    case "move":
      return (
        <section data-testid="brief-one-move" className="day-step day-move">
          <div className="day-art">
            <PlaceArt place={x.venture?.place ?? "web"} lit />
            <span aria-hidden className="day-sea" />
          </div>
          <div className="day-copy">
            <h2>{step.text}</h2>
            {x.venture && <Link href={`/ventures/${x.venture.slug}`} className="day-go">Open it</Link>}
            {step.also.length > 0 && (
              <div data-testid="brief-section" data-key="ventures" className="day-also">
                <h3>Also waiting</h3>
                <ul>{step.also.map((l, i) => <li key={i}>{l}</li>)}</ul>
              </div>
            )}
          </div>
        </section>
      );
    case "money":
      return (
        <section data-testid="brief-section" data-key="money" className="day-step day-money">
          {step.tickets.length > 0 && <ul className="day-art day-tickets">{step.tickets.map((t) => <TicketCard key={t.tier} t={t} />)}</ul>}
          <div className="day-copy">
            <h2>{step.title}</h2>
            {step.tickets.length > 0 && <p>Paper parlays, settled since yesterday.</p>}
            <Lines lines={step.lines} />
          </div>
        </section>
      );
    case "papers":
      return (
        <section data-testid="brief-section" data-key="papers" className="day-step day-papers">
          <ul className="day-art">{step.lines.map((l, i) => <li key={i} className="font-display">{l}</li>)}</ul>
          <div className="day-copy">
            <h2>In the papers</h2>
            <Link href="/news" className="day-go">Read the news</Link>
          </div>
        </section>
      );
    case "goals": {
      const done = x.week?.done ?? step.done;
      const of = x.week ? x.week.held : step.of;
      return (
        <section data-testid="brief-section" data-key="goals" className="day-step day-goals">
          <div className="day-art">
            <div className={`day-board ${of > 0 && done >= of ? "is-lit" : ""}`}>
              <div className="font-display">{of ? `${done} of ${of}` : "This space is empty"}</div>
              <u /><u />
            </div>
            <Skyline n={10} />
          </div>
          <div className="day-copy">
            <h2>{!of ? "No goals this week yet" : done >= of ? "The whole week is done" : `${of - done} to go this week`}</h2>
            {!of && !x.week && step.line && <p>{step.line}</p>}
            {x.week && <Link href="/goals" className="day-go">{of ? "Open goals" : "Put one up"}</Link>}
          </div>
        </section>
      );
    }
    case "games":
      return (
        <section data-testid="brief-section" data-key="sports_brief" className={`day-step day-${step.part}`}>
          {step.games.length > 0 && <ul className="day-art day-games">{step.games.map((g, i) => <GameCard key={i} g={g} slate={x.slate} />)}</ul>}
          <div className="day-copy">
            <h2>{step.title}</h2>
            {step.part === "evening" && last(step.games) && <p>{last(step.games)}</p>}
            <Lines lines={step.lines} />
          </div>
        </section>
      );
    case "word":
      return (
        <section data-testid="brief-section" data-key="arsenal_brief" className="day-step day-word">
          <div className="day-art">
            <Link href="/arsenal" className="day-neon font-display">{step.word}</Link>
            <span aria-hidden className="day-legs"><i /><i /><i /><i /><i /><i /></span>
            <Skyline n={9} />
          </div>
          <div className="day-copy">
            <h2>{x.word?.meaning ?? "Your power word"}</h2>
            {x.word && <p>“{x.word.sentence.replace(/^["“]|["”]$/g, "")}”</p>}
            {step.ref && <p>Best reference today: {step.ref}.</p>}
            {step.line && <p>{step.line}</p>}
          </div>
        </section>
      );
    case "film": {
      const poster = tmdbImage(x.film?.poster, "w780");
      const line = step.name ? step.line.slice(step.line.indexOf(step.name) + step.name.length).replace(/^[\s,(]+/, "").replace(")", "") : null;
      return (
        <section data-testid="brief-section" data-key="screening_brief" className="day-step day-film">
          {poster && (
            <Link href={x.film!.href} className="day-art" aria-label={step.name ?? "Tonight's pick"}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={poster} alt="" loading="lazy" />
            </Link>
          )}
          <div className="day-copy">
            <h2>{step.name ?? "Tonight"}</h2>
            <p>{line ? line.charAt(0).toUpperCase() + line.slice(1) : step.line}</p>
          </div>
        </section>
      );
    }
    case "other":
      return (
        <section data-testid="brief-section" data-key="other" className="day-step day-evening">
          <div className="day-copy">
            <h2>{step.title}</h2>
            <Lines lines={step.lines} />
          </div>
        </section>
      );
  }
}
