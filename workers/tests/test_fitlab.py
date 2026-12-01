"""Fit Lab Phase 6.1 (db/096; docs/fitlab_phase61.md): the shared vision
service, slot mapping (§0.14a), the vision_detect job and the size normalizer.
No database, no network: ai.complete is replaced by a fake, ledger functions
are patched per test."""

from __future__ import annotations

import json
import unittest
from types import SimpleNamespace
from unittest import mock

from core import ledger, system_jobs, vision
from core.paths import REPO_ROOT
from fitlab import detect_job, sizes, slots


def message(data, *, stop="end_turn"):
    text = data if isinstance(data, str) else json.dumps(data)
    return SimpleNamespace(stop_reason=stop, content=[SimpleNamespace(type="text", text=text)])


class FakeComplete:
    """Answers in order; records each call; reports a usage id like ai.complete."""

    def __init__(self, *answers):
        self.answers, self.calls = list(answers), []

    def __call__(self, **kw):
        self.calls.append(kw)
        kw["on_recorded"](700 + len(self.calls), "claude-sonnet-5-5", 0)
        return self.answers.pop(0)


COAT = {"kind": "clothing", "category": "chore coat", "slot": "outer", "attributes": {"color": "olive"},
        "brand_guess": None, "confidence": {"kind": 0.9, "category": 0.8}, "box": [145, 313, 579, 815]}
LAMP = {"kind": "lighting", "category": "floor lamp", "slot": None, "attributes": {"finish": "brass"},
        "brand_guess": None, "confidence": {"category": 0.7}, "box": [600, 50, 700, 700]}
IMG = vision.Image(width=724, height=1568, url="https://x.supabase.co/storage/v1/object/sign/fitlab/a.jpg?token=t")


class Slots(unittest.TestCase):
    def test_worn_items_always_get_one_of_the_six(self):
        self.assertEqual(slots.slot_for("footwear", "leather court low", "top"), ("shoes", False))
        self.assertEqual(slots.slot_for("clothing", "chore coat", "outer"), ("outer", False))
        self.assertEqual(slots.slot_for("clothing", "overshirt jacket", None), ("outer", False))
        self.assertEqual(slots.slot_for("clothing", "boxy hoodie", "torso"), ("top", False))
        self.assertEqual(slots.slot_for("clothing", "wide pleated trouser", None), ("bottom", False))
        self.assertEqual(slots.slot_for("accessory", "fitted cap", None), ("head", False))
        self.assertEqual(slots.slot_for("accessory", "curb chain", None), ("accessories", False))

    def test_an_unknown_worn_category_is_accessories_and_flagged_never_none(self):
        self.assertEqual(slots.slot_for("clothing", "mystery garment", None), ("accessories", True))

    def test_things_not_worn_have_no_slot(self):
        for kind in ("furniture", "lighting", "decor", "electronics", "vehicle", "other"):
            self.assertEqual(slots.slot_for(kind, "lamp", "top"), (None, False))


class Boxes(unittest.TestCase):
    def test_pixels_to_thousandths(self):
        self.assertEqual(vision.to_unit_box([0, 0, 724, 1568], 724, 1568), (0, 0, 1000, 1000))
        self.assertEqual(vision.to_unit_box([145, 313, 579, 815], 724, 1568), (200, 200, 800, 520))

    def test_clamped_inside_the_image(self):
        self.assertEqual(vision.to_unit_box([-20, -5, 900, 2000], 724, 1568), (0, 0, 1000, 1000))

    def test_not_a_box(self):
        for bad in (None, [1, 2, 3], [10, 10, 5, 20], [10, 10, 20, 10], ["a", 1, 2, 3]):
            self.assertIsNone(vision.to_unit_box(bad, 724, 1568), bad)

    def test_a_sliver_keeps_one_unit(self):
        a, b, c, d = vision.to_unit_box([100, 100, 100.2, 300], 724, 1568)
        self.assertLess(a, c)
        self.assertLess(b, d)


