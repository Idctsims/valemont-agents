import Link from "next/link";

import type { ExtractionSummary, SendRow } from "@/lib/fitlab/data";

import { UploadScreenshots } from "./upload-screenshots";

// Inspo as a corkboard (the approved mock, owner, Dec 29): every look pinned
// up, newest first. A photo still being read, stuck or failed is pinned too,
// with what's happening to it.

const TILT = [-2, 1.6, 1.2, -1.8, 2.2, -1];

export function InspoBoard({ pending, looks, refs, hint }: {
  pending: SendRow[]; looks: ExtractionSummary[]; refs: Set<number>; hint: string | null;
}) {
  const none = pending.length === 0 && looks.length === 0;
  const tilt = (i: number) => ({ "--r": `${TILT[i % 6]}deg` }) as React.CSSProperties;
  return (
    <div className="corkboard">
      <UploadScreenshots board hint={hint} />
      {none ? (
        <p className="cork-note">Nothing pinned up yet. Add a photo of a look you like and every piece in it gets found.</p>
      ) : (
        <ul data-testid="inspo-list" className="cork-pins">
          {pending.map((s, i) => (
            <li key={`p${s.id}`} data-testid="inspo-pending" className="polaroid" style={tilt(i)}>
              <span className="polaroid-wait">
                {s.status === "queued" ? "Looking it over" : s.status === "stuck" ? "Stuck" : "Didn't work"}
              </span>
              <b>{s.status === "queued" ? "About a minute" : s.reason ?? "Try adding it again"}</b>
            </li>
          ))}
          {looks.map((e, j) => {
            const i = j + pending.length;
            return (
              <li key={e.id}>
                <Link href={`/lookbook/inspo/${e.id}`} data-testid="inspo-row" className="polaroid" style={tilt(i)}>
                  {e.imageUrl ? (
                    // A signed, private, 10-minute link from our own bucket: next/image can't optimize it.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={e.imageUrl} alt={e.categories.slice(0, 3).join(", ")} loading="lazy" />
                  ) : <span className="polaroid-wait">{e.categories.slice(0, 3).join(", ") || "No photo kept"}</span>}
                  <b>
                    {e.item_count === 1 ? "1 piece found" : `${e.item_count} pieces found`}
                    {refs.has(e.id) && <em data-testid="inspo-ref" role="img" aria-label="My style">★</em>}
                  </b>
                </Link>
                {i % 6 === 1 && <i aria-hidden className="swatch swatch-denim" />}
                {i % 6 === 4 && <i aria-hidden className="swatch swatch-plaid" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
