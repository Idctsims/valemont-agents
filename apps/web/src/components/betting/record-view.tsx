import Link from "next/link";

import { TIER_NAME, back, graphPaths, signedUsd, usd, type ParlayRecord, type RecordRow } from "@/lib/betting/parlays";

// The Record (docs/parlays_page.md §3; the approved mock, owner, Dec 29): each
// kind of parlay on its own card, one set of rules at a time, never a figure
// across kinds or rules (CLAUDE.md §9.2). The big number is what $1 gave back
// on average (1 + the §9 R-multiple, fees in); its line is every finished
// ticket in order against the even line. The price against the close is in the
// details, with its ages, and never called profit.

const AGENTS = [
  { tier: "safer", scope: "sport", name: "Safer", legs: "3 to 5 legs" },
  { tier: "mid", scope: "sport", name: "Mid", legs: "6 to 10 legs" },
  { tier: "lotto", scope: "sport", name: "Lotto", legs: "11 to 20 legs" },
  { tier: "lotto", scope: "cross_sport", name: "Lotto, mixed sports", legs: "11 to 20 legs" },
];

const signedPct = (x: number | undefined) => (typeof x === "number" ? `${x < 0 ? "−" : "+"}${Math.abs(x * 100).toFixed(1)}%` : "–");

function Fact({ k, v, testId }: { k: string; v: React.ReactNode; testId?: string }) {
  return <div><dt>{k}</dt><dd data-testid={testId}>{v}</dd></div>;
}

function AgentCard({ a, row, sports, line }: { a: (typeof AGENTS)[number]; row?: RecordRow; sports: RecordRow[]; line?: number[] }) {
  const empty = Object.entries(row?.empty ?? {}).sort((x, y) => y[1] - x[1]);
  const path = line && line.length > 1 ? graphPaths(line) : null;
  const played = sports.filter((s) => s.settled > 0).sort((x, y) => y.settled - x.settled);
  return (
    <article data-testid="record-agent" data-tier={a.tier} data-scope={a.scope} className="bt-record">
      <header><h2>{a.name}</h2><span className="bt-note">{a.legs}</span></header>
      {!row ? <p className="mt-3">No ticket yet under these rules.</p>
        : row.settled === 0 ? <p className="mt-3">{row.tickets} {row.tickets === 1 ? "ticket" : "tickets"}, none finished yet.</p> : (
        <>
          <strong data-testid="record-r">{back(row.r_mean ?? 0)}<small>back for every $1</small></strong>
          {path && (
            <svg viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden className="bt-graph"><path d={path.even} /><path d={path.line} /></svg>
          )}
          <p>{row.hit} of {row.settled} hit{row.partial ? `, ${row.partial} partly` : ""}{row.open ? `, ${row.open} still open` : ""}</p>
          {row.hit <= 2 && (
            <p data-testid="record-few" className="bt-note mt-1">
              {row.hit === 0 ? "No wins yet, so one would change this a lot." : `Only ${row.hit} ${row.hit === 1 ? "win" : "wins"} so far, so one more would change this a lot.`}
            </p>
          )}
          {played.length > 0 && (
            <details className="bt-fold mt-1">
              <summary>By sport</summary>
              <ul className="bt-sports">
                {played.map((s) => {
                  const r = s.r_mean ?? 0;
                  return (
                    <li key={s.sport}>
                      <span>{s.sport}<small>{s.hit} of {s.settled} hit</small></span>
                      <i aria-hidden data-down={r < 0 ? "" : undefined}><u style={{ "--w": `${Math.min(50, Math.abs(r) * 50)}%` } as React.CSSProperties} /></i>
                      <b>{back(r)}</b>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
          <details className="bt-fold" data-testid="record-more">
            <summary>The details</summary>
            <dl className="bt-facts">
              <Fact k="Practice money" testId="record-pl" v={`${signedUsd(row.pl ?? 0)} on ${usd(row.staked ?? 0)}`} />
              {row.r_se != null && row.r_se > 0 && <Fact k="Give or take, on each $1" testId="record-se" v={`${Math.round(row.r_se * 100)}¢`} />}
              {!!row.days && <Fact k="Days with tickets" v={row.days} />}
              <Fact k="Price against the close" testId="record-clv" v={row.clv_n ? signedPct(row.clv_pct_mean) : "none read yet"} />
              {row.clv_n > 0 && <Fact k="How old those prices were" v={`median ${row.age_med ?? "–"} min, max ${row.age_max ?? "–"} min`} />}
              <Fact k="Closes we missed" v={row.missed} />
            </dl>
            <p className="bt-note mt-2">Above zero against the close means the price got better after we picked. That&apos;s a good sign, not profit.</p>
            {a.scope === "cross_sport" && <p className="bt-note mt-2">Prices across games are a guess: the only sample is 2025 NFL.</p>}
            {empty.length > 0 && <p className="bt-note mt-2">Empty slots, by the rule that stopped them: {empty.map(([r, n]) => `${r} ${n}`).join(", ")}.</p>}
          </details>
        </>
      )}
    </article>
  );
}

export function RecordView({ rec, cohort, lines }: { rec: ParlayRecord; cohort: string; lines: Record<string, number[]> }) {
  const newest = rec.cohorts[rec.cohorts.length - 1];
  return (
    <section aria-labelledby="record-h" data-testid="record-page" data-cohort={cohort} className="bt-page bt-stack">
      <h1 id="record-h">The record</h1>
      {rec.cohorts.length > 1 && (
        <nav aria-label="Rules" className="bt-chips">
          {[...rec.cohorts].reverse().map((c) => (
            <Link key={c} href={`/betting/record?cohort=${encodeURIComponent(c)}`} aria-current={c === cohort ? "page" : undefined}
                  data-testid={`record-cohort-${c}`}>{c === newest ? "Rules now" : "Older rules"}, {c}</Link>
          ))}
        </nav>
      )}
      <p className="text-text-muted">What each kind of ticket gives back for every $1 bet, fees in.</p>
      <div className="bt-records">
        {AGENTS.map((a) => {
          const mine = rec.rows.filter((r) => r.tier === a.tier && r.scope === a.scope && r.rv === cohort);
          return <AgentCard key={`${a.tier}-${a.scope}`} a={a} row={mine.find((r) => !r.sport)} sports={mine.filter((r) => r.sport)}
                            line={lines[`${a.tier}:${a.scope}`]} />;
        })}
      </div>
      <p className="bt-note">Practice tickets, no real money. {TIER_NAME.safer}, {TIER_NAME.mid} and {TIER_NAME.lotto} each keep their own score.</p>
    </section>
  );
}
