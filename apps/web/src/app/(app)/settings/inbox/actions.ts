"use server";

import { createHash, randomBytes } from "node:crypto";

import { refresh } from "next/cache";

import { Refusal, settle, type ActionResult } from "@/lib/action-result";
import { requireOwner } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

// The Shortcut's tokens (db/096 inbox_tokens), through the owner's session.
// A new token is 32 random bytes, shown ONCE here and stored only as its
// sha256; revoking sets revoked_at (the database stamps now(), once, ever).

export async function createToken(input: { label: string }): Promise<ActionResult<{ token: string }>> {
  return settle(async () => {
    await requireOwner();
    const label = typeof input.label === "string" ? input.label.trim() : "";
    if (label.length < 1 || label.length > 60) throw new Refusal("Name the device (1 to 60 characters).");
    const token = randomBytes(32).toString("base64url");
    const sha = createHash("sha256").update(token, "utf8").digest("hex");
    const supabase = await createClient();
    const { error } = await supabase.from("inbox_tokens").insert({ token_sha256: sha, label });
    if (error) throw new Refusal(`Couldn't create the token: ${error.message}`);
    refresh();
    return { token };
  });
}

export async function revokeToken(input: { id: number }): Promise<ActionResult> {
  return settle(async () => {
    await requireOwner();
    const id = Number(input.id);
    if (!Number.isSafeInteger(id) || id < 1) throw new Refusal("Unknown token.");
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("inbox_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", id)
      .is("revoked_at", null)
      .select("id");
    if (error) throw new Refusal(`Couldn't revoke it: ${error.message}`);
    if (!data?.length) throw new Refusal("That token was already revoked.");
    refresh();
  });
}
