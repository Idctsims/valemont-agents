"use client";

import { useEffect, useId, useRef } from "react";

import { Chips, MoreMenu } from "@/components/ventures/parts";
import { KINDS, entryStamp, parseAmount, signedCents, signedMoney, type Entry, type Kind, type Mode } from "@/lib/capital/types";

// Money in and out: the entries, and the form that adds one. Append-only: a
// mistake is corrected with an adjustment, never edited.

export type Draft = {
  kind: Kind;
  /** For an adjustment only: which way it moves the balance. */
  sign: "add" | "subtract";
  amount: string;
  note: string;
  mode: Mode;
  /** What was typed into the LIVE confirmation. */
  confirm: string;
};

export const BLANK: Draft = { kind: "deposit", sign: "add", amount: "", note: "", mode: "paper", confirm: "" };

export const KIND_LABEL: Record<Kind, string> = { deposit: "Money in", withdrawal: "Money out", adjustment: "Correction" };
const MODE_LABEL: Record<Mode, string> = { paper: "Play", live: "Real" };

/**
 * Two lines. Line 1: the note, the amount on the right in a fixed-width
 * column. Line 2: when, and what it was. An entry with no note leads with
 * its kind, and line 2 then skips it.
 */
export function EntryRow({ entry, onCorrect }: { entry: Entry; onCorrect: () => void }) {
  const cents = signedCents(entry);
  const meta: React.ReactNode[] = [<span key="at">{entryStamp(entry.created_at)}</span>];
  if (entry.note) meta.push(<span key="kind">{KIND_LABEL[entry.kind]}</span>);
  if (entry.is_test) {
    meta.push(
      <span key="test" data-testid="test-tag" className="rounded-pill border border-text-muted px-1.5 text-text">
        test
      </span>,
    );
  }
  if (entry.pending) meta.push(<span key="saving">saving</span>);

  return (
    <li data-testid="entry-row" data-kind={entry.kind} data-mode={entry.mode} className="flex gap-2 border-b border-border py-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-3">
          <p data-testid="entry-title" className="min-w-0 flex-1 text-base font-medium text-text text-pretty">
            {entry.note ?? KIND_LABEL[entry.kind]}
          </p>
          <span
            data-testid="entry-amount"
            className="min-w-amount shrink-0 whitespace-nowrap text-right text-base font-medium text-text tabular-nums"
          >
            {signedMoney(cents)}
          </span>
        </div>
        <p data-testid="entry-meta" className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-text-muted">
          {meta}
        </p>
      </div>
      <div className="-my-2 -mr-2 self-center">
        {entry.pending ? (
          // Holds the menu's place, so the amount does not jump when the save lands.
          <span aria-hidden className="tap block" />
        ) : (
          <MoreMenu label="Entry actions" items={[{ label: "Correct with adjustment", onSelect: onCorrect }]} />
        )}
      </div>
    </li>
  );
}

export function Composer({
  ref,
  draft,
  onChange,
  onSubmit,
}: {
  ref: React.Ref<HTMLFormElement>;
  draft: Draft;
  onChange: (d: Draft) => void;
  onSubmit: (entry: Omit<Entry, "id" | "created_at" | "pending">, confirm: string) => void;
}) {
  const confirmId = useId();
  const cents = parseAmount(draft.amount);
  const liveReady = draft.mode === "paper" || draft.confirm === "LIVE";
  const signed = cents === null ? null : draft.kind === "withdrawal" || (draft.kind === "adjustment" && draft.sign === "subtract") ? -cents : cents;
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const confirmField = useRef<HTMLInputElement>(null);

  // Focus the confirmation when the switch flips to LIVE, not on mount.
  const lastMode = useRef(draft.mode);
  useEffect(() => {
    if (lastMode.current !== "live" && draft.mode === "live") confirmField.current?.focus();
    lastMode.current = draft.mode;
  }, [draft.mode]);

  return (
    <form
      ref={ref}
      data-testid="entry-composer"
      aria-label="New entry"
      className="cap-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (cents === null || signed === null || !liveReady) return;
        onSubmit(
          {
            mode: draft.mode,
            kind: draft.kind,
            // Deposits and withdrawals are stored positive; an adjustment carries its sign.
            amount: draft.kind === "adjustment" ? signed : cents,
            note: draft.note.trim() || null,
          },
          draft.mode === "live" ? draft.confirm : "",
        );
      }}
    >
      <Chips label="Entry kind" options={KINDS} value={draft.kind} onChange={(k) => k && set({ kind: k })} render={(k) => KIND_LABEL[k]} />
      {draft.kind === "adjustment" && (
        <Chips
          label="Adjustment direction"
          options={["add", "subtract"] as const}
          value={draft.sign}
          onChange={(s) => s && set({ sign: s })}
          render={(s) => (s === "add" ? "Add" : "Take away")}
        />
      )}

      <label className="flex items-center gap-2 border-b border-border focus-within:border-accent">
        <span aria-hidden className="font-display text-3xl text-text-muted">
          $
        </span>
        <input
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="next"
          value={draft.amount}
          onChange={(e) => set({ amount: e.target.value })}
          placeholder="0.00"
          aria-label="Amount"
          className="tap min-w-0 flex-1 bg-transparent font-display text-3xl text-text tabular-nums outline-none placeholder:text-text-muted"
        />
      </label>
      <input
        name="note"
        value={draft.note}
        maxLength={500}
        autoComplete="off"
        onChange={(e) => set({ note: e.target.value })}
        placeholder="Note (optional)"
        aria-label="Note"
        className="tap border-b border-border bg-transparent text-base text-text outline-none placeholder:text-text-muted focus:border-accent"
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Mode" className="flex rounded-pill border border-border p-0.5">
          {(["paper", "live"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={draft.mode === m}
              onClick={() => set({ mode: m, confirm: "" })}
              className={`tap inline-flex text-sm font-medium items-center rounded-pill px-4 transition-colors ${
                draft.mode === m
                  ? m === "live"
                    ? "bg-live-fill text-live"
                    : "bg-on-pace-fill text-on-pace"
                  : "text-text-muted hover:text-text"
              }`}
            >
              {MODE_LABEL[m]}
            </button>
          ))}
        </div>
        <button
          type="submit"
          disabled={cents === null || !liveReady}
          className="cap-add"
        >
          {signed === null ? "Add it" : `Add ${signedMoney(signed)}`}
        </button>
      </div>

      {draft.mode === "live" && (
        <div data-testid="live-confirm" className="relative border-l-2 border-live pl-4">
          <label htmlFor={confirmId} className="block text-sm text-live">
            This is real money. Type LIVE to record it.
          </label>
          <input
            id={confirmId}
            ref={confirmField}
            value={draft.confirm}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            onChange={(e) => set({ confirm: e.target.value })}
            placeholder="LIVE"
            className="tap mt-1 w-full border-b border-border bg-transparent font-mono text-base text-text outline-none placeholder:text-text-muted focus:border-live"
          />
        </div>
      )}
    </form>
  );
}
