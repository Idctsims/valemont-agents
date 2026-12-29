"use client";

import { Check, X } from "@phosphor-icons/react";
import { useOptimistic, useState, useTransition } from "react";

import { addDaily, removeDaily, tickDaily } from "@/app/(app)/goals/actions";
import type { ActionResult } from "@/lib/action-result";
import { DAILY_IDEAS, amount, countsToward, kindOf, streak, weekDots, type Check as Tick, type Daily } from "@/lib/goals/city";
import { longDate } from "@/lib/goals/period";
import type { Goal } from "@/lib/goals/types";

import { KindIcon } from "./kind-icon";
import { RoomScene } from "./room-scene";

// Today: each daily is a room, and doing it turns its light on. Every room
// lit lights the city behind and sets off the fireworks.

const MOST = 12;
const BACK = [40, 62, 48, 80, 58, 92, 66, 74, 50, 86, 60, 70];

type State = { list: Daily[]; checks: Tick[] };
type Change = { type: "tick"; id: string; on: boolean; day: string } | { type: "add"; daily: Daily } | { type: "remove"; id: string };

function reduce(s: State, c: Change): State {
  if (c.type === "add") return { ...s, list: [...s.list, c.daily] };
  if (c.type === "remove") return { ...s, list: s.list.filter((d) => d.id !== c.id) };
  const rest = s.checks.filter((x) => !(x.daily_id === c.id && x.day === c.day));
  return { ...s, checks: c.on ? [...rest, { daily_id: c.id, day: c.day }] : rest };
}

