"use client";

import { useOptimistic, useState, useTransition } from "react";

import { addProgress, completeGoal, createGoal, dropGoal, editGoal, moveGoalToNext, uncompleteGoal } from "@/app/(app)/goals/actions";
import { Fold } from "@/components/ui/fold";
import type { ActionResult } from "@/lib/action-result";
import { amount, isDone, percent, statusText, stepOf, targetFrom, type Check, type Daily, type Idea } from "@/lib/goals/city";
import { WEEKLY_CAP, type Area, type Horizon } from "@/lib/goals/period";
import { holdsSlot, isFolded, ordered, overCapMessage, weekTally, type Goal, type GoalStatus } from "@/lib/goals/types";
import type { Workstream } from "@/lib/ventures/types";

import { City, FLOOR_WORD, MONTHS, Towers, YearCity } from "./city";
import { Dailies } from "./dailies";
import { AreaChips, GoalRow, HowMany, VentureChips, type VentureOption } from "./goal-row";

// Goals as a skyline (the approved mock, owner, Dec 29). Five views of one
// page, all loaded together, so a tab is instant. A tap shows at once
// (useOptimistic) and the server render after each action replaces it.

export const VIEWS = [
  { key: "today", label: "Today" },
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
  { key: "long-term", label: "Long term" },
  { key: "history", label: "Past" },
] as const;
export type View = (typeof VIEWS)[number]["key"];

type Change =
  | { type: "add"; goal: Goal }
  | { type: "status"; id: string; status: GoalStatus }
  | { type: "progress"; id: string; by: number }
  | { type: "edit"; id: string; title: string; area: Area | null; ventureId: string | null; target: number }
  | { type: "move"; id: string };

function reduce(goals: Goal[], c: Change): Goal[] {
  if (c.type === "add") return [...goals, c.goal];
  return goals.map((g) => {
    if (g.id !== c.id) return g;
    switch (c.type) {
      case "status":
        return { ...g, status: c.status, completed_at: c.status === "done" ? new Date().toISOString() : null };
      case "progress": {
        const progress = Math.max(0, Math.min(g.target, g.progress + c.by));
        const done = progress >= g.target;
        return { ...g, progress, status: done ? "done" : "open", completed_at: done ? new Date().toISOString() : null };
      }
      case "edit":
        return { ...g, title: c.title, area: c.area, venture_id: c.ventureId, target: c.target, progress: Math.min(g.progress, c.target) };
      case "move":
        return { ...g, moved: true };
    }
  });
}

const COPY: Record<Horizon, { heading: string; empty: string; move?: string; placeholder: string }> = {
  weekly: { heading: "This week", empty: "A clear lot", move: "Next week", placeholder: "Add a goal for this week" },
  monthly: { heading: "This month", empty: "A clear lot", move: "Next month", placeholder: "Add a goal for this month" },
  long_term: { heading: "The big ones", empty: "Nothing going up yet", placeholder: "Add a long-term goal" },
};

type Props = {
  first: View;
  today: string;
  weekLabel: string;
  monthLabel: string;
  goals: Goal[];
  ideas: Idea[];
  floors: Workstream[];
  dailies: { list: Daily[]; checks: Check[] } | null;
  year: number;
  months: Goal[][];
  /** The week-by-week record, server-rendered. */
  weeks: React.ReactNode;
  ventures: VentureOption[];
  ventureNames: Record<string, string>;
};

