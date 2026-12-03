"""workers/requirements.txt must decode as UTF-8: Railway's pip reads it so, and a
single Windows-codepage byte fails the whole worker build (Dec 3: a "§" in a
comment, deployment 04fa0f50, the merge of PR #179 never deployed)."""

from __future__ import annotations

import unittest

from core.paths import REPO_ROOT


class Requirements(unittest.TestCase):
    def test_decodes_as_utf8_and_stays_ascii(self) -> None:
        raw = (REPO_ROOT / "workers" / "requirements.txt").read_bytes()
        raw.decode("utf-8")  # what pip does on Railway
        self.assertTrue(raw.isascii(), "keep requirements.txt ASCII: an editor's codepage cannot break it then")


if __name__ == "__main__":
    unittest.main()
