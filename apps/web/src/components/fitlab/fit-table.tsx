import type { Background, Placed } from "@/lib/fitlab/board";
import type { BoardPiece } from "@/lib/fitlab/fits";

// The table (Fit Lab 6.3; owner §0.14: B, the flat lay), drawn the same way
// on the board, in the gallery and on a fit's page. Positions are thousandths
// of the table; a piece's height follows its picture. No hooks: the board
// wraps it with the interaction, the gallery shows it as it is.

export const BG_CLASS: Record<Background, string> = {
  // The redesign: "Linen" is the mock's linen table (--vm-linen; the stored key stays surface-2).
  "surface-2": "bg-linen linen-weave",
  surface: "bg-surface",
  "surface-3": "bg-surface-3",
  bg: "bg-bg",
  wood: "bg-wood",
};

export const BG_LABEL: Record<Background, string> = {
  "surface-2": "Linen",
  surface: "Slate",
  "surface-3": "Clay",
  bg: "Night",
  wood: "Wood",
};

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

export function placedStyle(p: Placed): React.CSSProperties {
  return {
    left: `${p.x / 10}%`,
    top: `${p.y / 10}%`,
    width: `${p.w / 10}%`,
    zIndex: p.z,
    transform: `translate(-50%, -50%) rotate(${p.rot}deg)`,
  };
}

/** A saved fit's table, as it is. */
export function FitTable({ layout, pieces, background, className = "" }: {
  layout: Placed[]; pieces: BoardPiece[]; background: Background; className?: string;
}) {
  const byId = new Map(pieces.map((p) => [p.id, p]));
  return (
    <div data-testid="fit-table" className={`relative aspect-4/5 w-full overflow-hidden rounded-inner ${BG_CLASS[background]} ${className}`}>
      {layout.map((p, i) => (
        <div key={`${p.piece_id}-${i}`} className="drop-piece absolute" style={placedStyle(p)}>
          <PieceArt piece={byId.get(p.piece_id)} cutout={p.cutout} />
        </div>
      ))}
    </div>
  );
}