class Analyze(unittest.TestCase):
    def test_valid_answer_first_time(self):
        fake = FakeComplete(message({"items": [COAT, LAMP]}))
        r = vision.analyze(IMG, "scene_items", purpose="vision_detect", complete=fake)
        self.assertEqual((r.attempts, r.usage_id, r.model), (1, 701, "claude-sonnet-5-5"))
        self.assertEqual([(i.kind, i.slot) for i in r.items], [("clothing", "outer"), ("lighting", None)])
        self.assertEqual(r.items[0].box, (200, 200, 800, 520))
        call = fake.calls[0]
        self.assertEqual(call["model"], "claude-sonnet-5-5")
        self.assertEqual(call["purpose"], "vision_detect")
        self.assertEqual(call["messages"][0]["content"][0],
                         {"type": "image", "source": {"type": "url", "url": IMG.url}})
        self.assertIn("724x1568", call["messages"][0]["content"][1]["text"])
        self.assertEqual(call["output_config"]["format"]["type"], "json_schema")

    def test_a_refusal_is_asked_once_more(self):
        fake = FakeComplete(message("", stop="refusal"), message({"items": [COAT]}))
        r = vision.analyze(IMG, "scene_items", purpose="vision_detect", complete=fake)
        self.assertEqual((r.attempts, len(fake.calls), r.usage_id), (2, 2, 702))

    def test_two_bad_answers_raise_never_a_guess(self):
        fake = FakeComplete(message("not json"), message({"nope": []}))
        with self.assertRaises(vision.VisionError) as cm:
            vision.analyze(IMG, "scene_items", purpose="vision_detect", complete=fake)
        self.assertIn("2 attempts", str(cm.exception))

    def test_bad_items_are_dropped_with_a_reason(self):
        bad_kind = dict(COAT, kind="garment")
        no_box = dict(COAT, box=[5, 5, 1, 1])
        fake = FakeComplete(message({"items": [bad_kind, no_box, LAMP, "x"]}))
        r = vision.analyze(IMG, "scene_items", purpose="vision_detect", complete=fake)
        self.assertEqual([i.category for i in r.items], ["floor lamp"])
        self.assertEqual(r.items[0].idx, 0)
        self.assertEqual(len(r.dropped), 3)

    def test_every_worn_item_has_a_slot_and_a_flag_only_on_accessories(self):
        weird = dict(COAT, category="mystery garment", slot=None)
        shoe = {**COAT, "kind": "footwear", "category": "sneaker", "slot": "top"}
        fake = FakeComplete(message({"items": [weird, shoe, LAMP]}))
        r = vision.analyze(IMG, "scene_items", purpose="vision_detect", complete=fake)
        for i in r.items:
            self.assertEqual(i.slot is not None, i.kind in vision.WEARABLE, i)
            self.assertTrue(not i.slot_flagged or i.slot == "accessories", i)
        self.assertEqual([(i.slot, i.slot_flagged) for i in r.items], [("accessories", True), ("shoes", False), (None, False)])

    def test_confidence_keeps_only_numbers_between_0_and_1(self):
        odd = dict(COAT, confidence={"kind": 0.9, "color": 1.4, "x": "high", "slot": True})
        r = vision.analyze(IMG, "scene_items", purpose="vision_detect", complete=FakeComplete(message({"items": [odd]})))
        self.assertEqual(r.items[0].confidence, {"kind": 0.9})

    def test_the_slip_schema_through_the_same_service(self):
        slip = {"book": "Kalshi", "stake": 10, "payout": 64.2, "confidence": {"stake": 0.95},
                "legs": [{"subject": "J. Jefferson", "market": "Receiving yards", "line": "74.5", "side": "over", "odds": None}]}
        img = vision.Image(width=600, height=1200, data=b"\xff\xd8jpeg")
        fake = FakeComplete(message(slip))
        r = vision.analyze(img, "slip", purpose="vision_slip", complete=fake)
        self.assertEqual(r.data["legs"][0]["subject"], "J. Jefferson")
        self.assertEqual(fake.calls[0]["messages"][0]["content"][0]["source"]["type"], "base64")

    def test_a_slip_leg_without_a_subject_is_refused(self):
        bad = {"book": None, "stake": None, "payout": None, "confidence": {},
               "legs": [{"subject": "", "market": "x", "line": None, "side": None, "odds": None}]}
        with self.assertRaises(vision.VisionError):
            vision.analyze(IMG, "slip", purpose="vision_slip", complete=FakeComplete(message(bad), message(bad)))

    def test_unknown_schema_and_bad_images(self):
        with self.assertRaises(ValueError):
            vision.analyze(IMG, "faces", purpose="x", complete=FakeComplete())
        with self.assertRaises(ValueError):
            vision.Image(width=10, height=10)
        with self.assertRaises(ValueError):
            vision.Image(width=0, height=10, url="https://a")


