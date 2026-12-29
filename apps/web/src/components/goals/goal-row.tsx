"use client";

import { Check, DotsThree } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState } from "react";

import { ChipFace } from "@/components/ui/chip";
import { AREAS, type Area } from "@/lib/goals/period";
import { amount, percent, statusText, stepOf } from "@/lib/goals/city";
import { rowState, type Goal } from "@/lib/goals/types";

import { KindIcon } from "./kind-icon";

// One goal, as a ledger line: a completion ring, the title, a mono area tag
// and, for a goal that has slipped, "↻ n". Full-bleed, separated by hairline
// rules; no card, no shadow.
//
// Gestures, each with a tap path in the row menu:
//   swipe right  complete (or reopen a done goal)
//   swipe left   reveal Next week / Drop
// Without handlers (the /design showcase, history) the row is static.

export type GoalRowActions = {
  onToggle: () => void;
  /** One more of a goal that counts: what its ring does until it is done. */
  onAdd?: () => void;
  onDrop: () => void;
  onRestore: () => void;
  onMove?: () => void;
  onEdit: (title: string, area: Area | null, ventureId: string | null, target: number) => void;
};

/** An active venture a goal can be linked to (db/022). */
export type VentureOption = { id: string; name: string };

/** Must match --vm-swipe-commit (4.5rem) in tokens.css. */
const COMMIT_PX = 72;
/** Movement before a drag picks an axis; below this it is still a tap. */
const AXIS_PX = 8;

export function GoalRow({
  goal,
  actions,
  moveLabel,
  overCap = false,
  ventureName,
  ventures = [],
  counts = false,
  onPick,
}: {
  goal: Goal;
  actions?: GoalRowActions;
  /** "Next week" or "Next month"; absent where a goal cannot move on. */
  moveLabel?: string;
  /** This row is past the week's soft cap of ten. */
  overCap?: boolean;
  /** The linked venture's name, shown in the tag line. */
  ventureName?: string;
  /** Active ventures, offered when editing a business goal. */
  ventures?: VentureOption[];
  /** Goals can count (db/114 is in). */
  counts?: boolean;
  /** Tapping the title picks this goal's building. */
  onPick?: () => void;
}) {
  const state = rowState(goal);
  const live = !!actions && state !== "moved";
  const [editing, setEditing] = useState(false);

  // ---- swipe
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; base: number; axis: "x" | "y" | null } | null>(null);
  const panelWidth = () => panel.current?.offsetWidth ?? 0;
  const canReveal = live && state === "open";

  function onPointerDown(e: React.PointerEvent) {
    if (!live || editing || e.button !== 0) return;
    if ((e.target as Element).closest("button, input, a")) return;
    drag.current = { x: e.clientX, y: e.clientY, base: revealed ? -panelWidth() : 0, axis: null };
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const mx = e.clientX - d.x;
    const my = e.clientY - d.y;
    if (!d.axis) {
      if (Math.abs(mx) < AXIS_PX && Math.abs(my) < AXIS_PX) return;
      d.axis = Math.abs(mx) > Math.abs(my) ? "x" : "y";
      if (d.axis === "x") {
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
        setDragging(true);
      }
    }
    if (d.axis !== "x") return;
    const min = canReveal ? -panelWidth() : 0;
    setDx(Math.max(min, Math.min(COMMIT_PX * 1.4, d.base + mx)));
  }

  function onPointerEnd() {
    const d = drag.current;
    drag.current = null;
    if (!d || d.axis !== "x") return;
    setDragging(false);
    if (dx >= COMMIT_PX && !revealed && state !== "dropped") {
      setDx(0);
      actions?.onToggle();
    } else if (canReveal && dx <= -COMMIT_PX / 2) {
      setDx(-panelWidth());
      setRevealed(true);
    } else {
      setDx(0);
      setRevealed(false);
    }
  }

  function closeReveal() {
    setDx(0);
    setRevealed(false);
  }

  const done = state === "done";
  const struck = done || state === "dropped";

  return (
    <li
      data-testid="goal-row"
      data-state={state}
      data-over-cap={overCap || undefined}
      className="relative overflow-hidden border-b border-border last:border-b-0"
    >
      {/* Behind the row: the complete hint (right swipe) or the actions (left). */}
      {live && (
        // Invisible (still laid out, so the panel can be measured) unless a
        // swipe is under way: at rest, sub-pixel rounding let the Drop
        // button show as a 1 px line down the row's right edge.
        <div
          aria-hidden={!revealed}
          className={`absolute inset-0 flex items-stretch justify-between ${dx === 0 && !revealed ? "invisible" : ""}`}
        >
          <span
            className={`flex items-center pl-4 text-accent transition-opacity ${dx > 0 ? "opacity-100" : "opacity-0"}`}
          >
            <Check size={22} weight="bold" aria-hidden />
          </span>
          {canReveal && (
            <div ref={panel} className="flex">
              {actions?.onMove && moveLabel && (
                <button
                  type="button"
                  tabIndex={revealed ? 0 : -1}
                  onClick={() => {
                    closeReveal();
                    actions.onMove?.();
                  }}
                  className="w-swipe bg-surface-2 px-2 text-sm text-text"
                >
                  {moveLabel}
                </button>
              )}
              <button
                type="button"
                tabIndex={revealed ? 0 : -1}
                onClick={() => {
                  closeReveal();
                  actions?.onDrop();
                }}
                className="w-swipe bg-danger-fill px-2 text-sm text-danger"
              >
                Drop
              </button>
            </div>
          )}
        </div>
      )}

      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        style={dx ? { transform: `translateX(${dx}px)` } : undefined}
        className={`relative flex touch-pan-y items-center gap-3 bg-bg py-2 ${
          dragging ? "" : "transition-transform"
        }`}
      >
        {overCap && <span aria-hidden className="absolute inset-y-3 left-0 w-0.5 bg-danger" />}

        <Ring goal={goal} onToggle={live ? actions?.onToggle : undefined} onAdd={live ? actions?.onAdd : undefined} />

        <div className={`min-w-0 flex-1 transition-opacity ${struck || state === "moved" ? "opacity-55" : ""}`}>
          {editing && actions ? (
            <EditForm
              goal={goal}
              ventures={ventures}
              onCancel={() => setEditing(false)}
              counts={counts}
              onSave={(title, area, ventureId, target) => {
                setEditing(false);
                actions.onEdit(title, area, ventureId, target);
              }}
            />
          ) : (
            <>
              <p className="text-base text-text text-pretty" onClick={onPick}>
                <span className={`strike-draw ${struck ? "strike-draw-on" : ""}`}>{goal.title}</span>
              </p>
              <Meta goal={goal} overCap={overCap} ventureName={ventureName} />
            </>
          )}
        </div>

        {!editing && state !== "moved" && state !== "dropped" && (
          <span className="shrink-0 self-center text-sm text-text tabular-nums">{statusText(goal)}</span>
        )}
        {live && !editing && (
          <RowMenu
            goal={goal}
            moveLabel={moveLabel}
            actions={actions!}
            onEdit={() => {
              closeReveal();
              setEditing(true);
            }}
          />
        )}
      </div>
    </li>
  );
}

