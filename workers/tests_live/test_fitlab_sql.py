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
            # db/096's keys stay; db/100 adds style_dna, rack and recent_fits (Style100 checks the full set).
            self.assertLessEqual({"about", "size_profile", "recent_inspo"}, set(ctx))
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


class Style100(FitlabSqlCase):
    """db/100 (Fit Lab 6.5): references, Style DNA's queue and cap, builds and their
    choices, colour checks, and ctx_fitlab. Real rows only inside the rolled-back
    transaction, read back by id."""

    TABLES = ("style_ref_marks", "style_dna", "fit_builds", "fit_build_choices", "colour_checks")

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with _rolled_back() as conn:
            if conn.execute("SELECT to_regclass('public.style_dna')").fetchone()[0] is None:
                raise unittest.SkipTest("db/100 not pasted")

    J = staticmethod(psycopg.types.json.Json)

    def owner_session(self, conn) -> None:
        conn.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (str(self.owner),))

    def piece(self, conn, slot: str, status: str = "want") -> int:
        pid = conn.execute("SELECT piece_save(%s::jsonb, '[]', '{\"step\": \"manual\"}')", (self.J(
            {"source": "link", "kind": "clothing", "slot": slot, "category": slot, "status": status,
             "domain": "tests-live.invalid", "url": f"https://tests-live.invalid/{uuid.uuid4()}"}),)).fetchone()[0]
        return pid

    def reference(self, conn, slots: tuple[str, ...]) -> tuple[int, int, list[int]]:
        """A real uploaded image, detected: (inbox item, extraction, item ids)."""
        path = f"uploads/{uuid.uuid4()}.jpg"
        item = conn.execute("SELECT inbox_upload(%s, 724, 1568, %s)", (path, SIGNED)).fetchone()[0]
        ext = conn.execute(
            "INSERT INTO extractions (source, inbox_item_id, storage_path, width, height, schema, model, result, item_count)"
            " VALUES ('inbox', %s, %s, 724, 1568, 'scene_items', 'x', '{}', %s) RETURNING id", (item, path, len(slots))).fetchone()[0]
        ids = [conn.execute(
            "INSERT INTO extraction_items (extraction_id, idx, kind, category, slot, x0, y0, x1, y1)"
            " VALUES (%s, %s, 'clothing', %s, %s, 1, 1, 9, 9) RETURNING id", (ext, i, s, s)).fetchone()[0]
            for i, s in enumerate(slots)]
        return item, ext, ids

    def queued(self, conn) -> list[tuple]:
        return conn.execute("SELECT id, run_after FROM job_queue WHERE kind = 'style_dna' AND status = 'queued'").fetchall()

    def test_grants_and_policies(self) -> None:
        with _rolled_back() as conn:
            def can(role, obj, p):
                return conn.execute("SELECT has_table_privilege(%s, %s, %s)", (role, f"public.{obj}", p)).fetchone()[0]
            for t in self.TABLES:
                self.assertFalse(can("anon", t, "SELECT"), t)
                self.assertTrue(can("authenticated", t, "SELECT"), t)
                self.assertTrue(can("valemont_readonly", t, "SELECT"), t)
                self.assertFalse(can("authenticated", t, "UPDATE"), t)
                self.assertFalse(can("authenticated", t, "DELETE"), t)
                self.assertEqual(can("authenticated", t, "INSERT"), t != "style_dna", t)
            self.assertTrue(can("valemont_readonly", "v_style_refs", "SELECT"))
            self.assertFalse(can("anon", "v_style_refs", "SELECT"))

    def test_a_mark_queues_one_debounced_job(self) -> None:
        with _rolled_back() as conn:
            self.owner_session(conn)
            item, _, _ = self.reference(conn, ("top",))
            conn.execute("INSERT INTO style_ref_marks (inbox_item_id, is_on) VALUES (%s, true)", (item,))
            conn.execute("INSERT INTO style_ref_marks (inbox_item_id, is_on) VALUES (%s, false)", (item,))
            jobs = self.queued(conn)
            self.assertEqual(len(jobs), 1, jobs)
            gap = conn.execute("SELECT extract(epoch FROM %s - now())", (jobs[0][1],)).fetchone()[0]
            today = conn.execute("SELECT count(*) FROM style_dna WHERE NOT is_test AND (created_at AT TIME ZONE 'America/Chicago')::date = owner_today()").fetchone()[0]
            if today < 4:
                self.assertAlmostEqual(float(gap), 1200, delta=5)
            self.assertEqual(conn.execute("SELECT count(*) FROM v_style_refs WHERE inbox_item_id = %s", (item,)).fetchone()[0], 0)

    def _fill_today(self, conn) -> None:
        today = conn.execute("SELECT count(*) FROM style_dna WHERE NOT is_test AND (created_at AT TIME ZONE 'America/Chicago')::date = owner_today()").fetchone()[0]
        for _ in range(4 - today):
            conn.execute("INSERT INTO style_dna (summary, palette, silhouettes, staples, sources, model)"
                         " VALUES ('tests_live', '[]', '{}', '{}', '{}', 'x')")

    def test_the_fifth_rebuild_of_a_day_is_refused(self) -> None:
        with _rolled_back() as conn:
            self._fill_today(conn)
            with self.assertRaisesRegex(psycopg.errors.RaiseException, "4 rebuilds"):
                with conn.transaction():
                    conn.execute("INSERT INTO style_dna (summary, palette, silhouettes, staples, sources, model)"
                                 " VALUES ('tests_live', '[]', '{}', '{}', '{}', 'x')")

    def test_past_the_cap_the_job_waits_for_tomorrow(self) -> None:
        with _rolled_back() as conn:
            self._fill_today(conn)
            self.owner_session(conn)
            self.piece(conn, "top")
            nxt, midnight = conn.execute(
                "SELECT style_dna_next_run(), ((owner_today() + 1)::timestamp AT TIME ZONE 'America/Chicago')").fetchone()
            self.assertGreater(nxt, midnight)
            self.assertEqual([j[1] for j in self.queued(conn)], [nxt])

    def test_a_choice_must_fit_the_slot(self) -> None:
        with _rolled_back() as conn:
            self.owner_session(conn)
            _, ext, (top, shoes) = self.reference(conn, ("top", "shoes"))
            _, other_ext, (other,) = self.reference(conn, ("top",))
            tee, boot, old = self.piece(conn, "top"), self.piece(conn, "shoes", "owned"), self.piece(conn, "top")
            conn.execute("UPDATE pieces SET status = 'archived' WHERE id = %s", (old,))
            build = conn.execute("INSERT INTO fit_builds (extraction_id, rows, model) VALUES (%s, %s, 'x') RETURNING id", (
                ext, self.J([{"item_id": top, "piece_id": tee, "alternates": [], "reason": "r"},
                             {"item_id": shoes, "piece_id": None, "alternates": [], "reason": "r"}]))).fetchone()[0]
            conn.execute("INSERT INTO fit_build_choices (build_id, item_id, piece_id, excluded) VALUES (%s, %s, %s, false)", (build, shoes, boot))
            conn.execute("INSERT INTO fit_build_choices (build_id, item_id, piece_id, excluded) VALUES (%s, %s, NULL, true)", (build, top))
            for item, piece in ((top, boot), (top, old), (other, tee)):
                with self.assertRaises(psycopg.errors.RaiseException, msg=(item, piece)):
                    with conn.transaction():
                        conn.execute("INSERT INTO fit_build_choices (build_id, item_id, piece_id, excluded) VALUES (%s, %s, %s, false)",
                                     (build, item, piece))
            with self.assertRaises(psycopg.errors.RaiseException):  # a build row naming a piece from another slot
                with conn.transaction():
                    conn.execute("INSERT INTO fit_builds (extraction_id, rows, model) VALUES (%s, %s, 'x')", (
                        ext, self.J([{"item_id": shoes, "piece_id": tee, "alternates": [], "reason": "r"}])))
            self.assertEqual(conn.execute("SELECT is_test FROM fit_builds WHERE id = %s", (build,)).fetchone()[0], False)
            del other_ext

    def test_colour_check_shape(self) -> None:
        with _rolled_back() as conn:
            self.owner_session(conn)
            a, b = self.piece(conn, "top"), self.piece(conn, "bottom")
            ok = {"verdict": "close", "summary": "s", "pieces": [], "fixes": []}
            conn.execute("INSERT INTO colour_checks (piece_ids, result, model) VALUES (%s, %s, 'x')", ([a, b], self.J(ok)))
            bad = [
                ([a, b], dict(ok, verdict="ok"), None, None),
                ([a, b], dict(ok, fixes=[{}, {}, {}, {}]), None, None),
                ([a], ok, None, None),
                ([a, b], ok, 1, None),
            ]
            for ids, result, fit, version in bad:
                with self.assertRaises((psycopg.errors.CheckViolation, psycopg.errors.RaiseException), msg=result):
                    with conn.transaction():
                        conn.execute("INSERT INTO colour_checks (piece_ids, result, model, fit_id, fit_version) VALUES (%s, %s, 'x', %s, %s)",
                                     (ids, self.J(result), fit, version))

    def test_the_job_reads_and_writes_on_its_own_rows(self) -> None:
        """The worker's SQL end to end, with a fake model: 3 real references and 3 Rack pieces
        made inside the rolled-back transaction, read back by style_dna_inputs, written once."""
        from types import SimpleNamespace
        import json as _json
        from fitlab import style_dna
        answer = {"summary": "tests_live style.", "palette": [{"name": "olive", "hex": "#5b6b3a"}],
                  "silhouettes": ["boxy"], "staples": ["tee"]}

        def fake(**kw):
            kw["on_recorded"](None, "claude-sonnet-5-5", 0)
            return SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text=_json.dumps(answer))])
        with _rolled_back() as conn:
            if conn.execute("SELECT style_dna_today()").fetchone()[0] >= 4:
                self.skipTest("4 real rebuilds already today")
            self.owner_session(conn)
            for _ in range(3):
                item, _, _ = self.reference(conn, ("outer",))
                conn.execute("INSERT INTO style_ref_marks (inbox_item_id, is_on) VALUES (%s, true)", (item,))
                self.piece(conn, "top")
            inputs = ledger.style_dna_inputs(conn=conn)
            self.assertGreaterEqual(len(inputs.refs), 3)
            self.assertGreaterEqual(len(inputs.pieces), 3)
            run = style_dna.build_job({}, complete=fake, conn=conn)
            self.assertEqual(run.outcome, "written")
            self.assertEqual(conn.execute("SELECT ctx_fitlab() -> 'style_dna' ->> 'summary'").fetchone()[0], "tests_live style.")

    def test_a_reference_detected_late_queues_the_job(self) -> None:
        """Marked at upload, before detection: the extraction landing queues Style DNA again."""
        with _rolled_back() as conn:
            self.owner_session(conn)
            path = f"uploads/{uuid.uuid4()}.jpg"
            item = conn.execute("SELECT inbox_upload(%s, 724, 1568, %s)", (path, SIGNED)).fetchone()[0]
            conn.execute("INSERT INTO style_ref_marks (inbox_item_id, is_on) VALUES (%s, true)", (item,))
            conn.execute("DELETE FROM job_queue WHERE kind = 'style_dna' AND status = 'queued'")
            conn.execute(
                "INSERT INTO extractions (source, inbox_item_id, storage_path, width, height, schema, model, result, item_count)"
                " VALUES ('inbox', %s, %s, 724, 1568, 'scene_items', 'x', '{}', 0)", (item, path))
            self.assertEqual(len(self.queued(conn)), 1)

    def test_ctx_fitlab_lists_the_5_latest_fits(self) -> None:
        with _rolled_back() as conn:
            self.owner_session(conn)
            a, b = self.piece(conn, "top"), self.piece(conn, "bottom")
            lay = self.J([{"piece_id": a, "x": 300, "y": 300, "w": 300}, {"piece_id": b, "x": 600, "y": 700, "w": 300}])
            for n in range(6):
                conn.execute("SELECT fit_save(NULL, %s, '{}', '{}', %s::jsonb, 'bg')", (f"tests_live {n}", lay))
            self.assertEqual(conn.execute("SELECT jsonb_array_length(ctx_fitlab() -> 'recent_fits')").fetchone()[0], 5)

    def test_ctx_fitlab_keys_and_time(self) -> None:
        with _rolled_back() as conn:
            for _ in range(3):
                t = conn.execute("SELECT clock_timestamp()").fetchone()[0]
                keys = conn.execute("SELECT array(SELECT jsonb_object_keys(ctx_fitlab()) ORDER BY 1)").fetchone()[0]
                ms = conn.execute("SELECT extract(epoch FROM clock_timestamp() - %s) * 1000", (t,)).fetchone()[0]
                self.assertLess(float(ms), 150)
            self.assertEqual(keys, ["about", "rack", "recent_fits", "recent_inspo", "size_profile", "style_dna"])


