"""The shared vision service (Chat 6 item 1; docs/fitlab_phase61.md §3 Step 2).

Image in, structured JSON out, a confidence on each field. Every call goes
through core/ai.complete() (the budget guard and ai_usage), never the SDK.

Two schemas:
  scene_items  every item of ANY kind in a screenshot or photo (clothing,
               footwear, accessories, furniture, lighting, decor, electronics,
               vehicles, anything), each with attributes, a brand guess and a
               box. Anything worn carries one of the six slots (§0.14a,
               fitlab/slots.py).
  slip         a bet slip screenshot: its legs, stake and payout (the check
               that the service is shared; Chat 9 reads slips for real).

The image is either a URL (the inbox's signed Storage URL: Claude fetches it,
the worker never downloads it; owner, Q2) or bytes (the local script). The
caller passes the pixel size of the image as sent: images are resized to a
1568 px long edge before they are stored, so Claude's coordinates are in those
pixels (the vision coordinates guide), and boxes are converted here to 0-1000.

Model: Sonnet (owner, 2026-11-30: H4 skipped). Non-critical, so the budget
guard downgrades it at 80% and refuses it at 100%.

An answer that is a refusal or fails validation is asked ONCE more, then the
call raises VisionError: never a partial or guessed result.
"""

from __future__ import annotations

import base64
import json
import logging
from dataclasses import dataclass, field
from typing import Any, Callable, Mapping

from core import ai

log = logging.getLogger("valemont.vision")

MODEL = "claude-sonnet-5-5"
SCHEMAS = ("scene_items", "slip")
KINDS = ("clothing", "footwear", "accessory", "furniture", "lighting", "decor", "electronics", "vehicle", "other")
SLOTS = ("head", "outer", "top", "bottom", "shoes", "accessories")
WEARABLE = frozenset({"clothing", "footwear", "accessory"})
MAX_ITEMS = 40
MAX_LEGS = 25


class VisionError(RuntimeError):
    """The answer could not be used, after the one retry."""


@dataclass(frozen=True)
class Image:
    """An image as sent: a URL or bytes, and its pixel size."""

    width: int
    height: int
    url: str | None = None
    data: bytes | None = None
    media_type: str = "image/jpeg"

    def __post_init__(self) -> None:
        if (self.url is None) == (self.data is None):
            raise ValueError("an Image is a url or bytes, not both or neither")
        if not (1 <= self.width <= 4096 and 1 <= self.height <= 4096):
            raise ValueError(f"image size {self.width}x{self.height} out of range")

    def block(self) -> dict[str, Any]:
        if self.url is not None:
            return {"type": "image", "source": {"type": "url", "url": self.url}}
        return {"type": "image", "source": {"type": "base64", "media_type": self.media_type,
                                            "data": base64.b64encode(self.data or b"").decode("ascii")}}


@dataclass(frozen=True)
class Item:
    idx: int
    kind: str
    category: str
    slot: str | None
    slot_flagged: bool
    attributes: dict[str, str]
    brand_guess: str | None
    confidence: dict[str, float]
    box: tuple[int, int, int, int]  # x0, y0, x1, y1 in 0-1000


@dataclass
class Analysis:
    schema: str
    model: str
    data: dict[str, Any]
    items: list[Item] = field(default_factory=list)
    usage_id: int | None = None
    dropped: list[str] = field(default_factory=list)
    attempts: int = 1
    #: scene_items only: what a product-page screenshot says about its product
    #: (Fit Lab 6.2, docs/fitlab_phase62.md, owner Q2: the call decides), else None.
    page: dict[str, Any] | None = None


# ------------------------------------------------------------------ the asks

#: Structured outputs (Dec 1, req_011ChaVVEkDTex9zad6mP84M): the API refused
#: `{"type": ["string", "null"], "enum": [...]}`. Nullable fields are
#: `anyOf` (as arsenal/cards.py), every object closes with additionalProperties
#: false, and open maps (attributes, confidence) are lists of pairs, which the
#: validation below turns back into maps. tests/test_fitlab.py checks the shape.

def _nullable(inner: dict[str, Any]) -> dict[str, Any]:
    return {"anyOf": [inner, {"type": "null"}]}