function Ring({ goal, onToggle, onAdd }: { goal: Goal; onToggle?: () => void; onAdd?: () => void }) {
  const state = rowState(goal);
  const done = state === "done";
  const face = (
    <span
      className={`goal-ring ${done ? "goal-ring-done" : ""}`}
      style={{ "--p": state === "moved" || state === "dropped" ? 0 : percent(goal) } as React.CSSProperties}
    >
      <KindIcon title={goal.title} area={goal.area} />
      {done && (
        <span aria-hidden className="goal-ring-tick">
          <Check size={12} weight="bold" />
        </span>
      )}
    </span>
  );
  if (!onToggle) return <span className="shrink-0">{face}</span>;
  if (onAdd && state === "open") {
    return (
      <button type="button" aria-label={`Add ${amount(goal, stepOf(goal.target))} to ${goal.title}`} onClick={onAdd} className="shrink-0 rounded-pill">
        {face}
      </button>
    );
  }
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={done ? `Reopen ${goal.title}` : `Complete ${goal.title}`}
      onClick={onToggle}
      disabled={state === "dropped"}
      className="shrink-0 rounded-pill disabled:cursor-default"
    >
      {face}
    </button>
  );
}

function Meta({ goal, overCap, ventureName }: { goal: Goal; overCap: boolean; ventureName?: string }) {
  const state = rowState(goal);
  const bits: React.ReactNode[] = [];
  if (goal.area) bits.push(<span key="area" className={ventureName ? "sr-only" : "capitalize"}>{goal.area}</span>);
  if (ventureName) bits.push(<span key="venture" data-testid="goal-venture">{ventureName}</span>);
  if (goal.carry_count > 0) {
    bits.push(
      <span key="carry" title={`Carried over ${goal.carry_count} time${goal.carry_count === 1 ? "" : "s"}`}>
        {goal.carry_count === 1 ? "from last time" : `moved ${goal.carry_count} times`}
      </span>,
    );
  }
  if (state === "moved") bits.push(<span key="moved">moved on</span>);
  if (state === "dropped") bits.push(<span key="dropped">dropped</span>);
  if (overCap) bits.push(<span key="over" className="text-danger">over ten</span>);
  if (goal.pending) bits.push(<span key="pending">saving</span>);
  if (bits.length === 0) return null;
  return <p className="flex flex-wrap gap-x-3 text-sm text-text-muted">{bits}</p>;
}