class Things101(FitlabSqlCase):
    """db/101: Spaces & Gear, the non-clothing things kept from Inspo. Rolled back, read by id."""

    J = staticmethod(psycopg.types.json.Json)

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with _rolled_back() as conn:
            if conn.execute("SELECT to_regclass('public.things')").fetchone()[0] is None:
                raise unittest.SkipTest("db/101 not pasted")

    LINK = {"source": "link", "kind": "lighting", "shelf": "spaces", "category": "floor lamp", "title": "tests_live lamp",
            "domain": "tests-live.invalid"}

    def item(self, conn, kind: str, slot: str | None = None) -> tuple[int, str]:
        path = f"uploads/{uuid.uuid4()}.jpg"
        up = conn.execute("SELECT inbox_upload(%s, 724, 1568, %s)", (path, SIGNED)).fetchone()[0]
        ext = conn.execute(
            "INSERT INTO extractions (source, inbox_item_id, storage_path, width, height, schema, model, result, item_count)"
            " VALUES ('inbox', %s, %s, 724, 1568, 'scene_items', 'x', '{}', 1) RETURNING id", (up, path)).fetchone()[0]
        return conn.execute("INSERT INTO extraction_items (extraction_id, idx, kind, category, slot, x0, y0, x1, y1)"
                            " VALUES (%s, 0, %s, 'x', %s, 1, 1, 9, 9) RETURNING id", (ext, kind, slot)).fetchone()[0], path

    def test_a_link_thing_with_its_images_and_price(self) -> None:
        with _rolled_back() as conn:
            conn.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (str(self.owner),))
            d = f"pieces/{uuid.uuid4()}/"
            thing = dict(self.LINK, url=f"https://tests-live.invalid/t/{uuid.uuid4()}")
            tid = conn.execute("SELECT thing_save(%s::jsonb, %s::jsonb, %s::jsonb)", (
                self.J(thing), self.J([{"storage_path": d + "0.jpg"}]),
                self.J({"step": "jsonld", "http_status": 200, "price": 249, "currency": "USD"}))).fetchone()[0]
            self.assertEqual(conn.execute("SELECT shelf, status, is_test FROM things WHERE id = %s", (tid,)).fetchone(), ("spaces", "want", False))
            self.assertEqual(conn.execute("SELECT price FROM thing_snapshots WHERE thing_id = %s", (tid,)).fetchone()[0], 249)
            with self.assertRaises(psycopg.errors.UniqueViolation):
                with conn.transaction():
                    conn.execute("SELECT thing_save(%s::jsonb, '[]', '{\"step\": \"jsonld\"}')", (self.J(thing),))
            conn.execute("UPDATE things SET shelf = 'gear', status = 'owned' WHERE id = %s", (tid,))
            for sql in ("UPDATE things SET url = 'https://a.b/c' WHERE id = %s", "DELETE FROM things WHERE id = %s"):
                with self.assertRaises(psycopg.errors.RaiseException):
                    with conn.transaction():
                        conn.execute(sql, (tid,))

    def test_a_screenshot_thing_only_from_a_non_clothing_item_of_its_kind(self) -> None:
        with _rolled_back() as conn:
            conn.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (str(self.owner),))
            lamp, path = self.item(conn, "lighting")
            tid = conn.execute("SELECT thing_save(%s::jsonb, %s::jsonb, '{\"step\": \"screenshot\"}')", (
                self.J({"source": "screenshot", "kind": "lighting", "shelf": "spaces", "category": "floor lamp", "extraction_item_id": lamp}),
                self.J([{"storage_path": path, "crop": [1, 1, 9, 9]}]))).fetchone()[0]
            self.assertEqual(conn.execute("SELECT x1 FROM thing_images WHERE thing_id = %s", (tid,)).fetchone()[0], 9)
            coat, cpath = self.item(conn, "clothing", "outer")
            for thing, imgs in (
                ({"source": "screenshot", "kind": "lighting", "shelf": "spaces", "category": "x", "extraction_item_id": coat}, [{"storage_path": cpath}]),
                ({"source": "screenshot", "kind": "electronics", "shelf": "gear", "category": "x", "extraction_item_id": lamp}, [{"storage_path": path}]),
                (dict(self.LINK, url="https://tests-live.invalid/k", kind="clothing"), []),
                (dict(self.LINK, url="https://tests-live.invalid/s", shelf="garage"), []),
            ):
                with self.assertRaises((psycopg.errors.RaiseException, psycopg.errors.CheckViolation), msg=thing):
                    with conn.transaction():
                        conn.execute("SELECT thing_save(%s::jsonb, %s::jsonb, '{\"step\": \"screenshot\"}')", (self.J(thing), self.J(imgs)))

    def test_a_screenshot_added_to_a_piece_already_on_the_rack(self) -> None:
        """Owner, Dec 1: linked to the piece, then its price and sizes as a new snapshot and its photo."""
        with _rolled_back() as conn:
            conn.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (str(self.owner),))
            piece = conn.execute("SELECT piece_save(%s::jsonb, '[]', '{\"step\": \"og\"}')", (self.J(
                {"source": "link", "kind": "clothing", "slot": "outer", "category": "coat", "domain": "tests-live.invalid",
                 "url": f"https://tests-live.invalid/{uuid.uuid4()}"}),)).fetchone()[0]
            other = conn.execute("SELECT piece_save(%s::jsonb, '[]', '{\"step\": \"og\"}')", (self.J(
                {"source": "link", "kind": "clothing", "slot": "top", "category": "tee", "domain": "tests-live.invalid",
                 "url": f"https://tests-live.invalid/{uuid.uuid4()}"}),)).fetchone()[0]
            up = conn.execute("SELECT inbox_upload(%s, 724, 1568, %s)", (f"uploads/{uuid.uuid4()}.jpg", SIGNED)).fetchone()[0]
            conn.execute("SELECT piece_attach_upload(%s, %s)", (piece, up))
            conn.execute("SELECT piece_add_from_upload(%s, %s, %s::jsonb, true, '[100, 100, 900, 700]')", (
                piece, up, self.J({"price": 168, "currency": "USD", "sizes": [{"label": "3XLT", "available": True}]})))
            self.assertEqual(conn.execute("SELECT price FROM piece_snapshots WHERE piece_id = %s AND step = 'screenshot'", (piece,)).fetchone()[0], 168)
            self.assertEqual(conn.execute("SELECT count(*) FROM piece_images WHERE piece_id = %s", (piece,)).fetchone()[0], 1)
            with self.assertRaises(psycopg.errors.RaiseException):
                with conn.transaction():
                    conn.execute("SELECT piece_add_from_upload(%s, %s, NULL, true, NULL)", (other, up))

    def test_grants(self) -> None:
        with _rolled_back() as conn:
            def can(role, obj, p):
                return conn.execute("SELECT has_table_privilege(%s, %s, %s)", (role, f"public.{obj}", p)).fetchone()[0]
            for t in ("things", "thing_images", "thing_snapshots"):
                self.assertFalse(can("anon", t, "SELECT"), t)
                self.assertFalse(can("authenticated", t, "INSERT"), t)
                self.assertFalse(can("authenticated", t, "DELETE"), t)
                self.assertTrue(can("valemont_readonly", t, "SELECT"), t)
            self.assertTrue(conn.execute("SELECT has_column_privilege('authenticated', 'public.things', 'shelf', 'UPDATE')").fetchone()[0])
            self.assertFalse(conn.execute("SELECT has_column_privilege('authenticated', 'public.things', 'url', 'UPDATE')").fetchone()[0])
            fn = "public.thing_save(jsonb, jsonb, jsonb, text)"
            self.assertFalse(conn.execute("SELECT has_function_privilege('anon', %s, 'EXECUTE')", (fn,)).fetchone()[0])


