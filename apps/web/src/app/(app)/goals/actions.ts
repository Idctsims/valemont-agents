"use server";

import { refresh } from "next/cache";

import { Refusal, settle, type ActionResult } from "@/lib/action-result";
import { requireOwner } from "@/lib/auth";
import { countsToward } from "@/lib/goals/city";
import { weekGoals } from "@/lib/goals/data";
import { AREAS, localToday, periodFor, type Area, type Horizon } from "@/lib/goals/period";
import { createClient } from "@/lib/supabase/server";

// Every action re-checks the owner: a Server Action is a POST to whatever
// route it lives on, so proxy coverage alone is never trusted. Writes go
// through the owner's session, so db/021's RLS and column grants apply too:
// carry history (period, carried_from, carry_count) is not writable here.
// Each returns an ActionResult and never throws an expected failure
// (src/lib/action-result.ts).

const HORIZONS: Horizon[] = ["weekly", "monthly", "long_term"];

function cleanTitle(title: unknown): string {
  const t = typeof title === "string" ? title.trim().replace(/\s+/g, " ") : "";
  if (t.length < 1 || t.length > 200) throw new Refusal("A goal needs a title of 1 to 200 characters.");
  return t;
}

function cleanArea(area: unknown): Area | null {
  if (area === null || area === undefined || area === "") return null;
  if (!AREAS.includes(area as Area)) throw new Refusal("Unknown area.");
  return area as Area;
}

function cleanId(id: unknown): string {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new Refusal("Unknown goal.");
  return id;
}

async function owner() {
  await requireOwner();
  return createClient();
}

/** A venture link: only alongside the business area (db/022's goals.venture_id). */
function cleanVenture(ventureId: unknown, area: Area | null): string | null {
  if (ventureId === null || ventureId === undefined || ventureId === "") return null;
  if (area !== "business") return null;
  return cleanId(ventureId);
}

function cleanTarget(target: unknown): number {
  const n = target === undefined || target === null ? 1 : Number(target);
  if (!Number.isInteger(n) || n < 1 || n > 1_000_000) throw new Refusal("A goal counts up to a whole number, 1 to 1,000,000.");
  return n;
}

export async function createGoal(input: {
  title: string;
  horizon: Horizon;
  area: Area | null;
  ventureId?: string | null;
  target?: number;
}): Promise<ActionResult> {
  return settle(async () => {
    const supabase = await owner();
    if (!HORIZONS.includes(input.horizon)) throw new Refusal("Unknown horizon.");
    const area = cleanArea(input.area);
    const target = cleanTarget(input.target);
    const { error } = await supabase.from("goals").insert({
      // Named only when it counts: a plain goal still saves before db/114.
      ...(target > 1 ? { target } : {}),
      title: cleanTitle(input.title),
      horizon: input.horizon,
      area,
      venture_id: cleanVenture(input.ventureId, area),
      // The current period in the owner's timezone, decided here, never by
      // the phone's clock.
      period_start: periodFor(input.horizon, localToday()),
    });
    if (error) throw new Refusal(`Couldn't add the goal: ${error.message}`);
    refresh();
  });
}

function setStatus(id: unknown, status: "open" | "done" | "dropped"): Promise<ActionResult> {
  return settle(async () => {
    const supabase = await owner();
    const { error, count } = await supabase
      .from("goals")
      .update({ status, completed_at: status === "done" ? new Date().toISOString() : null }, { count: "exact" })
      .eq("id", cleanId(id));
    if (error) throw new Refusal(`Couldn't update the goal: ${error.message}`);
    if (count === 0) throw new Refusal("That goal no longer exists.");
    refresh();
  });
}

export async function completeGoal(id: string) {
  return setStatus(id, "done");
}

/** Back to open, from done or from dropped. */
export async function uncompleteGoal(id: string) {
  return setStatus(id, "open");
}

export async function dropGoal(id: string) {
  return setStatus(id, "dropped");
}

export async function editGoal(
  id: string,
  input: { title: string; area: Area | null; ventureId?: string | null; target?: number },
): Promise<ActionResult> {
  return settle(async () => {
    const supabase = await owner();
    const area = cleanArea(input.area);
    const { error, count } = await supabase
      .from("goals")
      .update(
        {
          title: cleanTitle(input.title),
          area,
          venture_id: cleanVenture(input.ventureId, area),
          ...(await targetChange(supabase, id, input.target)),
        },
        { count: "exact" },
      )
      .eq("id", cleanId(id));
    if (error) throw new Refusal(`Couldn't save the goal: ${error.message}`);
    if (count === 0) throw new Refusal("That goal no longer exists.");
    refresh();
  });
}

