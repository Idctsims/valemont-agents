"""db/096 against the real database: Fit Lab's size profile, Shortcut inbox
and vision results (docs/fitlab_phase61.md).

Every test runs inside ONE transaction that is always rolled back (the
production job_queue poller never sees its rows), writes only TEST rows
(a test token, so every item, event and extraction is is_test), and reads back
only those rows by id. The vision_detect job runs with the transaction's
connection and a fake analyzer: no Claude call. Skips when the database is
unreachable or db/096 is unpasted.
"""

from __future__ import annotations

import hashlib
import secrets
import unittest
import uuid

import psycopg
import psycopg.types.json

from core import ledger, vision
from fitlab import detect_job, slots
from tests_live.test_feed_rank_sql import RankSqlCase, _rolled_back

PROFILE = '{"height_in": 77, "tops": {"letter": "4XL", "tall": true}, "waist": 46, "inseam": 34, "shoe": {"size": 14}}'
SIGNED = "https://tests-live.invalid/storage/v1/object/sign/fitlab/inbox/test/x.jpg?token=t"


def _sha() -> str:
    return hashlib.sha256(secrets.token_bytes(32)).hexdigest()


def _path() -> str:
    return f"inbox/test/{uuid.uuid4()}.jpg"


class FitlabSqlCase(RankSqlCase):
    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with _rolled_back() as conn:
            if conn.execute("SELECT to_regclass('public.inbox_items')").fetchone()[0] is None:
                raise unittest.SkipTest("db/096 not pasted")

    def token(self, conn: psycopg.Connection) -> str:
        sha = _sha()
        conn.execute("INSERT INTO inbox_tokens (token_sha256, label, is_test) VALUES (%s, 'tests_live', true)", (sha,))
        return sha

    def receive(self, conn: psycopg.Connection, sha: str, kind: str, **kw) -> dict:
        return conn.execute(
            "SELECT inbox_receive(%s, %s, %s, %s::jsonb, %s, %s, %s, %s)",
            (sha, kind, kw.get("url"), kw.get("page"), kw.get("path"), kw.get("w"), kw.get("h"), kw.get("signed"))
        ).fetchone()[0]


class Bucket(FitlabSqlCase):
    """The dashboard-made bucket (owner, Nov 30), as db/096 asserts it: read over DATABASE_URL."""

    def test_private_with_exactly_the_owner_policies(self) -> None:
        """db/096: the owner read alone; db/097 adds the owner upload (uploads/ only); db/098 the owner pieces (pieces/ only)."""
        with _rolled_back() as conn:
            self.assertEqual(conn.execute("SELECT public FROM storage.buckets WHERE id = 'fitlab'").fetchone(), (False,))
            rows = conn.execute("""
                SELECT policyname, cmd, roles::text, coalesce(qual, with_check) FROM pg_policies
                 WHERE schemaname = 'storage' AND tablename = 'objects'
                   AND (coalesce(qual, '') || ' ' || coalesce(with_check, '')) LIKE '%''fitlab''%'
                 ORDER BY cmd""").fetchall()
            upload = conn.execute("SELECT to_regprocedure('public.inbox_upload(text, integer, integer, text, text)')").fetchone()[0]
            pieces = conn.execute("SELECT to_regclass('public.pieces')").fetchone()[0]
            want = ["SELECT"] + (["INSERT"] if upload else []) + (["INSERT"] if pieces else [])
            self.assertEqual(sorted(r[1] for r in rows), sorted(want), rows)
            for name, cmd, roles, cond in rows:  # the dashboard appends a suffix to each name
                self.assertEqual(roles, "{authenticated}")
                self.assertIn("is_owner()", cond)
                if cmd == "SELECT":
                    self.assertTrue(name.startswith("fitlab owner read"), name)
                elif name.startswith("fitlab owner upload"):
                    self.assertIn("'uploads/%'", cond)
                else:
                    self.assertTrue(name.startswith("fitlab owner pieces"), name)
                    self.assertIn("'pieces/%'", cond)


