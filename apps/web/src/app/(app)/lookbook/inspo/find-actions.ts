"use server";

import { createHash } from "node:crypto";

import { Refusal, settle, type ActionResult } from "@/lib/action-result";
import { requireOwner } from "@/lib/auth";
import { CACHE_DAYS, WARN_USED, cacheInput, quotaRefusal, shoppingQuery, type Hit, type Lane } from "@/lib/fitlab/finder";
import { readProduct } from "@/lib/fitlab/link";
import { fitlabMarker } from "@/lib/fitlab/marker";
import { pieceFit, type Fit } from "@/lib/fitlab/match";
import type { SizeProfile } from "@/lib/fitlab/profile";
import { serpAccount, serpKey, serpSearch } from "@/lib/fitlab/serp";
import { isUploadPath } from "@/lib/fitlab/upload";
import { pushToOwner } from "@/lib/push/send";
import { createClient } from "@/lib/supabase/server";

// The finder's actions (Fit Lab 6.4, db/099), under the owner's session.
//   findItem   one lane for one Inspo item. A search from the last 30 days is
//              reused for free; otherwise SerpApi's allowance is read first and
//              the search refused at the floor ($0 rule). Every SerpApi call is
//              recorded in serp_calls, every answer in finder_searches.
//   checkSize  a result's page read like a pasted link, its sizes held against
//              the size profile ("in my size"). Nothing is saved.
// Nothing here buys anything: a result is a link out, or Save to Rack.

export type FindResult = { results: Hit[]; cached: boolean; left: number | null; query: string | null };

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

async function latestProfile(supabase: Awaited<ReturnType<typeof createClient>>, tests: boolean): Promise<SizeProfile | null> {
  const { data } = await supabase.from("size_profiles").select("profile").eq("is_test", tests)
    .order("version", { ascending: false }).limit(1).maybeSingle();
  return (data?.profile as SizeProfile | undefined) ?? null;
}

export async function findItem(input: { itemId: number; lane: Lane; box?: number[]; cropPath?: string | null }): Promise<ActionResult<FindResult>> {
  return settle(async () => {
    const owner = await requireOwner();
    const itemId = Number(input.itemId);
    if (!Number.isSafeInteger(itemId) || itemId < 1) throw new Refusal("Unknown item.");
    if (input.lane !== "exact" && input.lane !== "similar") throw new Refusal("Exact or similar?");
    const m = await fitlabMarker();
    if (m.kind === "refused") throw new Refusal(`Test marker refused: ${m.reason}.`);
    const tests = m.kind === "test";
    const supabase = await createClient();

    const { data: item, error } = await supabase
      .from("extraction_items")
      .select("id, category, attributes, brand_guess, is_test, x0, y0, x1, y1")
      .eq("id", itemId)
      .maybeSingle();
    if (error || !item || item.is_test !== tests) throw new Refusal("That item is gone.");
    const box = Array.isArray(input.box) && input.box.length === 4 && input.box.every((n) => Number.isInteger(n) && n >= 0 && n <= 1000)
      ? input.box : [item.x0, item.y0, item.x1, item.y1];

    const query = input.lane === "similar"
      ? shoppingQuery({ category: item.category, brand_guess: item.brand_guess,
                        attributes: (item.attributes ?? {}) as Record<string, string> }, await latestProfile(supabase, tests))
      : null;
    const cacheKey = sha(cacheInput(input.lane, itemId, box, query));
    const since = new Date(Date.now() - CACHE_DAYS * 86_400_000).toISOString();
    const { data: cached } = await supabase.from("finder_searches").select("results, query")
      .eq("cache_key", cacheKey).eq("is_test", tests).gte("created_at", since)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (cached) return { results: cached.results as Hit[], cached: true, left: null, query: cached.query };

    const key = serpKey();
    if (!key) throw new Refusal("The finder isn't set up yet: add SERPAPI_KEY on Vercel (docs/fitlab_phase63_64.md).");

    let arg: string;
    if (input.lane === "exact") {
      // The item's crop only, never the whole screenshot (plan H3), on a 5-minute link.
      if (!input.cropPath || !isUploadPath(input.cropPath, tests)) {
        throw new Refusal("Couldn't cut this item out of the screenshot for the search. Try again, or search for similar ones.");
      }
      const signed = await supabase.storage.from("fitlab").createSignedUrl(input.cropPath, 5 * 60);
      if (signed.error || !signed.data?.signedUrl) throw new Refusal("Couldn't sign the image for the search. Try again.");
      arg = signed.data.signedUrl;
    } else {
      if (!query) throw new Refusal("There's nothing to search for on this item.");
      arg = query;
    }

    const acct = await serpAccount(key).catch(() => ({ left: null, used: null }));
    const refusal = quotaRefusal(acct.left);
    if (refusal) throw new Refusal(refusal);

    const engine = input.lane === "exact" ? "google_lens" : "google_shopping";
    let results: Hit[];
    try {
      results = await serpSearch(input.lane, arg, key);
    } catch (e) {
      const message = (e as Error).message.slice(0, 300);
      await supabase.from("serp_calls").insert({ engine, ok: false, searches_left: acct.left, error: message, is_test: tests });
      throw new Refusal(`The search failed: ${message}`);
    }
    const left = Math.max(0, (acct.left ?? 1) - 1);
    const { data: call, error: e2 } = await supabase.from("serp_calls")
      .insert({ engine, ok: true, searches_left: left, is_test: tests }).select("id").single();
    if (e2 || !call) throw new Refusal(`Couldn't record the search: ${e2?.message ?? "no row"}`);
    const { error: e3 } = await supabase.from("finder_searches").insert({
      item_id: itemId, lane: input.lane, cache_key: cacheKey, query, results: results.slice(0, 30), serp_call_id: call.id,
    });
    if (e3) throw new Refusal(`Couldn't keep the results: ${e3.message}`);

    // One push a month once the allowance is mostly used (real searches only).
    if (!tests && acct.used !== null && acct.used + 1 >= WARN_USED) {
      const month = new Date();
      month.setUTCDate(1);
      month.setUTCHours(0, 0, 0, 0);
      const { count } = await supabase.from("notifications").select("id", { count: "exact", head: true })
        .eq("kind", "serp_quota").gte("created_at", month.toISOString());
      if (!count) {
        await pushToOwner(supabase, owner.id, {
          kind: "serp_quota", title: "Finder searches running low",
          body: `${acct.used + 1} of SerpApi's free searches used this month, ${left} left. The finder stops at 25.`,
          deepLink: "/lookbook/inspo", tag: "serp_quota",
        }).catch(() => undefined);
      }
    }
    return { results, cached: false, left, query };
  });
}

export async function checkSize(input: { url: string; slot: string | null }): Promise<ActionResult<{
  fit: Fit; size: string | null; price: number | null; currency: string | null; blocked: boolean;
}>> {
  return settle(async () => {
    const owner = await requireOwner();
    let u: URL;
    try {
      u = new URL(String(input.url));
    } catch {
      throw new Refusal("That isn't a link.");
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Refusal("That isn't a web link.");
    const m = await fitlabMarker();
    const supabase = await createClient();
    const read = await readProduct(u.toString(), supabase, owner.id);
    const profile = await latestProfile(supabase, m.kind === "test");
    const sizes = (read.sizes ?? []).map((s) => ({ label: String(s.label), available: typeof s.available === "boolean" ? s.available : null }));
    const { fit, size } = pieceFit(sizes, profile, input.slot ?? "top", read.brand);
    return { fit, size, price: read.price, currency: read.currency, blocked: read.step === "blocked" };
  });
}
