"use client";

import Link from "next/link";
import { useOptimistic, useRef, useState, useTransition } from "react";

import { addEntry } from "@/app/(app)/capital/actions";
import { Fold } from "@/components/ui/fold";
import type { CapitalData } from "@/lib/capital/data";
import {
  RANGES,
  applyEntry,
  correctionFor,
  emptyMode,
  entryStamp,
  inRange,
  money,
  moved,
  movedLabel,
  series,
  share,
  shortDate,
  signedCents,
  signedMoney,
  sourceLabel,
  type Entry,
  type Mode,
  type ModeToday,
  type Range,
} from "@/lib/capital/types";

import { BLANK, Composer, EntryRow, KIND_LABEL, type Draft } from "./entries";
import { Graph, Spark } from "./graph";

// /capital (the approved mock, owner, Dec 29): what you have, how it moved,
// what it is made of. Real and play money are two switches of one page and
// are never added together. Writes are server actions applied optimistically;
// a failed save reverts and says why.

type Model = { modes: ModeToday[]; entries: Entry[] };

function reduce(m: Model, entry: Entry): Model {
  const has = m.modes.some((x) => x.mode === entry.mode);
  const modes = (has ? m.modes : [...m.modes, emptyMode(entry.mode)]).map((x) => applyEntry(x, entry));
  return { modes, entries: [entry, ...m.entries] };
}

/** Entries listed before the rest fold under "All entries · N". */
export const LATEST = 10;

const RANGE_LABEL: Record<Range, string> = { "1W": "Week", "1M": "Month", "3M": "3 months", All: "All" };

