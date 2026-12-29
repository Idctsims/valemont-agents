import type { Place } from "@/lib/ventures/place";

/** The venture's drawing: windows on when it has a next move, dark when it has none. */
export function PlaceArt({ place, lit, wide = false, className = "" }: { place: Place; lit: boolean; wide?: boolean; className?: string }) {
  const name = wide && place === "sail" ? "sail-sea" : place;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/art/ventures/${name}${lit ? "" : "-dark"}.svg`} alt="" className={`place ${name === "sail-sea" ? "place-sea" : ""} ${lit ? "" : "place-dark"} ${className}`} />
  );
}
