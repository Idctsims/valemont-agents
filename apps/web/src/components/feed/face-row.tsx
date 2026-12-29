import Link from "next/link";

import type { Face } from "@/lib/feed/faces";

/** Who the owner follows, each with today's count of stories. Tap one for
 * just theirs; tap it again for everything. */
export function FaceRow({ faces, on }: { faces: Face[]; on: number | null }) {
  if (faces.length === 0) return null;
  return (
    <nav aria-label="People and teams you follow" data-testid="faces" className="faces">
      {faces.map((f) => (
        <Link key={f.id} href={f.id === on ? "/sports" : `/sports?who=${f.id}`} data-testid={`face-${f.id}`} aria-current={f.id === on ? "page" : undefined}
          aria-label={`${f.name}, ${f.count} new today`}>
          <span className={`face hue-${f.hue} ${f.logo ? "face-logo" : ""}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {f.img ? <img src={f.img} alt="" /> : <b className="font-display">{f.short.slice(0, 1)}</b>}
          </span>
          {f.count > 0 && <em>{f.count}</em>}
          <span className="face-name">{f.short}</span>
        </Link>
      ))}
    </nav>
  );
}
