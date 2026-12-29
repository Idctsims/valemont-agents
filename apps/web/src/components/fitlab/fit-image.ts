"use client";

import { cutoutUsable, floodRemove, trimBox } from "@/lib/fitlab/cutout";
import { shareFiles } from "@/lib/share";
import { containIn, type Background, type Placed } from "@/lib/fitlab/board";
import type { BoardPiece } from "@/lib/fitlab/fits";

// The browser's image work for Fits (6.3): the flood-fill cutout of one piece
// and the export of a whole table to a PNG. Both read pixels from signed
// private-bucket links, which needs the images loaded with CORS.

const EXPORT_W = 1200;
const EXPORT_H = 1500; // the table's 4:5
const CUT_EDGE = 900;

function load(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Couldn't load the image."));
    img.src = url;
  });
}

/** The part of the image a piece shows: its crop box, or all of it. */
function region(img: HTMLImageElement, piece: BoardPiece) {
  const c = piece.image?.crop;
  if (!c) return { sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight };
  const sx = (c[0] / 1000) * img.naturalWidth;
  const sy = (c[1] / 1000) * img.naturalHeight;
  return { sx, sy, sw: ((c[2] - c[0]) / 1000) * img.naturalWidth, sh: ((c[3] - c[1]) / 1000) * img.naturalHeight };
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't make the image."))), "image/png"));
}

/** A PNG with the piece's plain ground cleared, or null when the ground isn't plain enough. */
export async function makeCutout(piece: BoardPiece): Promise<Blob | null> {
  if (!piece.image) return null;
  const img = await load(piece.image.url);
  const r = region(img, piece);
  const scale = Math.min(1, CUT_EDGE / Math.max(r.sw, r.sh));
  const w = Math.max(1, Math.round(r.sw * scale));
  const h = Math.max(1, Math.round(r.sh * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h);
  if (!cutoutUsable(floodRemove(data.data, w, h))) return null;
  ctx.putImageData(data, 0, 0);
  return toBlob(canvas);
}

/** The gentler cut the pages show without asking (nothing stored): the ground cleared, the edge softened and
 *  the picture trimmed to the piece. Null when the ground isn't plain, or when too little of the piece is left
 *  (a white shirt on white). */
export async function cutPicture(piece: BoardPiece): Promise<Blob | null> {
  if (!piece.image) return null;
  const img = await load(piece.image.url);
  const r = region(img, piece);
  const scale = Math.min(1, 640 / Math.max(r.sw, r.sh));
  const w = Math.max(1, Math.round(r.sw * scale));
  const h = Math.max(1, Math.round(r.sh * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h);
  if (!cutoutUsable(floodRemove(data.data, w, h, 10))) return null;
  const box = trimBox(data.data, w, h);
  if (!box) return null;
  ctx.putImageData(data, 0, 0);
  const out = document.createElement("canvas");
  out.width = box.w;
  out.height = box.h;
  out.getContext("2d")?.drawImage(canvas, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  return toBlob(out);
}

/** The table drawn the way the page draws it, at W x H (4:5). */
async function drawTable(layout: Placed[], pieces: BoardPiece[], background: Background, W: number, H: number): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't draw the image.");
  // "Linen" (surface-2) draws the Lookbook's linen, as the page does (fit-table BG_CLASS).
  const token = background === "surface-2" ? "linen" : background;
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(`--vm-${token}`).trim() || "transparent";
  ctx.fillRect(0, 0, W, H);
  const byId = new Map(pieces.map((p) => [p.id, p]));
  for (const p of [...layout].sort((a, b) => a.z - b.z)) {
    const piece = byId.get(p.piece_id);
    if (!piece) continue;
    const useCut = p.cutout && !!piece.cutoutUrl;
    const url = useCut ? piece.cutoutUrl! : piece.image?.url;
    if (!url) continue;
    const img = await load(url);
    const r = useCut ? { sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight } : region(img, piece);
    const w = (p.w / 1000) * W;
    const h = w * (r.sh / r.sw);
    ctx.save();
    ctx.translate((p.x / 1000) * W, (p.y / 1000) * H);
    ctx.rotate((p.rot * Math.PI) / 180);
    ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, -w / 2, -h / 2, w, h);
    ctx.restore();
  }
  return canvas;
}

/** The whole table as a PNG, drawn the way the page draws it. */
export async function exportFit(layout: Placed[], pieces: BoardPiece[], background: Background): Promise<Blob> {
  return toBlob(await drawTable(layout, pieces, background, EXPORT_W, EXPORT_H));
}

/** db/107: the inspo and the table side by side (inspo left, each 4:5), as one PNG. */
export async function exportCompare(inspoUrl: string, layout: Placed[], pieces: BoardPiece[], background: Background): Promise<Blob> {
  const GAP = 48;
  const [img, tableCanvas] = await Promise.all([load(inspoUrl), drawTable(layout, pieces, background, EXPORT_W, EXPORT_H)]);
  const canvas = document.createElement("canvas");
  canvas.width = EXPORT_W * 2 + GAP;
  canvas.height = EXPORT_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't draw the image.");
  const css = getComputedStyle(document.documentElement);
  ctx.fillStyle = css.getPropertyValue("--vm-surface").trim() || "transparent";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const box = containIn(img.naturalWidth, img.naturalHeight, EXPORT_W, EXPORT_H);
  ctx.drawImage(img, box.x, box.y, box.w, box.h);
  ctx.drawImage(tableCanvas, EXPORT_W + GAP, 0);
  return toBlob(canvas);
}

/** 6.5: the table as a small JPEG for the colour check, base64 without the data-URL prefix. Never stored. */
export async function boardJpeg(layout: Placed[], pieces: BoardPiece[], background: Background, width = 800): Promise<string> {
  const canvas = await drawTable(layout, pieces, background, width, Math.round(width * (EXPORT_H / EXPORT_W)));
  return canvas.toDataURL("image/jpeg", 0.8).replace(/^data:image\/jpeg;base64,/, "");
}

/** Hand the image to the phone's share sheet, else download it (src/lib/share.ts). */
export async function shareOrDownload(blob: Blob, name: string): Promise<void> {
  await shareFiles(blob, name || "fit");
}
