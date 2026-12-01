"""The size normalizer (docs/fitlab_plan.md H7). Python twin of
apps/web/src/lib/fitlab/sizes.ts; both answer docs/size_normalize_cases.json
exactly (tests/test_fitlab.py, e2e/fitlab-unit.spec.ts).

A retailer's label in, a canonical size out, or None: size unknown, which is
never "in your size". `hint` is the slot the label is read for: a bare "44"
is a waist only on a bottom, a bare "13" a shoe only on shoes.

Canonical forms:
  {"system": "alpha", "value": "4XL", "tall": bool, "big": bool}
  {"system": "waist_inseam", "waist": 44, "inseam": 32 | None}
  {"system": "shoe_us", "size": 13 | 13.5, "width": "2E" | "W" | ... | None}
  {"system": "hat", "value": "7 3/8"}
  {"system": "one_size"}
"""

from __future__ import annotations

import re
from typing import Any, Mapping

FRACTIONS = {"¼": " 1/4", "⅛": " 1/8", "⅜": " 3/8", "½": " 1/2", "⅝": " 5/8", "¾": " 3/4", "⅞": " 7/8"}
ONE_SIZE = {"ONESIZE", "OS", "O/S", "ONESIZEFITSALL", "OSFA"}
WIDTHS = {"W": "W", "WIDE": "W", "EE": "2E", "2E": "2E", "EEE": "3E", "3E": "3E", "EEEE": "4E", "4E": "4E",
          "XW": "XW", "XWIDE": "XW", "M": "M", "D": "D"}


def _alpha_base(s: str) -> str | None:
    if s in ("XS", "S", "M", "L", "XL"):
        return s
    m = re.fullmatch(r"(X{2,9})L", s)
    if m:
        return f"{len(m.group(1))}XL"
    m = re.fullmatch(r"([1-9])XL?", s)
    if m:
        n = int(m.group(1))
        return "XL" if n == 1 else f"{n}XL"
    return None


def _alpha(s: str) -> dict[str, Any] | None:
    base = _alpha_base(s)
    if base:
        return {"system": "alpha", "value": base, "tall": False, "big": False}
    for suffix, tall in (("TALL", True), ("BIG", False), ("T", True), ("B", False)):
        if s.endswith(suffix) and (base := _alpha_base(s[: -len(suffix)])):
            return {"system": "alpha", "value": base, "tall": tall, "big": not tall}
    return None


def _number(text: str) -> float | int:
    v = float(text)
    return int(v) if v.is_integer() else v


def normalize(label: Any, hint: str | None = None) -> dict[str, Any] | None:
    if isinstance(label, Mapping):  # schema.org SizeSpecification (DXL's JSON-LD)
        label = label.get("name")
    if not isinstance(label, str):
        return None
    text = label.strip()
    for ch, rep in FRACTIONS.items():
        text = text.replace(ch, rep)
    up = " ".join(text.upper().split())
    if not up:
        return None
    squashed = re.sub(r"[\s\-_]", "", up)
    if squashed in ONE_SIZE:
        return {"system": "one_size"}

    m = re.fullmatch(r"([67]) ?([1357])/8|([67]) ?(1/2|1/4|3/4)", up)
    if m:
        whole = m.group(1) or m.group(3)
        frac = f"{m.group(2)}/8" if m.group(2) else m.group(4)
        return {"system": "hat", "value": f"{whole} {frac}"}

    m = (re.fullmatch(r"W?(\d{2})W? ?[X/ ] ?L?(\d{2})L?", up))
    if m and 26 <= int(m.group(1)) <= 70 and 26 <= int(m.group(2)) <= 40:
        return {"system": "waist_inseam", "waist": int(m.group(1)), "inseam": int(m.group(2))}

    if hint == "shoes":
        m = re.fullmatch(r"(\d{1,2}(?:\.5)?)(?: ?US)?(?: ?([A-Z0-9]+))?", up)
        if m and 4 <= float(m.group(1)) <= 22:
            width = m.group(2)
            if width is not None and width not in WIDTHS:
                return None
            return {"system": "shoe_us", "size": _number(m.group(1)), "width": WIDTHS.get(width) if width else None}
        return None

    if hint == "bottom":
        m = re.fullmatch(r"W?(\d{2})", up)
        if m and 26 <= int(m.group(1)) <= 70:
            return {"system": "waist_inseam", "waist": int(m.group(1)), "inseam": None}

    return _alpha(squashed)
