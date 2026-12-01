import { z } from "zod";

// The size profile (db/096 size_profiles; docs/fitlab_phase61.md, Q1). The
// owner fills it in; the system never infers it. Height is required (the
// designer's proportion-and-length critique reads it, §0.14b); a build note,
// the preferred trouser break and a sleeve preference are optional; there is
// no weight field, ever (owner, 2026-11-30). Every save is a new version.

export const TOP_LETTERS = ["S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL", "6XL", "7XL", "8XL"] as const;
export const SHOE_WIDTHS = ["M", "W", "2E", "3E", "4E", "XW"] as const;
export const RISES = ["low", "mid", "high"] as const;
export const BREAKS = ["none", "slight", "full"] as const;
export const FIT_PREFS = ["fitted", "true to size", "relaxed", "oversized"] as const;
export const FIT_CATEGORIES = ["tees", "hoodies", "jackets", "shirts", "trousers", "jeans", "shorts"] as const;

const inches = (lo: number, hi: number) => z.number().min(lo).max(hi);
const optText = (max: number) =>
  z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));

export const profileSchema = z
  .object({
    height_in: inches(48, 96),
    build_note: optText(200),
    tops: z.object({ letter: z.enum(TOP_LETTERS), tall: z.boolean() }),
    chest: inches(30, 80).optional(),
    neck: inches(12, 26).optional(),
    sleeve: inches(28, 42).optional(),
    sleeve_pref: optText(60),
    waist: inches(26, 70),
    inseam: inches(26, 40),
    rise: z.enum(RISES).optional(),
    trouser_break: z.enum(BREAKS).optional(),
    shoe: z.object({ size: z.number().min(4).max(22).multipleOf(0.5), width: z.enum(SHOE_WIDTHS).optional() }),
    hat: optText(12),
    fit: z.partialRecord(z.enum(FIT_CATEGORIES), z.enum(FIT_PREFS)).optional(),
    brands: z
      .array(z.object({ brand: z.string().trim().min(1).max(60), size: z.string().trim().min(1).max(20) }))
      .max(20)
      .optional(),
  })
  .strict();

export type SizeProfile = z.infer<typeof profileSchema>;

export type ProfileVersion = { id: number; version: number; created_at: string; profile: SizeProfile };

/** "6 ft 5 in" from inches. */
export function heightLabel(inchesTotal: number): string {
  const ft = Math.floor(inchesTotal / 12);
  const inch = Math.round((inchesTotal - ft * 12) * 10) / 10;
  return `${ft} ft ${inch} in`;
}

/** Drop undefined keys so the stored JSON holds only what the owner filled. */
export function compact(p: SizeProfile): Record<string, unknown> {
  return JSON.parse(JSON.stringify(p)) as Record<string, unknown>;
}
