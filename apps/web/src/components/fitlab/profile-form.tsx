"use client";

import { useState, useTransition } from "react";

import { saveProfile } from "@/app/(app)/lookbook/profile/actions";
import { button } from "@/components/ui/button";
import {
  BREAKS,
  FIT_CATEGORIES,
  FIT_PREFS,
  RISES,
  SHOE_WIDTHS,
  TOP_LETTERS,
  type SizeProfile,
} from "@/lib/fitlab/profile";

// The size profile form (db/096; Q1). Every save is a new version; the old
// ones stay. Height is required; build note, trouser break and sleeve
// preference are optional; there is no weight field.

const field =
  "tap w-full rounded-inner border border-border bg-surface-2 px-3 text-base text-text placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-accent";

type Draft = Record<string, string>;

function fromProfile(p: SizeProfile | null): Draft {
  if (!p) return { tall: "yes", letter: "4XL" };
  const d: Draft = {
    ft: String(Math.floor(p.height_in / 12)),
    in: String(Math.round((p.height_in % 12) * 10) / 10),
    build_note: p.build_note ?? "",
    letter: p.tops.letter,
    tall: p.tops.tall ? "yes" : "no",
    chest: p.chest?.toString() ?? "",
    neck: p.neck?.toString() ?? "",
    sleeve: p.sleeve?.toString() ?? "",
    sleeve_pref: p.sleeve_pref ?? "",
    waist: String(p.waist),
    inseam: String(p.inseam),
    rise: p.rise ?? "",
    trouser_break: p.trouser_break ?? "",
    shoe: String(p.shoe.size),
    width: p.shoe.width ?? "",
    hat: p.hat ?? "",
    brands: (p.brands ?? []).map((b) => `${b.brand}: ${b.size}`).join("\n"),
  };
  for (const c of FIT_CATEGORIES) d[`fit_${c}`] = p.fit?.[c] ?? "";
  return d;
}

const n = (s: string | undefined) => (s && s.trim() !== "" ? Number(s) : undefined);
const t = (s: string | undefined) => (s && s.trim() !== "" ? s.trim() : undefined);

function toInput(d: Draft): unknown {
  const ft = n(d.ft) ?? NaN;
  const inch = n(d.in) ?? 0;
  const fit: Record<string, string> = {};
  for (const c of FIT_CATEGORIES) if (d[`fit_${c}`]) fit[c] = d[`fit_${c}`];
  const brands = (d.brands ?? "")
    .split(/\r?\n/)
    .map((line) => line.split(":"))
    .filter((p) => p.length >= 2 && p[0].trim() && p.slice(1).join(":").trim())
    .map((p) => ({ brand: p[0].trim(), size: p.slice(1).join(":").trim() }));
  return {
    height_in: ft * 12 + inch,
    build_note: t(d.build_note),
    tops: { letter: d.letter, tall: d.tall === "yes" },
    chest: n(d.chest),
    neck: n(d.neck),
    sleeve: n(d.sleeve),
    sleeve_pref: t(d.sleeve_pref),
    waist: n(d.waist),
    inseam: n(d.inseam),
    rise: t(d.rise),
    trouser_break: t(d.trouser_break),
    shoe: { size: n(d.shoe), width: t(d.width) },
    hat: t(d.hat),
    fit: Object.keys(fit).length ? fit : undefined,
    brands: brands.length ? brands : undefined,
  };
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm text-text">{label}</span>
      {children}
      {hint && <span className="text-xs text-text-muted">{hint}</span>}
    </label>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="rounded-card border border-border bg-surface p-5 sm:p-6">
      <legend className="px-1 font-display text-2xl text-text">{title}</legend>
      <div className="mt-2 grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

const sameDraft = (a: Draft, b: Draft) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => (a[k] ?? "") === (b[k] ?? ""));

const REQUIRED: Record<string, string> = { ft: "height", waist: "waist", inseam: "inseam", shoe: "shoe size" };

/** The save bar's one line (owner, Dec 2: "I can't tell if it's saved"). */
function SaveState({ busy, dirty, error, version, savedAt, justSaved }: {
  busy: boolean; dirty: boolean; error: string | null; version: number; savedAt: string | null; justSaved: boolean;
}) {
  if (busy) return <span className="text-sm text-text-muted">Saving…</span>;
  if (error) return <span role="alert" data-testid="profile-error" className="text-sm text-danger">Not saved. {error}</span>;
  if (dirty) {
    return (
      <span data-testid="profile-unsaved" className="flex items-center gap-2 text-sm text-text">
        <span aria-hidden className="size-2 rounded-pill bg-tape" />
        {version === 0 ? "Not saved yet." : "Unsaved changes."}
      </span>
    );
  }
  return (
    <span data-testid="profile-saved" role="status" className="flex items-center gap-2 text-sm text-text">
      <svg aria-hidden viewBox="0 0 16 16" className="size-4 text-accent-ink">
        <circle cx="8" cy="8" r="7.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="m4.75 8.25 2.25 2.25 4.25-4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span>
        {justSaved ? `Saved as version ${version}.` : `Saved, version ${version}`}
        {!justSaved && savedAt && <span className="text-text-muted">, {savedAt}</span>}
      </span>
    </span>
  );
}

