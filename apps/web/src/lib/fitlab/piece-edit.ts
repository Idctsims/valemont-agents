// A piece already on the Rack (owner, Dec 1: "even if a piece is already on the
// rack, like an edit button"): its details edited, and what a screenshot added
// to it can give it (db/101 piece_uploads, piece_add_from_upload).

export type Details = { title?: string | null; brand?: string | null; color?: string | null; category?: string | null };

const cut = (v: string, n: number) => v.trim().slice(0, n);

/** The edit's patch, as db/098's CHECKs hold it: optional fields cleared when empty; the category required. */
export function detailsPatch(d: Details): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  if (d.title !== undefined) out.title = d.title && cut(d.title, 200) ? cut(d.title, 200) : null;
  if (d.brand !== undefined) out.brand = d.brand && cut(d.brand, 120) ? cut(d.brand, 120) : null;
  if (d.color !== undefined) out.color = d.color && cut(d.color, 60) ? cut(d.color, 60) : null;
  if (d.category !== undefined) {
    const c = cut(d.category ?? "", 80);
    if (!c) throw new Error("Say what it is (a coat, a tee...).");
    out.category = c;
  }
  return out;
}

type Page = { price: number | null; currency: string | null; sizes: { label: string }[]; photo_box: number[] | null } | null;

/** From a read screenshot: whether it has a price (with its currency) or sizes to keep, and the product photo's crop. */
export function fromUpload(page: Page): { details: boolean; crop: number[] | null } {
  if (!page) return { details: false, crop: null };
  const priced = page.price !== null && page.price > 0 && !!page.currency;
  const crop = Array.isArray(page.photo_box) && page.photo_box.length === 4 ? page.photo_box : null;
  return { details: priced || page.sizes.length > 0, crop };
}