class Access(FitlabSqlCase):
    TABLES = ("size_profiles", "inbox_tokens", "inbox_items", "inbox_item_events", "extractions",
              "extraction_items", "extraction_box_edits")

    def test_grants(self) -> None:
        with _rolled_back() as conn:
            def priv(role: str, table: str, p: str) -> bool:
                return conn.execute("SELECT has_table_privilege(%s, %s, %s)", (role, f"public.{table}", p)).fetchone()[0]
            for t in self.TABLES:
                self.assertFalse(priv("anon", t, "SELECT"), t)
                self.assertTrue(priv("authenticated", t, "SELECT"), t)
                self.assertTrue(priv("valemont_readonly", t, "SELECT"), t)
                self.assertFalse(priv("authenticated", t, "DELETE"), t)
                self.assertEqual(priv("authenticated", t, "INSERT"),
                                 t in ("size_profiles", "inbox_tokens", "extraction_box_edits"), t)
            fn = "public.inbox_receive(text, text, text, jsonb, text, integer, integer, text)"
            for role, can in (("anon", False), ("authenticated", False), ("valemont_readonly", False), ("service_role", True)):
                self.assertEqual(conn.execute("SELECT has_function_privilege(%s, %s, 'EXECUTE')", (role, fn)).fetchone()[0],
                                 can, role)
                self.assertEqual(conn.execute("SELECT has_function_privilege(%s, 'public.inbox_token_check(text)', 'EXECUTE')",
                                              (role,)).fetchone()[0], can, role)

    def test_the_owner_writes_a_real_profile_but_never_a_test_one_and_never_edits(self) -> None:
        with _rolled_back() as conn:
            conn.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (str(self.owner),))
            conn.execute("SET LOCAL ROLE authenticated")
            before = conn.execute("SELECT coalesce(max(version), 0) FROM size_profiles WHERE NOT is_test").fetchone()[0]
            pid, v = conn.execute("INSERT INTO size_profiles (profile, version) VALUES (%s, 1) RETURNING id, version",
                                  (PROFILE,)).fetchone()
            self.assertEqual(v, before + 1)
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                with conn.transaction():
                    conn.execute("UPDATE size_profiles SET profile = profile WHERE id = %s", (pid,))
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                with conn.transaction():
                    conn.execute("INSERT INTO size_profiles (profile, version, is_test) VALUES (%s, 1, true)", (PROFILE,))


