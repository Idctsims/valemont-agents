// What Wags knows this turn, read as many small questions instead of one big
// one. db/029's context_snapshot() runs every provider in a single statement,
// and the signed-in role stops a statement at 8 s: with 21 providers a cold
// read took 10.6 s (Dec 29), so every turn was refused. Here each provider is
// its own call, AT_ONCE at a time, so each has the whole 8 s to itself.
//
// Same registry (context_providers), same shape and same rule as the SQL: a
// provider that fails is reported as {"error"} under its own key and never
// sinks the rest. The Morning Brief still reads context_snapshot() (the
// worker has no such limit). Pure, so e2e/wags-unit.spec.ts tests it.

import { createHash } from "node:crypto";

import { OWNER_TZ, isoWeekLabel, localToday } from "@/lib/goals/period";

/** Enough to finish a cold read in about 3 s without crowding the database. */
export const AT_ONCE = 6;

export type Provider = { key: string; fn: string };
export type Payload = Record<string, unknown>;
type Answer = { data: unknown; error: { message: string } | null };

/** "ctx_goals()", as the registry's regprocedure reads over the API -> "ctx_goals". */
export function rpcName(fn: string): string | null {
  return /^(?:public\.)?(ctx_[a-z0-9_]+)\(\)$/.exec(fn)?.[1] ?? null;
}

/** The clock context_snapshot() adds, in the owner's timezone. */
export function clock(now: Date) {
  const day = localToday(now);
  const at = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: OWNER_TZ, ...o }).format(now);
  return {
    built_at: now.toISOString(),
    local_date: day,
    local_time: at({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
    weekday: at({ weekday: "long" }),
    iso_week: isoWeekLabel(day),
    timezone: OWNER_TZ,
  };
}

export async function buildSnapshot(
  providers: Provider[],
  call: (name: string) => PromiseLike<Answer>,
  now: Date = new Date(),
): Promise<{ payload: Payload; failed: string[] }> {
  const parts = new Array<unknown>(providers.length);
  const failed: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < providers.length) {
      const i = next++;
      const { key, fn } = providers[i];
      const name = rpcName(fn);
      let error = name ? null : "not a provider function";
      if (name) {
        try {
          const r = await call(name);
          if (r.error) error = r.error.message;
          else parts[i] = r.data ?? null;
        } catch (e) {
          error = e instanceof Error ? e.message : String(e);
        }
      }
      if (error !== null) {
        parts[i] = { error: error.slice(0, 300) };
        failed.push(key);
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  // Keys in the registry's order, whatever finished first: the prompt cache
  // needs the same data to be the same bytes.
  const payload: Payload = Object.fromEntries(providers.map((p, i) => [p.key, parts[i]]));
  return { payload: { ...payload, ...clock(now) }, failed };
}

function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => [k, canonical(x)]));
  }
  return v;
}

/** The dedupe hash, on the data without the clock (as context_snapshot_record). */
export function snapshotHash(payload: Payload): string {
  const { built_at: _b, local_time: _t, weekday: _w, local_date: _d, ...data } = payload;
  void _b; void _t; void _w; void _d;
  return createHash("sha256").update(JSON.stringify(canonical(data))).digest("hex");
}
