"""The style_dna queue job (Fit Lab 6.5, db/100; docs/fitlab_phase65.md §6).

Stubbed ledger, a fake `complete`: no database, no network, no Claude call.
"""

from __future__ import annotations

import json
import unittest
from types import SimpleNamespace
from unittest import mock

from core import ledger, system_jobs
from fitlab import style_dna

ANSWER = {"summary": "You build on earth tones and relaxed, structured shapes.",
          "palette": [{"name": "olive", "hex": "#5B6B3A"}, {"name": "cream", "hex": "#efe6d2"}],
          "silhouettes": ["relaxed straight-leg trousers"], "staples": ["heavyweight tee"]}


def _message(data) -> SimpleNamespace:
    return SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text=json.dumps(data))])


def _inputs(refs: int, pieces: int) -> ledger.StyleInputs:
    return ledger.StyleInputs(
        refs=[[{"category": "chore coat", "slot": "outer", "attributes": {"color": "olive"}}] for _ in range(refs)],
        pieces=[{"slot": "top", "category": "tee", "title": None, "brand": None, "color": "cream", "status": "owned"}
                for _ in range(pieces)],
        fits=[], inspo=[{"category": "boot", "slot": "shoes", "attributes": {}}])


class StyleDnaJob(unittest.TestCase):
    def setUp(self) -> None:
        self.today = mock.patch.object(ledger, "style_dna_today", return_value=0).start()
        self.inputs = mock.patch.object(ledger, "style_dna_inputs").start()
        self.write = mock.patch.object(ledger, "style_dna_write", return_value=7).start()
        self.requeue = mock.patch.object(ledger, "style_dna_requeue_tomorrow").start()
        self.addCleanup(mock.patch.stopall)
        self.calls: list[dict] = []

    def complete(self, *answers):
        it = iter(answers)

        def fake(**kw):
            self.calls.append(kw)
            kw["on_recorded"](41, "claude-sonnet-5-5", 0)
            return _message(next(it))
        return fake

    def test_too_little_to_read_writes_nothing(self) -> None:
        self.inputs.return_value = _inputs(2, 5)
        run = style_dna.build_job({}, complete=self.complete())
        self.assertEqual(run.outcome, "not enough yet (2 references, 5 pieces; needs 3 and 3)")
        self.assertEqual(self.calls, [])
        self.write.assert_not_called()

    def test_writes_one_version_from_the_model_answer(self) -> None:
        self.inputs.return_value = _inputs(3, 3)
        run = style_dna.build_job({}, complete=self.complete(ANSWER))
        self.assertEqual(run.outcome, "written")
        self.assertEqual(run.version, 7)
        self.write.assert_called_once()
        kw = self.write.call_args.kwargs
        self.assertEqual(kw["sources"], {"refs": 3, "pieces": 3, "fits": 0, "inspo": 1})
        self.assertEqual([c["hex"] for c in kw["palette"]], ["#5b6b3a", "#efe6d2"])
        self.assertEqual((kw["model"], kw["ai_usage_id"]), ("claude-sonnet-5-5", 41))
        (call,) = self.calls
        self.assertEqual((call["purpose"], call["model"], call.get("critical", False)), ("style_dna", "claude-sonnet-5-5", False))

    def test_at_the_cap_it_requeues_for_tomorrow(self) -> None:
        self.today.return_value = 4
        self.inputs.return_value = _inputs(3, 3)
        run = style_dna.build_job({}, complete=self.complete())
        self.requeue.assert_called_once()
        self.assertEqual(self.calls, [])
        self.assertIn("4 rebuilds today", run.outcome)

    def test_a_bad_answer_raises(self) -> None:
        self.inputs.return_value = _inputs(3, 3)
        bad = dict(ANSWER, palette=[{"name": "red", "hex": "red"}])
        with self.assertRaises(style_dna.StyleError):
            style_dna.build_job({}, complete=self.complete(bad, bad))
        self.assertEqual(len(self.calls), 2)
        self.write.assert_not_called()

    def test_more_than_8_colours_keeps_the_first_8(self) -> None:
        self.inputs.return_value = _inputs(3, 3)
        many = dict(ANSWER, palette=[{"name": f"c{i}", "hex": f"#00000{i}"} for i in range(10)])
        run = style_dna.build_job({}, complete=self.complete(many))
        self.assertEqual(run.outcome, "written")
        self.assertEqual([c["name"] for c in self.write.call_args.kwargs["palette"]], [f"c{i}" for i in range(8)])

    def test_the_prompt_is_text_only(self) -> None:
        self.inputs.return_value = _inputs(3, 3)
        style_dna.build_job({}, complete=self.complete(ANSWER))
        content = self.calls[0]["messages"][0]["content"]
        self.assertTrue(all(b["type"] == "text" for b in content), content)

    def test_registered_on_the_queue(self) -> None:
        self.assertIn(ledger.STYLE_DNA_KIND, system_jobs.QUEUE_HANDLERS)
        self.assertEqual(ledger.STYLE_DNA_KIND, "style_dna")
        self.assertFalse(system_jobs.STYLE_DNA.scheduled)


if __name__ == "__main__":
    unittest.main()