class SchemaShape(unittest.TestCase):
    """The shapes the API accepts (Dec 1: it refused a type list carrying an enum,
    req_011ChaVVEkDTex9zad6mP84M): nullables as anyOf, every object closed, no open maps."""

    def walk(self, node, path="$"):
        if isinstance(node, dict):
            self.assertNotIsInstance(node.get("type"), list, f"{path}: a type list")
            if node.get("type") == "object":
                self.assertIs(node.get("additionalProperties"), False, f"{path}: an open object")
                self.assertEqual(set(node.get("required", [])), set(node.get("properties", {})), f"{path}: required")
            for k, v in node.items():
                self.walk(v, f"{path}.{k}")
        elif isinstance(node, list):
            for i, v in enumerate(node):
                self.walk(v, f"{path}[{i}]")

    def test_both_schemas(self):
        for schema in vision.SCHEMAS:
            self.walk(vision.schema_for(schema), schema)

    def test_pairs_come_back_as_maps(self):
        raw = dict(COAT, attributes=[{"name": "color", "value": "olive"}, {"name": "material", "value": "canvas"}],
                   confidence=[{"name": "kind", "value": 0.9}, {"name": "x", "value": 3}])
        r = vision.analyze(IMG, "scene_items", purpose="vision_detect", complete=FakeComplete(message({"items": [raw]})))
        self.assertEqual(r.items[0].attributes, {"color": "olive", "material": "canvas"})
        self.assertEqual(r.items[0].confidence, {"kind": 0.9})


class ProductPage(unittest.TestCase):
    """6.2: a product-page screenshot's product, read by the same call (owner Q2)."""

    PAGE = {"is_product_page": True, "title": "Heavyweight Chore Coat", "brand": "DXL", "price": 128,
            "currency": "usd", "color": "Olive", "sizes": [{"label": "4XLT", "available": True},
                                                           {"label": "5XLT", "available": None}, {"label": "", "available": True}],
            "photo_box": [145, 313, 579, 815], "item_index": 0}

    def test_a_product_page_is_read_and_cleaned(self):
        r = vision.analyze(IMG, "scene_items", purpose="vision_detect",
                           complete=FakeComplete(message({"page": self.PAGE, "items": [COAT]})))
        self.assertEqual(r.page, {"title": "Heavyweight Chore Coat", "brand": "DXL", "price": 128.0, "currency": "USD",
                                  "color": "Olive", "sizes": [{"label": "4XLT", "available": True},
                                                              {"label": "5XLT", "available": None}],
                                  "photo_box": [200, 200, 800, 520], "item_index": 0})

    def test_not_a_product_page_or_a_bad_one_is_none_and_the_items_stand(self):
        for page in ({"is_product_page": False}, None, "x", {"is_product_page": "yes"}):
            r = vision.analyze(IMG, "scene_items", purpose="vision_detect",
                               complete=FakeComplete(message({"page": page, "items": [COAT]})))
            self.assertIsNone(r.page, page)
            self.assertEqual(len(r.items), 1)

    def test_a_guess_never_passes_as_a_price_or_an_index(self):
        page = dict(self.PAGE, price="$128", item_index=7, currency="dollars")
        r = vision.analyze(IMG, "scene_items", purpose="vision_detect",
                           complete=FakeComplete(message({"page": page, "items": [COAT]})))
        self.assertEqual((r.page["price"], r.page["item_index"], r.page["currency"]), (None, None, None))


