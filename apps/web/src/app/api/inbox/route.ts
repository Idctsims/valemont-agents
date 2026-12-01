import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";

import {
  MAX_BODY_BYTES,
  SIGNED_URL_SECONDS,
  bearerToken,
  parseBody,
  refusalStatus,
  sha256Hex,
  storagePath,
} from "@/lib/fitlab/inbox";

// Fit Lab's Shortcut inbox (db/096; docs/fitlab_phase61.md §3 Step 3;
// docs/fitlab_shortcut.md). The iPhone's "Send to Valemont" Shortcut posts a
// raw JPEG (resized to a 1568 px edge), or JSON {kind: "url", url} or
// {kind: "page", url, page} (a Safari capture), with
// `Authorization: Bearer <token>`.
//
// 1. The token is hashed and checked with inbox_token_check() (revoked or
//    unknown: 401; 20 in 10 minutes: 429). Every refusal says nothing more.
// 2. An image is stored in the private `fitlab` bucket and given a signed
//    link valid for 1 hour, which only the worker's job carries (owner, Q2).
// 3. inbox_receive() writes the item, its event and, for an image, ONE
//    vision_detect job, in one transaction. A refusal there removes the image.
// 4. 202 {id, status}.
//
// THE ONLY FILE THAT MAY READ SUPABASE_INBOX_KEY (scripts/check-secret-key.mjs,
// in `pnpm lint`: one secret key per route, never the watchdog's). The key is
// the service_role, and the route uses it for exactly the two functions above
// (executable by nobody else) and the one bucket.

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const reply = (body: Record<string, unknown>, status: number) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const token = bearerToken(request.headers.get("authorization"));
  if (!token) return reply({ error: "unauthorized" }, 401);

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return reply({ error: "too large" }, 413);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_INBOX_KEY;
  if (!url || !key) {
    console.error("inbox: NEXT_PUBLIC_SUPABASE_URL or SUPABASE_INBOX_KEY is not set");
    return reply({ error: "misconfigured" }, 500);
  }
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const sha = sha256Hex(token);

  const check = await db.rpc("inbox_token_check", { p_sha256: sha });
  if (check.error) {
    console.error("inbox: token check failed:", check.error.message);
    return reply({ error: "unavailable" }, 503);
  }
  if (!check.data?.ok) {
    const status = refusalStatus(check.data?.reason);
    return reply({ error: status === 429 ? "slow down" : "unauthorized" }, status);
  }

  const bytes = new Uint8Array(await request.arrayBuffer());
  const parsed = parseBody(request.headers.get("content-type"), bytes);
  if (!parsed.ok) return reply({ error: parsed.error }, parsed.status);
  const body = parsed.body;

  let path: string | null = null;
  let signed: string | null = null;
  if (body.kind === "image") {
    path = storagePath(Boolean(check.data.is_test), randomUUID());
    const up = await db.storage.from("fitlab").upload(path, body.bytes, { contentType: "image/jpeg", upsert: false });
    if (up.error) {
      console.error("inbox: upload failed:", up.error.message);
      return reply({ error: "unavailable" }, 503);
    }
    const link = await db.storage.from("fitlab").createSignedUrl(path, SIGNED_URL_SECONDS);
    if (link.error || !link.data?.signedUrl) {
      await db.storage.from("fitlab").remove([path]);
      console.error("inbox: signing failed:", link.error?.message);
      return reply({ error: "unavailable" }, 503);
    }
    signed = link.data.signedUrl;
  }

  const received = await db.rpc("inbox_receive", {
    p_sha256: sha,
    p_kind: body.kind,
    p_url: body.kind === "image" ? null : body.url,
    p_page: body.kind === "page" ? body.page : null,
    p_storage_path: path,
    p_width: body.kind === "image" ? body.width : null,
    p_height: body.kind === "image" ? body.height : null,
    p_image_url: signed,
  });
  if (received.error || !received.data?.ok) {
    if (path) await db.storage.from("fitlab").remove([path]);
    if (received.error) {
      console.error("inbox: receive failed:", received.error.message);
      return reply({ error: "unavailable" }, 503);
    }
    const status = refusalStatus(received.data?.reason);
    return reply({ error: status === 429 ? "slow down" : "unauthorized" }, status);
  }
  return reply({ id: received.data.id, status: received.data.status }, 202);
}
