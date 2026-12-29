import { pct } from "@/lib/betting/board";
import type { Team } from "@/lib/betting/teams";

/** ESPN's logo, the theme's variant; nothing when the game has no ESPN link. */
export function TeamLogo({ team, size }: { team: Team; size: "fill" | "sm" | "row" | "md" | "lg" }) {
  if (!team.logo) return null;
  const box = size === "fill" ? "size-full" : size === "lg" ? "size-15 sm:size-19" : size === "md" ? "size-14" : size === "row" ? "size-8" : "size-5.5";
  return (
    <span aria-hidden className={`inline-block shrink-0 ${box}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- ESPN's CDN, sized here; no optimizer round trip */}
      <img src={team.logo} alt="" loading="lazy" className="logo-day size-full object-contain" />
      {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
      <img src={team.logoDark ?? team.logo} alt="" loading="lazy" className="logo-night size-full object-contain" />
    </span>
  );
}

/** The consensus bar: each side's p over a bar in the teams' colours (the mock's), and whose number it is. */
export function ConsensusBar({ teams, p, source }: { teams: Team[]; p: (number | null)[]; source: string }) {
  const shown = p.slice(0, 2);
  return (
    <div data-testid="game-consensus" role="img" className="tabular-nums"
         aria-label={`Consensus: ${teams.slice(0, 2).map((t, i) => `${t.city} ${pct(shown[i])}`).join(", ")}`}>
      <p className="mb-1.5 flex items-baseline justify-between text-sm text-text-muted">
        <span data-testid="bar-away" className="text-base font-semibold text-text">{pct(shown[0])}</span>
        <span>{source}</span>
        <span data-testid="bar-home" className="text-base font-semibold text-text">{pct(shown[1])}</span>
      </p>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-pill">
        {shown.map((v, i) => (
          <i key={i} data-testid="bar-team" className="block h-full grow-share bg-team"
             // No ESPN colour: the away side takes the accent, the home side the neutral step.
             style={{ "--vm-share": v ?? 0,
                      ...(teams[i]?.color ? { "--vm-team": teams[i].color } : i === 0 ? { "--vm-team": "var(--vm-accent)" } : {}),
                    } as React.CSSProperties} />
        ))}
      </div>
    </div>
  );
}
