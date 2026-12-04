"""consensus/combo_link_job.py: one "Get Kalshi link" tap (db/104). No network, no database."""

from __future__ import annotations

import json
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

from consensus import combo_link_job as job
from core import ledger
from venues.kalshi import combo_signer as cs

COLLECTIONS = json.loads((Path(__file__).parent / "fixtures/mve_collections.json").read_text(encoding="utf-8"))
LEGS = [{"market_ticker": "KXTGAME-26DEC03AAABBB-AAA", "event_ticker": "KXTGAME-26DEC03AAABBB", "side": "yes"},
        {"market_ticker": "KXTPTS-26DEC03CCCDDD-X25", "event_ticker": "KXTPTS-26DEC03CCCDDD", "side": "yes"}]
SPORTS = "KXMVESPORTSMULTIGAMEEXTENDED-R"
PATH = "/trade-api/v2/multivariate_event_collections/" + SPORTS


class FakeClient:
    def __init__(self, body: object = COLLECTIONS) -> None:
        self.body = body
        self.calls: list[tuple[str, dict]] = []

    def get(self, path: str, **params):
        self.calls.append((path, params))
        if isinstance(self.body, Exception):
            raise self.body
        return self.body


class FakeSigner:
    def __init__(self, answer: cs.ComboAnswer | None = None, exc: Exception | None = None) -> None:
        self.answer = answer or cs.ComboAnswer("KXMVESPORTSMULTIGAMEEXTENDED-S2025AB", "KXMVESPORTSMULTIGAMEEXTENDED-S2025AB-C1")
        self.exc = exc
        self.calls: list[tuple[str, list[cs.ComboLeg]]] = []

    def create_combo(self, collection, legs, *, record):
        self.calls.append((collection, list(legs)))
        record("POST", "/trade-api/v2/multivariate_event_collections/" + collection)
        if self.exc:
            raise self.exc
        return self.answer


