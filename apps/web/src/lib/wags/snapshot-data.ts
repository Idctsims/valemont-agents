import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { buildSnapshot, snapshotHash, type Payload, type Provider } from "./snapshot";

/** Every enabled provider, read side by side (snapshot.ts). Null when nothing could be read. */
export async function readSnapshot(supabase: SupabaseClient): Promise<Payload | null> {
  const reg = await supabase.from("context_providers").select("key, fn").eq("enabled", true).order("sort").order("key");
  if (reg.error || !reg.data?.length) {
    console.error("wags snapshot, the registry:", reg.error?.message ?? "no provider");
    return null;
  }
  const providers = reg.data as Provider[];
  const { payload, failed } = await buildSnapshot(providers, (name) => supabase.rpc(name));
  if (failed.length) console.error("wags snapshot, left out:", failed.map((k) => `${k} (${(payload[k] as { error: string }).error})`).join("; "));
  return failed.length === providers.length ? null : payload;
}

/** On file, so what Wags knew stays known: append-only, one row per distinct snapshot. */
export async function recordSnapshot(supabase: SupabaseClient, ownerId: string, payload: Payload): Promise<number | null> {
  const hash = snapshotHash(payload);
  const put = await supabase.from("context_snapshots").insert({ owner_id: ownerId, hash, payload }).select("id").single();
  if (!put.error) return put.data.id as number;
  if (put.error.code !== "23505") {
    console.error("wags snapshot, not recorded:", put.error.message);
    return null;
  }
  const had = await supabase.from("context_snapshots").select("id").eq("owner_id", ownerId).eq("hash", hash).single();
  return had.error ? null : (had.data.id as number);
}