class Compare107(FitlabSqlCase):
    """db/107: a fit compared against an Inspo image. Rolled back, read by id."""

    J = staticmethod(psycopg.types.json.Json)

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with _rolled_back() as conn:
            if not conn.execute("SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'"
                                " AND table_name = 'fits' AND column_name = 'inspo_extraction_id')").fetchone()[0]:
                raise unittest.SkipTest("db/107 not pasted")

    def inspo(self, conn, schema: str = "scene_items") -> int:
        path = f"uploads/{uuid.uuid4()}.jpg"
        up = conn.execute("SELECT inbox_upload(%s, 724, 1568, %s)", (path, SIGNED)).fetchone()[0]
        return conn.execute(
            "INSERT INTO extractions (source, inbox_item_id, storage_path, width, height, schema, model, result, item_count)"
            " VALUES ('inbox', %s, %s, 724, 1568, %s, 'x', '{}', 0) RETURNING id", (up, path, schema)).fetchone()[0]

    def test_a_fit_keeps_its_inspo_and_the_owner_changes_it(self) -> None:
        with _rolled_back() as conn:
            conn.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (str(self.owner),))
            piece = conn.execute("SELECT piece_save(%s::jsonb, '[]', '{\"step\": \"manual\"}')", (self.J(
                {"source": "link", "kind": "clothing", "slot": "outer", "category": "coat", "domain": "tests-live.invalid",
                 "url": f"https://tests-live.invalid/{uuid.uuid4()}"}),)).fetchone()[0]
            lay = self.J([{"piece_id": piece, "x": 500, "y": 500, "w": 400}])
            a, b = self.inspo(conn), self.inspo(conn)
            fit = conn.execute("SELECT fit_save(NULL, 'tests_live compare', '{}', '{}', %s::jsonb, 'wood', NULL, %s)",
                               (lay, a)).fetchone()[0]["fit_id"]
            link = lambda: conn.execute("SELECT inspo_extraction_id FROM fits WHERE id = %s", (fit,)).fetchone()[0]  # noqa: E731
            self.assertEqual(link(), a)
            conn.execute("SELECT fit_save(%s, 'tests_live compare', '{}', '{}', %s::jsonb, 'bg')", (fit, lay))
            self.assertEqual(link(), a, "an edit without an inspo keeps it")
            conn.execute("UPDATE fits SET inspo_extraction_id = %s WHERE id = %s", (b, fit))
            self.assertEqual(link(), b)
            conn.execute("UPDATE fits SET inspo_extraction_id = NULL WHERE id = %s", (fit,))
            self.assertIsNone(link())
            slip = self.inspo(conn, "slip")
            for bad in (slip, -1):
                with self.assertRaises(psycopg.errors.RaiseException, msg=bad):
                    with conn.transaction():
                        conn.execute("UPDATE fits SET inspo_extraction_id = %s WHERE id = %s", (bad, fit))

    def test_grants(self) -> None:
        with _rolled_back() as conn:
            col = lambda role, p: conn.execute(  # noqa: E731
                "SELECT has_column_privilege(%s, 'public.fits', 'inspo_extraction_id', %s)", (role, p)).fetchone()[0]
            self.assertTrue(col("authenticated", "UPDATE"))
            self.assertTrue(col("valemont_readonly", "SELECT"))
            self.assertFalse(col("anon", "SELECT"))
            fn = "public.fit_save(bigint, text, text[], text[], jsonb, text, text, bigint)"
            self.assertFalse(conn.execute("SELECT has_function_privilege('anon', %s, 'EXECUTE')", (fn,)).fetchone()[0])
            self.assertTrue(conn.execute("SELECT has_function_privilege('authenticated', %s, 'EXECUTE')", (fn,)).fetchone()[0])
            self.assertEqual(conn.execute("SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace"
                                          " WHERE n.nspname = 'public' AND p.proname = 'fit_save'").fetchone()[0], 1)


if __name__ == "__main__":
    unittest.main()
