"""The vision_detect queue job (db/096; docs/fitlab_phase61.md §3 Step 2).

/api/inbox stores a shared image in the private `fitlab` bucket and queues ONE
job_queue row `vision_detect` {item_id, image_url}: a signed Storage URL valid
for 1 hour (owner, Q2). Claude fetches that URL itself, so the worker never
downloads the image and Railway holds no Storage key.

The job runs the shared vision service (core/vision.py, scene_items, Sonnet)
and writes the extraction, its items and the item's 'detected' event in one
transaction (ledger.extraction_write). A retry that finds the extraction
already written does nothing. Any failure writes a 'failed' event with its
reason, then raises, so job_health and the queue's retries see it; a URL that
expired before a retry fails with that reason ("re-send the image").
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from typing import Any, Callable, Mapping

import psycopg

from core import ledger, vision
from core.jobs import describe

log = logging.getLogger("valemont.fitlab.detect")

PURPOSE = "vision_detect"


@dataclass
class DetectRun:
    item_id: int
    outcome: str = "skipped"
    items: int = 0
    dropped: int = 0
    flagged: int = 0
    extraction_id: int | None = None
    ms: int = 0
    reason: str | None = None

    @property
    def job_note(self) -> str:
        if self.outcome != "detected":
            return f"inbox item {self.item_id} {self.outcome}" + (f": {self.reason}" if self.reason else "")
        return (f"inbox item {self.item_id} detected: extraction {self.extraction_id}, {self.items} item(s)"
                f"{f', {self.dropped} dropped' if self.dropped else ''}"
                f"{f', {self.flagged} slot fallback(s)' if self.flagged else ''}; {self.ms} ms")


def detect_job(payload: Mapping[str, Any], *, analyze: Callable[..., vision.Analysis] = vision.analyze,
               conn: psycopg.Connection | None = None) -> DetectRun:
    """One inbox image. `analyze` and `conn` exist for tests; production passes neither."""
    item_id = int(payload["item_id"])
    run = DetectRun(item_id)
    item = ledger.inbox_item(item_id, conn=conn)
    if item is None:
        raise RuntimeError(f"inbox item {item_id} does not exist")
    if item.kind != "image" or item.width is None or item.height is None:
        run.reason = f"not an image ({item.kind})"
        return run
    existing = ledger.extraction_for_item(item_id, conn=conn)
    if existing is not None:
        run.outcome, run.extraction_id, run.reason = "already detected", existing, None
        return run
    url = payload.get("image_url")
    if not isinstance(url, str) or not url.startswith("https://"):
        ledger.inbox_item_failed(item_id, "the job carries no signed image URL: re-send the image", conn=conn)
        raise RuntimeError(f"inbox item {item_id}: no signed image URL in the job")

    t0 = time.perf_counter()
    try:
        result = analyze(vision.Image(width=item.width, height=item.height, url=url), "scene_items", purpose=PURPOSE)
    except Exception as exc:
        reason = describe(exc)
        if "url" in reason.lower() or "download" in reason.lower() or "fetch" in reason.lower():
            reason = f"{reason} (the signed link lasts 1 hour: if this is later, re-send the image)"
        run.outcome, run.reason = "failed", reason
        ledger.inbox_item_failed(item_id, reason, conn=conn)
        raise
    run.ms = int((time.perf_counter() - t0) * 1000)
    run.extraction_id = ledger.extraction_write(
        source="inbox", schema="scene_items", model=result.model, ai_usage_id=result.usage_id,
        result={"items": [i.__dict__ | {"box": list(i.box)} for i in result.items], "dropped": result.dropped,
                "attempts": result.attempts, "page": result.page},
        items=result.items, width=item.width, height=item.height, inbox_item_id=item_id,
        storage_path=item.storage_path, conn=conn)
    run.outcome, run.items = "detected", len(result.items)
    run.dropped, run.flagged = len(result.dropped), sum(1 for i in result.items if i.slot_flagged)
    log.info("%s", run.job_note)
    return run
