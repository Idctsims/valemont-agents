// A Lookbook page's head (the redesign): the title in the display face at a
// working size, one line under it, and the page's actions on the right.

export function LookbookHeader({ title, summary, children }: { title: string; summary?: string; children?: React.ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="font-display text-3xl text-text text-balance">{title}</h1>
        {summary && <p className="mt-2 max-w-measure text-base text-text-muted text-pretty">{summary}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}