def _pairs(value_type: str) -> dict[str, Any]:
    return {"type": "array", "items": {"type": "object", "additionalProperties": False, "required": ["name", "value"],
                                       "properties": {"name": {"type": "string"}, "value": {"type": value_type}}}}


def _page_schema() -> dict[str, Any]:
    text = _nullable({"type": "string"})
    return {
        "type": "object", "additionalProperties": False,
        "required": ["is_product_page", "title", "brand", "price", "currency", "color", "sizes", "photo_box", "item_index"],
        "properties": {
            "is_product_page": {"type": "boolean"},
            "title": text, "brand": text, "price": _nullable({"type": "number"}), "currency": text, "color": text,
            "sizes": {"type": "array", "items": {
                "type": "object", "additionalProperties": False, "required": ["label", "available"],
                "properties": {"label": {"type": "string"}, "available": _nullable({"type": "boolean"})}}},
            "photo_box": _nullable({"type": "array", "items": {"type": "integer"}}),
            "item_index": _nullable({"type": "integer"}),
        },
    }


def _scene_schema() -> dict[str, Any]:
    return {
        "type": "object", "additionalProperties": False, "required": ["page", "items"],
        "properties": {"page": _page_schema(), "items": {"type": "array", "items": {
            "type": "object", "additionalProperties": False,
            "required": ["kind", "category", "slot", "attributes", "brand_guess", "confidence", "box"],
            "properties": {
                "kind": {"type": "string", "enum": list(KINDS)},
                "category": {"type": "string"},
                "slot": _nullable({"type": "string", "enum": list(SLOTS)}),
                "attributes": _pairs("string"),
                "brand_guess": _nullable({"type": "string"}),
                "confidence": _pairs("number"),
                "box": {"type": "array", "items": {"type": "integer"}},
            }}}},
    }


def _slip_schema() -> dict[str, Any]:
    text = _nullable({"type": "string"})
    return {
        "type": "object", "additionalProperties": False,
        "required": ["book", "stake", "payout", "legs", "confidence"],
        "properties": {
            "book": text,
            "stake": _nullable({"type": "number"}),
            "payout": _nullable({"type": "number"}),
            "legs": {"type": "array", "items": {
                "type": "object", "additionalProperties": False,
                "required": ["subject", "market", "line", "side", "odds"],
                "properties": {"subject": {"type": "string"}, "market": {"type": "string"},
                               "line": text, "side": text, "odds": text}}},
            "confidence": _pairs("number"),
        },
    }


def schema_for(schema: str) -> dict[str, Any]:
    if schema == "scene_items":
        return _scene_schema()
    if schema == "slip":
        return _slip_schema()
    raise ValueError(f"unknown vision schema {schema!r}")


def prompt_for(schema: str, width: int, height: int) -> str:
    if schema == "scene_items":
        return (
            f"This image is {width}x{height} pixels. List every distinct item a person might want to find "
            f"and buy, of ANY kind: clothing, footwear, accessories (hats, chains, watches, bags, glasses), "
            f"furniture, lighting, decor, electronics, vehicles, anything else. At most {MAX_ITEMS} items, "
            "the most prominent first. For each: kind; category (a short shopping noun phrase, e.g. "
            "'chore coat', 'floor lamp'); slot, ONLY for something worn (clothing, footwear, accessory), "
            "one of head, outer, top, bottom, shoes, accessories, else null; attributes (short strings: "
            "color, material, silhouette, details, as visible); brand_guess (only if a logo or design makes "
            "it identifiable, else null); confidence (0-1 per field you filled: kind, category, slot, "
            "color, brand_guess...); box = [x0, y0, x1, y1] in pixels of THIS image, tight around the item. "
            "Describe only what is visible. Do not identify or describe people, only the items. "
            "Also fill `page`: is_product_page is true ONLY if this is a screenshot of a shop's product page "
            "(one product for sale, with its title and usually a price). If true, copy what the page shows: "
            "title, brand, price (a number, no symbol), currency (ISO code, e.g. USD), color, the sizes listed "
            "(label as printed; available true/false only if the page shows it, else null), photo_box = the box "
            "of the main product photo in pixels, and item_index = the index in items of that product. If "
            "false, set every other field of page to null and sizes to []. Never guess a price or a size."
        )
    if schema == "slip":
        return (
            f"This image is {width}x{height} pixels: a bet slip screenshot. Read it exactly as shown: "
            "the book (if named), the stake, the payout, and each leg's subject (player or team), market, "
            "line, side and odds, as strings exactly as printed. Use null for anything not shown. "
            "confidence: 0-1 per field (book, stake, payout, legs). Do not guess values that are not printed."
        )
    raise ValueError(f"unknown vision schema {schema!r}")


