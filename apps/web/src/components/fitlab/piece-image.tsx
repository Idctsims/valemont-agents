import type { PieceImage } from "@/lib/fitlab/rack";
import type { Fit } from "@/lib/fitlab/match";

// A piece's image (Fit Lab 6.2). A link piece's image fills its frame; a
// screenshot piece shows only its crop box (0-1000) of the screenshot, at the
// crop's own proportions, centred in the frame. Signed, private, short-lived
// links: next/image can't optimise them.

export function PieceImageView({ image, alt, className = "" }: { image: PieceImage | null; alt: string; className?: string }) {
  if (!image) {
    return (
      <div className={`imagery-sample flex items-center justify-center ${className}`}>
        <span className="glass rounded-inner px-2 py-1 text-xs text-text">No image</span>
      </div>
    );
  }
  if (!image.crop || !image.width || !image.height) {
    return (
      <div className={`overflow-hidden bg-surface-2 ${className}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={image.url} alt={alt} className="size-full object-contain" />
      </div>
    );
  }
  const [x0, y0, x1, y1] = image.crop;
  const w = x1 - x0;
  const h = y1 - y0;
  // The crop's frame keeps the crop's proportions; the screenshot is drawn so
  // only the crop shows inside it.
  const frame = { aspectRatio: `${w * image.width} / ${h * image.height}`, maxWidth: "100%", maxHeight: "100%" };
  const img = { width: `${(1000 / w) * 100}%`, left: `${(-x0 / w) * 100}%`, top: `${(-y0 / h) * 100}%` };
  return (
    <div className={`flex items-center justify-center overflow-hidden bg-surface-2 ${className}`}>
      <div className="relative h-full overflow-hidden" style={frame}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={image.url} alt={alt} className="absolute max-w-none" style={img} />
      </div>
    </div>
  );
}

// The size tag (the redesign: a strip of tape measure). In your size: the
// tape itself; not in your size: outlined in brick; unknown: dashed and quiet.
export function FitBadge({ fit, size, compact = false }: { fit: Fit; size?: string | null; compact?: boolean }) {
  const tone = fit === "in" ? "border-tape bg-tape text-on-tape" : fit === "out" ? "border-danger text-danger" : "border-dashed border-border text-text-muted";
  const text = fit === "in" ? (size ?? "In size") : fit === "out" ? (compact || !size ? "Not in size" : `Not in ${size}`) : "Size ?";
  return (
    <span data-testid="fit-badge" data-fit={fit} className={`inline-flex items-center rounded-tag border px-2 py-0.5 font-mono text-xs whitespace-nowrap ${tone}`}>
      {text}
    </span>
  );
}

export function money(price: number | null, currency: string | null): string | null {
  if (price === null) return null;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency ?? "USD", maximumFractionDigits: price % 1 ? 2 : 0 }).format(price);
  } catch {
    return `${price}`;
  }
}
