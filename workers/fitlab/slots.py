"""Every worn item's slot (owner, 2026-11-30, docs/fitlab_plan.md §0.14a).

The six slots are head, outer, top, bottom, shoes, accessories. Anything worn
(clothing, footwear, accessory) gets exactly one, never None; anything else
gets None. The model proposes a slot; footwear is always `shoes`; a missing
or unknown proposal falls back to the category's words; a category no rule
knows lands in `accessories` with the flag set, so the owner can see it was a
fallback (db/096's extraction_items_flag allows the flag only there).
"""

from __future__ import annotations

import re

SLOTS = ("head", "outer", "top", "bottom", "shoes", "accessories")
WEARABLE = frozenset({"clothing", "footwear", "accessory"})

#: Category words -> slot, checked in this order (outerwear before tops: an
#: "overshirt jacket" is outer; "shirt" alone is a top).
WORDS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("shoes", ("sneaker", "sneakers", "shoe", "shoes", "boot", "boots", "slide", "slides", "loafer", "loafers",
               "sandal", "sandals", "clog", "clogs", "trainer", "trainers", "cleat", "cleats")),
    ("head", ("cap", "hat", "beanie", "durag", "du-rag", "bandana", "headband", "balaclava", "fitted")),
    ("outer", ("jacket", "coat", "parka", "puffer", "bomber", "blazer", "overshirt", "cardigan", "vest",
               "windbreaker", "anorak", "gilet", "shacket", "trench", "fleece")),
    ("bottom", ("pant", "pants", "trouser", "trousers", "jean", "jeans", "short", "shorts", "jogger", "joggers",
                "sweatpants", "cargo", "cargos", "chino", "chinos", "skirt")),
    ("top", ("tee", "t-shirt", "tshirt", "shirt", "hoodie", "sweatshirt", "crewneck", "sweater", "jersey",
             "polo", "tank", "henley", "top", "turtleneck", "knit")),
    ("accessories", ("chain", "necklace", "watch", "ring", "bracelet", "earring", "earrings", "bag", "backpack",
                     "belt", "sunglasses", "glasses", "wallet", "scarf", "gloves", "socks", "pendant", "grill")),
)


def _words(category: str) -> set[str]:
    return set(re.findall(r"[a-z][a-z-]*", category.lower()))


def slot_for(kind: str, category: str, proposed: str | None) -> tuple[str | None, bool]:
    """(slot, flagged). None for anything not worn."""
    if kind not in WEARABLE:
        return None, False
    if kind == "footwear":
        return "shoes", False
    if proposed in SLOTS:
        return proposed, False
    words = _words(category)
    for slot, names in WORDS:
        if words & set(names):
            return slot, False
    return "accessories", True