# -------------------------------------------------------------- validation

def to_unit_box(box: Any, width: int, height: int) -> tuple[int, int, int, int] | None:
    """[x0, y0, x1, y1] in pixels -> 0-1000, clamped. None if it is not a box."""
    if not isinstance(box, (list, tuple)) or len(box) != 4:
        return None
    try:
        x0, y0, x1, y1 = (float(v) for v in box)
    except (TypeError, ValueError):
        return None
    if x1 <= x0 or y1 <= y0:
        return None

    def scale(v: float, size: int) -> int:
        return max(0, min(1000, round(v / size * 1000)))

    a, b, c, d = scale(x0, width), scale(y0, height), scale(x1, width), scale(y1, height)
    if c <= a:  # a sliver after rounding or clamping: give it one unit
        a, c = (a, a + 1) if a < 1000 else (999, 1000)
    if d <= b:
        b, d = (b, b + 1) if b < 1000 else (999, 1000)
    return a, b, c, d


def _text(value: Any, lo: int, hi: int) -> str | None:
    if not isinstance(value, str):
        return None
    t = " ".join(value.split())
    return t if lo <= len(t) <= hi else None


def as_map(value: Any) -> dict[str, Any]:
    """[{"name": k, "value": v}, ...] (the schema's form) or a plain map -> a map."""
    if isinstance(value, Mapping):
        return dict(value)
    if isinstance(value, list):
        return {str(p["name"]): p.get("value") for p in value
                if isinstance(p, Mapping) and isinstance(p.get("name"), str)}
    return {}


def _confidence(value: Any) -> dict[str, float]:
    value = as_map(value)
    if not value:
        return {}
    out: dict[str, float] = {}
    for k, v in list(value.items())[:20]:
        if isinstance(k, str) and isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v <= 1:
            out[k[:40]] = round(float(v), 3)
    return out


def scene_items(data: Any, width: int, height: int,
                slot_for: Callable[[str, str, str | None], tuple[str | None, bool]]) -> tuple[list[Item], list[str]]:
    """The validated items and the reasons any were dropped. Raises VisionError
    if the answer is not the schema's shape at all."""
    if not isinstance(data, Mapping) or not isinstance(data.get("items"), list):
        raise VisionError("the answer has no items list")
    items: list[Item] = []
    dropped: list[str] = []
    for raw in data["items"][:MAX_ITEMS]:
        if not isinstance(raw, Mapping):
            dropped.append("an item that is not an object")
            continue
        kind = raw.get("kind")
        category = _text(raw.get("category"), 1, 80)
        box = to_unit_box(raw.get("box"), width, height)
        if kind not in KINDS or category is None or box is None:
            dropped.append(f"item {category or '?'}: " + ("kind" if kind not in KINDS else "category" if category is None else "box"))
            continue
        slot, flagged = slot_for(kind, category, raw.get("slot"))
        attrs = {str(k)[:40]: t for k, v in list(as_map(raw.get("attributes")).items())[:12]
                 if (t := _text(v, 1, 120)) is not None}
        items.append(Item(idx=len(items), kind=kind, category=category, slot=slot, slot_flagged=flagged,
                          attributes=attrs, brand_guess=_text(raw.get("brand_guess"), 1, 120),
                          confidence=_confidence(raw.get("confidence")), box=box))
    return items, dropped


