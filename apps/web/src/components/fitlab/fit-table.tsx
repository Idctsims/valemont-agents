import type { Background, Placed } from "@/lib/fitlab/board";
import type { BoardPiece } from "@/lib/fitlab/fits";

import { PieceArt } from "./piece-art";
import { PieceCut } from "./piece-cut";

// The bed (the approved Fits mock, owner, Dec 29): a fit laid out on the
// quilt, drawn the same way on the board, in the gallery and on a fit's page.
// Positions are thousandths of the quilt (4:5); a piece's height follows its
// picture. The board wraps it with the interaction.

/** The quilts. The stored keys are the old table grounds', so an old fit keeps its place in the list. */
export const QUILT_LABEL: Record<Background, string> = {
  "surface-2": "Blue", surface: "Cream", "surface-3": "Green", bg: "Black", wood: "Rust",
};

/** The bed's frame and pillows, around whatever lies on the quilt. */
export function Bed({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`bed ${className}`}>
      <div className="bed-pillows" aria-hidden />
      <div className="bed-sheet" aria-hidden />
      {children}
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

/** A piece where it lies: cut out, or as the photo it came from. */
export function Laid({ piece, cutout }: { piece: BoardPiece | undefined; cutout: boolean }) {
  return piece && cutout ? <PieceCut piece={piece} /> : <PieceArt piece={piece} cutout={false} />;
}

/** A saved fit on its quilt, as it is. */
export function FitTable({ layout, pieces, background }: { layout: Placed[]; pieces: BoardPiece[]; background: Background }) {
  const byId = new Map(pieces.map((p) => [p.id, p]));
  return (
    <div data-testid="fit-table" className={`quilt quilt-${background}`}>
      {layout.map((p, i) => (
        <div key={`${p.piece_id}-${i}`} className="laid" style={placedStyle(p)}>
          <Laid piece={byId.get(p.piece_id)} cutout={p.cutout} />
        </div>
      ))}
    </div>
  );
}
