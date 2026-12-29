"use server";

import { headers } from "next/headers";

import { settle, type ActionResult } from "@/lib/action-result";
import { requireOwner } from "@/lib/auth";
import type { Night } from "@/lib/betting/live-bets";
import { loadNight } from "@/lib/betting/my-bets-data";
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