export function CapitalView({ data, today }: { data: CapitalData; today: string }) {
  const [model, add] = useOptimistic<Model, Entry>({ modes: data.modes, entries: data.entries }, reduce);
  const [saving, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [mode, setMode] = useState<Mode>(data.modes.some((m) => m.mode === "live") ? "live" : "paper");
  const composer = useRef<HTMLDivElement>(null);

  const entries = model.entries.filter((e) => e.mode === mode);
  const tests = data.entries.filter((e) => e.is_test);
  const testNet = tests.length ? tests.reduce((s, e) => s + signedCents(e), 0) : null;

  function submit(entry: Omit<Entry, "id" | "created_at" | "pending">, confirm: string) {
    setMode(entry.mode);
    startTransition(async () => {
      add({ ...entry, id: `pending-${crypto.randomUUID()}`, created_at: new Date().toISOString(), pending: true });
      try {
        const r = await addEntry({ mode: entry.mode, kind: entry.kind, cents: entry.amount, note: entry.note, confirm });
        setError(r.ok ? null : r.error);
      } catch {
        // Only the network can throw here: an action reports its own
        // failures in its result (src/lib/action-result.ts).
        setError("That didn't save. Check the connection and try again.");
      }
    });
  }

  function open(d: Draft) {
    setDraft(d);
    requestAnimationFrame(() => {
      composer.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      composer.current?.querySelector<HTMLInputElement>('input[name="amount"]')?.focus({ preventScroll: true });
    });
  }

  function correct(e: Entry) {
    const cents = correctionFor(e);
    open({
      kind: "adjustment",
      sign: cents < 0 ? "subtract" : "add",
      amount: (Math.abs(cents) / 100).toFixed(2),
      note: `Correction: ${KIND_LABEL[e.kind].toLowerCase()} ${signedMoney(signedCents(e))}, ${entryStamp(e.created_at)}`,
      mode: e.mode,
      confirm: "",
    });
  }

  const row = (e: Entry) => <EntryRow key={e.id} entry={e} onCorrect={() => correct(e)} />;

  return (
    <div aria-busy={saving} data-testid="capital" className="cap">
      <h1 className="sr-only">Capital</h1>
      <Money
        key={mode}
        mode={model.modes.find((m) => m.mode === mode) ?? null}
        snapshots={data.snapshots[mode]}
        today={today}
        which={mode}
        onWhich={(m) => { setMode(m); setDraft((d) => d && { ...d, mode: m, confirm: "" }); }}
        onAdd={() => open({ ...BLANK, mode })}
      />

      <section aria-label="Entries" className="cap-flow">
        {testNet !== null && (
          // Only a verified e2e request ever gets here (db/027): say plainly that
          // the numbers above are not the real record.
          <p data-testid="test-view" className="mb-4 text-sm text-danger">
            Test view · includes test entries ({signedMoney(testNet)} net)
          </p>
        )}
        {error && <p role="alert" className="mb-4 text-sm text-danger">{error}</p>}
        <div className="flex items-center justify-between gap-4">
          <h2>In and out</h2>
          <button type="button" data-testid="add-money" aria-expanded={!!draft} onClick={() => (draft ? setDraft(null) : open({ ...BLANK, mode }))} className="tap px-2 text-base font-semibold text-accent">
            {draft ? "Close" : "Add money"}
          </button>
        </div>
        {draft && (
          <div ref={composer}>
            <Composer ref={null} draft={draft} onChange={setDraft} onSubmit={(entry, confirm) => { submit(entry, confirm); setDraft(null); }} />
          </div>
        )}
        {entries.length === 0 ? (
          <p className="py-4 text-base text-text-muted">Nothing in or out yet.</p>
        ) : (
          <>
            <ul data-testid="entries">{entries.slice(0, LATEST).map(row)}</ul>
            {entries.length > LATEST && (
              <Fold label="All entries" count={entries.length} testId="all-entries">{entries.slice(LATEST).map(row)}</Fold>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function Money({
  mode, snapshots, today, which, onWhich, onAdd,
}: {
  mode: ModeToday | null;
  snapshots: CapitalData["snapshots"][Mode];
  today: string;
  which: Mode;
  onWhich: (m: Mode) => void;
  onAdd: () => void;
}) {
  const [range, setRange] = useState<Range>("1M");
  const [source, setSource] = useState<string | null>(null);
  const [at, setAt] = useState<number | null>(null);

  const picked = mode?.sources.find((s) => s.source === source) ?? null;
  const shown = picked ?? mode?.total ?? null;
  const of = (s: string | null, value: number) => {
    const all = series(s ? snapshots.filter((r) => r.source === s) : snapshots, today, value);
    const cut = inRange(all, range, today);
    return cut.length >= 2 ? cut : all.slice(-2);
  };
  const points = shown ? of(picked?.source ?? null, shown.value) : [];
  const point = at === null ? null : points[Math.min(at, points.length - 1)];
  const value = point?.value ?? shown?.value ?? 0;
  const [dollars, cents] = money(value).split(".");
  const change = points.length > 1 ? moved(points[0].value, value) : null;

  return (
    <section aria-label={which === "live" ? "Real money" : "Play money"} data-testid={mode ? `capital-${which}` : "capital-none"} className="cap-money">
      <div className="scene cap-top">
        <div className="cap-head">
          <div>
            <p data-testid="mode-tag">{picked ? sourceLabel(picked.source) : which === "live" ? "Your money" : "Play money"}</p>
            <p data-testid="capital-total" className="cap-total">{dollars}<small>.{cents}</small></p>
            {mode && (
              <p data-testid="capital-change" className={change?.tone === "up" ? "is-up" : ""}>
                {point ? shortDate(point.date) : change ? movedLabel(change, range) : "The graph starts tonight"}
              </p>
            )}
          </div>
          <div role="group" aria-label="Which money" className="cap-switch">
            {(["live", "paper"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={which === m} onClick={() => onWhich(m)}>{m === "live" ? "Real" : "Play"}</button>
            ))}
          </div>
        </div>
        {mode ? (
          <>
            <Graph points={points} at={at} onAt={setAt} label={`${which === "live" ? "Real" : "Play"} money by day`} />
            <div role="group" aria-label="Range" className="cap-ranges">
              {RANGES.map((r) => (
                <button key={r} type="button" aria-pressed={range === r} onClick={() => { setRange(r); setAt(null); }}>{RANGE_LABEL[r]}</button>
              ))}
            </div>
          </>
        ) : (
          <div className="cap-none">
            <p>No real money in here yet.</p>
            <div>
              <button type="button" onClick={onAdd}>Add some</button>
              <Link href="/betting/mybets">See my Kalshi bets</Link>
            </div>
          </div>
        )}
      </div>

      {mode && mode.sources.length > 0 && (
        <div className="cap-made">
          {mode.sources.length > 1 && (
            <div aria-hidden className="cap-bar">
              {mode.sources.map((s, i) => <i key={s.source} className={`acct-${i % 6}`} style={{ flexGrow: Math.max(0.01, share(s.value, mode.total.value)) }} />)}
            </div>
          )}
          <h2>What it’s made of</h2>
          <ul data-testid="capital-breakdown">
            {mode.sources.map((s, i) => {
              const line = of(s.source, s.value);
              const m = line.length > 1 ? moved(line[0].value, s.value) : null;
              return (
                <li key={s.source} data-testid="source-row" data-source={s.source}>
                  <button type="button" aria-pressed={source === s.source} disabled={mode.sources.length < 2} onClick={() => { setSource(source === s.source ? null : s.source); setAt(null); }} className={`acct-${i % 6}`}>
                    <span aria-hidden className="cap-coin">{s.source === "bankroll" ? "$" : sourceLabel(s.source).slice(0, 1)}</span>
                    <span className="min-w-0">
                      <b>{sourceLabel(s.source)}</b>
                      {mode.sources.length > 1 && <small data-testid="source-share">{Math.round(share(s.value, mode.total.value) * 100)}% of it</small>}
                    </span>
                    <Spark points={line} />
                    <span className="text-right">
                      <b data-testid="source-value">{money(s.value)}</b>
                      {m && <small className={m.tone === "up" ? "text-hit" : ""}>{m.tone === "flat" ? "Sitting still" : signedMoney(m.cents)}</small>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
