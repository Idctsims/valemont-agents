"""Run the shared vision service on a local image (docs/fitlab_phase61.md).

The same core/vision.py the inbox job uses: one ai.complete() call (logged to
ai_usage), validated. With --write the result is stored as a `local`
extraction (db/096), so the run is on record; without it nothing is written
to the database (the ai_usage row is always written: the call is real).

The image is resized here to a 1568 px long edge (as the Shortcut does)
before it is sent, so the boxes match the image Claude saw. Needs Pillow,
which is a dev dependency only: nothing on the worker image.

From workers/:
  ..\\venv\\Scripts\\python.exe -m scripts.vision_try --schema slip C:\\Users\\12563\\Pictures\\fitlab\\slip\\slip.png
  ..\\venv\\Scripts\\python.exe -m scripts.vision_try --schema scene_items --write <image>
Prints the validated JSON (the image's own content) and the cost row's id.
"""

from __future__ import annotations

import argparse
import io
import json
import sys
from pathlib import Path

from core import ledger, vision
from core.paths import load_env

LONG_EDGE = 1568


def load_image(path: Path) -> vision.Image:
    try:
        from PIL import Image as PILImage
    except ImportError:
        sys.exit("vision_try needs Pillow: ..\\venv\\Scripts\\python.exe -m pip install pillow")
    with PILImage.open(path) as im:
        im = im.convert("RGB")
        scale = min(1.0, LONG_EDGE / max(im.size))
        if scale < 1.0:
            im = im.resize((round(im.width * scale), round(im.height * scale)), PILImage.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=85)
        return vision.Image(width=im.width, height=im.height, data=buf.getvalue())


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("image", type=Path)
    ap.add_argument("--schema", choices=vision.SCHEMAS, required=True)
    ap.add_argument("--write", action="store_true", help="store the result as a local extraction")
    args = ap.parse_args(argv)
    load_env()
    if not args.image.is_file():
        sys.exit(f"no such file: {args.image}")
    image = load_image(args.image)
    result = vision.analyze(image, args.schema, purpose=f"vision_{args.schema}")
    out = {"schema": result.schema, "model": result.model, "ai_usage_id": result.usage_id,
           "attempts": result.attempts, "size": [image.width, image.height]}
    if args.schema == "scene_items":
        out["items"] = [i.__dict__ | {"box": list(i.box)} for i in result.items]
        out["dropped"] = result.dropped
    else:
        out["slip"] = result.data
    if args.write:
        out["extraction_id"] = ledger.extraction_write(
            source="local", schema=args.schema, model=result.model, ai_usage_id=result.usage_id,
            result=out.get("slip") or {"items": out.get("items", []), "dropped": result.dropped},
            items=result.items, width=image.width, height=image.height, label=args.image.name[:200])
    print(json.dumps(out, indent=2, default=str))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
