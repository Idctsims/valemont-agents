import { logoUrls } from "@/lib/betting/teams";

/** A team's logo on its own colour: ESPN's dark-ground variant where there is one. */
export function TeamLogo({ logo, name, className = "", dark = true }: { logo?: string; name: string; className?: string; dark?: boolean }) {
  const url = logoUrls(logo);
  const src = dark ? url.logoDark : url.logo;
  if (!src) return <span aria-hidden className={`flex items-center justify-center font-display ${className}`}>{name.slice(0, 1)}</span>;
  // ESPN's CDN, loaded direct like every other logo here.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" className={`object-contain ${className}`} />;
}

/** Two team colours as one split ground (.split in home.css). */
export function splitVars(a?: string, b?: string): React.CSSProperties {
  return { ...(a ? { "--a": `#${a}` } : {}), ...(b ? { "--b": `#${b}` } : {}) } as React.CSSProperties;
}
