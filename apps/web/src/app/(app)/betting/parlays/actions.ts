"use server";

import { headers } from "next/headers";

import { Refusal, settle, type ActionResult } from "@/lib/action-result";
import { requireOwner } from "@/lib/auth";
import { parsePlaced, type KalshiLink, type Placement } from "@/lib/betting/kalshi-link";
import {
  createPlacement, loadKalshiLink, loadLatestKalshiLink, loadParlayDetails, loadPlacement, requestKalshiLinkRow,
  type ParlayDetails,
} from "@/lib/betting/parlay-data";
import { SETTLED_TICKETS_MAX, loadSettledLegs } from "@/lib/betting/kalshi-settled";
import { LIVE_GAMES_MAX, loadParlayLive, type LiveRequest } from "@/lib/betting/parlay-live";
import type { GameLive } from "@/lib/betting/parlays";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { createClient } from "@/lib/supabase/server";

// The Parlays page's server actions (Phase 4.5): the live count (every 30 s
// while a ticket's game is on, and once on open for the photos), and one
// ticket's Details on open. Opening a ticket on Kalshi (db/104): "Get Kalshi
// link" asks the worker to find or create the combo (on a Bet $X to win $Y
// ticket too, db/106), and the owner's "placed on Kalshi" mark (parlays only). Nothing here bets (CLAUDE.md §1): the owner buys on
// Kalshi, or not, by hand.

function ticketId(id: number): number {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Refusal("No ticket to open.");
  return id;
}

/** A guard's own words, as a sentence. */
function sentence(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

export async function pollParlays(req: LiveRequest[]): Promise<ActionResult<{ games: Record<string, GameLive> }>> {
  return settle(async () => {
    await requireOwner();
    if (!Array.isArray(req)) throw new Refusal("No games to refresh.");
    if (req.length === 0) return { games: {} };
    return { games: await loadParlayLive(await createClient(), req.slice(0, LIVE_GAMES_MAX)) };
  }, "Couldn't refresh the live counts.");
}

/** Kalshi's settled legs for the open tickets on screen (display only: "Lost" as soon as a leg loses). */
export async function pollSettled(ids: number[]): Promise<ActionResult<{ legs: Record<string, (number | null)[]> }>> {
  return settle(async () => {
    await requireOwner();
    if (!Array.isArray(ids)) throw new Refusal("No tickets to check.");
    const ok = ids.filter((i) => Number.isSafeInteger(i) && i > 0).slice(0, SETTLED_TICKETS_MAX);
    return { legs: await loadSettledLegs(await createClient(), ok) };
  }, "Couldn't check Kalshi's settlements.");
}

export async function parlayDetails(id: number): Promise<ActionResult<{
  ticket: ParlayDetails; link: KalshiLink | null; placement: Placement | null;
}>> {
  return settle(async () => {
    await requireOwner();
    ticketId(id);
    const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
    const supabase = await createClient();
    // The Kalshi link and the mark never keep the ticket from opening (logged, shown as none).
    const soft = <T,>(what: string, p: Promise<T>) =>
      p.catch((e: unknown) => { console.error(`parlay ${id} ${what}: ${(e as Error).message}`); return null; });
    const [ticket, link, placement] = await Promise.all([
      loadParlayDetails(supabase, id, withTests), soft("kalshi link", loadLatestKalshiLink(supabase, id)),
      soft("placement", loadPlacement(supabase, id))]);
    if (!ticket) throw new Refusal("That ticket isn't there.");
    return { ticket, link, placement };
  }, "Couldn't open the ticket.");
}

export async function requestKalshiLink(commitmentId: number): Promise<ActionResult<{ link: KalshiLink }>> {
  return settle(async () => {
    await requireOwner();
    const r = await requestKalshiLinkRow(await createClient(), ticketId(commitmentId));
    if ("refused" in r) throw new Refusal(sentence(r.refused));
    return { link: r.link };
  }, "Couldn't ask Kalshi.");
}

/** "Get Kalshi link" on a Bet $X to win $Y ticket (db/106): the request and the ticket's place in its answer;
 *  the database copies the legs from the answer. */
export async function requestPayoutKalshiLink(requestId: number, ticket: number
): Promise<ActionResult<{ link: KalshiLink }>> {
  return settle(async () => {
    await requireOwner();
    if (!Number.isSafeInteger(requestId) || requestId <= 0 || !Number.isInteger(ticket) || ticket < 0 || ticket > 2) {
      throw new Refusal("No ticket to open.");
    }
    const r = await requestKalshiLinkRow(await createClient(), { payout_request_id: requestId, payout_ticket: ticket });
    if ("refused" in r) throw new Refusal(sentence(r.refused));
    return { link: r.link };
  }, "Couldn't ask Kalshi.");
}

export async function pollKalshiLink(linkId: number): Promise<ActionResult<{ link: KalshiLink }>> {
  return settle(async () => {
    await requireOwner();
    if (!Number.isSafeInteger(linkId) || linkId <= 0) throw new Refusal("No link to check.");
    const link = await loadKalshiLink(await createClient(), linkId);
    if (!link) throw new Refusal("That link request isn't there.");
    return { link };
  }, "Couldn't check the link.");
}

export async function markPlaced(commitmentId: number, stake: string, payout: string
): Promise<ActionResult<{ placement: Placement }>> {
  return settle(async () => {
    await requireOwner();
    const id = ticketId(commitmentId);
    const amounts = parsePlaced(String(stake ?? ""), String(payout ?? ""));
    if ("error" in amounts) throw new Refusal(amounts.error);
    const supabase = await createClient();
    const refused = await createPlacement(supabase, id, true, amounts.stake, amounts.payout);
    if (refused) throw new Refusal(sentence(refused.refused));
    const placement = await loadPlacement(supabase, id);
    if (!placement) throw new Error("the mark didn't read back");
    return { placement };
  }, "Couldn't save the mark.");
}

export async function markNotPlaced(commitmentId: number): Promise<ActionResult<{ placement: null }>> {
  return settle(async () => {
    await requireOwner();
    const refused = await createPlacement(await createClient(), ticketId(commitmentId), false, null, null);
    if (refused) throw new Refusal(sentence(refused.refused));
    return { placement: null };
  }, "Couldn't undo the mark.");
}