class DetectJob(unittest.TestCase):
    ITEM = ledger.InboxItem(41, "image", 724, 1568, "inbox/0b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg", False)

    def patch(self, **over):
        fns = {"inbox_item": mock.Mock(return_value=self.ITEM), "extraction_for_item": mock.Mock(return_value=None),
               "extraction_write": mock.Mock(return_value=900), "inbox_item_failed": mock.Mock()}
        fns.update(over)
        for name, fn in fns.items():
            p = mock.patch.object(ledger, name, fn)
            p.start()
            self.addCleanup(p.stop)
        return fns

    def analysis(self):
        return vision.Analysis("scene_items", "claude-sonnet-5-5", {"items": []},
                               vision.scene_items({"items": [COAT, LAMP]}, 724, 1568, slots.slot_for)[0], 777)

    def test_detected_in_one_write(self):
        fns = self.patch()
        analyze = mock.Mock(return_value=self.analysis())
        run = detect_job.detect_job({"item_id": 41, "image_url": IMG.url}, analyze=analyze)
        self.assertEqual((run.outcome, run.items, run.extraction_id), ("detected", 2, 900))
        img = analyze.call_args.args[0]
        self.assertEqual((img.url, img.width, img.height), (IMG.url, 724, 1568))
        kw = fns["extraction_write"].call_args.kwargs
        self.assertEqual((kw["source"], kw["inbox_item_id"], kw["ai_usage_id"], len(kw["items"])), ("inbox", 41, 777, 2))
        fns["inbox_item_failed"].assert_not_called()

    def test_a_retry_after_the_write_does_nothing(self):
        fns = self.patch(extraction_for_item=mock.Mock(return_value=900))
        analyze = mock.Mock()
        run = detect_job.detect_job({"item_id": 41, "image_url": IMG.url}, analyze=analyze)
        self.assertEqual(run.outcome, "already detected")
        analyze.assert_not_called()
        fns["extraction_write"].assert_not_called()

    def test_no_signed_url_fails_loudly_with_a_reason(self):
        fns = self.patch()
        with self.assertRaises(RuntimeError):
            detect_job.detect_job({"item_id": 41}, analyze=mock.Mock())
        self.assertIn("re-send", fns["inbox_item_failed"].call_args.args[1])

    def test_an_expired_link_says_resend(self):
        fns = self.patch()
        analyze = mock.Mock(side_effect=RuntimeError("Unable to download the file from the URL"))
        with self.assertRaises(RuntimeError):
            detect_job.detect_job({"item_id": 41, "image_url": IMG.url}, analyze=analyze)
        reason = fns["inbox_item_failed"].call_args.args[1]
        self.assertIn("re-send the image", reason)
        fns["extraction_write"].assert_not_called()

    def test_a_vision_failure_is_recorded_then_raised(self):
        fns = self.patch()
        with self.assertRaises(vision.VisionError):
            detect_job.detect_job({"item_id": 41, "image_url": IMG.url},
                                  analyze=mock.Mock(side_effect=vision.VisionError("no usable answer")))
        fns["inbox_item_failed"].assert_called_once()

    def test_a_missing_item_raises_and_a_link_is_skipped(self):
        self.patch(inbox_item=mock.Mock(return_value=None))
        with self.assertRaises(RuntimeError):
            detect_job.detect_job({"item_id": 41, "image_url": IMG.url}, analyze=mock.Mock())
        link = ledger.InboxItem(42, "url", None, None, None, False)
        self.patch(inbox_item=mock.Mock(return_value=link))
        self.assertEqual(detect_job.detect_job({"item_id": 42}, analyze=mock.Mock()).outcome, "skipped")

    def test_the_queue_knows_the_kind(self):
        self.assertIn(ledger.VISION_DETECT_KIND, system_jobs.QUEUE_HANDLERS)
        self.assertEqual(ledger.VISION_DETECT_KIND, "vision_detect")


class Sizes(unittest.TestCase):
    """docs/size_normalize_cases.json: the shared table the TS twin also answers."""

    def test_every_case(self):
        cases = json.loads((REPO_ROOT / "docs" / "size_normalize_cases.json").read_text(encoding="utf-8"))["cases"]
        self.assertGreaterEqual(len(cases), 40)
        for c in cases:
            with self.subTest(label=c["label"], hint=c["hint"]):
                self.assertEqual(sizes.normalize(c["label"], c["hint"]), c["expect"])

    def test_tall_never_matches_regular(self):
        self.assertNotEqual(sizes.normalize("3XLT"), sizes.normalize("3XL"))


if __name__ == "__main__":
    unittest.main()
