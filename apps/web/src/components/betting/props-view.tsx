"use client";

import { CaretDown, MagnifyingGlass } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";

import { UnitSwitch, useBetting } from "@/components/betting/betting-store";
import { Seg } from "@/components/betting/bt-parts";
import { initials } from "@/components/betting/parlay-card";
import { useFaces } from "@/components/betting/use-faces";
import { gameName, playerFace, type GameFaces } from "@/lib/betting/face-map";
import { statLabel } from "@/lib/betting/game";
import {
  SINGLE_TIERS, SINGLE_TIER_NAME, ageText, byPlayer, costText, edgeText, lineFace, pageSize, rowWords, singlesHref,
  stale, startText, toLeg, type PlayerBets, type SingleRow, type SinglesPage, type SinglesQuery, type SinglesSort, type SingleTier,
} from "@/lib/betting/singles";

// The Props tab as faces (the approved mock, owner, Dec 29): a player's photo
// on their team's colour, their stats as tabs, their lines as buttons, then
// the price and Add. Game lines are a plain list. Every filter is a URL (a
// reload or Back keeps it); Add puts that side in the slip, which prices any
// games and sports as one parlay. Prices are after Kalshi's fee. Nothing here bets.

const SORTS: { s: SinglesSort; face: string }[] = [{ s: "edge", face: "Best value" }, { s: "mult", face: "Biggest payout" }];
const KINDS = [{ k: "prop", face: "Players" }, { k: "line", face: "Game lines" }] as const;
const SORT_OF: Record<Exclude<SingleTier, "low">, string> = { safer: "likely", mid: "coin flips", lotto: "long shots" };

/** The price, the chance, and the button; under them, where the number comes from. */
function Foot({ r, sport, pic }: { r: SingleRow; sport?: string; pic?: { pic?: string; c?: string } }) {
  const { unit, legs, put, remove } = useBetting();
  const w = rowWords(r);
  const inSlip = legs.find((l) => l.t === r.m);
  const here = inSlip?.side === r.side;
  const edge = edgeText(r);
  return (
    <>
      <div className="bt-foot">
        <span>
          <b data-testid="single-price">{costText(r, unit)}</b>
          {r.p !== undefined && <small>{Math.round(r.p * 100)}% chance</small>}
        </span>
        <button type="button" data-testid="single-add" aria-pressed={here} className="bt-add"
                aria-label={here ? `Remove ${w.title} from the slip` : `Add ${w.title} to the slip`}
                onClick={() => (here ? remove(r.m) : put({ ...toLeg(r, sport, w), ...pic }))}>
          {here ? "In your slip" : inSlip ? "Switch side" : "Add"}
        </button>
      </div>
      <p className="bt-why">
        {edge && <span data-testid="single-edge" data-tier={r.tier} className={r.tier !== "kalshi" && (r.edge ?? 0) > 0 ? "text-hit" : undefined}>{edge}</span>}
        {stale(r) && <span className="font-semibold text-on-pace">stale, {ageText(r.age)}</span>}
        {r.combo === "no" && <span>can&apos;t go in a parlay</span>}
        {r.combo === "yes_only" && <span>only yes goes in a parlay</span>}
      </p>
    </>
  );
}

function PlayerCard({ p, sport, faces }: { p: PlayerBets; sport?: string; faces?: GameFaces }) {
  const [stat, setStat] = useState(p.stats[0].stat);
  const s = p.stats.find((x) => x.stat === stat) ?? p.stats[0];
  const [pick, setPick] = useState<string | null>(null);
  const id = (r: SingleRow) => `${r.m}-${r.side}`;
  const r = s.rows.find((x) => id(x) === pick) ?? s.first;
  const face = playerFace(faces, p.name);
  const [bad, setBad] = useState(false);
  const pic = { ...(face.img ? { pic: face.img } : {}), ...(face.color ? { c: face.color } : {}) };
  return (
    <li data-testid="single" data-tier={r.tier} data-side={r.side} data-ticker={r.m} className="bt-player">
      <div className="bt-banner" style={face.color ? ({ "--c": face.color } as React.CSSProperties) : undefined}>
        {face.img && !bad
          // eslint-disable-next-line @next/next/no-img-element -- ESPN's headshot, sized in CSS
          ? <img src={face.img} alt="" loading="lazy" onError={() => setBad(true)} />
          : <i aria-hidden>{initials(p.name)}</i>}
        <div>
          <h3>{p.name}</h3>
          <small>{gameName(faces) ?? p.game}</small>
          {p.start && <small>{startText(p.start)}</small>}
        </div>
      </div>
      <div role="group" aria-label="Stat" className="bt-stats">
        {p.stats.map((x) => (
          <button key={x.stat} type="button" aria-pressed={x === s} onClick={() => { setStat(x.stat); setPick(null); }}>{statLabel(x.stat)}</button>
        ))}
      </div>
      <div role="group" aria-label="Line" className="bt-lines">
        {s.rows.map((x) => (
          <button key={id(x)} type="button" data-testid="single-line" aria-pressed={x === r} onClick={() => setPick(id(x))}>{lineFace(x)}</button>
        ))}
      </div>
      <Foot r={r} sport={sport} pic={pic} />
    </li>
  );
}

