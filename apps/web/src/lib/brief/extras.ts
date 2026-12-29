import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { loadSlate } from "@/lib/gameday/data";
import type { SlateRow } from "@/lib/gameday/slate";
import { weekGoals } from "@/lib/goals/data";
import { weekTally } from "@/lib/goals/types";
import { placeOf, type Place } from "@/lib/ventures/place";
import { listVentures } from "@/lib/ventures/data";

import { daySteps, type Step } from "./steps";
import type { Brief } from "./types";

// The pictures behind the brief's sentences: the venture's drawing, the
// teams, the word's meaning, the poster. Each is extra: one that can't be
// read is logged and the brief stands without it.

export type BriefExtras = {
  venture: { place: Place; slug: string } | null;
  slate: SlateRow[];
  word: { meaning: string; sentence: string } | null;
  film: { poster: string; href: string } | null;
  /** The week as it is now, for today's brief only. */
  week: { done: number; held: number } | null;
};

export async function briefExtras(supabase: SupabaseClient, brief: Brief, opts: { isToday: boolean; withTests: boolean }): Promise<BriefExtras> {
  const steps = daySteps(brief.body);
  const of = <K extends Step["kind"]>(kind: K) => steps.find((s): s is Extract<Step, { kind: K }> => s.kind === kind);
  const extra = <T,>(what: string, read: Promise<T>, none: T) =>
    read.catch((e: Error) => {
      console.error(`brief ${what}: ${e.message}`);
      return none;
    });
  const film = of("film")?.name;
  const word = of("word")?.word;
  const [venture, slate, meaning, poster, week] = await Promise.all([
    extra("venture", listVentures(supabase).then((all) => {
      const v = all.find((x) => brief.body.one_move.includes(x.name));
      return v ? { place: placeOf(v), slug: v.slug } : null;
    }), null),
    of("games") ? extra("slate", loadSlate(supabase, { day: brief.date, all: false, withTests: opts.withTests }), []) : [],
    word ? extra("word", (async () => {
      const { data, error } = await supabase.from("arsenal_words").select("meaning, sentence").ilike("lemma", word.replace(/[%_\\]/g, "")).eq("is_test", false).order("id", { ascending: false }).limit(1);
      if (error) throw new Error(error.message);
      return (data?.[0] as BriefExtras["word"]) ?? null;
    })(), null) : null,
    film ? extra("film", (async () => {
      const { data, error } = await supabase.from("titles").select("tmdb_id, kind, poster_path").eq("name", film).eq("is_test", false).not("poster_path", "is", null).limit(1);
      if (error) throw new Error(error.message);
      const t = data?.[0] as { tmdb_id: number; kind: string; poster_path: string } | undefined;
      return t ? { poster: t.poster_path, href: `/screening/title/${t.kind}/${t.tmdb_id}` } : null;
    })(), null) : null,
    opts.isToday ? extra("week", weekGoals(supabase, brief.date).then((g) => weekTally(g)).then((t) => ({ done: t.done, held: t.held })), null) : null,
  ]);
  return { venture, slate, word: meaning, film: poster, week };
}
