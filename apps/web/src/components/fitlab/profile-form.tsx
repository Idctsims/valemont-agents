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

export function ProfileForm({ current }: { current: SizeProfile | null }) {
  const [d, setD] = useState<Draft>(() => fromProfile(current));
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setD((prev) => ({ ...prev, [k]: e.target.value }));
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
        setError(null);
      } else {
        setError(res.error);
        setSaved(null);
      }
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6" aria-busy={busy} data-testid="profile-form">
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

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" data-testid="profile-save" className={button.primary} disabled={busy}>
          {busy ? "Saving" : "Save a new version"}
        </button>
        {saved !== null && <span data-testid="profile-saved" className="text-sm text-text">Saved as version {saved}.</span>}
      </div>
      {error && <p role="alert" data-testid="profile-error" className="text-sm text-danger">{error}</p>}
    </form>
  );
}
