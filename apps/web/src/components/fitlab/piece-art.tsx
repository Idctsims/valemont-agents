import type { BoardPiece } from "@/lib/fitlab/fits";

/** One piece's picture: its cutout when asked for and made, else its photo (a screenshot piece, just its crop). */
export function PieceArt({ piece, cutout }: { piece: BoardPiece | undefined; cutout: boolean }) {
  if (!piece) return <div className="aspect-square w-full rounded-inner border border-dashed border-border" />;
  const alt = piece.title ?? piece.category;
  if (cutout && piece.cutoutUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={piece.cutoutUrl} alt={alt} draggable={false} className="block h-auto w-full select-none" />;
  }
  const img = piece.image;
  if (!img) return <div className="imagery-sample aspect-square w-full rounded-inner" />;
  if (!img.crop || !img.width || !img.height) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={img.url} alt={alt} draggable={false} className="block h-auto w-full select-none rounded-inner" />;
  }
  const [x0, y0, x1, y1] = img.crop;
  const w = x1 - x0;
  const h = y1 - y0;
  return (
    <div className="relative w-full overflow-hidden rounded-inner" style={{ aspectRatio: `${w * img.width} / ${h * img.height}` }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={img.url} alt={alt} draggable={false} className="absolute max-w-none select-none"
           style={{ width: `${(1000 / w) * 100}%`, left: `${(-x0 / w) * 100}%`, top: `${(-y0 / h) * 100}%` }} />
    </div>
  );
}
