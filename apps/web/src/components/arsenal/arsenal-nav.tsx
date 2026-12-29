import Link from "next/link";

/** The Arsenal's claret room, its title and its three pages (the approved
 *  daily pack mock, owner, Dec 29): today's pack, the binder, the quiz. */
export function ArsenalRoom({ current, title, children }: {
  current: "today" | "saved" | "quiz"; title: string; children: React.ReactNode;
}) {
  const links = [
    { key: "today", href: "/arsenal", label: "Pack" },
    { key: "saved", href: "/arsenal/saved", label: "Binder" },
    { key: "quiz", href: "/arsenal/quiz", label: "Quiz me" },
  ] as const;
  return (
    <div className="scene ars">
      <header className="ars-top">
        <h1 className="font-display">{title}</h1>
        <nav aria-label="The Arsenal" data-testid="arsenal-nav" className="ars-tabs">
          {links.map((l) => (
            <Link key={l.key} href={l.href} aria-current={l.key === current ? "page" : undefined}>{l.label}</Link>
          ))}
        </nav>
      </header>
      {children}
    </div>
  );
}
