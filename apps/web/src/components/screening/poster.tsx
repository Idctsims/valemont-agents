import Image from "next/image";
import Link from "next/link";

import { SERVICE_LOGOS, tmdbImage } from "@/lib/tmdb/services";

/** A TMDB poster filling its box, or a blank tile of the same shape. */
export function Poster({ path, name }: { path: string | null; name: string }) {
  const src = tmdbImage(path, "w342");
  if (!src) return <div aria-hidden className="aspect-poster w-full rounded-inner bg-surface-2" />;
  return <Image src={src} alt={`${name} poster`} width={342} height={513} unoptimized className="aspect-poster w-full rounded-inner object-cover" />;
}

/** A streaming service's own mark. */
export function ServiceLogo({ service, logo }: { service: string; logo?: string | null }) {
  const src = tmdbImage(SERVICE_LOGOS[service] ?? logo, "w92");
  return src ? <Image src={src} alt={service} width={92} height={92} unoptimized className="scr-logo" /> : null;
}

/** A poster that opens its title: its service in the corner, its name on it when TMDB has no picture. */
export function PosterLink({ kind, tmdbId, name, posterPath, service, tag }: {
  kind: "movie" | "tv"; tmdbId: number; name: string; posterPath: string | null; service?: string | null; tag?: string | null;
}) {
  const src = tmdbImage(posterPath, "w342");
  return (
    <Link href={`/screening/title/${kind}/${tmdbId}`} aria-label={name} className="scr-p">
      {src ? <Image src={src} alt="" width={342} height={513} unoptimized /> : <b>{name}</b>}
      {service && <ServiceLogo service={service} />}
      {tag && <span data-testid="poster-tag" className="scr-tag">{tag}</span>}
    </Link>
  );
}