class Inbox(FitlabSqlCase):
    def test_an_image_queues_one_job_and_the_job_detects_it_once(self) -> None:
        with _rolled_back() as conn:
            sha = self.token(conn)
            r = self.receive(conn, sha, "image", path=_path(), w=724, h=1568, signed=SIGNED)
            self.assertEqual((r["ok"], r["status"]), (True, "queued"))
            item_id = int(r["id"])
            jobs = conn.execute("SELECT payload FROM job_queue WHERE kind = 'vision_detect' AND (payload->>'item_id')::bigint = %s",
                                (item_id,)).fetchall()
            self.assertEqual([j[0]["image_url"] for j in jobs], [SIGNED])

            coat = {"kind": "clothing", "category": "chore coat", "slot": None, "attributes": {"color": "olive"},
                    "brand_guess": None, "confidence": {"kind": 0.9}, "box": [145, 313, 579, 815]}
            shoe = {**coat, "kind": "footwear", "category": "sneaker", "box": [200, 1400, 500, 1550]}
            items, _ = vision.scene_items({"items": [coat, shoe]}, 724, 1568, slots.slot_for)
            fake = lambda image, schema, purpose: vision.Analysis(schema, "claude-sonnet-5-5", {"items": []}, items, None)

            run = detect_job.detect_job(jobs[0][0], analyze=fake, conn=conn)
            self.assertEqual((run.outcome, run.items), ("detected", 2))
            ext = conn.execute("SELECT is_test, width, height, item_count, storage_path FROM extractions WHERE id = %s",
                               (run.extraction_id,)).fetchone()
            self.assertEqual(ext[:4], (True, 724, 1568, 2))
            got = conn.execute("SELECT kind, slot, x0, y0, x1, y1, is_test FROM extraction_items WHERE extraction_id = %s ORDER BY idx",
                               (run.extraction_id,)).fetchall()
            self.assertEqual(got, [("clothing", "outer", 200, 200, 800, 520, True), ("footwear", "shoes", 276, 893, 691, 989, True)])
            self.assertEqual(conn.execute("SELECT status FROM inbox_item_events WHERE item_id = %s ORDER BY id DESC LIMIT 1",
                                          (item_id,)).fetchone()[0], "detected")
            again = detect_job.detect_job(jobs[0][0], analyze=fake, conn=conn)
            self.assertEqual((again.outcome, again.extraction_id), ("already detected", run.extraction_id))

    def test_a_failure_is_an_event_with_its_reason(self) -> None:
        with _rolled_back() as conn:
            sha = self.token(conn)
            item_id = int(self.receive(conn, sha, "image", path=_path(), w=724, h=1568, signed=SIGNED)["id"])
            with self.assertRaises(vision.VisionError):
                detect_job.detect_job({"item_id": item_id, "image_url": SIGNED}, conn=conn,
                                      analyze=lambda *a, **k: (_ for _ in ()).throw(vision.VisionError("no usable answer")))
            status, reason = conn.execute("SELECT status, reason FROM inbox_item_events WHERE item_id = %s ORDER BY id DESC LIMIT 1",
                                          (item_id,)).fetchone()
            self.assertEqual(status, "failed")
            self.assertIn("no usable answer", reason)

    def test_links_and_pages_wait_for_ingest_and_refusals_say_why(self) -> None:
        with _rolled_back() as conn:
            sha = self.token(conn)
            self.assertEqual(self.receive(conn, sha, "url", url="https://www.dxl.com/p/x")["status"], "waiting_ingest")
            self.assertEqual(self.receive(conn, sha, "page", url="https://skims.com/products/x",
                                          page='{"jsonld": []}')["status"], "waiting_ingest")
            self.assertEqual(self.receive(conn, _sha(), "url", url="https://a.b/c")["reason"], "unknown")
            conn.execute("UPDATE inbox_tokens SET revoked_at = now() WHERE token_sha256 = %s", (sha,))
            self.assertEqual(self.receive(conn, sha, "url", url="https://a.b/c")["reason"], "revoked")
            self.assertEqual(conn.execute("SELECT inbox_token_check(%s)", (sha,)).fetchone()[0]["reason"], "revoked")

    def test_ctx_fitlab_answers_its_keys(self) -> None:
        with _rolled_back() as conn:
            ctx = conn.execute("SELECT ctx_fitlab()").fetchone()[0]
            self.assertEqual(set(ctx), {"about", "size_profile", "recent_inspo"})
            self.assertEqual(ledger.VISION_DETECT_KIND, "vision_detect")