export function GoalsPage(p: Props) {
  const [view, setView] = useState<View>(p.first);
  const [list, change] = useOptimistic(p.goals, reduce);
  const [saving, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run(c: Change, action: () => Promise<ActionResult>) {
    start(async () => {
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

  const go = (v: View) => {
    setView(v);
    window.history.replaceState(null, "", v === p.first && v === "today" ? "/goals" : `/goals?view=${v}`);
  };
  const tabs = (
    <div role="tablist" aria-label="Goal views" className="goals-tabs">
      {VIEWS.filter((v) => v.key !== "today" || p.dailies).map((v) => (
        <button key={v.key} type="button" role="tab" aria-selected={v.key === view} onClick={() => go(v.key)}>{v.label}</button>
      ))}
    </div>
  );

  const shared = { run, saving, error, tabs, counts: p.dailies !== null, ventures: p.ventures, ventureNames: p.ventureNames };
  const of = (h: Horizon) => list.filter((g) => g.horizon === h);
  if (view === "today" && p.dailies) return <Dailies data={p.dailies} today={p.today} week={of("weekly")} tabs={tabs} />;
  if (view === "month") return <Period key="month" {...shared} horizon="monthly" goals={of("monthly")} label={p.monthLabel} ideas={[]} />;
  if (view === "long-term") return <Period key="long" {...shared} horizon="long_term" goals={of("long_term")} label="A floor at a time" ideas={[]} floors={p.floors} />;
  if (view === "history") return <Past tabs={tabs} year={p.year} months={p.months} weeks={p.weeks} />;
  return <Period key="week" {...shared} horizon="weekly" goals={of("weekly")} label={p.weekLabel} ideas={p.ideas} />;
}

function Period({
  horizon, goals, label, ideas, floors, run, saving, error, tabs, counts, ventures, ventureNames,
}: {
  horizon: Horizon;
  goals: Goal[];
  label: string;
  ideas: Idea[];
  floors?: Workstream[];
  run: (c: Change, action: () => Promise<ActionResult>) => void;
  saving: boolean;
  error: string | null;
  tabs: React.ReactNode;
  counts: boolean;
  ventures: VentureOption[];
  ventureNames: Record<string, string>;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const copy = COPY[horizon];
  const weekly = horizon === "weekly";
  const rows = ordered(goals);
  const active = rows.filter((g) => !isFolded(g));
  const folded = rows.filter(isFolded);
  // Buildings keep their lots as they fill in: by age, never by status.
  const street = [...active].sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at));
  const focus = street.find((g) => g.id === picked) ?? street.find((g) => !isDone(g)) ?? street[0] ?? null;
  const { done, held } = weekTally(goals);
  const over = new Set(weekly ? active.filter(holdsSlot).slice(WEEKLY_CAP).map((g) => g.id) : []);
  const warning = weekly ? overCapMessage(held) : null;

  const pick = (id: string) => {
    setPicked(id);
    setAdding(false);
  };
  const step = (g: Goal, by: number) => {
    pick(g.id);
    run({ type: "progress", id: g.id, by }, () => addProgress(g.id, by));
  };
  const complete = (g: Goal) => {
    setPicked(g.id);
    run({ type: "status", id: g.id, status: "done" }, () => completeGoal(g.id));
  };
  // A finished count reopens one step short, or it would finish itself again.
  const reopen = (g: Goal) =>
    g.target > 1 && g.progress >= g.target ? step(g, -stepOf(g.target)) : run({ type: "status", id: g.id, status: "open" }, () => uncompleteGoal(g.id));
  const next = (g: Goal) => run({ type: "move", id: g.id }, () => moveGoalToNext(g.id));

  const add = (title: string, area: Area | null, ventureId: string | null, target: number) => {
    setAdding(false);
    const goal: Goal = {
      id: crypto.randomUUID(), title, notes: null, horizon, area, period_start: null, status: "open", carried_from: null, carry_count: 0,
      venture_id: ventureId, target, progress: 0, sort_order: 0, created_at: new Date().toISOString(), completed_at: null, moved: false, pending: true,
    };
    setPicked(goal.id);
    run({ type: "add", goal }, () => createGoal({ title, horizon, area, ventureId, target }));
  };

  const row = (g: Goal) => (
    <GoalRow
      key={g.id}
      goal={g}
      overCap={over.has(g.id)}
      moveLabel={copy.move}
      ventureName={g.venture_id ? ventureNames[g.venture_id] : undefined}
      ventures={ventures}
      counts={counts}
      onPick={() => pick(g.id)}
      actions={
        g.pending
          ? undefined
          : {
              onToggle: () => (isDone(g) ? reopen(g) : complete(g)),
              onAdd: g.target > 1 ? () => step(g, stepOf(g.target)) : undefined,
              onDrop: () => run({ type: "status", id: g.id, status: "dropped" }, () => dropGoal(g.id)),
              onRestore: () => run({ type: "status", id: g.id, status: "open" }, () => uncompleteGoal(g.id)),
              onMove: copy.move ? () => next(g) : undefined,
              onEdit: (title, area, ventureId, target) =>
                run({ type: "edit", id: g.id, title, area, ventureId, target }, () =>
                  editGoal(g.id, { title, area, ventureId, ...(counts ? { target } : {}) }),
                ),
            }
      }
    />
  );

  const mine = focus && floors?.filter((f) => f.venture_id === focus.venture_id);
  const sky = weekly ? (street.length ? "goals-week" : "goals-clear") : horizon === "monthly" ? "goals-month" : "goals-long";

  return (
    <section aria-label={copy.heading} aria-busy={saving} data-testid={`goals-${horizon}`}>
      <div className={`scene goals-hero ${sky}`}>
        {tabs}
        <div className="goals-title">
          <h2 className="font-display" data-testid="goals-fraction">
            {!held ? copy.empty : horizon === "long_term" ? "Going up" : `${done} of ${held} built`}
          </h2>
          <p>{label}</p>
        </div>
        {floors ? (
          <Towers goals={street} floors={floors} picked={adding ? null : (focus?.id ?? null)} onPick={pick} onLot={() => setAdding(true)} />
        ) : (
          <City
            goals={street}
            slots={Math.max(weekly ? WEEKLY_CAP : 5, street.length)}
            wide={!weekly && street.length <= 5}
            picked={adding ? null : (focus?.id ?? null)}
            onPick={pick}
            onLot={() => setAdding(true)}
          />
        )}
        <div aria-hidden className="goals-ground" />
      </div>

      {adding || !focus ? (
        <Adder horizon={horizon} placeholder={copy.placeholder} ideas={ideas} counts={counts} ventures={ventures} onAdd={add} onClose={focus ? () => setAdding(false) : undefined} />
      ) : (
        <div className="goals-focus" data-testid="goal-focus">
          <p className="text-sm text-text-muted">
            {(focus.venture_id && ventureNames[focus.venture_id]) || (focus.area && focus.area[0].toUpperCase() + focus.area.slice(1)) || copy.heading}
          </p>
          <h3 className="mb-3 font-display text-3xl text-text text-balance">{focus.title}</h3>
          <div className="goals-bar"><i style={{ width: `${mine?.length && !isDone(focus) ? (mine.filter((f) => f.state === "done").length / mine.length) * 100 : percent(focus)}%` }} /></div>
          <p className="mt-2 text-sm text-text">
            {mine?.length && !isDone(focus) ? `${mine.filter((f) => f.state === "done").length} of ${mine.length} floors lit` : focus.pending ? "Saving" : statusText(focus)}
          </p>
          {!focus.pending && (
            <div className="goals-acts">
              {isDone(focus) ? (
                <button type="button" onClick={() => reopen(focus)}>Undo</button>
              ) : (
                <>
                  {focus.target > 1 ? (
                    <button type="button" className="goals-go" onClick={() => step(focus, stepOf(focus.target))}>
                      Add {amount(focus, Math.min(stepOf(focus.target), focus.target - focus.progress))}
                    </button>
                  ) : (
                    <button type="button" className="goals-go" onClick={() => complete(focus)}>Mark it done</button>
                  )}
                  {copy.move && <button type="button" onClick={() => next(focus)}>Do it {copy.move.toLowerCase()}</button>}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
      {warning && <p role="status" data-testid="cap-warning" className="mt-4 text-sm text-danger">{warning}</p>}

      <div className="goals-below">
        {(active.length > 0 || folded.length > 0) && (
          <div>
            <h2 className="font-display text-3xl text-text">{copy.heading}</h2>
            {active.length > 0 && <ul className="mt-1">{active.map(row)}</ul>}
            {folded.length > 0 && <Fold label="Moved on" count={folded.length} testId="moved-on">{folded.map(row)}</Fold>}
          </div>
        )}
        {mine && mine.length > 0 && (
          <div>
            <h2 className="font-display text-3xl text-text">Floors</h2>
            <ul className="mt-1">
              {mine.map((f) => (
                <li key={f.id} className="flex items-baseline justify-between gap-4 border-b border-border py-3 last:border-b-0">
                  <span className="text-base text-text">{f.name}</span>
                  <span className="shrink-0 text-sm text-text-muted">{FLOOR_WORD[f.state]}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {ideas.length > 0 && focus && !adding && (
          <div>
            <h2 className="font-display text-3xl text-text">Suggested for you</h2>
            <ul className="goals-ideas">
              {ideas.map((i) => (
                <li key={i.title}>
                  <button type="button" onClick={() => add(i.title, i.area, i.ventureId, counts ? targetFrom(i.title) : 1)}>
                    <b className="line-clamp-3 font-display">{i.title}</b>
                    <span>
                      <span className="block text-sm text-text-muted">{i.why}</span>
                      <span className="text-sm font-semibold text-accent-ink">Add it</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

function Adder({
  horizon, placeholder, ideas, counts, ventures, onAdd, onClose,
}: {
  horizon: Horizon;
  placeholder: string;
  ideas: Idea[];
  counts: boolean;
  ventures: VentureOption[];
  onAdd: (title: string, area: Area | null, ventureId: string | null, target: number) => void;
  onClose?: () => void;
}) {
  const [value, setValue] = useState("");
  const [area, setArea] = useState<Area | null>(null);
  const [venture, setVenture] = useState<string | null>(null);
  // The number in the words ("Gym 4 times") until the owner sets their own.
  const [many, setMany] = useState<number | null>(null);
  const title = value.trim().replace(/\s+/g, " ");
  const target = counts ? (many ?? targetFrom(title)) : 1;

  return (
    <form
      data-testid="goal-composer"
      className="goals-focus"
      onSubmit={(e) => {
        e.preventDefault();
        if (title) onAdd(title, area, area === "business" ? venture : null, Math.max(1, target));
      }}
    >
      <h3 className="font-display text-3xl text-text">What are you building here?</h3>
      <input
        name={`new-${horizon}-goal`}
        value={value}
        maxLength={200}
        autoComplete="off"
        enterKeyHint="done"
        onChange={(e) => setValue(e.target.value)}
        placeholder="Type a goal"
        aria-label={placeholder}
        className="goals-input"
      />
      {title ? (
        <>
          <AreaChips value={area} onChange={setArea} />
          {area === "business" && <VentureChips ventures={ventures} value={venture} onChange={setVenture} />}
          {counts && <HowMany value={target} onChange={setMany} />}
        </>
      ) : (
        ideas.length > 0 && (
          <div className="goals-chips">
            {ideas.map((i) => (
              <button key={i.title} type="button" title={i.why} onClick={() => onAdd(i.title, i.area, i.ventureId, counts ? targetFrom(i.title) : 1)}>
                <span className="truncate">{i.title}</span>
              </button>
            ))}
          </div>
        )
      )}
      <div className="goals-acts">
        <button type="submit" className="goals-go">Add goal</button>
        {onClose && <button type="button" onClick={onClose}>Cancel</button>}
      </div>
    </form>
  );
}

const SHOWN = 6;

function Past({ tabs, year, months, weeks }: { tabs: React.ReactNode; year: number; months: Goal[][]; weeks: React.ReactNode }) {
  const latest = months.findLastIndex((m) => m.length > 0);
  const [month, setMonth] = useState(latest < 0 ? 0 : latest);
  const [all, setAll] = useState(false);
  const total = months.reduce((n, m) => n + m.length, 0);
  const list = months[month];
  return (
    <section aria-label="Past" data-testid="goals-past">
      <div className="scene goals-hero goals-past">
        {tabs}
        <div className="goals-title">
          <h2 className="font-display">{total} built</h2>
          <p>Your {year}</p>
        </div>
        <YearCity months={months} picked={month} onPick={(m) => { setMonth(m); setAll(false); }} />
        <div aria-hidden className="goals-ground" />
      </div>
      <div className="goals-focus" role="status">
        <h3 className="font-display text-3xl text-text">{list.length ? `${list.length} finished in ${MONTHS[month]}` : `Nothing finished in ${MONTHS[month]}`}</h3>
      </div>
      <div className="mt-6">
        <ul>{(all ? list : list.slice(0, SHOWN)).map((g) => <GoalRow key={g.id} goal={g} />)}</ul>
        {!all && list.length > SHOWN && (
          <button type="button" onClick={() => setAll(true)} className="tap text-sm text-accent-ink">and {list.length - SHOWN} more</button>
        )}
        {weeks}
      </div>
    </section>
  );
}
