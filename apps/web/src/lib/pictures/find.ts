// Finding a story's picture: the one its publisher names for link previews
// (og:image). Pure, so e2e/pictures-unit.spec.ts covers it with no network.

const decode = (s: string) =>
  s.replace(/&amp;|&#0?38;|&#x26;/gi, "&").replace(/&#x2F;|&#0?47;/gi, "/").replace(/&quot;/g, '"').trim();

/** Only ordinary public web addresses: never a bare IP, a port, or a private name. */
export function isPublicUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (u.port || u.username || u.password) return false;
  const h = u.hostname.toLowerCase();
  if (h.startsWith("[") || /^[\d.]+$/.test(h) || !h.includes(".")) return false;
  return !/\.(local|localhost|internal|home|lan|arpa)$/.test(h);
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

/** The page's own preview picture, as a full address; null when it names none. */
export function previewImage(html: string, pageUrl: string): string | null {
  const found = new Map<string, string>();
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const key = (attr(tag, "property") ?? attr(tag, "name"))?.toLowerCase();
    const value = attr(tag, "content");
    if (key && value && !found.has(key)) found.set(key, value);
  }
  for (const key of ["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"]) {
    const v = found.get(key);
    if (!v) continue;
    try {
      const full = new URL(decode(v), pageUrl).href;
      if (isPublicUrl(full)) return full;
    } catch {
      // Not an address: try the next one.
    }
  }
  return null;
}

/** A YouTube video's own still, with no page to read. */
export function youtubeStill(url: string): string | null {
  const m = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/.exec(url);
  return m ? `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` : null;
}

/** The widths a page may ask for; anything else is the smallest that covers it. */
export const PIC_WIDTHS = [480, 960] as const;
export function picWidth(raw: string | null): number {
  const n = Number(raw);
  return PIC_WIDTHS.find((w) => w >= n) ?? PIC_WIDTHS[PIC_WIDTHS.length - 1];
}

/** Where a story's picture is served from. */
export const storyPic = (id: number, w: (typeof PIC_WIDTHS)[number] = 480) => `/api/pic/story/${id}?w=${w}`;
