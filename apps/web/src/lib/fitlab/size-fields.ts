import { BREAKS, FIT_CATEGORIES, FIT_PREFS, RISES, SHOE_WIDTHS, TOP_LETTERS, type SizeProfile } from "./profile";

// Your sizes, one question each (the approved mock, owner, Dec 29). Pure: how
// each part of the size profile is asked, read, changed and written out. The
// owner answers; nothing here guesses a size.

export type SizeDraft = Partial<SizeProfile>;
type Num = { kind: "num"; min: number; max: number; step: number; start: number };
type Pick = { kind: "pick"; options: readonly { value: string; label: string }[]; other?: number };
type Text = { kind: "text"; max: number; hint: string };

export type SizeField = {
  key: string;
  label: string;
  ask: string;
  /** Can be left blank or cleared. */
  optional?: true;
  input: Num | Pick | Text;
  get: (p: SizeDraft) => number | string | undefined;
  set: (p: SizeDraft, v: number | string | undefined) => SizeDraft;
  show: (v: number | string) => string;
};

const inch = (v: number | string) => `${v}″`;
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (xs: readonly string[], label: (x: string) => string = title) => xs.map((x) => ({ value: x, label: label(x) }));
const WIDTH: Record<string, string> = { M: "Regular", W: "Wide", XW: "Extra wide" };
const BREAK: Record<string, string> = { none: "No break", slight: "Slight", full: "Full" };
const HATS = ["6 7/8", "7", "7 1/8", "7 1/4", "7 3/8", "7 1/2", "7 5/8", "7 3/4", "8"];

/** 6′5″ */
export function feet(v: number | string): string {
  const total = Math.round(Number(v) * 10) / 10;
  const ft = Math.floor(total / 12);
  return `${ft}′${Math.round((total - ft * 12) * 10) / 10}″`;
}

const plain = (key: "chest" | "neck" | "sleeve" | "waist" | "inseam", label: string, ask: string, n: Omit<Num, "kind">, optional?: true): SizeField => ({
  key, label, ask, optional, input: { kind: "num", ...n }, get: (p) => p[key], set: (p, v) => ({ ...p, [key]: v as number | undefined }), show: inch,
});

export const SIZE_FIELDS = {
  height: { key: "height", label: "Height", ask: "How tall are you?", input: { kind: "num", min: 48, max: 96, step: 0.5, start: 72 },
    get: (p) => p.height_in, set: (p, v) => ({ ...p, height_in: v as number }), show: feet },
  tops: { key: "tops", label: "Tops", ask: "What size do you buy in tops?", input: { kind: "pick", options: list(TOP_LETTERS, (x) => x) },
    get: (p) => p.tops?.letter, set: (p, v) => ({ ...p, tops: { letter: v as SizeProfile["tops"]["letter"], tall: p.tops?.tall ?? false } }), show: String },
  tall: { key: "tall", label: "Tall sizes", ask: "Do you need tall sizes?", input: { kind: "pick", options: [{ value: "no", label: "No" }, { value: "yes", label: "Yes" }] },
    get: (p) => (p.tops ? (p.tops.tall ? "yes" : "no") : undefined), set: (p, v) => (p.tops ? { ...p, tops: { ...p.tops, tall: v === "yes" } } : p), show: (v) => title(String(v)) },
  waist: plain("waist", "Waist", "What's your waist?", { min: 26, max: 70, step: 1, start: 36 }),
  inseam: plain("inseam", "Length", "What pant length?", { min: 26, max: 40, step: 1, start: 32 }),
  shoe: { key: "shoe", label: "Shoe", ask: "What's your shoe size?", input: { kind: "num", min: 4, max: 22, step: 0.5, start: 11 },
    get: (p) => p.shoe?.size, set: (p, v) => ({ ...p, shoe: { ...p.shoe, size: v as number } }), show: String },
  width: { key: "width", label: "Shoe width", ask: "How wide?", optional: true, input: { kind: "pick", options: list(SHOE_WIDTHS, (x) => WIDTH[x] ?? x) },
    get: (p) => p.shoe?.width, set: (p, v) => (p.shoe ? { ...p, shoe: { ...p.shoe, width: v as SizeProfile["shoe"]["width"] } } : p), show: (v) => WIDTH[v] ?? String(v) },
  hat: { key: "hat", label: "Hat", ask: "What's your hat size?", optional: true, input: { kind: "pick", options: list(HATS, (x) => x), other: 12 },
    get: (p) => p.hat, set: (p, v) => ({ ...p, hat: v as string | undefined }), show: String },
  chest: plain("chest", "Chest", "What's your chest?", { min: 30, max: 80, step: 1, start: 44 }, true),
  neck: plain("neck", "Neck", "What's your neck?", { min: 12, max: 26, step: 0.5, start: 17 }, true),
  sleeve: plain("sleeve", "Sleeve", "What's your sleeve?", { min: 28, max: 42, step: 0.5, start: 34 }, true),
  sleeve_pref: { key: "sleeve_pref", label: "Sleeves end", ask: "Where should sleeves end?", optional: true, input: { kind: "text", max: 60, hint: "At the wrist" },
    get: (p) => p.sleeve_pref, set: (p, v) => ({ ...p, sleeve_pref: v as string | undefined }), show: String },
  rise: { key: "rise", label: "Rise", ask: "How high should pants sit?", optional: true, input: { kind: "pick", options: list(RISES) },
    get: (p) => p.rise, set: (p, v) => ({ ...p, rise: v as SizeProfile["rise"] }), show: (v) => title(String(v)) },
  trouser_break: { key: "trouser_break", label: "Pant break", ask: "How should pants land?", optional: true, input: { kind: "pick", options: list(BREAKS, (x) => BREAK[x]) },
    get: (p) => p.trouser_break, set: (p, v) => ({ ...p, trouser_break: v as SizeProfile["trouser_break"] }), show: (v) => BREAK[v] ?? String(v) },
  build_note: { key: "build_note", label: "Your build", ask: "Anything about your build?", optional: true, input: { kind: "text", max: 200, hint: "Broad shoulders, long arms" },
    get: (p) => p.build_note, set: (p, v) => ({ ...p, build_note: v as string | undefined }), show: String },
} satisfies Record<string, SizeField>;

export type SizeKey = keyof typeof SIZE_FIELDS;
export const field = (k: SizeKey): SizeField => SIZE_FIELDS[k];

export const CARDS: SizeKey[] = ["tops", "waist", "inseam", "shoe", "height", "hat"];
export const DETAILS: SizeKey[] = ["tall", "width", "chest", "neck", "sleeve", "sleeve_pref", "rise", "trouser_break", "build_note"];
/** The first-time questions, in order; tall sizes are asked with tops. */
export const SETUP: SizeKey[] = ["height", "tops", "waist", "inseam", "shoe", "hat"];

/** What a card or row says: 4XLT for a tall 4XL; null when it isn't filled in. */
export function sizeText(p: SizeDraft, k: SizeKey): string | null {
  const v = field(k).get(p);
  if (v === undefined || v === "") return null;
  return k === "tops" && p.tops?.tall ? `${field(k).show(v)}T` : field(k).show(v);
}

/** One step up or down, kept inside the field's range. */
export function stepped(n: Num, v: number, by: 1 | -1): number {
  return Math.min(n.max, Math.max(n.min, Math.round((v + by * n.step) * 10) / 10));
}

export const FITS = FIT_PREFS.map((value) => ({ value, label: title(value) }));
export const FIT_ROWS = FIT_CATEGORIES.map((key) => ({ key, label: title(key) }));
