"use client";

import { MagnifyingGlass } from "@phosphor-icons/react";
import Link from "next/link";
import { useState } from "react";

import { UnitSwitch, useBetting } from "@/components/betting/betting-store";
import { TeamLogo } from "@/components/betting/matchup";
import { byDay, cardPrices, dayLabel, type BoardCard, type LiveScore } from "@/lib/betting/board";
import { legFrom, sideOf, type ComboLeg, type Side } from "@/lib/betting/combo";
import { priceText, sideAsk, type PriceUnit } from "@/lib/betting/price";
import { cardLines, cardTeams, cardTitle, priceTeams, type MainLine, type Team } from "@/lib/betting/teams";
import { shortTeam } from "@/lib/gameday/teams";

// The Board as lists (the approved mock, owner, Dec 29): a line per team, and
// Win, Spread and Total across like a scoreboard. Every price taps into the
// slip on the side it shows; the other team's spread and the under are the
// market's NO side. Prices are before Kalshi's fee.

const CT = "America/Chicago";
const clock = (at: number) => new Date(at * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: CT });
const other = (u: PriceUnit): PriceUnit => (u === "x" ? "pct" : "x");
const num = (v: number) => (Number.isInteger(v) ? v.toFixed(0) : String(v));

type Base = Pick<ComboLeg, "game" | "sport">;

/** One price to tap: `face` (the line) over the price, or the price over its other reading. */
function Price({ leg, m, side, yesOnly, face, testId, kind, say }: {
  leg: Omit<Parameters<typeof legFrom>[0], never>; m: { a?: number; b?: number }; side: Side; yesOnly: boolean;
  face?: string; testId: string; kind?: string; say: string;
}) {
  const { unit, legs, tick } = useBetting();
  const inSlip = sideOf(legs, leg.t);
  // A moneyline is lit on either side (its NO only comes from the slip); a line's two cells each light their own.
  const on = kind ? inSlip === side : inSlip !== null;
  const p = sideAsk(m, side);
  const off = side === "no" && yesOnly;
  const price = <b data-testid={kind ? "card-line-price" : "market-price"}>{priceText(p, unit)}</b>;
  return (
    <button type="button" className="bt-price" data-testid={testId} data-kind={kind} data-ticker={leg.t} data-side={kind ? side : inSlip ?? undefined}
            aria-pressed={on} disabled={!on && (p === undefined || off)}
            title={off ? "Kalshi only takes the other side of this one in a parlay" : undefined}
            aria-label={`${say}: ${priceText(p, unit)}${on ? inSlip === "no" && !kind ? ", in the slip on no" : ", in the slip" : ""}`}
            onClick={() => tick(legFrom(leg, on ? inSlip! : side, m, yesOnly))}>
      {face && <small>{face}</small>}
      {price}
      {!face && p !== undefined && <small>{priceText(p, other(unit))}</small>}
    </button>
  );
}

function Game({ card, sport, live, begun }: { card: BoardCard; sport: string; live?: LiveScore; begun: boolean }) {
  const title = cardTitle(card);
  const prices = cardPrices(card);
  const linked = cardTeams(card);
  const teams = linked ?? priceTeams(prices.map((p) => p.code));
  const lines = cardLines(card);
  const name = (t: Team | undefined) => (t ? shortTeam(card.lg ?? "", t) : "");
  const base: Base = { game: title, sport };
  const say = card.wn ? "Books" : card.we ? "ESPN" : null;
  const pic = (t: Team | undefined) => (t?.logo ? { pic: t.logo, logo: true, ...(t.color ? { c: t.color } : {}) } : {});

  const spread = (i: 0 | 1, s: MainLine) => {
    const mine = teams?.[i];
    const fav = teams?.findIndex((t) => t.code === s.side) ?? -1;
    if (!teams || fav < 0) return i === 0 ? { side: "yes" as Side, face: s.label.replace(/^\S+\s/, "") } : null;
    return fav === i ? { side: "yes" as Side, face: `−${num(s.n)}` } : { side: "no" as Side, face: `+${num(s.n)}`, mine };
  };

  return (
    <article data-testid="board-game" data-game={card.g} data-league={card.lg} data-begun={begun ? "" : undefined}
             aria-label={title} className="bt-game">
      <Link href={`/betting/game/${encodeURIComponent(card.g)}`} data-testid="board-game-open">
        <span data-testid="game-start">
          {live?.st === "live" && <i aria-hidden className="bt-dot" />}
          {live ? (live.st === "live" ? `Live, ${live.words}` : live.words) : begun ? `Started ${clock(card.at)}` : clock(card.at)}
          {card.test && <span className="ml-2">test</span>}
        </span>
        <span>
          {card.hc && <span data-testid="card-claimed" className="bt-edge">Has an edge, </span>}
          {card.n ?? 0} {card.n === 1 ? "bet" : "bets"}
        </span>
      </Link>
      {!teams ? <p className="bt-title">{title}</p> : (
        <>
          {!linked && <p className="bt-title">{title}</p>}
          {([0, 1] as const).map((i) => {
            const t = teams[i], p = prices[i], books = card.w?.[i]?.[3];
            const s = lines.spread && spread(i, lines.spread);
            const o = i === 0 ? "Over" : "Under";
            const both = teams.map(name);
            return (
              <div key={i} className="bt-line">
                <span className="bt-team">
                  <TeamLogo team={t} size="row" />
                  <span>
                    <b data-testid="team-name">{name(t)}</b>
                    {say && typeof books === "number" && <small data-testid="team-books">{say} {Math.round(books * 100)}%</small>}
                  </span>
                  {live?.score && <strong>{live.score[i]}</strong>}
                </span>
                {p ? (
                  <Price testId="ml-pick" side="yes" m={p} yesOnly={card.wy === true} say={`${name(t)} to win`}
                         leg={{ ...base, t: p.t, label: `${name(t)} to win`, tm: p.code, ...pic(t) }} />
                ) : <span />}
                {(lines.spread || lines.total) && (
                  <>
                    {lines.spread && s ? (
                      <Price testId="card-line" kind="spread" side={s.side} m={lines.spread} yesOnly={lines.spread.yesOnly} face={s.face}
                             say={`${name(t)} ${s.face}`}
                             leg={{ ...base, t: lines.spread.t, ...spreadWords(lines.spread, teams, both), ...pic(t) }} />
                    ) : <span />}
                    {lines.total ? (
                      <Price testId="card-line" kind="total" side={i === 0 ? "yes" : "no"} m={lines.total} yesOnly={lines.total.yesOnly}
                             face={`${o} ${num(lines.total.n)}`} say={`${o} ${num(lines.total.n)}`}
                             leg={{ ...base, t: lines.total.t, label: `${both.join(" and ")} over ${num(lines.total.n)}`,
                                    alt: `${both.join(" and ")} under ${num(lines.total.n)}` }} />
                    ) : <span />}
                  </>
                )}
              </div>
            );
          })}
          {prices.slice(2).map((p) => (
            <div key={p.t} className="bt-line">
              <span className="bt-team">{teams[0].logo && <span aria-hidden className="size-8 shrink-0" />}<span><b>{/^tie$/i.test(p.code) ? "Tie" : p.code}</b></span></span>
              <Price testId="ml-pick" side="yes" m={p} yesOnly={card.wy === true} say={p.code} leg={{ ...base, t: p.t, tm: p.code, label: /^tie$/i.test(p.code) ? "A tie" : `${p.code} to win` }} />
            </div>
          ))}
        </>
      )}
    </article>
  );
}