function LineRow({ r, sport }: { r: SingleRow; sport?: string }) {
  const w = rowWords(r);
  const where = [w.game, startText(r.start)].filter(Boolean).join(", ");
  return (
    <li data-testid="single" data-tier={r.tier} data-side={r.side} data-ticker={r.m} className="flex-wrap">
      <div>
        <b className="font-semibold">{w.title}</b>
        {w.detail && <span className="block text-sm">{w.detail}</span>}
        {where && <span className="bt-note block">{where}</span>}
      </div>
      <Foot r={r} sport={sport} />
    </li>
  );
}

export function PropsView({ sport, q, page, chips }: { sport?: string; q: SinglesQuery; page: SinglesPage; chips: React.ReactNode }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [text, setText] = useState(q.q ?? "");
  const go = (change: Partial<SinglesQuery>) => start(() => router.push(singlesHref(q, change)));
  const n = page.counts[q.tier] ?? 0;
  const size = pageSize(q.kind);
  const to = q.offset + page.rows.length;
  const players = useMemo(() => (q.kind === "prop" ? byPlayer(page.rows) : []), [q.kind, page.rows]);
  const faces = useFaces(players.map((p) => p.g));

  return (
    <section data-testid="props-list" aria-busy={busy} aria-label="Bets">
      <header className="bt-head">
        <h1>{q.kind === "prop" ? "Player props" : "Game lines"}</h1>
        <UnitSwitch />
        <form role="search" className="bt-find" onSubmit={(e) => { e.preventDefault(); go({ q: text.trim() || undefined }); }}>
          <MagnifyingGlass size={18} aria-hidden />
          <input type="search" enterKeyHint="search" value={text} onChange={(e) => setText(e.target.value)} data-testid="props-search"
                 placeholder={q.kind === "prop" ? "Find a player" : "Find a team"} aria-label="Search player, team or stat" />
        </form>
      </header>
      {chips}
      <Seg label="How likely" testid="props-tier" options={SINGLE_TIERS} value={q.tier === "low" ? null : q.tier} name={(t) => SINGLE_TIER_NAME[t]}
           sub={(t) => <><span data-testid={`props-tier-${t}-n`}>{page.counts[t] ?? 0}</span> {SORT_OF[t]}</>} onChange={(tier) => go({ tier })} />
      <div className="bt-chips mt-3">
        {KINDS.map((x) => (
          <button key={x.k} type="button" aria-pressed={q.kind === x.k} data-testid={`props-kind-${x.k}`} onClick={() => go({ kind: x.k })}>{x.face}</button>
        ))}
        <label className="relative ml-auto">
          {SORTS.find((s) => s.s === q.sort)?.face} <CaretDown size={14} aria-hidden />
          <select aria-label="Sort by" data-testid="props-sort" value={q.sort} onChange={(e) => go({ sort: e.target.value as SinglesSort })}
                  className="absolute inset-0 w-full cursor-pointer appearance-none text-base opacity-0">
            {SORTS.map((s) => <option key={s.s} value={s.s}>{s.face}</option>)}
          </select>
        </label>
      </div>

      {page.rows.length === 0 ? (
        <p data-testid="props-none" className="bt-empty">
          {q.q ? `Nothing matches “${q.q}” here.` : "Nothing here for games that haven't started."}
        </p>
      ) : q.kind === "prop" ? (
        <ul className="bt-players">{players.map((p) => <PlayerCard key={p.key} p={p} sport={sport} faces={p.g ? faces[p.g] : undefined} />)}</ul>
      ) : (
        <ul className="bt-list">{page.rows.map((r) => <LineRow key={`${r.m}-${r.side}`} r={r} sport={sport} />)}</ul>
      )}

      {n > size && (
        <nav aria-label="Pages" className="bt-pages">
          {q.offset > 0
            ? <Link href={singlesHref(q, { offset: Math.max(q.offset - size, 0) })} data-testid="props-prev" className="bt-link tap flex items-center">Previous</Link>
            : <span />}
          <span className="bt-note">{q.offset + 1} to {to} of {n}</span>
          {to < n
            ? <Link href={singlesHref(q, { offset: q.offset + size })} data-testid="props-next" className="bt-link tap flex items-center">Next</Link>
            : <span />}
        </nav>
      )}
      <footer className="bt-note mt-4 max-w-measure">
        {q.tier === "low"
          ? <Link href={singlesHref(q, { tier: "safer" })} className="bt-link tap flex items-center">Back from the long shots under 5¢</Link>
          : (page.counts.low ?? 0) > 0 && (
            <Link href={singlesHref(q, { tier: "low" })} data-testid="props-low" className="bt-link tap flex items-center">
              Long shots under 5¢ ({page.counts.low})
            </Link>
          )}
        <details data-testid="props-how" className="bt-fold">
          <summary>How the prices work</summary>
          <p>
            Safer costs 60 to 85¢, Mid 30 to 60¢, Lotto 5 to 30¢. Every price is after Kalshi&apos;s fee. Where the
            sportsbooks or ESPN price the same bet, it shows how the two compare. Everywhere else the only price is
            Kalshi&apos;s own, so the number is what it costs to trade, not an edge.
          </p>
        </details>
      </footer>
    </section>
  );
}
