"use client";

import { ChartLineUp, Check, FileText, Gavel, ImageSquare, LinkedinLogo, PuzzlePiece, type Icon } from "@phosphor-icons/react";
import Link from "next/link";
import { useId, useOptimistic, useState, useTransition } from "react";

import {
  addDate,
  addLogEntry,
  addWorkstream,
  setDateDone,
  setVentureArchived,
  updateVenture,
  updateWorkstream,
  type VentureFields,
  type WorkstreamFields,
} from "@/app/(app)/ventures/actions";
import { Fold } from "@/components/ui/fold";
import type { ActionResult } from "@/lib/action-result";
import type { Goal } from "@/lib/goals/types";
import {
  LOG_KINDS,
  STAGES,
  STAGE_LABEL,
  WORKSTREAM_STATES,
  defaultDue,
  dueWords,
  logStamp,
  metaLine,
  moveSince,
  type LogEntry,
  type LogKind,
  type Stage,
  type Venture,
  type VentureDate,
  type Workstream,
} from "@/lib/ventures/types";

import { useWags } from "@/components/wags/wags-provider";
import { FIRST_STEPS, placeOf } from "@/lib/ventures/place";

import { NextForm } from "./next-form";
import { Chips, InlineText, SectionLabel } from "./parts";
import { PlaceArt } from "./place-art";

// /ventures/[slug]: one venture as its own place (the approved mock, owner,
// Dec 29): the drawing, then the next move, its pieces, dates, this week's
// linked goals, notes and the story so far. Every write is a
// server action applied optimistically; a failed save reverts and says why.

type Model = { venture: Venture; workstreams: Workstream[]; dates: VentureDate[]; log: LogEntry[] };

type Change =
  | { t: "venture"; patch: Partial<Venture> }
  | { t: "ws-add"; ws: Workstream }
  | { t: "ws"; id: string; patch: Partial<Workstream> }
  | { t: "date-add"; date: VentureDate }
  | { t: "date"; id: string; done: boolean }
  | { t: "log"; entry: LogEntry };

function reduce(m: Model, c: Change): Model {
  switch (c.t) {
    case "venture":
      return { ...m, venture: { ...m.venture, ...c.patch } };
    case "ws-add":
      return { ...m, workstreams: [...m.workstreams, c.ws] };
    case "ws":
      return { ...m, workstreams: m.workstreams.map((w) => (w.id === c.id ? { ...w, ...c.patch } : w)) };
    case "date-add":
      return { ...m, dates: [...m.dates, c.date] };
    case "date":
      return {
        ...m,
        dates: m.dates.map((d) => (d.id === c.id ? { ...d, done_at: c.done ? new Date().toISOString() : null } : d)),
      };
    case "log":
      return { ...m, log: [c.entry, ...m.log] };
  }
}