/** Carry one goal to the next week (or month) now, before its period ends. */
export async function moveGoalToNext(id: string): Promise<ActionResult> {
  return settle(async () => {
    const supabase = await owner();
    const { error } = await supabase.rpc("carry_goal", { p_goal: cleanId(id) });
    if (error) throw new Refusal(`Couldn't move the goal: ${error.message}`);
    refresh();
  });
}

type Db = Awaited<ReturnType<typeof createClient>>;

/** A new count for a goal, keeping what is already done inside it. Nothing when it didn't change. */
async function targetChange(supabase: Db, id: unknown, target: unknown) {
  if (target === undefined) return {};
  const to = cleanTarget(target);
  const { data, error } = await supabase.from("goals").select("target, progress").eq("id", cleanId(id)).maybeSingle();
  if (error) throw new Refusal(`Couldn't read the goal: ${error.message}`);
  if (!data) throw new Refusal("That goal no longer exists.");
  return data.target === to ? {} : { target: to, progress: Math.min(data.progress as number, to) };
}

async function moveProgress(supabase: Db, id: string, to: number, target: number) {
  const progress = Math.max(0, Math.min(target, Math.round(to)));
  const done = progress >= target;
  const { error, count } = await supabase
    .from("goals")
    .update({ progress, status: done ? "done" : "open", completed_at: done ? new Date().toISOString() : null }, { count: "exact" })
    .eq("id", id);
  if (error) throw new Refusal(`Couldn't update the goal: ${error.message}`);
  if (count === 0) throw new Refusal("That goal no longer exists.");
}

/** "Add 5": more, or less, of a goal that counts. Reaching the number finishes it. */
export async function addProgress(id: string, by: number): Promise<ActionResult> {
  return settle(async () => {
    const supabase = await owner();
    if (!Number.isInteger(by) || by === 0) throw new Refusal("That isn't an amount.");
    const { data, error } = await supabase.from("goals").select("target, progress").eq("id", cleanId(id)).maybeSingle();
    if (error) throw new Refusal(`Couldn't read the goal: ${error.message}`);
    if (!data) throw new Refusal("That goal no longer exists.");
    await moveProgress(supabase, id, (data.progress as number) + by, data.target as number);
    refresh();
  });
}

// ---- dailies (db/114)

export async function addDaily(title: string): Promise<ActionResult> {
  return settle(async () => {
    const supabase = await owner();
    const t = typeof title === "string" ? title.trim().replace(/\s+/g, " ") : "";
    if (t.length < 1 || t.length > 60) throw new Refusal("A daily needs a name of 1 to 60 characters.");
    const { error } = await supabase.from("daily_goals").insert({ title: t });
    if (error) throw new Refusal(`Couldn't add it: ${error.message}`);
    refresh();
  });
}

/** Off the page; the days already kept stay. */
export async function removeDaily(id: string): Promise<ActionResult> {
  return settle(async () => {
    const supabase = await owner();
    const { error } = await supabase.from("daily_goals").update({ archived_at: new Date().toISOString() }).eq("id", cleanId(id));
    if (error) throw new Refusal(`Couldn't remove it: ${error.message}`);
    refresh();
  });
}

/**
 * Tick or untick today. The database sets the day and refuses any other. A
 * tick also adds one to this week's goal about the same thing (treadmill to
 * "Gym 4 times"), and unticking takes it back; a repeated tap moves nothing.
 */
export async function tickDaily(id: string, on: boolean): Promise<ActionResult> {
  return settle(async () => {
    const supabase = await owner();
    const daily = await supabase.from("daily_goals").select("title").eq("id", cleanId(id)).maybeSingle();
    if (daily.error) throw new Refusal(`Couldn't read it: ${daily.error.message}`);
    if (!daily.data) throw new Refusal("That daily no longer exists.");
    let changed: boolean;
    if (on) {
      const { error } = await supabase.from("daily_checks").insert({ daily_id: id });
      if (error && error.code !== "23505") throw new Refusal(`Couldn't save it: ${error.message}`);
      changed = !error;
    } else {
      const { error, count } = await supabase.from("daily_checks").delete({ count: "exact" }).eq("daily_id", id).eq("day", localToday());
      if (error) throw new Refusal(`Couldn't save it: ${error.message}`);
      changed = !!count;
    }
    if (changed) {
      const goal = countsToward(daily.data.title as string, await weekGoals(supabase, localToday()), on);
      if (goal) await moveProgress(supabase, goal.id, goal.progress + (on ? 1 : -1), goal.target);
    }
    refresh();
  });
}
