"use client";

import { useState } from "react";

import { safeHex } from "@/lib/fitlab/design";

// Your colors as one bar: tap a color and it opens up, its name under the bar.

export function PaletteBar({ palette }: { palette: { name: string; hex: string }[] }) {
  const [on, setOn] = useState(0);
  return (
    <>
      <ul data-testid="style-palette" className="pal-bar">
        {palette.map((c, i) => (
          <li key={`${i}-${c.hex}`} data-on={i === on}>
            <button type="button" aria-label={c.name} aria-pressed={i === on} className="bg-swatch"
                    style={{ "--vm-swatch": safeHex(c.hex) ?? "transparent" } as React.CSSProperties} onClick={() => setOn(i)} />
          </li>
        ))}
      </ul>
      <p className="pal-name">{palette[on]?.name}</p>
    </>
  );
}
