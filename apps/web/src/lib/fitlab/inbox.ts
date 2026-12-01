import { createHash } from "node:crypto";

// Fit Lab's Shortcut inbox: the pure parts of /api/inbox (db/096;
// docs/fitlab_phase61.md §3 Step 3), kept free of Supabase so the unit tests
// cover every refusal. The route holds the key; this file never sees it.

/** The route's body cap (db/096's page cap is 256 KB; images are resized to a 1568 px edge first). */
export const MAX_BODY_BYTES = 5 * 1024 * 1024;
export const MAX_PAGE_BYTES = 256 * 1024;
export const MAX_EDGE = 4096;
/** How long the worker's signed image link lasts (owner, Q2: 1 hour). */
export const SIGNED_URL_SECONDS = 60 * 60;

export type InboxBody =
  | { kind: "image"; bytes: Uint8Array; width: number; height: number }
  | { kind: "url"; url: string }
  | { kind: "page"; url: string; page: Record<string, unknown> };

export type Parsed = { ok: true; body: InboxBody } | { ok: false; status: 400 | 413 | 415; error: string };

/** The token from `Authorization: Bearer <token>`, or null. Tokens are 43-char base64url (32 bytes). */
export function bearerToken(header: string | null): string | null {
  const m = /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(header ?? "");
  return m ? m[1] : null;
}

export const sha256Hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** A JPEG's pixel size from its first SOF marker, or null if it is not a JPEG. */
export function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // end, or scan data before any frame header
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2) return null;
    // SOF0-SOF15 except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = (b[i + 5] << 8) | b[i + 6];
      const width = (b[i + 7] << 8) | b[i + 8];
      return width > 0 && height > 0 ? { width, height } : null;
    }
    i += 2 + len;
  }
  return null;
}

function httpUrl(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 2048) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** The request body, checked: an image (raw JPEG) or JSON {kind: "url" | "page"}. */
export function parseBody(contentType: string | null, bytes: Uint8Array): Parsed {
  if (bytes.length > MAX_BODY_BYTES) return { ok: false, status: 413, error: "too large" };
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (type === "image/jpeg") {
    const size = jpegSize(bytes);
    if (!size) return { ok: false, status: 400, error: "not a JPEG" };
    if (size.width > MAX_EDGE || size.height > MAX_EDGE) return { ok: false, status: 400, error: "image too big: resize first" };
    return { ok: true, body: { kind: "image", bytes, ...size } };
  }
  if (type !== "application/json") return { ok: false, status: 415, error: "send image/jpeg or application/json" };
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return { ok: false, status: 400, error: "bad JSON" };
  }
  if (!data || typeof data !== "object") return { ok: false, status: 400, error: "bad JSON" };
  const d = data as Record<string, unknown>;
  const url = httpUrl(d.url);
  if (!url) return { ok: false, status: 400, error: "a link needs an http(s) url" };
  if (d.kind === "url") return { ok: true, body: { kind: "url", url } };
  if (d.kind === "page") {
    if (!d.page || typeof d.page !== "object" || Array.isArray(d.page)) return { ok: false, status: 400, error: "page must be an object" };
    if (new TextEncoder().encode(JSON.stringify(d.page)).length > MAX_PAGE_BYTES) {
      return { ok: false, status: 413, error: "page capture too large" };
    }
    return { ok: true, body: { kind: "page", url, page: d.page as Record<string, unknown> } };
  }
  return { ok: false, status: 400, error: "kind must be url or page" };
}

/** Where an image is stored in the private fitlab bucket (db/096's CHECK: test tokens under inbox/test/). */
export function storagePath(isTest: boolean, uuid: string): string {
  return `inbox/${isTest ? "test/" : ""}${uuid}.jpg`;
}

/** HTTP status for a refusal from inbox_token_check / inbox_receive. */
export function refusalStatus(reason: unknown): 401 | 429 {
  return reason === "rate" ? 429 : 401;
}