function EditForm({
  goal,
  ventures,
  counts,
  onSave,
  onCancel,
}: {
  goal: Goal;
  ventures: VentureOption[];
  counts: boolean;
  onSave: (title: string, area: Area | null, ventureId: string | null, target: number) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(goal.title);
  const [area, setArea] = useState<Area | null>(goal.area);
  const [venture, setVenture] = useState<string | null>(goal.venture_id);
  const [target, setTarget] = useState(goal.target);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) onSave(title, area, area === "business" ? venture : null, target);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
    >
      <input
        ref={input}
        value={title}
        maxLength={200}
        onChange={(e) => setTitle(e.target.value)}
        aria-label="Goal title"
        className="w-full border-b border-accent bg-transparent pb-1 text-base text-text outline-none"
      />
      <AreaChips value={area} onChange={setArea} />
      {area === "business" && <VentureChips ventures={ventures} value={venture} onChange={setVenture} />}
      {counts && <HowMany value={target} onChange={setTarget} />}
      <div className="mt-2 flex gap-2">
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

/** "How many": 1 for a goal that is simply done or not. */
export function HowMany({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <label className="mt-2 flex min-h-11 items-center gap-3 text-sm text-text">
      How many
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={1000000}
        value={value || ""}
        onChange={(e) => onChange(Math.max(0, Math.floor(Number(e.target.value))))}
        onBlur={() => value < 1 && onChange(1)}
        className="min-h-11 w-28 rounded-inner border border-border bg-bg px-3 text-base text-text tabular-nums"
      />
      {value === 1 && <span className="text-text-muted">just done or not</span>}
    </label>
  );
}

/** Active ventures as chips, under the area chips when the area is business. */
export function VentureChips({
  ventures,
  value,
  onChange,
}: {
  ventures: VentureOption[];
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  if (ventures.length === 0) return null;
  return (
    <div role="group" aria-label="Venture" className="-mx-1 mt-1 flex flex-wrap">
      {ventures.map((v) => (
        <button
          key={v.id}
          type="button"
          aria-pressed={value === v.id}
          onClick={() => onChange(value === v.id ? null : v.id)}
          className="tap group inline-flex items-center justify-center px-1"
        >
          <ChipFace selected={value === v.id}>{v.name}</ChipFace>
        </button>
      ))}
    </div>
  );
}

export function AreaChips({ value, onChange }: { value: Area | null; onChange: (a: Area | null) => void }) {
  return (
    <div role="group" aria-label="Area" className="-mx-1 mt-1 flex flex-wrap">
      {AREAS.map((a) => (
        <button
          key={a}
          type="button"
          aria-pressed={value === a}
          onClick={() => onChange(value === a ? null : a)}
          className="tap group inline-flex items-center justify-center px-1"
        >
          <ChipFace selected={value === a} mono>
            {a}
          </ChipFace>
        </button>
      ))}
    </div>
  );
}

function RowMenu({
  goal,
  moveLabel,
  actions,
  onEdit,
}: {
  goal: Goal;
  moveLabel?: string;
  actions: GoalRowActions;
  onEdit: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const item = "tap flex w-full items-center rounded-inner px-3 text-left text-sm transition-colors hover:bg-surface-2";
  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <div ref={root} className="relative shrink-0">
      <button
        type="button"
        aria-label={`Actions for ${goal.title}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className={`tap inline-flex items-center justify-center rounded-pill transition-colors hover:bg-surface-2 hover:text-text ${
          open ? "bg-surface-2 text-text" : "text-text-muted"
        }`}
      >
        <DotsThree size={22} weight="bold" aria-hidden />
      </button>
      {open && (
        <div
          id={id}
          role="menu"
          className="absolute top-full right-0 z-20 mt-1 min-w-44 rounded-inner border border-border bg-surface p-1"
        >
          <button type="button" role="menuitem" className={`${item} text-text`} onClick={pick(onEdit)}>
            Edit
          </button>
          {goal.status !== "dropped" && (
            <button type="button" role="menuitem" className={`${item} text-text`} onClick={pick(actions.onToggle)}>
              {goal.status === "done" ? "Reopen" : "Mark done"}
            </button>
          )}
          {goal.status === "open" && actions.onMove && moveLabel && (
            <button type="button" role="menuitem" className={`${item} text-text`} onClick={pick(actions.onMove)}>
              Move to {moveLabel.toLowerCase()}
            </button>
          )}
          {goal.status === "open" && (
            <button type="button" role="menuitem" className={`${item} text-danger`} onClick={pick(actions.onDrop)}>
              Drop
            </button>
          )}
          {goal.status === "dropped" && (
            <button type="button" role="menuitem" className={`${item} text-text`} onClick={pick(actions.onRestore)}>
              Restore
            </button>
          )}
        </div>
      )}
    </div>
  );
}