export function ProfileForm({ current, version, savedAt }: { current: SizeProfile | null; version: number | null; savedAt: string | null }) {
  const [base, setBase] = useState<Draft>(() => fromProfile(current));
  const [d, setD] = useState<Draft>(base);
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const latest = saved ?? version;
  const dirty = latest === null || !sameDraft(d, base);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setD((prev) => ({ ...prev, [k]: e.target.value }));
    setSaved(null);
    setError(null);
  };
  // The browser's own "fill this in" bubble can sit off screen on a phone: say it in the bar too.
  function invalid(e: React.FormEvent<HTMLFormElement>) {
    const name = (e.target as HTMLElement).dataset.testid?.replace(/^profile-/, "") ?? "";
    setError(`Fill in your ${REQUIRED[name] ?? "required fields"}.`);
  }
  const num = (k: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input data-testid={`profile-${k}`} className={field} inputMode="decimal" value={d[k] ?? ""} onChange={set(k)} {...props} />
  );
  const select = (k: string, options: readonly string[], blank = "Not set") => (
    <select data-testid={`profile-${k}`} className={field} value={d[k] ?? ""} onChange={set(k)}>
      {blank !== "" && <option value="">{blank}</option>}
      {options.map((o) => (
        <option key={o} value={o}>{o}</option>
      ))}
    </select>
  );

  function submit(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const res = await saveProfile(toInput(d));
      if (res.ok) {
        setSaved(res.version);
        setBase(d);
        setError(null);
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <form onSubmit={submit} onInvalidCapture={invalid} className="flex flex-col gap-6" aria-busy={busy} data-testid="profile-form">
      <Section title="Frame">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Height, feet">{num("ft", { required: true })}</Field>
          <Field label="Inches">{num("in")}</Field>
        </div>
        <Field label="Build note" hint="Optional. In your words, for the designer.">
          <input data-testid="profile-build_note" className={field} value={d.build_note ?? ""} maxLength={200} onChange={set("build_note")} />
        </Field>
      </Section>

      <Section title="Tops">
        <Field label="Letter size">{select("letter", TOP_LETTERS, "")}</Field>
        <Field label="Tall">{select("tall", ["yes", "no"], "")}</Field>
        <Field label="Chest, inches" hint="Optional.">{num("chest")}</Field>
        <Field label="Neck, inches" hint="Optional, for tailored shirts.">{num("neck")}</Field>
        <Field label="Sleeve, inches" hint="Optional, for tailored shirts.">{num("sleeve")}</Field>
        <Field label="Sleeve preference" hint="Optional, e.g. at the wrist.">
          <input data-testid="profile-sleeve_pref" className={field} value={d.sleeve_pref ?? ""} maxLength={60} onChange={set("sleeve_pref")} />
        </Field>
      </Section>

      <Section title="Bottoms">
        <Field label="Waist, inches">{num("waist", { required: true })}</Field>
        <Field label="Inseam, inches">{num("inseam", { required: true })}</Field>
        <Field label="Rise">{select("rise", RISES)}</Field>
        <Field label="Trouser break" hint="Optional.">{select("trouser_break", BREAKS)}</Field>
      </Section>

      <Section title="Shoes and hat">
        <Field label="Shoe size, US">{num("shoe", { required: true })}</Field>
        <Field label="Width">{select("width", SHOE_WIDTHS)}</Field>
        <Field label="Hat" hint="Optional, e.g. 7 3/8 or XL.">
          <input data-testid="profile-hat" className={field} value={d.hat ?? ""} maxLength={12} onChange={set("hat")} />
        </Field>
      </Section>

      <Section title="How you like things to fit">
        {FIT_CATEGORIES.map((c) => (
          <Field key={c} label={c[0].toUpperCase() + c.slice(1)}>{select(`fit_${c}`, FIT_PREFS)}</Field>
        ))}
      </Section>

      <fieldset className="rounded-card border border-border bg-surface p-5 sm:p-6">
        <legend className="px-1 font-display text-2xl text-text">By brand</legend>
        <Field label="One per line: brand, a colon, the size you wear there" hint="e.g. Ralph Lauren: 4XLT">
          <textarea data-testid="profile-brands" rows={4} className={`${field} py-3`} value={d.brands ?? ""} onChange={set("brands")} />
        </Field>
      </fieldset>

      {/* Room under the last section for the bar, which is fixed on phones. */}
      <div className="h-20 lg:hidden" aria-hidden />

      {/* The save bar: always in view, so whether it's saved is never a guess. */}
      <div data-testid="profile-bar"
           className="fixed inset-x-0 bottom-dock z-30 border-t border-border bg-bg lg:sticky lg:bottom-4 lg:rounded-inner lg:border">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-safe py-3 lg:px-5">
          <SaveState busy={busy} dirty={dirty} error={error} version={latest ?? 0}
                     savedAt={saved === null ? savedAt : null} justSaved={saved !== null} />
          <button type="submit" data-testid="profile-save" className={`${button.primary} shrink-0`} disabled={busy || !dirty}>
            {busy ? "Saving" : latest === null ? "Save" : "Save changes"}
          </button>
        </div>
      </div>
    </form>
  );
}