class LinkJob(unittest.TestCase):
    def setUp(self) -> None:
        job._cache.clear()
        self.client = FakeClient()

    def patch(self, *, status: str = "queued", is_test: bool = False, legs=LEGS, request=True, calls: int = 0):
        req = ledger.ComboLinkRequest(7, status, is_test, list(legs)) if request else None
        fns = {"combo_link_request": mock.Mock(return_value=req), "combo_link_record_call": mock.Mock(),
               "combo_link_answer": mock.Mock(), "combo_link_settle": mock.Mock(return_value=True),
               "combo_link_calls": mock.Mock(return_value=calls)}
        for name, fn in fns.items():
            p = mock.patch.object(ledger, name, fn)
            p.start()
            self.addCleanup(p.stop)
        return fns

    def run_job(self, signer=None, *, factory=None, today=date(2026, 12, 3)):
        return job.link_job({"link_id": 7}, signer_factory=factory or (lambda: signer), client=self.client,
                            today=lambda: today)

    def test_answered(self) -> None:
        fns = self.patch()
        signer = FakeSigner()
        run = self.run_job(signer)
        self.assertEqual(run.outcome, "answered")
        self.assertEqual(signer.calls, [(SPORTS, [cs.ComboLeg(**l) for l in LEGS])])
        fns["combo_link_record_call"].assert_called_once_with(7, "POST", PATH, False)
        fns["combo_link_answer"].assert_called_once_with(
            7, collection=SPORTS, event="KXMVESPORTSMULTIGAMEEXTENDED-S2025AB",
            market="KXMVESPORTSMULTIGAMEEXTENDED-S2025AB-C1",
            url="https://kalshi.com/markets/kxmvesportsmultigameextended/kxmvesportsmultigameextended/"
                "kxmvesportsmultigameextended-s2025ab",
            http_status=200)
        fns["combo_link_settle"].assert_not_called()
        self.assertIn("answered", run.job_note)

    def test_test_ticket_never_calls_kalshi(self) -> None:
        fns = self.patch(is_test=True)
        factory = mock.Mock()
        run = self.run_job(factory=factory)
        fns["combo_link_settle"].assert_called_once_with(7, "refused", "test ticket: Kalshi is not called")
        factory.assert_not_called()
        fns["combo_link_record_call"].assert_not_called()
        self.assertEqual((run.outcome, self.client.calls), ("refused", []))

    def test_a_leg_without_its_event_never_calls_kalshi(self) -> None:
        for legs in ([], [LEGS[0], dict(LEGS[1], event_ticker=None)], [dict(LEGS[0], side="maybe")],
                     [dict(LEGS[0], market_ticker="")]):
            with self.subTest(legs=legs):
                fns = self.patch(legs=legs)
                factory = mock.Mock()
                run = self.run_job(factory=factory)
                fns["combo_link_settle"].assert_called_once_with(7, "refused", job.LEGS_UNREADABLE)
                factory.assert_not_called()
                fns["combo_link_record_call"].assert_not_called()
                self.assertEqual((run.outcome, self.client.calls), ("refused", []))

    def test_key_not_set(self) -> None:
        fns = self.patch()
        run = self.run_job(None)
        fns["combo_link_settle"].assert_called_once_with(7, "refused", "Kalshi key not set")
        fns["combo_link_record_call"].assert_not_called()
        self.assertEqual(run.outcome, "refused")

    def test_no_collection(self) -> None:
        fns = self.patch(legs=[LEGS[0], dict(LEGS[1], side="no")])
        signer = FakeSigner()
        self.run_job(signer)
        fns["combo_link_settle"].assert_called_once_with(7, "refused", "KXTPTS-26DEC03CCCDDD: YES only in a combo")
        self.assertEqual(signer.calls, [])
        fns["combo_link_record_call"].assert_not_called()

    def test_kalshi_refusal(self) -> None:
        fns = self.patch()
        run = self.run_job(FakeSigner(exc=cs.ComboRefused(400, "conflicting_leg_outcomes")))
        fns["combo_link_settle"].assert_called_once_with(7, "refused", "Kalshi: conflicting_leg_outcomes",
                                                         http_status=400, error_code="conflicting_leg_outcomes")
        fns["combo_link_record_call"].assert_called_once()
        self.assertEqual(run.outcome, "refused")

    def test_auth(self) -> None:
        fns = self.patch()
        run = self.run_job(FakeSigner(exc=cs.ComboAuthError(401)))  # does not raise
        fns["combo_link_settle"].assert_called_once_with(7, "failed", "key revoked or invalid", http_status=401)
        self.assertEqual(run.outcome, "failed")

    def test_error_raises(self) -> None:
        fns = self.patch()
        with self.assertRaises(cs.ComboError):
            self.run_job(FakeSigner(exc=cs.ComboError("Kalshi answered HTTP 502")))
        args = fns["combo_link_settle"].call_args.args
        self.assertEqual(args[:2], (7, "failed"))
        self.assertIn("Kalshi answered HTTP 502", args[2])

    def test_a_bad_key_settles_failed_and_raises(self) -> None:
        fns = self.patch()

        def bad() -> None:
            raise ValueError("the combo key is not an Ed25519 key")

        with self.assertRaises(ValueError):
            self.run_job(factory=bad)
        fns["combo_link_settle"].assert_called_once_with(7, "failed", "the combo key is not an Ed25519 key")
        fns["combo_link_record_call"].assert_not_called()

    def test_the_collection_read_failing_settles_failed_and_raises(self) -> None:
        fns = self.patch()
        self.client = FakeClient(RuntimeError("Kalshi 503"))
        signer = FakeSigner()
        with self.assertRaises(RuntimeError):
            self.run_job(signer)
        self.assertEqual(fns["combo_link_settle"].call_args.args[:2], (7, "failed"))
        self.assertEqual(signer.calls, [])

    def test_already_settled_is_a_noop(self) -> None:
        for kwargs in ({"status": "answered"}, {"request": False}):
            with self.subTest(**kwargs):
                fns = self.patch(**kwargs)
                factory = mock.Mock()
                run = self.run_job(factory=factory)
                factory.assert_not_called()
                for name in ("combo_link_settle", "combo_link_answer", "combo_link_record_call"):
                    fns[name].assert_not_called()
                self.assertEqual((run.outcome, self.client.calls), ("skipped", []))

    def test_a_retry_after_a_recorded_call_never_signs_again(self) -> None:
        """A retry, or a worker that died between the record and the settle: one signed call per link, ever."""
        fns = self.patch(calls=1)
        signer = FakeSigner()
        run = self.run_job(signer)
        self.assertEqual(signer.calls, [])
        fns["combo_link_record_call"].assert_not_called()
        fns["combo_link_settle"].assert_called_once_with(7, "failed", job.ASKED_ONCE)
        self.assertEqual((run.outcome, self.client.calls), ("failed", []))

    def test_an_answer_that_cannot_be_saved_settles_failed_and_raises(self) -> None:
        fns = self.patch()
        fns["combo_link_answer"].side_effect = RuntimeError("check constraint kalshi_combo_links_url")
        with self.assertRaises(RuntimeError):
            self.run_job(FakeSigner())
        args = fns["combo_link_settle"].call_args.args
        self.assertEqual(args[:2], (7, "failed"))
        self.assertIn("Kalshi answered but the link could not be saved", args[2])

    def test_a_refusal_from_the_cached_list_rereads_it_once(self) -> None:
        """Kalshi adds events to its collections during the day: a cached list that misses re-reads before refusing."""
        self.patch()
        stale = {"multivariate_contracts": [dict(c, associated_events=[e for e in c["associated_events"]
                                                                       if e["ticker"] != LEGS[1]["event_ticker"]])
                                            for c in COLLECTIONS["multivariate_contracts"]]}
        self.client = FakeClient(stale)
        self.run_job(FakeSigner(), today=date(2026, 12, 3))  # caches the stale list (and refuses)
        self.client.body = COLLECTIONS
        signer = FakeSigner()
        run = self.run_job(signer)
        self.assertEqual((run.outcome, len(self.client.calls)), ("answered", 2))
        self.assertEqual(signer.calls[0][0], SPORTS)

    def test_collections_cached_per_chicago_day(self) -> None:
        self.patch()
        self.run_job(FakeSigner())
        self.run_job(FakeSigner())
        self.assertEqual(len(self.client.calls), 1)
        self.assertEqual(self.client.calls[0], ("/multivariate_event_collections", {"status": "open"}))
        self.run_job(FakeSigner(), today=date(2026, 12, 4))
        self.assertEqual(len(self.client.calls), 2)

    def test_collection_pages_are_followed(self) -> None:
        self.patch()
        first = {"multivariate_contracts": COLLECTIONS["multivariate_contracts"][:1], "cursor": "abc"}
        second = {"multivariate_contracts": COLLECTIONS["multivariate_contracts"][1:], "cursor": ""}
        pages = iter([first, second])
        self.client.get = lambda path, **params: (self.client.calls.append((path, params)), next(pages))[1]
        signer = FakeSigner()
        self.run_job(signer)
        self.assertEqual(signer.calls[0][0], SPORTS)
        self.assertEqual(self.client.calls[1][1], {"status": "open", "cursor": "abc"})


if __name__ == "__main__":
    unittest.main()
