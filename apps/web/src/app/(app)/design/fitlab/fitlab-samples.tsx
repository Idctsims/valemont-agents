import { button, chip } from "@/components/ui/button";

// /design/fitlab only: low-fidelity mockups for Fit Lab and the Inspo
// Extractor (docs/fitlab_plan.md §7). Static test data, no handlers, no
// fetch. Garments are drawn as token-coloured silhouettes standing in for
// the cached cutouts; nothing here loads a retailer image.

type Fit = "in" | "out" | "unknown" | "one";
type Shape = "cap" | "coat" | "hoodie" | "trouser" | "sneaker" | "chain" | "lamp" | "couch" | "chair";
type Slot = "Head" | "Outer" | "Top" | "Bottom" | "Shoes" | "Extra";

type Piece = {
  id: string;
  title: string;
  retailer: string;
  price: string;
  size: string;
  fit: Fit;
  shape: Shape;
  ink: string; // a token text colour: the silhouette fills with currentColor
  slot: Slot;
};

const PIECES: Piece[] = [
  { id: "p1", title: "Wool fitted cap, black", retailer: "Ralph Lauren", price: "$58", size: "7⅜", fit: "in", shape: "cap", ink: "text-text", slot: "Head" },
  { id: "p2", title: "Heavyweight chore coat, olive", retailer: "DXL", price: "$128", size: "4XLT", fit: "in", shape: "coat", ink: "text-wood", slot: "Outer" },
  { id: "p3", title: "Boxy 450 gsm hoodie, bone", retailer: "SKIMS", price: "$98", size: "4X", fit: "in", shape: "hoodie", ink: "text-text-muted", slot: "Top" },
  { id: "p4", title: "Wide pleated trouser, charcoal", retailer: "SSENSE", price: "$310", size: "?", fit: "unknown", shape: "trouser", ink: "text-text", slot: "Bottom" },
  { id: "p5", title: "Leather court low, white", retailer: "Grailed", price: "$160", size: "13", fit: "in", shape: "sneaker", ink: "text-text-muted", slot: "Shoes" },
  { id: "p6", title: "Silver curb chain, 8 mm", retailer: "Depop", price: "$65", size: "One size", fit: "one", shape: "chain", ink: "text-accent", slot: "Extra" },
  { id: "p7", title: "Cropped work jacket, tan", retailer: "Farfetch", price: "$540", size: "to XXL", fit: "out", shape: "coat", ink: "text-accent-strong", slot: "Outer" },
];

const ON_BOARD = PIECES.filter((p) => p.id !== "p7");
// "In my size" is on in every Rack mockup: a confirmed miss is hidden.
const IN_SIZE_VIEW = PIECES.filter((p) => p.fit !== "out");

const PATHS: Record<Shape, string> = {
  cap: "M12 38c0-13 9-22 20-22s20 9 20 22z M6 38h46c4 0 4 7-1 7H18c-7 0-12-3-12-7z",
  coat: "M22 6c3 4 17 4 20 0l14 7 6 34-9 2-4-24v35H15V25l-4 24-9-2 6-34z M31 10h2v48h-2z",
  hoodie: "M22 10c2-6 18-6 20 0l12 6 8 18-9 4-4-8v26H15V30l-4 8-9-4 8-18z M24 10c2 8 14 8 16 0",
  trouser: "M17 4h30l5 56H40l-8-38-8 38H12z",
  sneaker: "M4 42c0-9 5-14 11-14 5 0 9 5 15 7l19 4c7 1 11 5 11 9v4H4z M4 48h56v4H4z",
  chain: "M14 12c0 26 36 26 36 0h-4c0 20-28 20-28 0z",
  lamp: "M20 6h24l9 22H11z M31 28h2v26h-2z M20 54h24v5H20z",
  couch: "M4 26h56v18H4z M9 16h46v12H9z M6 44h5v7H6z M53 44h5v7h-5z",
  chair: "M18 8h28v22H18z M14 30h36v8H14z M16 38h4v20h-4z M44 38h4v20h-4z",
};

