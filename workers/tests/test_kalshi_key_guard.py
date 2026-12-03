"""The combo key stays a combo key (CLAUDE.md §1's one exception; db/104).

Repo scans, no network, no database. Each fails the build if:
- the key's variables are read anywhere but venues/kalshi/combo_signer.py;
- any code names an order, portfolio or RFQ path;
- anything but the signer signs a Kalshi request;
- the read-only market client imports the signer.
"""

from __future__ import annotations

import unittest
from pathlib import Path

from core.paths import REPO_ROOT

SKIP_DIRS = {"venv", "node_modules", ".next", "__pycache__", "reference", ".git", ".superpowers", "test-results",
             "playwright-report", "generated"}
CODE = {".py", ".ts", ".tsx", ".mjs", ".js"}
SIGNER = Path("workers/venues/kalshi/combo_signer.py")
SIGNER_TEST = Path("workers/tests/test_combo_signer.py")
THIS = Path("workers/tests/test_kalshi_key_guard.py")
#: Names /portfolio/orders only to prove db/104 refuses recording it.
LINK_SQL_TEST = Path("workers/tests_live/test_combo_link_sql.py")


def code_files(*roots: str) -> list[Path]:
    out: list[Path] = []
    for root in roots:
        for p in (REPO_ROOT / root).rglob("*"):
            if p.suffix in CODE and p.is_file() and not SKIP_DIRS.intersection(p.relative_to(REPO_ROOT).parts):
                out.append(p.relative_to(REPO_ROOT))
    return out


def files_naming(needles: tuple[str, ...], *roots: str) -> set[Path]:
    hits = set()
    for rel in code_files(*roots):
        text = (REPO_ROOT / rel).read_text(encoding="utf-8", errors="replace")
        if any(n in text for n in needles):
            hits.add(rel)
    return hits


class KeyGuard(unittest.TestCase):
    def test_key_variables_read_only_in_the_signer(self) -> None:
        hits = files_naming(("KALSHI_COMBO_KEY_ID", "KALSHI_COMBO_PRIVATE_KEY"), "workers", "apps")
        self.assertEqual(hits - {SIGNER, SIGNER_TEST, THIS}, set())

    def test_no_order_or_portfolio_path_in_code(self) -> None:
        hits = files_naming(("/portfolio", "/orders", "/communications"), "workers", "apps/web/src")
        self.assertEqual(hits - {THIS, SIGNER_TEST, LINK_SQL_TEST}, set())

    def test_only_the_signer_signs(self) -> None:
        hits = files_naming(("KALSHI-ACCESS-SIGNATURE", "Ed25519PrivateKey"), "workers", "apps")
        self.assertEqual(hits - {SIGNER, SIGNER_TEST, THIS}, set())

    def test_read_client_stays_unauthenticated(self) -> None:
        text = (REPO_ROOT / "workers/venues/kalshi/client.py").read_text(encoding="utf-8")
        self.assertNotIn("combo_signer", text)
        self.assertNotIn("KALSHI-ACCESS", text)

    def test_the_scan_sees_files(self) -> None:
        """A scan that finds nothing proves nothing."""
        self.assertIn(SIGNER, code_files("workers"))
        self.assertGreater(len(code_files("apps/web/src")), 50)


if __name__ == "__main__":
    unittest.main()
