"""The style_dna queue job (Fit Lab 6.5, db/100; docs/fitlab_phase65.md §6).

The database queues ONE `style_dna` job 20 minutes after the last real change.
The job reads what Style DNA is built from (each reference image's worn items as
detection read them, the Rack, saved fits, the last 30 days' Inspo: text only,
never images) and writes a new version through one Sonnet call. With fewer than
3 references or 3 Rack pieces it writes nothing. At the day's cap (4 real
rebuilds a Chicago day) it queues itself for 00:20 tomorrow and asks nothing.
A bad answer is retried once, then raises (job_health and the queue see it).
"""

from __future__ import annotations

import json
import logging
import re
import time
from dataclasses import dataclass
from typing import Any, Callable, Mapping

import psycopg

from core import ai, ledger
from core.vision import MODEL, response_json

log = logging.getLogger("valemont.fitlab.style_dna")

PURPOSE = "style_dna"
MIN_REFS = 3
MIN_PIECES = 3
DAY_CAP = 4
HEX = re.compile(r"^#[0-9a-f]{6}$")

SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "required": ["summary", "palette", "silhouettes", "staples"],
    "properties": {
        "summary": {"type": "string"},
        "palette": {"type": "array", "items": {
            "type": "object", "additionalProperties": False, "required": ["name", "hex"],
            "properties": {"name": {"type": "string"}, "hex": {"type": "string"}}}},
        "silhouettes": {"type": "array", "items": {"type": "string"}},
        "staples": {"type": "array", "items": {"type": "string"}},
    },
}

PROMPT = """You are the owner's personal stylist. Below is everything he has saved, as text: \
the items detected in the images he marked as style references, the pieces on his Rack \
(owned or wanted), the fits he has saved (each piece's slot and colour), and items from \
screenshots he saved in the last 30 days.

Write his Style DNA, in the second person ("You..."), from this material only. Never \
invent a piece, brand or colour that is not in it.
- summary: 3 to 5 sentences on his style: the colours he returns to, the shapes and \
proportions, the kinds of pieces, and the mood.
- palette: up to 8 colours he actually wears or saves, most used first, each a short \
plain name and a lowercase hex like #5b6b3a.
- silhouettes: up to 8 short phrases for the shapes he wears ("relaxed straight-leg trousers").
- staples: up to 8 short phrases for the pieces he keeps coming back to ("heavyweight tee").

The material:
"""


class StyleError(RuntimeError):
    pass


@dataclass
class StyleRun:
    outcome: str = "skipped"
    version: int | None = None
    ms: int = 0

    @property
    def job_note(self) -> str:
        if self.outcome == "written":
            return f"style dna version {self.version} written; {self.ms} ms"
        return f"style dna {self.outcome}"


def _text(v: Any, hi: int) -> str | None:
    return v.strip() if isinstance(v, str) and 1 <= len(v.strip()) <= hi else None


def validate(data: Any) -> dict[str, Any]:
    """The model's answer, checked against db/100's rules; raises StyleError."""
    if not isinstance(data, Mapping):
        raise StyleError("not an object")
    summary = _text(data.get("summary"), 1200)
    if summary is None:
        raise StyleError("no summary, or longer than 1200 characters")
    palette = []
    for c in data.get("palette") or []:
        name = _text(c.get("name") if isinstance(c, Mapping) else None, 40)
        hx = c.get("hex", "").strip().lower() if isinstance(c, Mapping) and isinstance(c.get("hex"), str) else ""
        if name is None or not HEX.match(hx):
            raise StyleError(f"a palette colour is not {{name, #rrggbb}}: {c!r}"[:200])
        palette.append({"name": name, "hex": hx})
    lists = {}
    for key in ("silhouettes", "staples"):
        vals = [_text(v, 80) for v in data.get(key) or []]
        if any(v is None for v in vals):
            raise StyleError(f"an empty or over-long entry in {key}")
        lists[key] = vals[:8]
    if len(palette) > 8:
        raise StyleError(f"{len(palette)} palette colours (max 8)")
    return {"summary": summary, "palette": palette, **lists}


def build_job(payload: Mapping[str, Any], *, complete: Callable[..., Any] = ai.complete,
              conn: psycopg.Connection | None = None) -> StyleRun:
    """One rebuild. `complete` and `conn` exist for tests; production passes neither."""
    del payload
    run = StyleRun()
    if ledger.style_dna_today(conn=conn) >= DAY_CAP:
        ledger.style_dna_requeue_tomorrow(conn=conn)
        run.outcome = f"held: {DAY_CAP} rebuilds today already; queued for 00:20 tomorrow"
        log.info("%s", run.job_note)
        return run
    inputs = ledger.style_dna_inputs(conn=conn)
    if len(inputs.refs) < MIN_REFS or len(inputs.pieces) < MIN_PIECES:
        run.outcome = (f"not enough yet ({len(inputs.refs)} references, {len(inputs.pieces)} pieces; "
                       f"needs {MIN_REFS} and {MIN_PIECES})")
        log.info("%s", run.job_note)
        return run
    material = json.dumps({"references": inputs.refs, "rack": inputs.pieces, "fits": inputs.fits,
                           "recent_inspo": inputs.inspo}, ensure_ascii=False, separators=(",", ":"))
    recorded: dict[str, Any] = {}

    def on_recorded(usage_id: int, served: str, _cost: Any) -> None:
        recorded["usage_id"], recorded["model"] = usage_id, served

    t0 = time.perf_counter()
    problems: list[str] = []
    for _attempt in (1, 2):
        message = complete(
            purpose=PURPOSE, model=MODEL, max_tokens=2_000, on_recorded=on_recorded,
            messages=[{"role": "user", "content": [{"type": "text", "text": PROMPT + material}]}],
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
        )
        data = response_json(message)
        if data is None:
            problems.append("a refusal or unreadable JSON")
            continue
        try:
            answer = validate(data)
        except StyleError as exc:
            problems.append(str(exc))
            continue
        run.version = ledger.style_dna_write(
            **answer, sources={"refs": len(inputs.refs), "pieces": len(inputs.pieces), "fits": len(inputs.fits),
                               "inspo": len(inputs.inspo)},
            model=recorded.get("model", MODEL), ai_usage_id=recorded.get("usage_id"), conn=conn)
        run.outcome, run.ms = "written", int((time.perf_counter() - t0) * 1000)
        log.info("%s", run.job_note)
        return run
    raise StyleError(f"style dna: no usable answer after 2 attempts ({'; '.join(problems)})")