export function Garment({ shape, ink, className = "" }: { shape: Shape; ink: string; className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden className={`${ink} ${className}`}>
      <path d={PATHS[shape]} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}

const FIT_LABEL: Record<Fit, string> = {
  in: "In your size",
  out: "Not in your size",
  unknown: "Size unknown",
  one: "One size",
};

export function SizeBadge({ fit, compact = false }: { fit: Fit; compact?: boolean }) {
  const tone =
    fit === "in"
      ? "bg-hit-fill text-hit border-transparent"
      : fit === "out"
        ? "bg-dead-fill text-dead border-transparent"
        : "border-border text-text-muted";
  const text = compact ? { in: "In size", out: "Not in size", unknown: "Size ?", one: "One size" }[fit] : FIT_LABEL[fit];
  return <span className={`inline-flex items-center rounded-pill border px-2.5 py-0.5 text-xs whitespace-nowrap ${tone}`}>{text}</span>;
}

/* ---------------------------------------------------------------- frames */

export function PhoneFrame({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="text-sm text-text-muted">{label}</figcaption>
      <div className="@container w-97.5 max-w-full overflow-hidden rounded-card border border-border bg-bg">{children}</div>
    </figure>
  );
}

export function DesktopFrame({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <figure className="flex min-w-0 flex-col gap-2">
      <figcaption className="text-sm text-text-muted">{label}</figcaption>
      <div className="@container min-w-0 overflow-hidden rounded-card border border-border bg-bg">{children}</div>
    </figure>
  );
}

function TopBar({ tab, title = "Fit Lab", action = "Add a link" }: { tab?: "Rack" | "Board" | "Fits"; title?: string; action?: string }) {
  return (
    <div className="flex flex-col gap-3 border-b border-border px-4 pt-4 pb-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-display text-3xl text-text">{title}</h3>
        <span className={button.secondary}>{action}</span>
      </div>
      {tab && (
        <div className="flex gap-2">
          {(["Rack", "Board", "Fits"] as const).map((t) => (
            <span key={t} className={chip(t === tab)}>
              {t}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ the Rack */

function RackTile({ p }: { p: Piece }) {
  return (
    <li className="flex min-w-0 flex-col gap-1.5">
      <div className="flex aspect-square items-center justify-center rounded-inner bg-surface-2 p-3">
        <Garment shape={p.shape} ink={p.ink} className="size-full" />
      </div>
      <p className="truncate text-xs text-text">{p.title}</p>
      <div className="flex items-center justify-between gap-1">
        <span className="font-mono text-xs tabular-nums text-text">{p.price}</span>
        <SizeBadge fit={p.fit} compact />
      </div>
    </li>
  );
}

export function RackPhone() {
  return (
    <>
      <TopBar tab="Rack" />
      <div className="flex flex-col gap-4 p-4">
        <div className="scroll-row -mx-4 flex gap-2 overflow-x-auto px-4">
          {["All", "Tops", "Outer", "Bottoms", "Shoes", "Extras"].map((c, i) => (
            <span key={c} className={chip(i === 0)}>
              {c}
            </span>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
          <span className={chip(true)}>In my size</span>
          <span className={chip(false)}>Want</span>
          <span className={chip(false)}>Owned</span>
        </div>
        <ul className="grid grid-cols-3 gap-x-3 gap-y-4">
          {IN_SIZE_VIEW.map((p) => (
            <RackTile key={p.id} p={p} />
          ))}
        </ul>
        <p className="text-sm text-text-muted">
          Showing 6 of 7. The Farfetch jacket only comes to XXL, so it&apos;s hidden by In my size.
        </p>
      </div>
    </>
  );
}

/* -------------------------------------------- Option A: the column board */

// Each slot's width in the column, so the stack reads as a tall frame:
// shoulders widest, the head and the feet narrow.
const COLUMN_WIDTH: Record<Slot, string> = {
  Head: "w-16",
  Outer: "w-44",
  Top: "w-36",
  Bottom: "w-32",
  Shoes: "w-24",
  Extra: "w-12",
};

function Column({ large = false }: { large?: boolean }) {
  const order: Slot[] = ["Head", "Outer", "Top", "Bottom", "Shoes"];
  return (
    <div className={`relative flex flex-col items-center rounded-inner bg-surface-2 ${large ? "py-8" : "py-6"}`}>
      {order.map((slot) => {
        const p = ON_BOARD.find((x) => x.slot === slot);
        return (
          <div key={slot} className="relative flex w-full items-center justify-center">
            <span className="label-mono absolute left-3 text-text-muted">{slot}</span>
            {p ? (
              <Garment shape={p.shape} ink={p.ink} className={`${COLUMN_WIDTH[slot]} ${large ? "scale-110" : ""} -my-1`} />
            ) : (
              <span className="my-2 rounded-inner border border-dashed border-border px-6 py-4 text-sm text-text-muted">Add a top</span>
            )}
          </div>
        );
      })}
      <div className="absolute right-4 bottom-20 flex flex-col items-center gap-1">
        <Garment shape="chain" ink="text-accent" className="w-12" />
        <span className="label-mono text-text-muted">Extra</span>
      </div>
    </div>
  );
}

function BoardSummary() {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-mono text-sm tabular-nums text-text">$819 for 6 pieces</span>
        <span className="text-sm text-text-muted">5 in your size, 1 unknown</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <span className={button.primary}>Save fit</span>
        <span className={button.secondary}>Ask the designer</span>
      </div>
    </div>
  );
}

export function ColumnBoardPhone() {
  return (
    <>
      <TopBar tab="Board" />
      <div className="flex flex-col gap-4 p-4">
        <div className="flex items-baseline justify-between">
          <p className="font-display text-2xl text-text">Sunday, cold</p>
          <span className="text-sm text-text-muted">Draft</span>
        </div>
        <Column />
        <BoardSummary />
      </div>
      <div className="border-t border-border bg-surface px-4 pt-2 pb-4">
        <div className="mx-auto mb-3 h-1 w-10 rounded-pill bg-border" />
        <div className="flex items-baseline justify-between">
          <span className="text-sm text-text">Rack</span>
          <span className="text-sm text-text-muted">Drag a piece up onto a slot</span>
        </div>
        <ul className="scroll-row mt-3 flex gap-3 overflow-x-auto">
          {PIECES.map((p) => (
            <li key={p.id} className="flex size-16 shrink-0 items-center justify-center rounded-inner bg-surface-2 p-2">
              <Garment shape={p.shape} ink={p.ink} className="size-full" />
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

function PieceList() {
  return (
    <ul className="divide-y divide-border">
      {ON_BOARD.map((p) => (
        <li key={p.id} className="flex items-center gap-3 py-3">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-inner bg-surface-2 p-1.5">
            <Garment shape={p.shape} ink={p.ink} className="size-full" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm text-text">{p.title}</p>
            <p className="text-xs text-text-muted">
              {p.retailer}, size {p.size}
            </p>
          </div>
          <span className="font-mono text-sm tabular-nums text-text">{p.price}</span>
        </li>
      ))}
    </ul>
  );
}

function Designer() {
  return (
    <div className="flex flex-col gap-4">
      <p className="label-mono text-text-muted">Wags, in Fit Lab</p>
      <p className="text-sm text-text-muted">Critique this fit.</p>
      <p className="text-base text-text">
        The coat and the hoodie carry the shoulders, and the line holds down to the shoe. The trouser is the weak link: SSENSE
        doesn&apos;t list a tall inseam, so the break could land short. Swap it for the DXL relaxed twill in 44×34,
        which is in your size and in the same charcoal.
      </p>
      <div className="rounded-inner border border-border bg-surface p-4">
        <p className="text-sm text-text">Proposing: replace Bottom with the DXL relaxed twill, 44×34, $78.</p>
        <div className="mt-3 flex gap-2">
          <span className={button.primary}>Confirm</span>
          <span className={button.ghost}>Dismiss</span>
        </div>
      </div>
    </div>
  );
}

const FITS = [
  { name: "Sunday, cold", tags: "Weekend, winter", version: 3, total: "$819" },
  { name: "Game day box", tags: "Game day, fall", version: 1, total: "$412" },
  { name: "Dinner, all black", tags: "Dinner, any", version: 2, total: "$655" },
  { name: "Airport", tags: "Travel, any", version: 1, total: "$344" },
];

function FitsGallery() {
  return (
    <ul className="grid grid-cols-2 gap-4 @2xl:grid-cols-4">
      {FITS.map((f, i) => (
        <li key={f.name} className="flex flex-col gap-2">
          <div className="flex flex-col items-center gap-0 rounded-inner bg-surface-2 py-4">
            {(["cap", "coat", "trouser", "sneaker"] as const).map((s, j) => (
              <Garment
                key={s}
                shape={s}
                ink={(i + j) % 3 === 0 ? "text-text" : (i + j) % 3 === 1 ? "text-wood" : "text-text-muted"}
                className={s === "coat" ? "-my-0.5 w-16" : s === "trouser" ? "-my-0.5 w-12" : "w-8"}
              />
            ))}
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <p className="truncate text-sm text-text">{f.name}</p>
            <span className="font-mono text-xs tabular-nums text-text-muted">v{f.version}</span>
          </div>
          <p className="text-xs text-text-muted">
            {f.tags}, {f.total}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function ColumnDesktop() {
  return (
    <>
      <TopBar />
      <div className="grid gap-6 p-6 lg:grid-cols-3">
        <section className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <span className={chip(true)}>In my size</span>
            <span className={chip(false)}>Want</span>
            <span className={chip(false)}>Owned</span>
          </div>
          <ul className="grid grid-cols-3 gap-x-3 gap-y-4">
            {IN_SIZE_VIEW.map((p) => (
              <RackTile key={p.id} p={p} />
            ))}
          </ul>
        </section>
        <section className="flex min-w-0 flex-col gap-4">
          <p className="font-display text-2xl text-text">Sunday, cold</p>
          <Column large />
          <BoardSummary />
        </section>
        <section className="min-w-0 border-border lg:border-l lg:pl-6">
          <Designer />
        </section>
      </div>
      <div className="border-t border-border p-6">
        <p className="mb-4 font-display text-2xl text-text">Fits</p>
        <FitsGallery />
      </div>
    </>
  );
}

export function FitsPhone() {
  return (
    <>
      <TopBar tab="Fits" />
      <div className="p-4">
        <FitsGallery />
      </div>
    </>
  );
}

/* ------------------------------------------- Option B: the flat-lay table */

// Free layout: each piece where it was dropped, a slight turn, like
// clothes laid out on a table. No slots on screen; the slot is a tag.
const LAY: Record<string, string> = {
  p1: "top-4 left-6 w-20 -rotate-6",
  p2: "top-6 left-1/3 w-40 rotate-2",
  p3: "top-36 left-4 w-32 -rotate-3",
  p4: "top-44 right-4 w-32 rotate-3",
  p5: "bottom-4 left-1/3 w-28 -rotate-2",
  p6: "right-8 bottom-24 w-16 rotate-12",
};

function Table({ tall = false }: { tall?: boolean }) {
  return (
    <div className={`relative overflow-hidden rounded-inner bg-surface-2 ${tall ? "h-150" : "h-120"}`}>
      {ON_BOARD.map((p) => (
        <Garment key={p.id} shape={p.shape} ink={p.ink} className={`absolute ${LAY[p.id]}`} />
      ))}
    </div>
  );
}

export function TableBoardPhone() {
  return (
    <>
      <TopBar tab="Board" />
      <div className="flex flex-col gap-4 p-4">
        <ul className="scroll-row -mx-4 flex gap-3 overflow-x-auto px-4">
          {PIECES.map((p) => (
            <li key={p.id} className="flex size-14 shrink-0 items-center justify-center rounded-inner bg-surface-2 p-2">
              <Garment shape={p.shape} ink={p.ink} className="size-full" />
            </li>
          ))}
        </ul>
        <p className="font-display text-2xl text-text">Sunday, cold</p>
        <Table />
        <BoardSummary />
        <PieceList />
      </div>
    </>
  );
}

export function TableDesktop() {
  return (
    <>
      <TopBar />
      <div className="grid gap-6 p-6 lg:grid-cols-5">
        <section className="flex min-w-0 flex-col gap-4 lg:col-span-3">
          <div className="flex items-baseline justify-between">
            <p className="font-display text-2xl text-text">Sunday, cold</p>
            <span className="text-sm text-text-muted">Drag pieces onto the table</span>
          </div>
          <Table tall />
          <BoardSummary />
        </section>
        <section className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          <PieceList />
          <Designer />
        </section>
      </div>
    </>
  );
}

/* --------------------------------------------------- the Inspo Extractor */

type Box = { id: string; label: string; place: string; chip: string };

const OUTFIT_BOXES: Box[] = [
  { id: "b1", label: "Chore coat", place: "top-1/5 left-1/5 h-1/3 w-3/5", chip: "top-1/5 left-1/5" },
  { id: "b2", label: "Cap", place: "top-6 left-2/5 h-1/10 w-1/5", chip: "top-6 left-3/5" },
  { id: "b3", label: "Trouser", place: "top-11/20 left-3/10 h-1/4 w-2/5", chip: "top-11/20 left-3/10" },
  { id: "b4", label: "Sneakers", place: "bottom-2 left-3/10 h-1/10 w-2/5", chip: "bottom-14 right-6" },
];

function Screenshot({ boxes, selected, room = false }: { boxes: Box[]; selected: string; room?: boolean }) {
  return (
    <div className={`imagery-sample relative overflow-hidden rounded-inner ${room ? "aspect-video" : "aspect-poster"}`}>
      {room ? (
        <>
          <Garment shape="couch" ink="text-wood" className="absolute bottom-6 left-1/5 w-1/2" />
          <Garment shape="lamp" ink="text-accent" className="absolute top-6 right-1/6 w-1/6" />
          <Garment shape="chair" ink="text-text-muted" className="absolute right-6 bottom-6 w-1/6" />
        </>
      ) : (
        <div className="absolute inset-x-0 top-6 flex flex-col items-center">
          <Garment shape="cap" ink="text-text" className="w-1/5" />
          <Garment shape="coat" ink="text-wood" className="-my-2 w-3/5" />
          <Garment shape="trouser" ink="text-text" className="-my-2 w-2/5" />
          <Garment shape="sneaker" ink="text-text-muted" className="w-2/5" />
        </div>
      )}
      {boxes.map((b) => (
        <div
          key={b.id}
          className={`absolute rounded-inner border-2 ${b.place} ${b.id === selected ? "border-accent" : "border-text/40 border-dashed"}`}
        />
      ))}
      {boxes.map((b) => (
        <span
          key={`${b.id}-chip`}
          className={`absolute rounded-pill px-3 py-1 text-xs ${b.chip} ${
            b.id === selected ? "bg-accent text-on-accent" : "glass text-text"
          }`}
        >
          {b.label}
        </span>
      ))}
    </div>
  );
}

type Result = { title: string; source: string; price: string | null; fit: Fit | null };

const EXACT: Result[] = [
  { title: "Canvas chore coat, moss", source: "carhartt-wip.com", price: "$148", fit: null },
  { title: "Same coat, a resale listing", source: "Grailed", price: "$95", fit: "unknown" },
  { title: "A photo of the coat on a blog", source: "a blog", price: null, fit: null },
];

const SIMILAR: Result[] = [
  { title: "Heavyweight chore coat, olive", source: "DXL", price: "$128", fit: "in" },
  { title: "Duck canvas work jacket, tall", source: "Duluth", price: "$139", fit: "in" },
  { title: "Twill overshirt jacket, khaki", source: "ASOS", price: "$72", fit: "unknown" },
];

function ResultRow({ r }: { r: Result }) {
  return (
    <li className="flex items-center gap-3 py-3">
      <div className="flex size-12 shrink-0 items-center justify-center rounded-inner bg-surface-2 p-1.5">
        <Garment shape="coat" ink="text-wood" className="size-full" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-text">{r.title}</p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="text-xs text-text-muted">{r.source}</span>
          {r.fit && <SizeBadge fit={r.fit} compact />}
        </div>
      </div>
      <span className="font-mono text-sm tabular-nums text-text">{r.price ?? "No price"}</span>
    </li>
  );
}

function Lanes() {
  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="font-display text-2xl text-text">Chore coat</p>
        <p className="text-sm text-text-muted">Olive cotton canvas, boxy, four patch pockets, corduroy collar. Brand guess: low confidence.</p>
      </div>
      <section>
        <div className="flex items-baseline justify-between border-b border-border pb-2">
          <h4 className="text-sm text-text">Exact match</h4>
          <span className="text-xs text-text-muted">3 found</span>
        </div>
        <ul className="divide-y divide-border">
          {EXACT.map((r) => (
            <ResultRow key={r.title} r={r} />
          ))}
        </ul>
      </section>
      <section>
        <div className="flex items-baseline justify-between border-b border-border pb-2">
          <h4 className="text-sm text-text">Similar, in your size first</h4>
          <span className="text-xs text-text-muted">2 not in your size hidden</span>
        </div>
        <ul className="divide-y divide-border">
          {SIMILAR.map((r) => (
            <ResultRow key={r.title} r={r} />
          ))}
        </ul>
      </section>
      <div className="flex flex-wrap gap-2">
        <span className={button.primary}>Save to Rack</span>
        <span className={button.secondary}>Add to a fit</span>
      </div>
      <p className="text-xs text-text-muted">2 searches used. 212 of 250 left this month.</p>
    </div>
  );
}

export function ExtractorPhone() {
  return (
    <>
      <TopBar title="Inspo" action="Add a screenshot" />
      <div className="flex flex-col gap-4 p-4">
        <Screenshot boxes={OUTFIT_BOXES} selected="b1" />
        <p className="text-sm text-text-muted">4 items found. Tap one to search for it, or drag its box to fix it.</p>
        <Lanes />
      </div>
    </>
  );
}

const ROOM_BOXES: Box[] = [
  { id: "r1", label: "Lamp", place: "top-4 right-1/8 h-1/2 w-1/5", chip: "top-6 right-1/3" },
  { id: "r2", label: "Sofa", place: "top-1/5 left-1/5 h-1/2 w-1/2", chip: "top-1/5 left-1/5" },
  { id: "r3", label: "Side chair", place: "right-5 bottom-5 h-1/4 w-1/5", chip: "right-6 bottom-1/3" },
];

const LAMP: Result[] = [
  { title: "Pleated linen floor lamp", source: "a home store", price: "$189", fit: null },
  { title: "Tall drum-shade floor lamp", source: "a marketplace", price: "$96", fit: null },
];

export function ExtractorDesktop() {
  return (
    <>
      <TopBar title="Inspo" action="Add a screenshot" />
      <div className="grid gap-6 p-6 lg:grid-cols-2">
        <section className="flex min-w-0 flex-col gap-4">
          <Screenshot boxes={OUTFIT_BOXES} selected="b1" />
        </section>
        <section className="min-w-0">
          <Lanes />
        </section>
      </div>
      <div className="grid gap-6 border-t border-border p-6 lg:grid-cols-2">
        <section className="min-w-0">
          <Screenshot boxes={ROOM_BOXES} selected="r1" room />
        </section>
        <section className="flex min-w-0 flex-col gap-3">
          <p className="font-display text-2xl text-text">Lamp</p>
          <p className="text-sm text-text-muted">Floor lamp, brass stem, pleated linen shade. Not clothing, so no size check.</p>
          <ul className="divide-y divide-border">
            {LAMP.map((r) => (
              <li key={r.title} className="flex items-center gap-3 py-3">
                <div className="flex size-12 shrink-0 items-center justify-center rounded-inner bg-surface-2 p-1.5">
                  <Garment shape="lamp" ink="text-accent" className="size-full" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-text">{r.title}</p>
                  <span className="text-xs text-text-muted">{r.source}</span>
                </div>
                <span className="font-mono text-sm tabular-nums text-text">{r.price}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <span className={button.primary}>Save to Spaces</span>
            <span className={button.secondary}>Save to Gear</span>
          </div>
        </section>
      </div>
    </>
  );
}