export function Dailies({ data, today, week, tabs }: { data: State; today: string; week: Goal[]; tabs: React.ReactNode }) {
  const [state, change] = useOptimistic(data, reduce);
  const [saving, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(data.list.length === 0);
  const [last, setLast] = useState<{ id: string; on: boolean; goal: Goal | null } | null>(null);

  function run(c: Change, action: () => Promise<ActionResult>) {
    start(async () => {
      change(c);
      try {
        const r = await action();
        setError(r.ok ? null : r.error);
      } catch {
        setError("That didn't save. Check the connection and try again.");
      }
    });
  }

  const days = (id: string) => new Set(state.checks.filter((c) => c.daily_id === id).map((c) => c.day));
  const rooms = state.list.map((d) => ({ d, days: days(d.id), on: days(d.id).has(today) }));
  const on = rooms.filter((r) => r.on).length;
  const all = rooms.length > 0 && on === rooms.length;

  const toggle = (d: Daily, isOn: boolean) => {
    if (d.pending) return;
    setLast({ id: d.id, on: !isOn, goal: isOn ? null : countsToward(d.title, week) });
    run({ type: "tick", id: d.id, on: !isOn, day: today }, () => tickDaily(d.id, !isOn));
  };
  const add = (title: string) => {
    const t = title.trim().replace(/\s+/g, " ").slice(0, 60);
    if (!t) return;
    setAdding(false);
    run({ type: "add", daily: { id: crypto.randomUUID(), title: t, created_at: "", pending: true } }, () => addDaily(t));
  };

  const have = new Set(state.list.map((d) => d.title.toLowerCase()));
  const ideas = DAILY_IDEAS.filter((i) => !have.has(i.toLowerCase()));
  const counted = last?.on && last.goal;

  return (
    <section aria-label="Today" aria-busy={saving} data-testid="goals-today">
      <div className={`scene goals-hero goals-today ${all ? "goals-all" : ""}`}>
        {tabs}
        <div className="goals-title">
          <h2 className="font-display">{!rooms.length ? "Dark for now" : all ? "Every light on" : `${on} of ${rooms.length} lights on`}</h2>
          <p>{longDate(today)}</p>
        </div>
        <div aria-hidden className="goals-back">{BACK.map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}</div>
        {all && last?.on && ["a", "b", "c"].map((k) => <span key={k} aria-hidden className={`firework firework-${k}`} />)}
        <div className="house">
          {rooms.map(({ d, on: lit }) => (
            <button
              key={d.id}
              type="button"
              aria-pressed={lit}
              data-testid="daily-room"
              onClick={() => toggle(d, lit)}
              className={`room ${lit ? "room-on" : ""} ${last?.id === d.id ? "room-pop" : ""}`}
            >
              <span className="room-name">{d.title}</span>
              <span aria-hidden className="room-ok">{lit && <Check size={13} weight="bold" />}</span>
              <RoomScene kind={kindOf(d.title)} />
            </button>
          ))}
          {rooms.length < MOST && (
            <button type="button" onClick={() => setAdding(true)} className="room room-new">Add a daily</button>
          )}
        </div>
        <div aria-hidden className="goals-ground" />
      </div>

      {adding ? (
        <DailyForm ideas={ideas} onAdd={add} onClose={rooms.length ? () => setAdding(false) : undefined} />
      ) : (
        <div className="goals-focus" role="status">
          <h3 className="font-display text-3xl text-text">
            {all ? "The whole place is lit" : counted ? `${rooms.find((r) => r.d.id === last!.id)?.d.title ?? "That one"} done` : on ? `${rooms.length - on} to go` : "A fresh start"}
          </h3>
          <p className="text-sm text-text-muted">
            {counted
              ? `That also counts toward ${counted.title}: ${amount(counted, Math.min(counted.target, counted.progress + 1))} of ${amount(counted, counted.target)}.`
              : all ? "That's a full day. The city lights up with you." : "Tap a room when you've done it. Everything resets tomorrow morning."}
          </p>
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}

      {rooms.length > 0 && (
        <div className="mt-8">
          <h2 className="font-display text-3xl text-text">Your streaks</h2>
          <ul className="mt-1">
            {rooms.map(({ d, days: kept, on: lit }) => {
              const n = streak(kept, today);
              return (
                <li key={d.id} data-testid="daily-row" className="flex items-center gap-3 border-b border-border py-2 last:border-b-0">
                  <button type="button" role="checkbox" aria-checked={lit} aria-label={d.title} onClick={() => toggle(d, lit)} className="shrink-0 rounded-pill">
                    <span className={`goal-ring ${lit ? "goal-ring-done" : ""}`} style={{ "--p": lit ? 100 : 0 } as React.CSSProperties}>
                      <KindIcon title={d.title} />
                      {lit && <span aria-hidden className="goal-ring-tick"><Check size={12} weight="bold" /></span>}
                    </span>
                  </button>
                  <span className="min-w-0 flex-1">
                    <span className="block text-base text-text">{d.title}</span>
                    <span className="block text-sm text-text-muted">{n ? `${n} ${n === 1 ? "day" : "days"} in a row` : "Starts today"}</span>
                  </span>
                  <span aria-hidden className="week-lights">
                    {weekDots(kept, today).map((w) => <i key={w.day} className={`${w.on ? "lit" : ""} ${w.today ? "is-today" : ""}`} />)}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${d.title}`}
                    onClick={() => run({ type: "remove", id: d.id }, () => removeDaily(d.id))}
                    className="tap inline-flex shrink-0 items-center justify-center text-text-muted hover:text-text"
                  >
                    <X size={16} aria-hidden />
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

function DailyForm({ ideas, onAdd, onClose }: { ideas: string[]; onAdd: (t: string) => void; onClose?: () => void }) {
  const [value, setValue] = useState("");
  return (
    <form
      className="goals-focus"
      onSubmit={(e) => {
        e.preventDefault();
        onAdd(value);
      }}
    >
      <h3 className="font-display text-3xl text-text">What do you do every day?</h3>
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        maxLength={60}
        autoComplete="off"
        enterKeyHint="done"
        aria-label="New daily"
        placeholder="Something you do every day"
        className="goals-input"
      />
      {ideas.length > 0 && (
        <div className="goals-chips">{ideas.map((i) => <button key={i} type="button" onClick={() => onAdd(i)}>{i}</button>)}</div>
      )}
      <div className="goals-acts">
        <button type="submit" className="goals-go">Add it</button>
        {onClose && <button type="button" onClick={onClose}>Cancel</button>}
      </div>
    </form>
  );
}