export function VentureDetail({
  venture,
  workstreams,
  dates,
  log,
  goals,
  today,
  startEditing = false,
}: Model & { goals: Goal[]; today: string; startEditing?: boolean }) {
  const [model, change] = useOptimistic<Model, Change>({ venture, workstreams, dates, log }, reduce);
  const [saving, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(startEditing);
  const [wholeStory, setWholeStory] = useState(false);
  const wags = useWags();

  function run(c: Change, action: () => Promise<ActionResult>) {
    startTransition(async () => {
      change(c);
      try {
        const r = await action();
        setError(r.ok ? null : r.error);
      } catch {
        // Only the network can throw here: an action reports its own
        // failures in its result (src/lib/action-result.ts).
        setError("That didn't save. Check the connection and try again.");
      }
    });
  }

  const v = model.venture;
  const editVenture = (patch: VentureFields) =>
    run({ t: "venture", patch: patch as Partial<Venture> }, () => updateVenture(v.id, patch));
  const editWorkstream = (id: string, patch: WorkstreamFields) =>
    run({ t: "ws", id, patch: patch as Partial<Workstream> }, () => updateWorkstream(id, patch));
  const toggleDate = (d: VentureDate) =>
    run({ t: "date", id: d.id, done: !d.done_at }, () => setDateDone(d.id, !d.done_at));
  const newDate = (workstreamId: string | null, label: string, dueOn: string) =>
    run(
      {
        t: "date-add",
        date: { id: crypto.randomUUID(), venture_id: v.id, workstream_id: workstreamId, label, due_on: dueOn, done_at: null },
      },
      () => addDate(v.id, workstreamId, label, dueOn),
    );

  const shown = model.workstreams.filter((w) => w.state !== "parked");
  const parked = model.workstreams.filter((w) => w.state === "parked");
  const openDates = model.dates.filter((d) => !d.done_at).sort((a, b) => a.due_on.localeCompare(b.due_on));
  const doneDates = model.dates.filter((d) => d.done_at);
  const wsName = (id: string | null) => model.workstreams.find((w) => w.id === id)?.name ?? null;

  const place = placeOf(v);
  const lit = !!v.next_action;
  const since = moveSince(model.log, v.next_action);
  const setNext = (next: string) => editVenture({ next_action: next });
  const moveDone = () => {
    const was = `Done: ${v.next_action}`;
    startTransition(() => {
      change({ t: "log", entry: { id: `pending-${crypto.randomUUID()}`, kind: "milestone", entry: was, created_at: new Date().toISOString(), pending: true } });
    });
    run({ t: "venture", patch: { next_action: null } }, async () => {
      const r = await updateVenture(v.id, { next_action: null });
      return r.ok ? addLogEntry(v.id, "milestone", was) : r;
    });
  };
  const archive = (away: boolean) =>
    run({ t: "venture", patch: { archived_at: away ? new Date().toISOString() : null } }, () => setVentureArchived(v.id, away));
  const row = (w: Workstream) => (
    <WorkstreamRow
      key={w.id}
      ws={w}
      dates={model.dates.filter((d) => d.workstream_id === w.id)}
      today={today}
      onEdit={(patch) => editWorkstream(w.id, patch)}
      onToggleDate={toggleDate}
      onAddDate={(label, due) => newDate(w.id, label, due)}
    />
  );

  return (
    <article aria-busy={saving} data-testid="venture-detail">
      <header className={`scene place-hero place-${place} ${lit ? "" : "place-off"}`}>
        <span aria-hidden className="place-rays" />
        <span aria-hidden className="place-sun" />
        <Link href="/ventures" className="place-back">All ventures</Link>
        <div className="place-title">
          <h1 className="font-display">{v.name}</h1>
          {v.tagline && <p>{v.tagline}</p>}
        </div>
        <PlaceArt place={place} lit={lit} wide />
        <span aria-hidden className="place-ground" />
      </header>

      <section aria-label="Next action" className="scene-card">
        {lit ? (
          <>
            <p className="text-sm text-text-muted">Next move</p>
            <InlineText
              testId="venture-next"
              label="Next action"
              value={v.next_action}
              placeholder="What's the one next move?"
              maxLength={300}
              className="font-display text-3xl text-text"
              onSave={(next) => editVenture({ next_action: next })}
              actions={(edit) => (
                <>
                  {since && <p className="mt-1 text-sm text-text-muted">{since}</p>}
                  <div className="scene-acts">
                    <button type="button" className="scene-go" onClick={moveDone}>Done</button>
                    <button type="button" onClick={edit}>Change it</button>
                  </div>
                </>
              )}
            />
          </>
        ) : (
          <NextForm name={v.name} ideas={nextIdeas(model.workstreams)} onSet={setNext} />
        )}
        {v.blockers && (
          <div className="mt-4 border-t border-border pt-3">
            <p className="text-sm text-danger">Blocked</p>
            <InlineText
              label="Blockers"
              value={v.blockers}
              placeholder="Nothing blocking"
              multiline
              maxLength={2000}
              className="text-base text-text"
              onSave={(next) => editVenture({ blockers: next })}
            />
          </div>
        )}
        {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
      </section>

      {editing && <DetailsForm venture={v} onCancel={() => setEditing(false)} onSave={(patch) => { setEditing(false); editVenture(patch); }} />}

      <div className="place-body">
        <div>
          <section aria-label="Workstreams" className="mb-9">
            <SectionLabel>In the works</SectionLabel>
            {shown.length ? (
              <ul>{shown.map(row)}</ul>
            ) : (
              <p className="text-sm text-text-muted">Break it into parts once you know them, like permitting or legal.</p>
            )}
            <AddLine
              action="Add a piece"
              placeholder="Workstream name"
              onAdd={(name) =>
                run(
                  {
                    t: "ws-add",
                    ws: { id: crypto.randomUUID(), venture_id: v.id, name, state: "active", next_action: null, notes: null, sort_order: 1000 },
                  },
                  () => addWorkstream(v.id, name),
                )
              }
            />
          </section>

          {parked.length > 0 && (
            <section aria-label="Later" className="mb-9" data-testid="workstreams-parked">
              <SectionLabel>Later</SectionLabel>
              <ul>{parked.map(row)}</ul>
            </section>
          )}

          <section aria-label="Dates" className="mb-9">
            <SectionLabel>Dates</SectionLabel>
            {openDates.length === 0 ? (
              <p className="text-sm text-text-muted">No open dates.</p>
            ) : (
              <ul>
                {openDates.map((d) => (
                  <DateRow key={d.id} date={d} workstream={wsName(d.workstream_id)} today={today} onToggle={() => toggleDate(d)} />
                ))}
              </ul>
            )}
            <DateForm today={today} onAdd={(label, due) => newDate(null, label, due)} />
            {doneDates.length > 0 && (
              <Fold label="Done" count={doneDates.length} testId="dates-done">
                {doneDates.map((d) => (
                  <DateRow key={d.id} date={d} workstream={wsName(d.workstream_id)} today={today} onToggle={() => toggleDate(d)} />
                ))}
              </Fold>
            )}
          </section>

          {goals.length > 0 && (
            <section aria-label="This week's goals" className="mb-9">
              <SectionLabel>This week</SectionLabel>
              <ul>
                {goals.map((g) => (
                  <li key={g.id} className="flex items-center gap-3 border-b border-border py-3 last:border-b-0">
                    <span className={`piece-mark size-6 ${g.status === "done" ? "piece-done" : ""}`} aria-hidden>
                      {g.status === "done" && <Check size={12} weight="bold" />}
                    </span>
                    <span className={g.status === "open" ? "text-text" : "text-text-muted line-through"}>{g.title}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <div>
          {metaLine(v) && (
            <section aria-label="Your part" className="mb-9">
              <SectionLabel>Your part</SectionLabel>
              <p data-testid="venture-meta" className="text-text">{metaLine(v)}</p>
            </section>
          )}

          <section aria-label="Notes" className="mb-9">
            <SectionLabel>Notes</SectionLabel>
            <InlineText
              label="Notes"
              value={v.notes}
              placeholder="Add notes"
              multiline
              maxLength={20000}
              className="text-base text-text"
              onSave={(next) => editVenture({ notes: next })}
            />
          </section>

          <section aria-label="Log" className="mb-6">
            <SectionLabel>Story so far</SectionLabel>
            <LogComposer
              onAdd={(kind, entry) =>
                run(
                  { t: "log", entry: { id: `pending-${crypto.randomUUID()}`, kind, entry, created_at: new Date().toISOString(), pending: true } },
                  () => addLogEntry(v.id, kind, entry),
                )
              }
            />
            <ul className="story">
              {(wholeStory ? model.log : model.log.slice(0, STORY)).map((l) => <LogRow key={l.id} entry={l} />)}
            </ul>
            {!wholeStory && model.log.length > STORY && (
              <button type="button" onClick={() => setWholeStory(true)} className="tap text-sm text-accent-ink">All {model.log.length}</button>
            )}
          </section>

          <div className="scene-acts">
            <button type="button" onClick={() => wags.open()}>Ask Wags about this</button>
            <button type="button" onClick={() => setEditing(true)}>Edit details</button>
            {v.archived_at ? (
              <button type="button" onClick={() => archive(false)}>Bring it back</button>
            ) : (
              <button type="button" onClick={() => archive(true)}>Put it away</button>
            )}
          </div>
          {v.archived_at && <p className="mt-3 text-sm text-text-muted">Put away. It&apos;s off the bay until you bring it back.</p>}
        </div>
      </div>
    </article>
  );
}

const STORY = 8;

/** The pieces' own next actions make the best chips; easy ones when there are none. */
function nextIdeas(ws: Workstream[]): string[] {
  const own = ws.filter((w) => w.state === "active" && w.next_action).map((w) => w.next_action!);
  return own.length ? own.slice(0, 4) : FIRST_STEPS;
}

// ------------------------------------------------------------------ parts

function DetailsForm({
  venture,
  onSave,
  onCancel,
}: {
  venture: Venture;
  onSave: (patch: VentureFields) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState({
    name: venture.name,
    tagline: venture.tagline ?? "",
    role: venture.role ?? "",
    next_action: venture.next_action ?? "",
    blockers: venture.blockers ?? "",
  });
  const [stage, setStage] = useState<Stage | null>(venture.stage);
  const field = (key: keyof typeof f, label: string, max: number, multiline = false) => (
    <label className="block">
      <span className="text-sm text-text-muted">{label}</span>
      {multiline ? (
        <textarea
          value={f[key]}
          maxLength={max}
          rows={3}
          onChange={(e) => setF({ ...f, [key]: e.target.value })}
          className="mt-1 w-full resize-y border-b border-border bg-transparent pb-1 text-base text-text outline-none focus:border-accent"
        />
      ) : (
        <input
          value={f[key]}
          maxLength={max}
          onChange={(e) => setF({ ...f, [key]: e.target.value })}
          className="tap mt-1 w-full border-b border-border bg-transparent text-base text-text outline-none focus:border-accent"
        />
      )}
    </label>
  );

  return (
    <form
      data-testid="venture-details-form"
      aria-label="Edit details"
      className="mt-6 flex flex-col gap-5 rounded-card border border-border bg-surface p-5 lg:max-w-3xl"
      onSubmit={(e) => {
        e.preventDefault();
        if (!f.name.trim()) return;
        onSave({
          name: f.name,
          tagline: f.tagline || null,
          role: f.role || null,
          stage,
          next_action: f.next_action || null,
          blockers: f.blockers || null,
        });
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
    >
      {field("name", "Name", 120)}
      {field("tagline", "Tagline", 200)}
      {field("role", "Your role", 120)}
      <div>
        <span className="text-sm text-text-muted">Stage</span>
        <div className="mt-2">
          <Chips label="Stage" options={STAGES} value={stage} onChange={setStage} render={(s) => STAGE_LABEL[s]} allowNone />
        </div>
      </div>
      {field("next_action", "Next action", 300)}
      {field("blockers", "Blockers", 2000, true)}
      <div className="flex gap-2">
        <button type="submit" className="tap rounded-pill px-3 text-sm font-medium text-accent hover:bg-surface-2">
          Save
        </button>
        <button type="button" onClick={onCancel} className="tap rounded-pill px-3 text-sm text-text-muted hover:bg-surface-2">
          Cancel
        </button>
      </div>
    </form>
  );
}

const STATE_LABEL = { active: "In the works", parked: "Later", done: "Done" } as const;
const KIND_LABEL = { note: "Note", decision: "Decision", milestone: "Milestone" } as const;

const PIECES: [RegExp, Icon][] = [
  [/network|linkedin|people|outreach/i, LinkedinLogo],
  [/render|design|brand|photo|look/i, ImageSquare],
  [/permit|filing|paper|application|license/i, FileText],
  [/invest|raise|money|fund|sales|revenue/i, ChartLineUp],
  [/legal|law|contract|compliance/i, Gavel],
];
function PieceIcon({ name }: { name: string }) {
  const I = PIECES.find(([re]) => re.test(name))?.[1] ?? PuzzlePiece;
  return <I size={23} weight="fill" />;
}

export function WorkstreamRow({
  ws,
  dates,
  today,
  onEdit,
  onToggleDate,
  onAddDate,
}: {
  ws: Workstream;
  dates: VentureDate[];
  today: string;
  onEdit: (patch: WorkstreamFields) => void;
  onToggleDate: (d: VentureDate) => void;
  onAddDate: (label: string, due: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const openCount = dates.filter((d) => !d.done_at).length;

  return (
    <li data-testid="workstream-row" data-state={ws.state} className="border-b border-border last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen((o) => !o)}
        className="tap flex w-full items-center gap-3 py-3 text-left"
      >
        <span aria-hidden className={`piece-mark ${ws.state === "done" ? "piece-done" : ws.state === "parked" ? "piece-later" : ""}`}>
          {ws.state === "done" ? <Check size={22} weight="bold" /> : <PieceIcon name={ws.name} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-3">
            <span className={`text-base font-medium ${ws.state === "done" ? "text-text-muted line-through" : "text-text"}`}>{ws.name}</span>
          </span>
          {/* Open, the editable field below says it; closed, this line does. */}
          {ws.next_action && !open && <span className="mt-1 block text-sm text-text-muted text-pretty">{ws.next_action}</span>}
        </span>
        {openCount > 0 && (
          <span className="shrink-0 text-sm text-text-muted">
            {openCount} {openCount === 1 ? "date" : "dates"}
          </span>
        )}
      </button>
      {open && (
        <div id={panel} className="flex flex-col gap-4 pb-5 pl-14">
          <Chips label={`${ws.name} state`} options={WORKSTREAM_STATES} value={ws.state} onChange={(s) => s && onEdit({ state: s })} render={(s) => STATE_LABEL[s]} />
          <div>
            <span className="text-sm text-text-muted">Next action</span>
            <InlineText
              label={`${ws.name} next action`}
              value={ws.next_action}
              placeholder="Add a next action"
              maxLength={300}
              className="text-base text-text"
              onSave={(next) => onEdit({ next_action: next })}
            />
          </div>
          <div>
            <span className="text-sm text-text-muted">Notes</span>
            <InlineText
              label={`${ws.name} notes`}
              value={ws.notes}
              placeholder="Add notes"
              multiline
              maxLength={20000}
              className="text-sm text-text"
              onSave={(next) => onEdit({ notes: next })}
            />
          </div>
          {dates.length > 0 && (
            <ul className="border-t border-border">
              {[...dates]
                .sort((a, b) => Number(!!a.done_at) - Number(!!b.done_at) || a.due_on.localeCompare(b.due_on))
                .map((d) => (
                  <DateRow key={d.id} date={d} today={today} onToggle={() => onToggleDate(d)} />
                ))}
            </ul>
          )}
          <DateForm today={today} onAdd={onAddDate} />
        </div>
      )}
    </li>
  );
}

function DateRow({
  date,
  workstream,
  today,
  onToggle,
}: {
  date: VentureDate;
  workstream?: string | null;
  today: string;
  onToggle: () => void;
}) {
  const done = !!date.done_at;
  const late = !done && date.due_on < today;
  return (
    <li data-testid="date-row" data-done={done || undefined} className="flex items-center gap-2 border-b border-border py-1">
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? `Reopen ${date.label}` : `Mark ${date.label} done`}
        onClick={onToggle}
        className="tap inline-flex shrink-0 items-center justify-center rounded-pill transition-colors hover:bg-surface-2"
      >
        <span
          className={`flex size-5 items-center justify-center rounded-pill border-2 transition-colors ${
            done ? "border-accent bg-accent text-on-accent" : "border-text-muted"
          }`}
        >
          {done && <Check size={12} weight="bold" aria-hidden />}
        </span>
      </button>
      <span className="min-w-0 flex-1">
        <span className={`block text-base ${done ? "text-text-muted line-through" : "text-text"}`}>{date.label}</span>
        <span className="flex flex-wrap gap-x-3 text-sm text-text-muted">
          <span className={late ? "text-danger" : ""}>{dueWords(date.due_on, today)}</span>
          {workstream && <span>{workstream}</span>}
        </span>
      </span>
    </li>
  );
}

function DateForm({ today, onAdd }: { today: string; onAdd: (label: string, due: string) => void }) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [due, setDue] = useState(defaultDue(today));
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="tap -ml-3 mt-1 inline-flex items-center rounded-pill px-3 text-sm text-accent hover:bg-surface-2">
        Add a date
      </button>
    );
  }
  return (
    <form
      data-testid="date-form"
      className="mt-2 flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!label.trim() || !due) return;
        onAdd(label.trim(), due);
        setLabel("");
        setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <input
        autoFocus
        value={label}
        maxLength={200}
        onChange={(e) => setLabel(e.target.value)}
        placeholder="What's due"
        aria-label="Date label"
        className="tap min-w-0 flex-1 border-b border-border bg-transparent text-sm text-text outline-none focus:border-accent"
      />
      <input
        type="date"
        value={due}
        onChange={(e) => setDue(e.target.value)}
        aria-label="Due on"
        className="tap border-b border-border bg-transparent text-sm text-text outline-none focus:border-accent"
      />
      <button type="submit" className="tap rounded-pill px-3 text-sm font-medium text-accent hover:bg-surface-2">
        Add
      </button>
    </form>
  );
}

function AddLine({ action, placeholder, onAdd }: { action: string; placeholder: string; onAdd: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="tap -ml-3 mt-1 inline-flex items-center rounded-pill px-3 text-sm text-accent hover:bg-surface-2">
        {action}
      </button>
    );
  }
  return (
    <form
      className="mt-2 flex items-center gap-2 border-b border-accent"
      onSubmit={(e) => {
        e.preventDefault();
        if (!value.trim()) return;
        onAdd(value.trim());
        setValue("");
        setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <input
        autoFocus
        value={value}
        maxLength={120}
        onChange={(e) => setValue(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="tap min-w-0 flex-1 bg-transparent text-base text-text outline-none placeholder:text-text-muted"
      />
      <button type="submit" className="tap shrink-0 rounded-pill px-3 text-sm font-medium text-accent hover:bg-surface-2">
        Add
      </button>
    </form>
  );
}

function LogComposer({ onAdd }: { onAdd: (kind: LogKind, entry: string) => void }) {
  const [kind, setKind] = useState<(typeof LOG_KINDS)[number]>("note");
  const [value, setValue] = useState("");
  return (
    <form
      data-testid="log-composer"
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!value.trim()) return;
        onAdd(kind, value.trim());
        setValue("");
        setKind("note");
      }}
    >
      <Chips label="Entry kind" options={LOG_KINDS} value={kind} onChange={(k) => k && setKind(k)} render={(k) => KIND_LABEL[k]} />
      <div className="flex items-center gap-2 border-b border-border focus-within:border-accent">
        <input
          value={value}
          maxLength={4000}
          onChange={(e) => setValue(e.target.value)}
          placeholder={`Add a ${kind}`}
          aria-label="Log entry"
          className="tap min-w-0 flex-1 bg-transparent text-base text-text outline-none placeholder:text-text-muted"
        />
        {value.trim() && (
          <button type="submit" className="tap shrink-0 rounded-pill px-3 text-sm font-medium text-accent hover:bg-surface-2">
            Add
          </button>
        )}
      </div>
    </form>
  );
}

export function LogRow({ entry }: { entry: LogEntry }) {
  const auto = entry.kind === "auto";
  const marked = entry.kind === "decision" || entry.kind === "milestone";
  return (
    <li data-testid="log-entry" data-kind={entry.kind}>
      <p className="flex flex-wrap gap-x-3 text-sm text-text-muted">
        <span>{logStamp(entry.created_at)}</span>
        {marked && <span className="font-medium text-accent-ink">{KIND_LABEL[entry.kind as "decision" | "milestone"]}</span>}
        {entry.pending && <span>saving</span>}
      </p>
      <p className={`text-pretty ${auto ? "text-sm text-text-muted" : "text-base text-text"}`}>{entry.entry}</p>
    </li>
  );
}