class AppUpload(FitlabSqlCase):
    """db/097: the owner's in-app upload (6.1b)."""

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with _rolled_back() as conn:
            if conn.execute("SELECT to_regprocedure('public.inbox_upload(text, integer, integer, text, text)')").fetchone()[0] is None:
                raise unittest.SkipTest("db/097 not pasted")

    def test_the_owner_uploads_and_one_job_is_queued(self) -> None:
        with _rolled_back() as conn:
            conn.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (str(self.owner),))
            path = f"uploads/{uuid.uuid4()}.jpg"
            item_id = conn.execute("SELECT inbox_upload(%s, 724, 1568, %s)", (path, SIGNED)).fetchone()[0]
            row = conn.execute("SELECT source, kind, token_id, is_test, storage_path FROM inbox_items WHERE id = %s",
                               (item_id,)).fetchone()
            self.assertEqual(row, ("app", "image", None, False, path))
            jobs = conn.execute("SELECT payload FROM job_queue WHERE kind = 'vision_detect' AND (payload->>'item_id')::bigint = %s",
                                (item_id,)).fetchall()
            self.assertEqual([j[0]["image_url"] for j in jobs], [SIGNED])

    def test_only_the_owner_and_never_anon(self) -> None:
        with _rolled_back() as conn:
            fn = "public.inbox_upload(text, integer, integer, text, text)"
            self.assertFalse(conn.execute("SELECT has_function_privilege('anon', %s, 'EXECUTE')", (fn,)).fetchone()[0])
            self.assertFalse(conn.execute("SELECT has_table_privilege('authenticated', 'public.inbox_items', 'INSERT')").fetchone()[0])
            conn.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (str(uuid.uuid4()),))
            with self.assertRaises(psycopg.errors.RaiseException):
                with conn.transaction():
                    conn.execute("SELECT inbox_upload(%s, 10, 10, %s)", (f"uploads/{uuid.uuid4()}.jpg", SIGNED))


class Pieces(FitlabSqlCase):
    """db/098: pieces, their images and snapshots, saved together by the owner."""

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with _rolled_back() as conn:
            if conn.execute("SELECT to_regclass('public.pieces')").fetchone()[0] is None:
                raise unittest.SkipTest("db/098 not pasted")

    LINK = {"source": "link", "kind": "clothing", "slot": "outer", "category": "chore coat", "title": "tests_live coat",
            "url": None, "domain": "tests-live.invalid"}

    def test_a_link_piece_with_its_images_and_snapshot(self) -> None:
        with _rolled_back() as conn:
            conn.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (str(self.owner),))
            d = f"pieces/{uuid.uuid4()}/"
            piece = dict(self.LINK, url=f"https://tests-live.invalid/p/{uuid.uuid4()}")
            pid = conn.execute("SELECT piece_save(%s::jsonb, %s::jsonb, %s::jsonb)", (
                psycopg.types.json.Json(piece), psycopg.types.json.Json([{"storage_path": d + "0.jpg"}, {"storage_path": d + "1.webp"}]),
                psycopg.types.json.Json({"step": "jsonld", "http_status": 200, "price": 128, "currency": "USD",
                                         "sizes": [{"label": "4XLT", "available": True}]}))).fetchone()[0]
            self.assertEqual(conn.execute("SELECT slot, status, is_test FROM pieces WHERE id = %s", (pid,)).fetchone(), ("outer", "want", False))
            self.assertEqual(conn.execute("SELECT count(*) FROM piece_images WHERE piece_id = %s", (pid,)).fetchone()[0], 2)
            self.assertEqual(conn.execute("SELECT step, price FROM piece_snapshots WHERE piece_id = %s", (pid,)).fetchone()[:1], ("jsonld",))
            with self.assertRaises(psycopg.errors.UniqueViolation):
                with conn.transaction():
                    conn.execute("SELECT piece_save(%s::jsonb, '[]', '{\"step\": \"jsonld\"}')", (psycopg.types.json.Json(piece),))

    def test_grants_and_the_owner_only(self) -> None:
        with _rolled_back() as conn:
            for t in ("pieces", "piece_images", "piece_snapshots"):
                self.assertFalse(conn.execute("SELECT has_table_privilege('anon', %s, 'SELECT')", (f"public.{t}",)).fetchone()[0])
                self.assertFalse(conn.execute("SELECT has_table_privilege('authenticated', %s, 'INSERT')", (f"public.{t}",)).fetchone()[0])
                self.assertTrue(conn.execute("SELECT has_table_privilege('valemont_readonly', %s, 'SELECT')", (f"public.{t}",)).fetchone()[0])
            self.assertFalse(conn.execute("SELECT has_column_privilege('authenticated', 'public.pieces', 'url', 'UPDATE')").fetchone()[0])
            self.assertTrue(conn.execute("SELECT has_column_privilege('authenticated', 'public.pieces', 'status', 'UPDATE')").fetchone()[0])
            conn.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (str(uuid.uuid4()),))
            with self.assertRaises(psycopg.errors.RaiseException):
                with conn.transaction():
                    conn.execute("SELECT piece_save(%s::jsonb, '[]', '{\"step\": \"manual\"}')",
                                 (psycopg.types.json.Json(dict(self.LINK, url="https://tests-live.invalid/x")),))


