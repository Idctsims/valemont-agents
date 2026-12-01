// The size normalizer (docs/fitlab_plan.md H7). TypeScript twin of
// workers/fitlab/sizes.py: both answer docs/size_normalize_cases.json exactly
// (e2e/fitlab-unit.spec.ts; workers/tests/test_fitlab.py). null means size
// unknown, which is never "in your size".

export type Size =
  | { system: "alpha"; value: string; tall: boolean; big: boolean }
  | { system: "waist_inseam"; waist: number; inseam: number | null }
  | { system: "shoe_us"; size: number; width: string | null }
  | { system: "hat"; value: string }
  | { system: "one_size" };

export type SizeHint = "bottom" | "shoes" | "head" | null;

const FRACTIONS: Record<string, string> = { "¼": " 1/4", "⅛": " 1/8", "⅜": " 3/8", "½": " 1/2", "⅝": " 5/8", "¾": " 3/4", "⅞": " 7/8" };
const ONE_SIZE = new Set(["ONESIZE", "OS", "O/S", "ONESIZEFITSALL", "OSFA"]);
const WIDTHS: Record<string, string> = {
  W: "W", WIDE: "W", EE: "2E", "2E": "2E", EEE: "3E", "3E": "3E", EEEE: "4E", "4E": "4E", XW: "XW", XWIDE: "XW", M: "M", D: "D",
};

function alphaBase(s: string): string | null {
  if (["XS", "S", "M", "L", "XL"].includes(s)) return s;
  let m = /^(X{2,9})L$/.exec(s);
  if (m) return `${m[1].length}XL`;
  m = /^([1-9])XL?$/.exec(s);
  if (m) return m[1] === "1" ? "XL" : `${m[1]}XL`;
  return null;
}

function alpha(s: string): Size | null {
  const base = alphaBase(s);
  if (base) return { system: "alpha", value: base, tall: false, big: false };
  for (const [suffix, tall] of [["TALL", true], ["BIG", false], ["T", true], ["B", false]] as const) {
    if (s.endsWith(suffix)) {
      const b = alphaBase(s.slice(0, -suffix.length));
      if (b) return { system: "alpha", value: b, tall, big: !tall };
    }
  }
  return null;
}

const num = (t: string) => Number(t);

export function normalizeSize(label: unknown, hint: SizeHint = null): Size | null {
  let l = label;
  if (l && typeof l === "object" && !Array.isArray(l)) l = (l as Record<string, unknown>).name; // schema.org SizeSpecification
  if (typeof l !== "string") return null;
  let text = l.trim();
  for (const [ch, rep] of Object.entries(FRACTIONS)) text = text.split(ch).join(rep);
  const up = text.toUpperCase().split(/\s+/).filter(Boolean).join(" ");
  if (!up) return null;
  const squashed = up.replace(/[\s\-_]/g, "");
  if (ONE_SIZE.has(squashed)) return { system: "one_size" };

  let m = /^([67]) ?([1357])\/8$|^([67]) ?(1\/2|1\/4|3\/4)$/.exec(up);
  if (m) {
    const whole = m[1] ?? m[3];
    const frac = m[2] ? `${m[2]}/8` : m[4];
    return { system: "hat", value: `${whole} ${frac}` };
  }

  m = /^W?(\d{2})W? ?[X/ ] ?L?(\d{2})L?$/.exec(up);
  if (m && num(m[1]) >= 26 && num(m[1]) <= 70 && num(m[2]) >= 26 && num(m[2]) <= 40) {
    return { system: "waist_inseam", waist: num(m[1]), inseam: num(m[2]) };
  }

  if (hint === "shoes") {
    m = /^(\d{1,2}(?:\.5)?)(?: ?US)?(?: ?([A-Z0-9]+))?$/.exec(up);
    if (m && num(m[1]) >= 4 && num(m[1]) <= 22) {
      const width = m[2];
      if (width !== undefined && !(width in WIDTHS)) return null;
      return { system: "shoe_us", size: num(m[1]), width: width ? WIDTHS[width] : null };
    }
    return null;
  }

  if (hint === "bottom") {
    m = /^W?(\d{2})$/.exec(up);
    if (m && num(m[1]) >= 26 && num(m[1]) <= 70) return { system: "waist_inseam", waist: num(m[1]), inseam: null };
  }

  return alpha(squashed);
}
