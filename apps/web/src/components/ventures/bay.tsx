"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOptimistic, useRef, useState, useTransition } from "react";

import { addLogEntry, updateVenture } from "@/app/(app)/ventures/actions";
import type { ActionResult } from "@/lib/action-result";
import type { VentureListItem } from "@/lib/ventures/data";
import { FIRST_STEPS, bayHeight, litTitle, placeOf, spotOf } from "@/lib/ventures/place";
import { dueWords, nearestOpen } from "@/lib/ventures/types";

import { NextForm } from "./next-form";
import { PlaceArt } from "./place-art";

// The bay (the approved mock, owner, Dec 29): each venture is a place on the
// water. A lit one has a next move and opens; a dark one asks for one, and
// the lights come on.

export function Bay({ ventures, today }: { ventures: VentureListItem[]; today: string }) {
  const router = useRouter();
  const [list, change] = useOptimistic(ventures, (all: VentureListItem[], c: { id: string; next: string | null }) =>
    all.map((v) => (v.id === c.id ? { ...v, next_action: c.next } : v)),
  );
  const [saving, startTransition] = useTransition();
  const [picked, setPicked] = useState<string | null>(null);
  const [woke, setWoke] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);

  function run(id: string, next: string | null, action: () => Promise<ActionResult>) {
    startTransition(async () => {
      change({ id, next });
      try {
        const r = await action();
        setError(r.ok ? null : r.error);
      } catch {
        setError("That didn't save. Check the connection and try again.");
      }
    });
  }

  const lit = list.filter((v) => v.next_action);
  const focus = list.find((v) => v.id === picked) ?? lit[0] ?? list[0];
  const tall = bayHeight(list.length);
  const due = focus && nearestOpen(focus.open_dates);

  return (
    <div aria-busy={saving}>
      <div ref={top} className="scene bay" style={{ "--tall": `${tall.phone}px`, "--tall-wide": `${tall.wide}px` } as React.CSSProperties}>
        <svg aria-hidden preserveAspectRatio="none" viewBox="0 0 100 100" className="bay-water">
          <path className="bay-deep" d="M0 0h100v12q-22 9-46 4T0 24z" />
          <path className="bay-mid" d="M0 70q30-12 55-2t45-6v38H0z" />
          <path className="bay-near" d="M0 92q30-8 50 0t50-4v12H0z" />
        </svg>
        {[43, 88].map((y) => (
          <svg key={y} aria-hidden viewBox="0 0 40 34" className="bay-boat" style={{ top: `${y}%`, animationDelay: `${-y / 6}s` }}>
            <path className="bay-sail" d="M20 2v22H6zM2 26h36l-6 8H8z" />
            <path className="bay-jib" d="M22 8v16h10z" />
          </svg>
        ))}
        <div className="bay-title">
          <h1 className="font-display">{litTitle(lit.length, list.length)}</h1>
          <p>{!list.length ? "Add your first venture below." : lit.length === list.length ? "Everything has a next move." : "Dark ones have no next move."}</p>
        </div>
        <ul data-testid="ventures">
          {list.map((v, i) => {
            const s = spotOf(i);
            const place = placeOf(v);
            const on = !!v.next_action;
            const inside = (
              <>
                <span className={`isle ${place === "sail" ? "isle-water" : ""}`}><PlaceArt place={place} lit={on} className={woke === v.id ? "place-wake" : ""} /></span>
                <span className="isle-name">{v.name}</span>
              </>
            );
            return (
              <li key={v.id} data-testid="venture-row" data-slug={v.slug} data-lit={on} className={`pin ${on ? "" : "pin-dark"}`}
                style={{ "--x": `${s.x}%`, "--y": `${s.y}px`, "--s": `${s.s}px`, "--X": `${s.X}%`, "--Y": `${s.Y}px`, "--S": `${s.S}px` } as React.CSSProperties}>
                {on ? (
                  <Link href={`/ventures/${v.slug}`} aria-label={`${v.name}, open it`}>{inside}</Link>
                ) : (
                  <button
                    type="button"
                    aria-label={`${v.name}, no next move, set one`}
                    aria-pressed={focus?.id === v.id}
                    onClick={() => {
                      setPicked(v.id);
                      card.current?.scrollIntoView({ block: "center", behavior: "smooth" });
                    }}
                  >
                    {inside}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {focus && (
        <div ref={card} className="scene-card bay-card" data-testid="venture-focus">
          {focus.next_action ? (
            <>
              <p className="text-sm text-text-muted">{focus.name}</p>
              <h2 className="font-display text-3xl text-text text-balance">{focus.next_action}</h2>
              {focus.blockers && <p className="mt-2 text-sm text-danger">Blocked: {focus.blockers}</p>}
              {due && <p data-testid="venture-next-date" className={`mt-2 text-sm ${due.due_on < today ? "text-danger" : "text-text-muted"}`}>{due.label}, {dueWords(due.due_on, today)}</p>}
              <div className="scene-acts">
                <button
                  type="button"
                  className="scene-go"
                  onClick={() => {
                    const was = focus.next_action!;
                    setPicked(focus.id);
                    run(focus.id, null, async () => {
                      const r = await updateVenture(focus.id, { next_action: null });
                      return r.ok ? addLogEntry(focus.id, "milestone", `Done: ${was}`) : r;
                    });
                  }}
                >
                  Done
                </button>
                <button type="button" onClick={() => router.push(`/ventures/${focus.slug}`)}>Open</button>
              </div>
            </>
          ) : (
            <NextForm
              key={focus.id}
              name={focus.name}
              ideas={FIRST_STEPS}
              onSet={(next) => {
                setWoke(focus.id);
                run(focus.id, next, () => updateVenture(focus.id, { next_action: next }));
                top.current?.scrollIntoView({ behavior: "smooth" });
              }}
            >
              <button type="button" onClick={() => router.push(`/ventures/${focus.slug}`)}>Look inside</button>
            </NextForm>
          )}
          {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
        </div>
      )}
    </div>
  );
}
