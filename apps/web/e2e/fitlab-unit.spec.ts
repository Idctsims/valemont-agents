import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { bearerToken, jpegSize, parseBody, refusalStatus, sha256Hex, storagePath } from "../src/lib/fitlab/inbox";
import { profileSchema } from "../src/lib/fitlab/profile";
import { normalizeSize } from "../src/lib/fitlab/sizes";
import { LONG_EDGE, fitWithin, isUploadPath, uploadPath } from "../src/lib/fitlab/upload";

// Fit Lab Phase 6.1 (db/096; docs/fitlab_phase61.md): the size normalizer's
// TS twin against the shared table, the inbox's parsing and refusals, and the
// size profile's validation. Logic only: no browser, no server.

const ROOT = join(__dirname, "..", "..", "..");

test.describe("size normalizer (twin of workers/fitlab/sizes.py)", () => {
  const cases = JSON.parse(readFileSync(join(ROOT, "docs", "size_normalize_cases.json"), "utf8")).cases as {
    label: unknown; hint: "bottom" | "shoes" | "head" | null; expect: unknown;
  }[];

  test("every case in docs/size_normalize_cases.json", () => {
    expect(cases.length).toBeGreaterThanOrEqual(40);
    for (const c of cases) expect(normalizeSize(c.label, c.hint), JSON.stringify(c.label)).toEqual(c.expect);
  });

  test("tall never matches regular, and unknown is null", () => {
    expect(normalizeSize("3XLT")).not.toEqual(normalizeSize("3XL"));
    expect(normalizeSize("Regular")).toBeNull();
  });
});

/** A minimal JPEG header: SOI, APP0 (JFIF), then SOF0 with the given size. */
function jpeg(width: number, height: number): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  const sof0 = [0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return new Uint8Array([0xff, 0xd8, ...app0, ...sof0, 0xff, 0xd9]);
}

const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

test.describe("the inbox route's pure parts", () => {
  test("bearer tokens: 32+ base64url characters only", () => {
    const token = "A".repeat(43);
    expect(bearerToken(`Bearer ${token}`)).toBe(token);
    for (const bad of [null, "", "Bearer short", `Basic ${token}`, `Bearer ${token} x`, `bearer ${token}`]) {
      expect(bearerToken(bad)).toBeNull();
    }
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  test("a JPEG's size from its frame header; anything else is not a JPEG", () => {
    expect(jpegSize(jpeg(724, 1568))).toEqual({ width: 724, height: 1568 });
    expect(jpegSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBeNull();
  });

  test("bodies: an image, a link, a Safari page", () => {
    const img = parseBody("image/jpeg", jpeg(724, 1568));
    expect(img.ok && img.body.kind === "image" && [img.body.width, img.body.height]).toEqual([724, 1568]);
    expect(parseBody("application/json; charset=utf-8", json({ kind: "url", url: "https://www.dxl.com/p/x" })))
      .toEqual({ ok: true, body: { kind: "url", url: "https://www.dxl.com/p/x" } });
    const page = parseBody("application/json", json({ kind: "page", url: "https://skims.com/products/x", page: { jsonld: [] } }));
    expect(page.ok && page.body.kind).toBe("page");
  });

  test("refusals: size, type, shape", () => {
    expect(parseBody("image/png", new Uint8Array([1]))).toMatchObject({ ok: false, status: 415 });
    expect(parseBody("image/jpeg", new Uint8Array([1, 2, 3]))).toMatchObject({ ok: false, status: 400 });
    expect(parseBody("image/jpeg", jpeg(5000, 100))).toMatchObject({ ok: false, status: 400 });
    expect(parseBody("image/jpeg", new Uint8Array(5 * 1024 * 1024 + 1))).toMatchObject({ ok: false, status: 413 });
    expect(parseBody("application/json", new TextEncoder().encode("{nope"))).toMatchObject({ ok: false, status: 400 });
    expect(parseBody("application/json", json({ kind: "url", url: "javascript:alert(1)" }))).toMatchObject({ ok: false, status: 400 });
    expect(parseBody("application/json", json({ kind: "file", url: "https://a.b" }))).toMatchObject({ ok: false, status: 400 });
    expect(parseBody("application/json", json({ kind: "page", url: "https://a.b", page: [] }))).toMatchObject({ ok: false, status: 400 });
    expect(parseBody("application/json", json({ kind: "page", url: "https://a.b", page: { x: "y".repeat(300_000) } })))
      .toMatchObject({ ok: false, status: 413 });
  });

  test("test tokens store under inbox/test/ (db/096's CHECK); rate is 429, everything else 401", () => {
    const id = "0b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e";
    expect(storagePath(true, id)).toBe(`inbox/test/${id}.jpg`);
    expect(storagePath(false, id)).toBe(`inbox/${id}.jpg`);
    expect([refusalStatus("rate"), refusalStatus("revoked"), refusalStatus("unknown"), refusalStatus(undefined)]).toEqual([429, 401, 401, 401]);
  });
});

test.describe("the size profile (Q1: height required, no weight)", () => {
  const ok = { height_in: 77, tops: { letter: "4XL", tall: true }, waist: 46, inseam: 34, shoe: { size: 14, width: "2E" } };

  test("the minimum is valid; optional frame fields are optional", () => {
    expect(profileSchema.safeParse(ok).success).toBe(true);
    expect(profileSchema.safeParse({ ...ok, build_note: "broad shoulders", trouser_break: "slight", sleeve_pref: "at the wrist" }).success).toBe(true);
  });

  test("no height, a weight, a size outside the list: refused", () => {
    const { height_in: _, ...noHeight } = ok;
    void _;
    expect(profileSchema.safeParse(noHeight).success).toBe(false);
    expect(profileSchema.safeParse({ ...ok, weight: 300 }).success).toBe(false);
    expect(profileSchema.safeParse({ ...ok, tops: { letter: "9XL", tall: true } }).success).toBe(false);
    expect(profileSchema.safeParse({ ...ok, shoe: { size: 14.3 } }).success).toBe(false);
  });
});

test.describe("uploading in the app (6.1b, db/097)", () => {
  test("resized to a 1568 px long edge, never enlarged", () => {
    expect(LONG_EDGE).toBe(1568);
    expect(fitWithin(1170, 2532)).toEqual({ width: 725, height: 1568 });
    expect(fitWithin(4032, 3024)).toEqual({ width: 1568, height: 1176 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(() => fitWithin(0, 10)).toThrow();
  });

  test("paths: uploads/ for real, uploads/test/ for the marker, and nothing else registers", () => {
    const id = "0b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e";
    expect(uploadPath(false, id)).toBe(`uploads/${id}.jpg`);
    expect(uploadPath(true, id)).toBe(`uploads/test/${id}.jpg`);
    expect(isUploadPath(`uploads/${id}.jpg`, false)).toBe(true);
    expect(isUploadPath(`uploads/test/${id}.jpg`, false)).toBe(false);
    expect(isUploadPath(`uploads/test/${id}.jpg`, true)).toBe(true);
    expect(isUploadPath(`inbox/${id}.jpg`, false)).toBe(false);
    expect(isUploadPath(`uploads/../${id}.jpg`, false)).toBe(false);
    expect(isUploadPath(42, false)).toBe(false);
  });
});
