import type { SizeProfile } from "./profile";
import { normalizeSize, type Size, type SizeHint } from "./sizes";

// "In my size" (Fit Lab 6.2; docs/fitlab_phase62.md §1). A size counts as
// in your size only when it is read AND matches the profile:
//   - a per-brand override in the profile wins;
//   - tall must match exactly; a Big size, or one the profile can't judge,
//     is unknown;
//   - anything the normalizer can't read is unknown, never "in your size".

export type Fit = "in" | "out" | "unknown";
export type Slot = "head" | "outer" | "top" | "bottom" | "shoes" | "accessories";
export const SLOTS: Slot[] = ["head", "outer", "top", "bottom", "shoes", "accessories"];
export const SLOT_LABEL: Record<Slot, string> = {
  head: "Head", outer: "Outer", top: "Top", bottom: "Bottom", shoes: "Shoes", accessories: "Accessories",
};

export function hintFor(slot: string): SizeHint {
  return slot === "bottom" ? "bottom" : slot === "shoes" ? "shoes" : slot === "head" ? "head" : null;
}

const WIDE = new Set(["W", "2E", "3E", "4E", "XW"]);

function same(a: Size, b: Size): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** One size against the profile. */
export function sizeFits(label: unknown, profile: SizeProfile | null, slot: string, brand: string | null): Fit {
  const size = normalizeSize(label, hintFor(slot));
  if (!profile || !size) return "unknown";
  const override = brand ? profile.brands?.find((b) => b.brand.toLowerCase() === brand.toLowerCase()) : undefined;
  if (override) {
    const target = normalizeSize(override.size, hintFor(slot));
    return target ? (same(size, target) ? "in" : "out") : "unknown";
  }
  switch (size.system) {
    case "alpha": {
      if (size.big) return "unknown";
      if (slot === "head") {
        const hat = profile.hat ? normalizeSize(profile.hat, "head") : null;
        return hat?.system === "alpha" ? (hat.value === size.value ? "in" : "out") : "unknown";
      }
      if (slot === "shoes") return "unknown";
      return size.value === profile.tops.letter && size.tall === profile.tops.tall ? "in" : "out";
    }
    case "waist_inseam":
      if (size.waist !== profile.waist) return "out";
      if (size.inseam === null) return "unknown";
      return size.inseam === profile.inseam ? "in" : "out";
    case "shoe_us": {
      if (size.size !== profile.shoe.size) return "out";
      const want = profile.shoe.width;
      if (!want || !WIDE.has(want)) return "in";
      if (!size.width) return "unknown";
      return size.width === want ? "in" : "out";
    }
    case "hat": {
      const hat = profile.hat ? normalizeSize(profile.hat, "head") : null;
      return hat?.system === "hat" ? (hat.value === size.value ? "in" : "out") : "unknown";
    }
    default:
      return "unknown";
  }
}

/** A piece against the profile: in if a size in stock fits; out if every size was read and none does. */
export function pieceFit(
  sizes: { label: string; available: boolean | null }[],
  profile: SizeProfile | null,
  slot: string,
  brand: string | null,
): { fit: Fit; size: string | null } {
  if (!profile || sizes.length === 0) return { fit: "unknown", size: null };
  let allRead = true;
  for (const s of sizes) {
    const f = sizeFits(s.label, profile, slot, brand);
    if (f === "in") {
      if (s.available === false) return { fit: "out", size: `${s.label} (sold out)` };
      return { fit: "in", size: s.label };
    }
    if (f === "unknown") allRead = false;
  }
  return { fit: allRead ? "out" : "unknown", size: null };
}

// ------------------------------------------------------------ slot words

/** workers/fitlab/slots.py's words, for a pasted link's first guess; the owner confirms it. */
const WORDS: [Slot, string[]][] = [
  ["shoes", ["sneaker", "sneakers", "shoe", "shoes", "boot", "boots", "slide", "slides", "loafer", "loafers", "sandal", "sandals", "clog", "clogs", "trainer", "trainers"]],
  ["head", ["cap", "hat", "beanie", "durag", "bandana", "headband", "balaclava", "fitted"]],
  ["outer", ["jacket", "coat", "parka", "puffer", "bomber", "blazer", "overshirt", "cardigan", "vest", "windbreaker", "anorak", "gilet", "shacket", "trench", "fleece"]],
  ["bottom", ["pant", "pants", "trouser", "trousers", "jean", "jeans", "short", "shorts", "jogger", "joggers", "sweatpants", "cargo", "cargos", "chino", "chinos", "brief", "briefs", "boxer", "boxers"]],
  ["top", ["tee", "t-shirt", "tshirt", "shirt", "hoodie", "sweatshirt", "crewneck", "sweater", "jersey", "polo", "tank", "henley", "top", "turtleneck", "knit"]],
  ["accessories", ["chain", "necklace", "watch", "ring", "bracelet", "earring", "earrings", "bag", "backpack", "belt", "sunglasses", "glasses", "wallet", "scarf", "gloves", "socks"]],
];

/** A slot, kind and short category from a product title, or null if no word is known. */
export function guessFromTitle(title: string | null): { slot: Slot; kind: "clothing" | "footwear" | "accessory"; category: string } | null {
  if (!title) return null;
  const words = title.toLowerCase().match(/[a-z][a-z-]*/g) ?? [];
  for (const [slot, names] of WORDS) {
    const hit = words.find((w) => names.includes(w));
    if (hit) {
      const kind = slot === "shoes" ? "footwear" : slot === "accessories" || slot === "head" ? "accessory" : "clothing";
      return { slot, kind, category: hit };
    }
  }
  return null;
}
