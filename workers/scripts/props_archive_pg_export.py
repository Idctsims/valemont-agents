"""Weeks 1-5 of the NFL props archive leave Postgres (owner, 2026-11-20;
docs/props_archive_storage.md §11): the four db/011 and db/014 tables, whole and
column for column, to gzipped CSV in research_data/props_pg/ (gitignored) and to
the archive's private bucket, with a manifest committed to the repo.

    cd workers
    ..\\venv\\Scripts\\python.exe -m scripts.props_archive_pg_export

**Store only (preregistration_nfl.md §8.1).** It copies, counts and hashes. It
prints no price, settlement or anything else F1 or F2 evaluates.

Read only: valemont_readonly, one REPEATABLE READ transaction, rolled back. Each
table's row count and md5 are computed in the database and rebuilt from the
written file (M5's rule, scripts/research/m5_export.py); any difference refuses.
Each file is PUT once and checked by HEAD: its size, and the ETag against the
body's md5. It never overwrites a file, an object or the manifest. It drops
nothing: db/109 does, after recomputing the same md5s.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import sys
from datetime import timezone
from pathlib import Path
from typing import Any, Final

import psycopg

from core.paths import REPO_ROOT, load_env
from core.s3 import S3Client, S3Config
from scripts.db_inspect import readonly_url
from scripts.research.m5_analysis import canonical_md5, read_rows, sha256_file

OUT_DIR: Final = REPO_ROOT / "research_data" / "props_pg"
MANIFEST: Final = REPO_ROOT / "docs" / "props_archive" / "postgres_weeks_01_05.json"
PREFIX: Final = "2026/postgres-weeks-01-05/"
TABLES: Final = ("kalshi_markets", "kalshi_settlements", "kalshi_candles", "kalshi_trades")
SETTINGS: Final = ("SET LOCAL TimeZone = 'UTC'", "SET LOCAL DateStyle = 'ISO, MDY'",
                   "SET LOCAL extra_float_digits = 1", "SET LOCAL statement_timeout = '600s'")
MD5_RULE: Final = ("md5(string_agg(concat_ws(E'\\x1f', coalesce(col::text, '\\N'), ...), "
                   "E'\\n' ORDER BY id)), TimeZone UTC, DateStyle ISO, extra_float_digits 1")


def canonical_sql(table: str, cols: list[str]) -> str:
    """The count and md5 of a table, as the export and db/109 both compute them."""
    text = ", ".join(f"coalesce(t.{c}::text, '\\N')" for c in cols)
    return (f"SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\\x1f', {text}), "
            f"E'\\n' ORDER BY t.id), '')) FROM public.{table} t")


def columns(cur: psycopg.Cursor, table: str) -> list[str]:
    cur.execute("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' "
                "AND table_name = %s ORDER BY ordinal_position", (table,))
    return [r[0] for r in cur.fetchall()]


def write_table(cur: psycopg.Cursor, table: str, path: Path) -> dict[str, Any]:
    cols = columns(cur, table)
    if not cols:
        sys.exit(f"refused: {table} is not in the database")
    rows, md5 = cur.execute(canonical_sql(table, cols)).fetchone()
    sel = ", ".join(f"t.{c}" for c in cols)
    with gzip.open(path, "xb") as out, cur.copy(
            f"COPY (SELECT {sel} FROM public.{table} t ORDER BY t.id) TO STDOUT "
            "WITH (FORMAT csv, HEADER true, NULL '\\N')") as cp:
        for chunk in cp:
            out.write(chunk)
    header, frows = read_rows(path)
    if header != cols or len(frows) != rows or canonical_md5(frows) != md5:
        sys.exit(f"refused: {path.name} does not match the database ({len(frows)} vs {rows} rows)")
    return {"file": path.name, "columns": cols, "order_by": "t.id", "rows": rows, "md5": md5,
            "sha256": sha256_file(path), "bytes": path.stat().st_size}


def main() -> int:
    if MANIFEST.exists():
        sys.exit(f"refused: {MANIFEST} exists (the export runs once)")
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    load_env()
    store = S3Client(S3Config.from_env())
    for t in TABLES:
        if (OUT_DIR / f"{t}.csv.gz").exists():
            sys.exit(f"refused: {OUT_DIR / t}.csv.gz exists")
        if store.head(f"{PREFIX}{t}.csv.gz") is not None:
            sys.exit(f"refused: {store.bucket}/{PREFIX}{t}.csv.gz exists")

    entries: dict[str, Any] = {}
    with psycopg.connect(readonly_url()) as conn:
        conn.isolation_level = psycopg.IsolationLevel.REPEATABLE_READ
        conn.read_only = True
        try:
            with conn.cursor() as cur:
                for s in SETTINGS:
                    cur.execute(s)
                at = cur.execute("SELECT now()").fetchone()[0]
                for t in TABLES:
                    entries[t] = write_table(cur, t, OUT_DIR / f"{t}.csv.gz")
                    print(f"{t}: {entries[t]['rows']} rows, md5 {entries[t]['md5']}, file matches")
        finally:
            conn.rollback()

    for e in entries.values():
        body, key = (OUT_DIR / e["file"]).read_bytes(), PREFIX + e["file"]
        store.put(key, body, "application/gzip")
        info = store.head(key)
        if info is None or info.size != len(body) or info.etag != hashlib.md5(body).hexdigest():
            sys.exit(f"refused: {store.bucket}/{key} does not match the file after upload")
        e["object"] = {"bucket": store.bucket, "key": key, "size": info.size, "etag_is_md5": True}
        print(f"{store.bucket}/{key}: {info.size} bytes, ETag = md5")

    with MANIFEST.open("x", encoding="utf-8", newline="\n") as f:
        json.dump({"what": "NFL props archive, weeks 1-5 (weeks 1-4 settlements only)",
                   "exported_at": at.astimezone(timezone.utc).isoformat(),
                   "role": "valemont_readonly", "md5_rule": MD5_RULE, "files": entries},
                  f, indent=1, sort_keys=True)
        f.write("\n")
    print(f"manifest {MANIFEST.relative_to(REPO_ROOT)} sha256 {sha256_file(MANIFEST)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