/** "Magic −8.5" and, for its other side, "Bucks +8.5". */
function spreadWords(s: MainLine, teams: Team[], names: string[]): { label: string; alt?: string } {
  const i = teams.findIndex((t) => t.code === s.side);
  if (i < 0) return { label: s.label };
  return { label: `${names[i]} −${num(s.n)}`, alt: `${names[1 - i]} +${num(s.n)}` };
}

export function BoardList({ cards, live, sport, now, chips, filter, none }: {
  cards: BoardCard[]; live: Record<string, LiveScore>; sport: string; /** Epoch seconds, the page's own. */ now: number;
  chips: React.ReactNode; filter?: React.ReactNode; none: string;
}) {
  const [text, setText] = useState("");
  const q = text.trim().toLowerCase();
  const found = cards.filter((c) => live[c.g]?.st !== "final"
    && (!q || `${cardTitle(c)} ${c.tm?.map((t) => t.join(" ")).join(" ") ?? ""}`.toLowerCase().includes(q)));
  const playing = found.filter((c) => live[c.g]?.st === "live");
  const early = found.filter((c) => c.at > now);
  const begun = found.filter((c) => c.at <= now && live[c.g]?.st !== "live");
  const today = dayLabel(new Date(now * 1000).toISOString());
  const tomorrow = dayLabel(new Date((now + 86400) * 1000).toISOString());
  const days = byDay(early.map((c) => ({ c, at: new Date(c.at * 1000).toISOString() })))
    .map((d) => ({ name: d.day === today ? "Today" : d.day === tomorrow ? "Tomorrow" : d.day, note: null as string | null, cards: d.games.map((g) => g.c), begun: false }));
  const groups = [
    ...(playing.length ? [{ name: "Playing now", note: "Prices from before the start", cards: playing, begun: true }] : []),
    ...days,
    ...(begun.length ? [{ name: "Already started", note: "Prices from before the start", cards: begun, begun: true }] : []),
  ];
  const lined = found.some((c) => c.sp || c.to);

  return (
    <>
      <header className="bt-head">
        <h1>The board</h1>
        <UnitSwitch />
        <label className="bt-find">
          <MagnifyingGlass size={18} aria-hidden />
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Find a team" aria-label={`Find a team in ${sport}`}
                 data-testid="board-search" />
        </label>
      </header>
      {chips}
      {filter}
      {groups.length === 0 ? (
        <p data-testid="board-no-games" className="bt-empty">{q ? `No ${sport.toLowerCase()} game matches “${text.trim()}”.` : none}</p>
      ) : (
        <div data-testid="board-games" className="bt-board" data-only={lined ? undefined : "win"}>
          <p aria-hidden className="bt-cols"><span /><span>Win</span>{lined && <><span>Spread</span><span>Total</span></>}</p>
          {groups.map((g) => (
            <section key={g.name} aria-label={g.name}>
              <div className="bt-day flex items-baseline justify-between gap-3">
                <h2 data-testid="board-day">{g.name}</h2>
                {g.note && <span className="bt-note text-right">{g.note}</span>}
              </div>
              {g.cards.map((c) => <Game key={c.g} card={c} sport={sport} live={live[c.g]} begun={g.begun} />)}
            </section>
          ))}
        </div>
      )}
    </>
  );
}
