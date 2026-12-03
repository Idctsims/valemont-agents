"""M5's export (docs/research/m5_dec3_plan.md §2 step 2): the four research_board_*
tables, plus each snapshot series' league from kalshi_series_board, to gzipped CSV
in research_data/m5/ (gitignored) and to Storage (the props archive's private
bucket, prefix research/m5/2026-12-03/), with a manifest committed to the repo.

    cd workers
    ..\\venv\\Scripts\\python.exe -m scripts.research.m5_export

Read only: DATABASE_URL_READONLY (valemont_readonly, db/018, the same check as
db_inspect), one REPEATABLE READ transaction, rolled back. Per table:
- the rows by COPY ... ORDER BY the table's key (text columns of the key in
  COLLATE "C"), CSV with a header, NULL written \\N;
- in the database: count(*) and md5(string_agg(concat_ws(E'\\x1f', coalesce(col::text,
  '\\N'), ...), E'\\n' ORDER BY the same key)), with TimeZone UTC, DateStyle ISO
  and extra_float_digits 1, so the drop migration can recompute it exactly;
- from the written file: the same count and md5, rebuilt from the CSV
  (scripts.research.m5_analysis.canonical_md5). Any difference refuses.
Then each file is PUT (never read back: the client has no GET) and checked by
HEAD: the size, and the ETag equal to the body's md5. It refuses to overwrite a
local file, an object or the manifest. Nothing is dropped here; db/102 does it.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import sys
from datetime import datetime, timezone
from typing import Any

import psycopg
from dotenv import load_dotenv

from core.paths import ENV_FILE, REPO_ROOT
from core.s3 import S3Client, S3Config
from scripts.db_inspect import readonly_url
from scripts.research.m5_analysis import FILES, INPUT_DIR, MANIFEST, canonical_md5, read_rows, sha256_file

PREFIX = "research/m5/2026-12-03/"
SETTINGS = ("SET LOCAL TimeZone = 'UTC'", "SET LOCAL DateStyle = 'ISO, MDY'", "SET LOCAL extra_float_digits = 1",
            "SET LOCAL statement_timeout = '600s'")

#: name -> (FROM clause, the ORDER BY key, columns or None for the table's own in order).
SOURCES: dict[str, tuple[str, str, list[str] | None]] = {
    "research_board_snapshots": ("public.research_board_snapshots t", "t.id", None),
    "research_board_snapshot_events": ("public.research_board_snapshot_events t", "t.snapshot_id, t.idx", None),
    "research_board_snapshot_legs": ("public.research_board_snapshot_legs t",
                                     't.snapshot_id, t.event_idx, t.tail COLLATE "C"', None),
    "research_board_eligibility": ("public.research_board_eligibility t",
                                   't.snapshot_id, t.sport COLLATE "C", t.hours_band', None),
    # Every snapshot series that has a kalshi_series_board row (reading R6), with its league.
    "series_league": ("(SELECT DISTINCT e.series_ticker, s.league FROM public.research_board_snapshot_events e "
                      "JOIN public.kalshi_series_board s ON s.series_ticker = e.series_ticker) t",
                      't.series_ticker COLLATE "C"', ["series_ticker", "league"]),
}


def columns(cur: psycopg.Cursor, table: str) -> list[str]:
    cur.execute("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' "
                "AND table_name = %s ORDER BY ordinal_position", (table,))
    return [r[0] for r in cur.fetchall()]


#: The boolean columns. COPY writes a boolean t / f; boolean::text is true / false.
#: The canonical text takes COPY's form, so the file and the database agree.
BOOLEANS = {"is_test", "combo_yes_only", "mutually_exclusive"}


def text_of(c: str) -> str:
    if c in BOOLEANS:
        return f"coalesce(CASE WHEN t.{c} THEN 't' WHEN NOT t.{c} THEN 'f' END, '\\N')"
    return f"coalesce(t.{c}::text, '\\N')"


def main() -> int:
    if MANIFEST.exists():
        sys.exit(f"refused: {MANIFEST} exists (the export runs once)")
    INPUT_DIR.mkdir(parents=True, exist_ok=True)
    for f in FILES.values():
        if (INPUT_DIR / f).exists():
            sys.exit(f"refused: {INPUT_DIR / f} exists")
    load_dotenv(ENV_FILE, override=False)  # the archive keys; nothing printed
    store = S3Client(S3Config.from_env())
    for f in FILES.values():
        if store.head(PREFIX + f) is not None:
            sys.exit(f"refused: {store.bucket}/{PREFIX}{f} exists")

    entries: dict[str, Any] = {}
    with psycopg.connect(readonly_url()) as conn:
        conn.isolation_level = psycopg.IsolationLevel.REPEATABLE_READ
        conn.read_only = True
        try:
            with conn.cursor() as cur:
                for s in SETTINGS:
                    cur.execute(s)
                cur.execute("SELECT now()")
                at = cur.fetchone()[0]
                n_legs, n_keys = cur.execute(
                    "SELECT count(*), count(DISTINCT (snapshot_id, event_idx, tail)) "
                    "FROM public.research_board_snapshot_legs").fetchone()
                if n_legs != n_keys:
                    sys.exit(f"refused: legs key not unique ({n_legs} rows, {n_keys} keys)")
                for name, (src, key, cols) in SOURCES.items():
                    cols = cols or columns(cur, name)
                    sel = ", ".join(f"t.{c}" for c in cols)
                    canon = "concat_ws(E'\\x1f', " + ", ".join(text_of(c) for c in cols) + ")"
                    rows, md5 = cur.execute(
                        f"SELECT count(*), md5(coalesce(string_agg({canon}, E'\\n' ORDER BY {key}), '')) FROM {src}"
                    ).fetchone()
                    path = INPUT_DIR / FILES[name]
                    with gzip.open(path, "xb") as out, cur.copy(
                            f"COPY (SELECT {sel} FROM {src} ORDER BY {key}) TO STDOUT "
                            "WITH (FORMAT csv, HEADER true, NULL '\\N')") as cp:
                        for chunk in cp:
                            out.write(chunk)
                    header, frows = read_rows(path)
                    if header != cols or len(frows) != rows or canonical_md5(frows) != md5:
                        sys.exit(f"refused: {path.name} does not match the database "
                                 f"({len(frows)} vs {rows} rows; header {header == cols})")
                    entries[name] = {"file": FILES[name], "columns": cols, "order_by": key, "rows": rows,
                                     "md5": md5, "sha256": sha256_file(path), "bytes": path.stat().st_size}
                    print(f"{name}: {rows} rows, md5 {md5}, {path.stat().st_size} bytes")
        finally:
            conn.rollback()

    for name, e in entries.items():
        body = (INPUT_DIR / e["file"]).read_bytes()
        key = PREFIX + e["file"]
        store.put(key, body, "application/gzip")
        info = store.head(key)
        md5 = hashlib.md5(body).hexdigest()
        if info is None or info.size != len(body) or info.etag != md5:
            sys.exit(f"refused: {store.bucket}/{key} does not match the file after upload")
        e["object"] = {"bucket": store.bucket, "key": key, "size": info.size, "etag_is_md5": True}
        print(f"{store.bucket}/{key}: {info.size} bytes, ETag = md5")

    manifest = {
        "study": "M5", "exported_at": at.astimezone(timezone.utc).isoformat(),
        "written_at": datetime.now(timezone.utc).isoformat(), "role": "valemont_readonly",
        "session": list(SETTINGS[:3]),
        "md5_rule": ("md5(string_agg(concat_ws(E'\\x1f', coalesce(col::text, '\\N'), ...), E'\\n' ORDER BY order_by)); "
                     "a boolean column as CASE WHEN c THEN 't' WHEN NOT c THEN 'f' END (COPY's form)"),
        "files": entries,
    }
    with MANIFEST.open("x", encoding="utf-8", newline="\n") as f:
        json.dump(manifest, f, indent=1, sort_keys=True)
        f.write("\n")
    print(f"manifest {MANIFEST} sha256 {sha256_file(MANIFEST)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
