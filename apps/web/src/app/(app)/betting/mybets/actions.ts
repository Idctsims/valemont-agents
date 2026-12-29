"use server";

import { headers } from "next/headers";

import { Refusal, settle, type ActionResult } from "@/lib/action-result";
import { requireOwner } from "@/lib/auth";
import { asAlertStep, type AlertStep, type Night } from "@/lib/betting/live-bets";
import type { BetDetail } from "@/lib/betting/my-bets";
import { loadBetLegs, loadNight } from "@/lib/betting/my-bets-data";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { createClient } from "@/lib/supabase/server";

/** What the open bets are worth right now (db/112). Reads only: the owner trades on Kalshi, by hand. */
export async function pollNight(): Promise<ActionResult<{ night: Night | null }>> {
  return settle(async () => {
    await requireOwner();
    const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
    return { night: await loadNight(await createClient(), withTests) };
  }, "Couldn't refresh what your bets are worth.");
}

const DAY_BETS = 60;

/** The legs of a day's finished bets, read when that day is on screen. */
export async function readBetLegs(tickers: string[]): Promise<ActionResult<{ bets: BetDetail[] }>> {
  return settle(async () => {
    await requireOwner();
    const ks = (Array.isArray(tickers) ? tickers : []).filter((k): k is string => typeof k === "string" && k.length <= 200).slice(0, DAY_BETS);
    const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
    return { bets: await loadBetLegs(await createClient(), ks, withTests) };
  }, "Couldn't read these bets' legs.");
}

/** When cash-out alerts start (db/113). A test session changes only the test row. */
export async function setAlertStep(step: AlertStep): Promise<ActionResult> {
  return settle(async () => {
    await requireOwner();
    const first = asAlertStep(step);
    if (first === null) throw new Refusal("Pick Off, 2x, 3x or 5x.");
    const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
    const { data, error } = await (await createClient()).from("my_bet_alert_settings")
      .update({ first_step: Number(first) }).eq("is_test", withTests).select("first_step");
    if (error) throw new Error(`my_bet_alert_settings: ${error.message}`);
    if (data.length !== 1) throw new Refusal("The alert setting didn't save. Try again.");
  }, "The alert setting didn't save. Try again.");
}