class FitsAndFinder(FitlabSqlCase):
    """db/099: fits saved as versions (with each piece's slot), cutouts, and the finder's records."""

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with _rolled_back() as conn:
            if conn.execute("SELECT to_regclass('public.fits')").fetchone()[0] is None:
                raise unittest.SkipTest("db/099 not pasted")

    def piece(self, conn, slot: str, price: float) -> int:
        J = psycopg.types.json.Json
        return conn.execute("SELECT piece_save(%s::jsonb, '[]', %s::jsonb)", (
            J({"source": "link", "kind": "clothing", "slot": slot, "category": slot, "domain": "tests-live.invalid",
               "url": f"https://tests-live.invalid/{uuid.uuid4()}"}),
            J({"step": "jsonld", "price": price, "currency": "USD"}))).fetchone()[0]

    def test_a_fit_and_its_versions(self) -> None:
        J = psycopg.types.json.Json
        with _rolled_back() as conn:
            conn.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (str(self.owner),))
            a, b = self.piece(conn, "outer", 128), self.piece(conn, "shoes", 42)
            lay = [{"piece_id": a, "x": 300, "y": 250, "w": 420}, {"piece_id": b, "x": 500, "y": 850, "w": 260, "rot": 10}]
            r = conn.execute("SELECT fit_save(NULL, 'tests_live fit', ARRAY['weekend'], ARRAY['winter'], %s::jsonb, 'wood')",
                             (J(lay),)).fetchone()[0]
            fit = r["fit_id"]
            self.assertEqual(r["version"], 1)
            total, cur, layout = conn.execute("SELECT total, currency, layout FROM fit_versions WHERE fit_id = %s", (fit,)).fetchone()
            self.assertEqual((float(total), cur, [e["slot"] for e in layout]), (170.0, "USD", ["outer", "shoes"]))
            r2 = conn.execute("SELECT fit_save(%s, 'tests_live fit', '{}', '{}', %s::jsonb, 'bg')", (fit, J(lay[:1]))).fetchone()[0]
            self.assertEqual(r2["version"], 2)
            self.assertEqual(conn.execute("SELECT count(*) FROM fit_versions WHERE fit_id = %s", (fit,)).fetchone()[0], 2)

    def test_grants(self) -> None:
        with _rolled_back() as conn:
            def can(role, obj, p):
                return conn.execute("SELECT has_table_privilege(%s, %s, %s)", (role, f"public.{obj}", p)).fetchone()[0]
            for t in ("fits", "fit_versions", "piece_cutouts", "serp_calls", "finder_searches"):
                self.assertFalse(can("anon", t, "SELECT"), t)
                self.assertTrue(can("valemont_readonly", t, "SELECT"), t)
                self.assertFalse(can("authenticated", t, "DELETE"), t)
            self.assertFalse(can("authenticated", "fits", "INSERT"))
            self.assertFalse(can("authenticated", "fit_versions", "INSERT"))
            self.assertTrue(can("authenticated", "serp_calls", "INSERT"))
            self.assertFalse(can("authenticated", "serp_calls", "UPDATE"))


if __name__ == "__main__":
    unittest.main()