def product_page(data: Any, width: int, height: int, items: list[Item]) -> dict[str, Any] | None:
    """The product a product-page screenshot shows, validated, or None. A
    malformed page object drops to None (the items still stand); the photo box
    is converted to 0-1000 like every other box."""
    page = data.get("page") if isinstance(data, Mapping) else None
    if not isinstance(page, Mapping) or page.get("is_product_page") is not True:
        return None
    price = page.get("price")
    price = round(float(price), 2) if isinstance(price, (int, float)) and not isinstance(price, bool) and 0 < price < 1_000_000 else None
    currency = page.get("currency")
    currency = currency.upper() if isinstance(currency, str) and len(currency) == 3 and currency.isalpha() else None
    sizes = []
    for s in (page.get("sizes") or [])[:40]:
        label = _text(s.get("label"), 1, 30) if isinstance(s, Mapping) else None
        if label:
            avail = s.get("available")
            sizes.append({"label": label, "available": avail if isinstance(avail, bool) else None})
    idx = page.get("item_index")
    idx = idx if isinstance(idx, int) and not isinstance(idx, bool) and 0 <= idx < len(items) else None
    return {"title": _text(page.get("title"), 1, 200), "brand": _text(page.get("brand"), 1, 120), "price": price,
            "currency": currency, "color": _text(page.get("color"), 1, 60), "sizes": sizes,
            "photo_box": list(b) if (b := to_unit_box(page.get("photo_box"), width, height)) else None,
            "item_index": idx}


def slip(data: Any) -> dict[str, Any]:
    if not isinstance(data, Mapping) or not isinstance(data.get("legs"), list):
        raise VisionError("the slip answer has no legs list")
    if len(data["legs"]) > MAX_LEGS:
        raise VisionError(f"the slip answer has {len(data['legs'])} legs (max {MAX_LEGS})")
    for leg in data["legs"]:
        if not isinstance(leg, Mapping) or _text(leg.get("subject"), 1, 200) is None:
            raise VisionError("a slip leg without a subject")
    return dict(data) | {"confidence": _confidence(data.get("confidence"))}


# ---------------------------------------------------------------- the call

def response_json(message: Any) -> Any:
    """The JSON a structured answer carries, or None (a refusal, bad JSON)."""
    if getattr(message, "stop_reason", None) == "refusal":
        return None
    text = "".join(getattr(b, "text", "") for b in getattr(message, "content", []) or []
                   if getattr(b, "type", "") == "text")
    try:
        return json.loads(text)
    except (json.JSONDecodeError, TypeError):
        return None


def analyze(image: Image, schema: str, *, purpose: str,
            slot_for: Callable[[str, str, str | None], tuple[str | None, bool]] | None = None,
            complete: Callable[..., Any] = ai.complete, model: str = MODEL) -> Analysis:
    """One image through one schema. `complete` is injectable for tests."""
    if schema not in SCHEMAS:
        raise ValueError(f"unknown vision schema {schema!r}")
    if schema == "scene_items" and slot_for is None:
        from fitlab.slots import slot_for as default_slot_for
        slot_for = default_slot_for
    recorded: dict[str, Any] = {}

    def on_recorded(usage_id: int, served: str, _cost: Any) -> None:
        recorded["usage_id"], recorded["model"] = usage_id, served

    problems: list[str] = []
    for attempt in (1, 2):
        message = complete(
            purpose=purpose, model=model, max_tokens=8_000, on_recorded=on_recorded,
            messages=[{"role": "user", "content": [image.block(), {"type": "text",
                                                                   "text": prompt_for(schema, image.width, image.height)}]}],
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": schema_for(schema)}},
        )
        data = response_json(message)
        if data is None:
            problems.append("a refusal or unreadable JSON")
            continue
        try:
            if schema == "scene_items":
                assert slot_for is not None
                items, dropped = scene_items(data, image.width, image.height, slot_for)
                return Analysis(schema, recorded.get("model", model), dict(data), items,
                                recorded.get("usage_id"), dropped, attempt,
                                page=product_page(data, image.width, image.height, items))
            return Analysis(schema, recorded.get("model", model), slip(data), [],
                            recorded.get("usage_id"), [], attempt)
        except VisionError as exc:
            problems.append(str(exc))
    raise VisionError(f"vision {schema}: no usable answer after 2 attempts ({'; '.join(problems)})")
