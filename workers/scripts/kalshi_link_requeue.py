r"""Re-queue a stranded Kalshi combo link (db/104): a link still `queued` whose
job ended without settling it (Dec 3: PR #179's worker build failed, so the old
worker answered "no handler" and the job failed for good). The web reuses a
queued link, so without this the ticket would wait forever.

    ..\venv\Scripts\python.exe -m scripts.kalshi_link_requeue --link 118   (from workers/)

Writes ONE job_queue row per stranded link and nothing else; a settled link, or
one with a job still pending, is left alone. The job then runs as a tap would:
db/105 still allows one signed call per link, ever.
"""

from __future__ import annotations

import argparse

from core import ledger
from core.paths import load_env


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--link", type=int, nargs="+", required=True, help="kalshi_combo_links ids")
    args = parser.parse_args(argv)
    load_env()
    for link in args.link:
        job = ledger.combo_link_requeue(link)
        print(f"link {link}: " + (f"re-queued as job {job}" if job else "left alone (settled, unknown, or a job is pending)"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
