import { CITY, SUN, arms, city, cityWindows, windows } from "@/lib/brand/mark";

/** The V of two towers. Its sun and windows are what the opening screen and the loader move. */
export function Mark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 1024 1024" aria-hidden className={`mark ${className}`}>
      <circle cx={SUN.x} cy={SUN.y} r={SUN.r} className="mark-sun" />
      {arms.map((d) => <path key={d} d={d} className="mark-tower" />)}
      {windows.map((b, i) => b.lit && <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} rx="4" className={`mark-window mark-w${i % 5}`} />)}
    </svg>
  );
}

export function CityLine({ className = "" }: { className?: string }) {
  return (
    <svg viewBox={`0 0 ${CITY.w} ${CITY.h}`} preserveAspectRatio="xMidYMax slice" aria-hidden className={`mark-city ${className}`}>
      {city.map((t) => <rect key={t.x} x={t.x} y={t.y} width={t.w + 0.5} height={t.h} className="mark-tower" />)}
      {cityWindows.map((b, i) => b.lit && <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} className={`mark-window mark-w${i % 5}`} />)}
    </svg>
  );
}
