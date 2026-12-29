"use client";

import { Minus, Plus } from "@phosphor-icons/react";

import { stepped, type SizeField } from "@/lib/fitlab/size-fields";

// One size being answered: a big number with minus, plus and a slider; a grid
// of choices; or a line of text.

export type SizeValue = number | string | undefined;

export function SizeInput({ field: f, value, onChange }: { field: SizeField; value: SizeValue; onChange: (v: SizeValue) => void }) {
  const i = f.input;
  if (i.kind === "num") {
    const v = typeof value === "number" ? value : i.start;
    return (
      <div className="size-num">
        <div>
          <button type="button" data-testid={`size-${f.key}-down`} aria-label="Smaller" disabled={v <= i.min} onClick={() => onChange(stepped(i, v, -1))}><Minus aria-hidden size={24} weight="bold" /></button>
          <output aria-live="polite">{f.show(v)}</output>
          <button type="button" data-testid={`size-${f.key}-up`} aria-label="Bigger" disabled={v >= i.max} onClick={() => onChange(stepped(i, v, 1))}><Plus aria-hidden size={24} weight="bold" /></button>
        </div>
        <input type="range" data-testid={`size-${f.key}`} aria-label={f.label} aria-valuetext={f.show(v)} min={i.min} max={i.max} step={i.step} value={v}
               onChange={(e) => onChange(Number(e.target.value))} />
      </div>
    );
  }
  if (i.kind === "pick") {
    const known = i.options.some((o) => o.value === value);
    return (
      <>
        <div role="group" aria-label={f.label} className="size-pick">
          {i.options.map((o) => (
            <button key={o.value} type="button" data-testid={`size-${f.key}-${o.value}`} aria-pressed={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>
          ))}
        </div>
        {i.other && (
          <input aria-label={`${f.label}, typed`} className="look-in mt-3" maxLength={i.other} placeholder="Or type it, like XL" value={known ? "" : (value ?? "")}
                 onChange={(e) => onChange(e.target.value || undefined)} />
        )}
      </>
    );
  }
  return (
    <textarea data-testid={`size-${f.key}`} aria-label={f.label} className="look-in" rows={2} maxLength={i.max} placeholder={i.hint} value={value ?? ""}
              onChange={(e) => onChange(e.target.value || undefined)} />
  );
}
