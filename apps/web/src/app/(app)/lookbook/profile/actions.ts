"use server";

import { refresh } from "next/cache";

import { Refusal, settle, type ActionResult } from "@/lib/action-result";
import { requireOwner } from "@/lib/auth";
import { fitlabMarker } from "@/lib/fitlab/marker";
import { compact, profileSchema } from "@/lib/fitlab/profile";
import { createClient } from "@/lib/supabase/server";

// Save the size profile: always a NEW version (db/096 size_profiles is
// append-only; the database numbers it). A request with the verified e2e
// marker writes a test version through add_test_size_profile instead.

export async function saveProfile(input: unknown): Promise<ActionResult<{ version: number }>> {
  return settle(async () => {
    await requireOwner();
    const parsed = profileSchema.safeParse(input);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      throw new Refusal(`Check ${first.path.join(".") || "the form"}: ${first.message}`);
    }
    const profile = compact(parsed.data);
    const marker = await fitlabMarker();
    if (marker.kind === "refused") throw new Refusal(`Test marker refused: ${marker.reason}.`);
    const supabase = await createClient();
    if (marker.kind === "test") {
      const { data: id, error } = await supabase.rpc("add_test_size_profile", { p_marker: marker.marker, p_profile: profile });
      if (error) throw new Refusal(`Couldn't save the test profile: ${error.message}`);
      const { data } = await supabase.from("size_profiles").select("version").eq("id", id).single();
      refresh();
      return { version: data?.version ?? 0 };
    }
    // version is set by the database's trigger; 1 only satisfies NOT NULL.
    const { data, error } = await supabase.from("size_profiles").insert({ profile, version: 1 }).select("version").single();
    if (error) throw new Refusal(`Couldn't save the profile: ${error.message}`);
    refresh();
    return { version: data.version };
  });
}
