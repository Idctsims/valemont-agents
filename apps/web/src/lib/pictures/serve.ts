import "server-only";

import { unstable_cache } from "next/cache";
import sharp from "sharp";

import { isPublicUrl, previewImage, youtubeStill } from "./find";

// A publisher's preview picture, fetched here, shrunk and sent from our own
// address: the page's security policy stays closed to other sites, and no
// publisher sees the owner's phone. Read, resized and cached in the browser;
// never stored. A publisher that refuses is left alone: the tile shows its
// colour instead.

const AGENT = "Mozilla/5.0 (compatible; LinkPreview/1.0)";
const PAGE_BYTES = 1_000_000;
const IMAGE_BYTES = 12_000_000;
const DAY = 86_400;

async function read(url: string, accept: string, cap: number): Promise<{ res: Response; body: Buffer } | null> {
  if (!isPublicUrl(url)) return null;
  const res = await fetch(url, {
    headers: { "user-agent": AGENT, accept },
    signal: AbortSignal.timeout(9_000),
    cache: "no-store",
  });
  if (!isPublicUrl(res.url)) return null;
  if (res.status >= 500) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
  if (!res.ok || !res.body) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    parts.push(chunk);
    size += chunk.length;
    if (size >= cap) break;
  }
  return { res, body: Buffer.concat(parts) };
}

/** The address of a page's preview picture, remembered for a week. A timeout throws, so it is not remembered. */
const pictureOf = unstable_cache(
  async (pageUrl: string): Promise<string | null> => {
    const still = youtubeStill(pageUrl);
    if (still) return still;
    const page = await read(pageUrl, "text/html", PAGE_BYTES);
    return page ? previewImage(page.body.toString("utf8"), page.res.url) : null;
  },
  ["preview-picture-1"],
  { revalidate: 7 * DAY },
);

const none = (seconds: number) => new Response(null, { status: 404, headers: { "cache-control": `private, max-age=${seconds}` } });

export async function servePicture(pageUrl: string, width: number): Promise<Response> {
  try {
    const src = await pictureOf(pageUrl);
    return src ? await serveImage(src, width) : none(DAY);
  } catch (e) {
    console.warn(`picture: ${new URL(pageUrl).hostname}: ${e instanceof Error ? e.message : "failed"}`);
    return none(600);
  }
}

/** One picture by its own address, shrunk. */
export async function serveImage(src: string, width: number): Promise<Response> {
  try {
    const img = await read(src, "image/avif,image/webp,image/*", IMAGE_BYTES);
    if (!img || !/^image\/(?!svg)/i.test(img.res.headers.get("content-type") ?? "")) return none(DAY);
    const out = await sharp(img.body, { limitInputPixels: 60_000_000 })
      .rotate()
      .resize({ width, height: width, fit: "outside", withoutEnlargement: true })
      .webp({ quality: 74 })
      .toBuffer();
    return new Response(new Uint8Array(out), {
      headers: { "content-type": "image/webp", "cache-control": `private, max-age=${7 * DAY}, immutable` },
    });
  } catch (e) {
    console.warn(`picture: ${new URL(src).hostname}: ${e instanceof Error ? e.message : "failed"}`);
    return none(600);
  }
}
