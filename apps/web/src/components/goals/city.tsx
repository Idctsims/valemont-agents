"use client";

import { Plus } from "@phosphor-icons/react";

import { floorsOf, isDone, litOf, statusText } from "@/lib/goals/city";
import type { Goal } from "@/lib/goals/types";
import type { Workstream } from "@/lib/ventures/types";

import { KindIcon } from "./kind-icon";

// The skyline: one building a goal, its windows lit by how far along it is,
// and the empty lots left. The list under it does everything the buildings do.

export function City({
  goals, slots, wide, picked, onPick, onLot,
}: {
  goals: Goal[];
  slots: number;
  wide?: boolean;
  picked: string | null;
  onPick: (id: string) => void;
  onLot: () => void;
}) {
  const across = wide ? 4 : 2;
  return (
    <div className={`city ${wide ? "city-wide" : ""}`} style={{ "--n": slots } as React.CSSProperties}>
      {goals.map((g) => {
        const windows = floorsOf(g) * across;
        const lit = litOf(g, windows);
        return (
          <button
            key={g.id}
            type="button"
            aria-label={`${g.title}, ${statusText(g)}`}
            aria-pressed={picked === g.id}
            onClick={() => onPick(g.id)}
            className={`tower ${picked === g.id ? "tower-on" : ""} ${isDone(g) ? "tower-done" : ""}`}
          >
            <span className="tower-roof"><KindIcon title={g.title} area={g.area} size="1em" /></span>
            <span className="tower-body">
              {Array.from({ length: windows }, (_, i) => <i key={i} className={windows - i <= lit ? "lit" : ""} />)}
            </span>
          </button>
        );
      })}
      {Array.from({ length: Math.max(0, slots - goals.length) }, (_, i) => (
        <button key={`lot${i}`} type="button" aria-label="Empty lot, add a goal" onClick={onLot} className="tower">
          <span className="tower-lot"><Plus size="1em" weight="bold" aria-hidden /></span>
        </button>
      ))}
    </div>
  );
}

const FLOOR = { done: "floor-lit", active: "", parked: "floor-later" } as const;
export const FLOOR_WORD = { done: "Done", active: "Working on it", parked: "Later" } as const;

/** The big ones: a venture's workstreams are its floors, the first at the top. */
export function Towers({
  goals, floors, picked, onPick, onLot,
}: {
  goals: Goal[];
  floors: Workstream[];
  picked: string | null;
  onPick: (id: string) => void;
  onLot: () => void;
}) {
  const slots = Math.max(2, Math.min(4, goals.length + 1));
  return (
    <div className="city city-long" style={{ "--n": Math.max(slots, goals.length) } as React.CSSProperties}>
      {goals.map((g) => {
        const mine = floors.filter((f) => f.venture_id === g.venture_id).slice(0, 6);
        const windows = 6 * 4;
        const lit = litOf(g, windows);
        return (
          <button
            key={g.id}
            type="button"
            aria-label={g.title}
            aria-pressed={picked === g.id}
            onClick={() => onPick(g.id)}
            className={`tower ${picked === g.id ? "tower-on" : ""} ${isDone(g) ? "tower-done" : ""}`}
          >
            <span className="tower-roof tower-roof-big"><KindIcon title={g.title} area={g.area} size="1em" /></span>
            {mine.length ? (
              <span className="tower-floors">
                {mine.map((f) => <span key={f.id} className={isDone(g) ? "floor-lit" : FLOOR[f.state]}>{f.name}</span>)}
              </span>
            ) : (
              <span className="tower-body tower-body-wide">
                {Array.from({ length: windows }, (_, i) => <i key={i} className={windows - i <= lit ? "lit" : ""} />)}
              </span>
            )}
          </button>
        );
      })}
      {goals.length < slots && (
        <button type="button" aria-label="Empty lot, add a long-term goal" onClick={onLot} className="tower">
          <span className="tower-lot"><Plus size="1em" weight="bold" aria-hidden /></span>
        </button>
      )}
    </div>
  );
}

export function YearCity({ months, picked, onPick }: { months: Goal[][]; picked: number; onPick: (m: number) => void }) {
  const top = Math.max(4, ...months.map((m) => m.length));
  return (
    <div className="city city-year" style={{ "--n": 12 } as React.CSSProperties}>
      {months.map((m, i) => (
        <button
          key={i}
          type="button"
          aria-pressed={picked === i}
          aria-label={`${MONTHS[i]}, ${m.length} finished`}
          onClick={() => onPick(i)}
          className={`month ${picked === i ? "month-on" : ""} ${m.length ? "" : "month-none"}`}
        >
          <span className="month-block">
            {[0.55, 1, 0.75].map((k) => <i key={k} style={{ height: `${Math.max(3, (m.length / top) * k * 88)}%` }} />)}
          </span>
          <span className="month-name">{MONTHS[i][0]}</span>
        </button>
      ))}
    </div>
  );
}

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
