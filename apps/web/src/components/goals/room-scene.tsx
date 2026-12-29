import type { Kind } from "@/lib/goals/city";

/** The drawing inside a daily's room, quiet until its light is on (goals.css). */
export function RoomScene({ kind }: { kind: Kind }) {
  return (
    <svg className="room-scene" viewBox="0 0 170 78" fill="currentColor" aria-hidden>
      {SCENES[kind] ?? SCENES.other}
    </svg>
  );
}

const LINE = { fill: "none", stroke: "currentColor", strokeWidth: 6, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const SCENES: Partial<Record<Kind, React.ReactNode>> = {
  journal: (
    <>
      <path d="M20 50h90v5H20zM27 55h5v23h-5zM98 55h5v23h-5z" />
      <path d="M118 44h22v5h-22zM136 26h5v52h-5zM118 49h4v29h-4z" />
      <path className="accent" d="M44 49q11-7 22 0q11-7 22 0v-8q-11-7-22 0q-11-7-22 0z" />
      <path d="M28 50V30l12-9 3 3-11 9v17zM36 18l12 10-14 2z" />
    </>
  ),
  move: (
    <>
      <path d="M36 66h92v7H36z" />
      <path className="belt" d="M38 64h88" stroke="currentColor" strokeWidth="3" />
      <path d="M118 66l7-42h5l-7 42zM112 22h22v5h-22z" />
      <g className="who">
        <g className="run accent">
          <circle cx="80" cy="15" r="7" />
          <path d="M80 24L74 42L88 50L82 63M74 42L64 52L52 50M79 28L92 36L100 30M79 28L66 33L62 41" {...LINE} />
        </g>
      </g>
    </>
  ),
  water: (
    <>
      <path d="M14 72h142v6H14zM30 40h6v32h-6zM30 36h30v6H30zM54 40h6v9h-6z" />
      <path d="M84 32h34l-4 40H88z" fill="none" stroke="currentColor" strokeWidth="3" />
      <path className="fill" d="M87 38h28l-3 33H90z" />
    </>
  ),
  read: (
    <>
      <path className="accent" d="M50 34q0-10 10-10h34q10 0 10 10v18H50zM42 46q0-6 6-6t6 6v10h46V46q0-6 6-6t6 6v24H42z" />
      <path d="M46 70h5v8h-5zM103 70h5v8h-5zM132 26h4v50h-4zM124 74h20v4h-20zM122 26l6-14h12l6 14z" />
      <path d="M66 44l11 4 11-4v11l-11 4-11-4z" />
    </>
  ),
  stretch: (
    <>
      <path className="accent" d="M30 72h98v5H30z" />
      <path d="M138 56h18l-3 22h-12zM147 56q-14-6-12-24 10 4 12 16 2-14 11-18 2 20-11 26z" />
      <g className="who">
        <circle cx="80" cy="20" r="7" />
        <path d="M80 30V54M80 54L58 69H72M80 54L102 69H88M80 34L62 20L70 8M80 34L98 20L90 8" {...LINE} />
      </g>
    </>
  ),
  other: (
    <>
      <path d="M44 50h70v5H44zM52 55h5v23h-5zM101 55h5v23h-5z" />
      <path d="M66 50V36h26v14z" className="accent" />
      <path d="M130 26h4v50h-4zM122 74h20v4h-20zM120 26l6-14h12l6 14z" />
    </>
  ),
};
