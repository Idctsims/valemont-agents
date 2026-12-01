-- db/101_fitlab_things.sql
--
-- Fit Lab: Spaces & Gear (owner, 2026-12-01: "go ahead and do the non clothing
-- items"; docs/fitlab_things.md). The non-clothing things the Inspo Extractor
-- finds (a lamp, a couch, a speaker) kept on two shelves, as the owner's
-- categories put them (fitlab_plan.md §0.3): Spaces and Gear.
--
--   things            app table: one non-clothing thing the owner wants or owns.
--                     kind is detection's (furniture, lighting, decor,
--                     electronics, vehicle, other); shelf is spaces | gear. Made
--                     from a screenshot's non-clothing item (source 'screenshot')
--                     or from a shop link (source 'link', its url unique). The
--                     owner edits only status, shelf, category, title, brand,
--                     color and notes. Archived, never deleted.
--   thing_images      APPEND-ONLY: a link thing's photos are copies under pieces/
--                     (the existing "fitlab owner pieces" policy); a screenshot
--                     thing's is its screenshot with a crop box (0-1000).
--   thing_snapshots   APPEND-ONLY: what was read, when, by which step, and the
--                     price: kept for 6.6's Watch.
--   thing_save()      SECURITY DEFINER, the signed-in owner only (never anon).
--
-- No clothing machinery: no slot, no sizes, no board, not in Style DNA. No
-- storage change (section 0 asserts the same three policies). None of these is
-- a money table. Prerequisites: db/096-098. SUPABASE: paste the whole file and
-- Run. No BEGIN/COMMIT.

-- ===================================================================== 0
-- The bucket and its three policies, unchanged since db/098 (read only).

DO $$
DECLARE
    v_n int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'fitlab' AND public = false) THEN
        RAISE EXCEPTION '101: the fitlab bucket is missing or public';
    END IF;
    SELECT count(*) INTO v_n FROM pg_policies
     WHERE schemaname = 'storage' AND tablename = 'objects'
       AND (coalesce(qual, '') || ' ' || coalesce(with_check, '')) LIKE '%''fitlab''%';
    IF v_n <> 3 THEN
        RAISE EXCEPTION '101: % storage policies reference bucket fitlab; expected exactly 3 (read, upload, pieces)', v_n;
    END IF;
END
$$;

-- ===================================================================== 1
-- Things.

CREATE TABLE IF NOT EXISTS things (
    id                  BIGSERIAL    PRIMARY KEY,
    source              TEXT         NOT NULL CHECK (source IN ('screenshot', 'link')),
    kind                TEXT         NOT NULL CHECK (kind IN ('furniture', 'lighting', 'decor', 'electronics', 'vehicle', 'other')),
    shelf               TEXT         NOT NULL CHECK (shelf IN ('spaces', 'gear')),
    category            TEXT         NOT NULL CHECK (char_length(btrim(category)) BETWEEN 1 AND 80),
    title               TEXT         CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
    brand               TEXT         CHECK (char_length(btrim(brand)) BETWEEN 1 AND 120),
    color               TEXT         CHECK (char_length(btrim(color)) BETWEEN 1 AND 60),
    status              TEXT         NOT NULL DEFAULT 'want' CHECK (status IN ('want', 'owned', 'archived')),
    notes               TEXT         CHECK (char_length(notes) <= 1000),
    url                 TEXT         CHECK (url ~ '^https?://' AND char_length(url) <= 2048),
    domain              TEXT         CHECK (domain ~ '^[a-z0-9.-]{1,253}$'),
    extraction_item_id  BIGINT       REFERENCES extraction_items (id),
    is_test             BOOLEAN      NOT NULL DEFAULT false,
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT things_source CHECK (
        (source = 'screenshot') = (extraction_item_id IS NOT NULL)
        AND (source <> 'link' OR (url IS NOT NULL AND domain IS NOT NULL))),
    CONSTRAINT things_url_domain CHECK ((url IS NULL) = (domain IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS things_link_once ON things (is_test, url) WHERE source = 'link';
CREATE INDEX IF NOT EXISTS things_shelf ON things (is_test, shelf, status, created_at DESC);

CREATE OR REPLACE FUNCTION public.things_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'things: a thing is archived, never deleted';
    END IF;
    IF NEW.id <> OLD.id OR NEW.source <> OLD.source OR NEW.kind <> OLD.kind
       OR NEW.url IS DISTINCT FROM OLD.url OR NEW.domain IS DISTINCT FROM OLD.domain
       OR NEW.extraction_item_id IS DISTINCT FROM OLD.extraction_item_id
       OR NEW.is_test <> OLD.is_test OR NEW.created_at <> OLD.created_at THEN
        RAISE EXCEPTION 'things: only status, shelf, category, title, brand, color and notes change';
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS things_guard ON things;
CREATE TRIGGER things_guard BEFORE UPDATE OR DELETE ON things
    FOR EACH ROW EXECUTE FUNCTION public.things_guard();
DROP TRIGGER IF EXISTS things_no_truncate ON things;
CREATE TRIGGER things_no_truncate BEFORE TRUNCATE ON things
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

-- ===================================================================== 2
-- A thing's images and snapshots.

CREATE TABLE IF NOT EXISTS thing_images (
    id            BIGSERIAL    PRIMARY KEY,
    thing_id      BIGINT       NOT NULL REFERENCES things (id),
    sort          SMALLINT     NOT NULL CHECK (sort BETWEEN 0 AND 9),
    storage_path  TEXT         NOT NULL CHECK (storage_path ~
                      '^((pieces/(test/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9]\.(jpg|png|webp))|((uploads|inbox)/(test/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg))$'),
    source_url    TEXT         CHECK (source_url ~ '^https?://' AND char_length(source_url) <= 2048),
    x0            SMALLINT     CHECK (x0 BETWEEN 0 AND 1000),
    y0            SMALLINT     CHECK (y0 BETWEEN 0 AND 1000),
    x1            SMALLINT     CHECK (x1 BETWEEN 0 AND 1000),
    y1            SMALLINT     CHECK (y1 BETWEEN 0 AND 1000),
    is_test       BOOLEAN      NOT NULL DEFAULT false,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT thing_images_crop CHECK (
        (x0 IS NULL AND y0 IS NULL AND x1 IS NULL AND y1 IS NULL) OR (x0 < x1 AND y0 < y1)),
    CONSTRAINT thing_images_test_path CHECK (is_test = (storage_path LIKE '%/test/%')),
    CONSTRAINT thing_images_sort UNIQUE (thing_id, sort)
);

CREATE TABLE IF NOT EXISTS thing_snapshots (
    id           BIGSERIAL      PRIMARY KEY,
    thing_id     BIGINT         NOT NULL REFERENCES things (id),
    step         TEXT           NOT NULL CHECK (step IN ('screenshot', 'shopify', 'jsonld', 'availability_map', 'og', 'blocked', 'manual')),
    http_status  SMALLINT       CHECK (http_status BETWEEN 100 AND 599),
    price        NUMERIC(12, 2) CHECK (price > 0),
    currency     TEXT           CHECK (currency ~ '^[A-Z]{3}$'),
    note         TEXT           CHECK (char_length(note) <= 300),
    is_test      BOOLEAN        NOT NULL DEFAULT false,
    fetched_at   TIMESTAMPTZ    NOT NULL DEFAULT now(),
    CONSTRAINT thing_snapshots_money CHECK (price IS NULL OR currency IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS thing_snapshots_thing ON thing_snapshots (thing_id, id DESC);

CREATE OR REPLACE FUNCTION public.thing_children_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.is_test := (SELECT t.is_test FROM public.things t WHERE t.id = NEW.thing_id);
    IF TG_TABLE_NAME = 'thing_images' THEN
        NEW.created_at := now();
    ELSE
        NEW.fetched_at := now();
    END IF;
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS thing_images_stamp ON thing_images;
CREATE TRIGGER thing_images_stamp BEFORE INSERT ON thing_images FOR EACH ROW EXECUTE FUNCTION public.thing_children_stamp();
DROP TRIGGER IF EXISTS thing_images_immutable ON thing_images;
CREATE TRIGGER thing_images_immutable BEFORE UPDATE OR DELETE ON thing_images FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS thing_images_no_truncate ON thing_images;
CREATE TRIGGER thing_images_no_truncate BEFORE TRUNCATE ON thing_images FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();
DROP TRIGGER IF EXISTS thing_snapshots_stamp ON thing_snapshots;
CREATE TRIGGER thing_snapshots_stamp BEFORE INSERT ON thing_snapshots FOR EACH ROW EXECUTE FUNCTION public.thing_children_stamp();
DROP TRIGGER IF EXISTS thing_snapshots_immutable ON thing_snapshots;
CREATE TRIGGER thing_snapshots_immutable BEFORE UPDATE OR DELETE ON thing_snapshots FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS thing_snapshots_no_truncate ON thing_snapshots;
CREATE TRIGGER thing_snapshots_no_truncate BEFORE TRUNCATE ON thing_snapshots FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

-- ===================================================================== 3
-- Saving a thing: the thing, its images and its first snapshot, together.

CREATE OR REPLACE FUNCTION public.thing_save(p_thing jsonb, p_images jsonb, p_snapshot jsonb, p_marker text DEFAULT NULL)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_test  boolean := false;
    v_item  bigint := nullif(p_thing ->> 'extraction_item_id', '')::bigint;
    v_path  text;
    v_itest boolean;
    v_ikind text;
    v_id    bigint;
    v_img   jsonb;
    v_i     int := 0;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_owner() THEN
        RAISE EXCEPTION 'thing_save: the owner only';
    END IF;
    IF p_marker IS NOT NULL THEN
        IF NOT public.e2e_marker_ok(p_marker) THEN
            RAISE EXCEPTION 'thing_save: the test marker does not verify';
        END IF;
        v_test := true;
    END IF;
    IF jsonb_typeof(p_images) IS DISTINCT FROM 'array' OR jsonb_array_length(p_images) > 10 THEN
        RAISE EXCEPTION 'thing_save: images must be a list of at most 10';
    END IF;
    IF v_item IS NOT NULL THEN
        -- A screenshot thing: a non-clothing item, of this thing's kind; its image is that screenshot.
        SELECT e.storage_path, e.is_test, i.kind INTO v_path, v_itest, v_ikind
          FROM public.extraction_items i JOIN public.extractions e ON e.id = i.extraction_id WHERE i.id = v_item;
        IF v_path IS NULL THEN
            RAISE EXCEPTION 'thing_save: that item has no stored screenshot';
        END IF;
        IF v_ikind IN ('clothing', 'footwear', 'accessory') THEN
            RAISE EXCEPTION 'thing_save: clothing goes on the Rack, not Spaces & Gear';
        END IF;
        IF v_ikind IS DISTINCT FROM p_thing ->> 'kind' THEN
            RAISE EXCEPTION 'thing_save: a screenshot thing is the kind its item was detected as (%)', v_ikind;
        END IF;
        IF v_itest IS DISTINCT FROM v_test THEN
            RAISE EXCEPTION 'thing_save: a test item makes only a test thing, and a real one only a real thing';
        END IF;
        IF jsonb_array_length(p_images) <> 1 THEN
            RAISE EXCEPTION 'thing_save: a screenshot thing has exactly its one screenshot';
        END IF;
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_images) x WHERE x ->> 'storage_path' IS DISTINCT FROM v_path) THEN
            RAISE EXCEPTION 'thing_save: a screenshot thing''s image is its screenshot';
        END IF;
    END IF;

    INSERT INTO public.things (source, kind, shelf, category, title, brand, color, status, notes, url, domain,
                               extraction_item_id, is_test)
    VALUES (p_thing ->> 'source', p_thing ->> 'kind', p_thing ->> 'shelf', p_thing ->> 'category',
            nullif(btrim(p_thing ->> 'title'), ''), nullif(btrim(p_thing ->> 'brand'), ''),
            nullif(btrim(p_thing ->> 'color'), ''), coalesce(p_thing ->> 'status', 'want'),
            nullif(p_thing ->> 'notes', ''), nullif(p_thing ->> 'url', ''), nullif(p_thing ->> 'domain', ''),
            v_item, v_test)
    RETURNING id INTO v_id;

    FOR v_img IN SELECT x FROM jsonb_array_elements(p_images) x LOOP
        INSERT INTO public.thing_images (thing_id, sort, storage_path, source_url, x0, y0, x1, y1)
        VALUES (v_id, v_i, v_img ->> 'storage_path', nullif(v_img ->> 'source_url', ''),
                (v_img -> 'crop' ->> 0)::smallint, (v_img -> 'crop' ->> 1)::smallint,
                (v_img -> 'crop' ->> 2)::smallint, (v_img -> 'crop' ->> 3)::smallint);
        v_i := v_i + 1;
    END LOOP;

    INSERT INTO public.thing_snapshots (thing_id, step, http_status, price, currency, note)
    VALUES (v_id, p_snapshot ->> 'step', (p_snapshot ->> 'http_status')::smallint,
            (p_snapshot ->> 'price')::numeric, nullif(p_snapshot ->> 'currency', ''), nullif(p_snapshot ->> 'note', ''));
    RETURN v_id;
END
$$;

-- The e2e helper: a TEST extraction whose image path is stored (an outfit with a
-- chore coat and a floor lamp), so a thing can be saved from it. Behind the
-- verified marker; nothing is uploaded (the page shows no picture for it).
CREATE OR REPLACE FUNCTION public.add_test_stored_extraction(p_marker text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_path text := 'uploads/test/' || gen_random_uuid()::text || '.jpg';
    v_item bigint;
    v_id   bigint;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_owner() OR NOT public.e2e_marker_ok(p_marker) THEN
        RAISE EXCEPTION 'add_test_stored_extraction: the owner with the verified test marker only';
    END IF;
    INSERT INTO public.inbox_items (kind, source, storage_path, width, height, is_test)
    VALUES ('image', 'app', v_path, 724, 1568, true) RETURNING id INTO v_item;
    INSERT INTO public.extractions (source, inbox_item_id, storage_path, width, height, schema, model, result, item_count, is_test)
    VALUES ('inbox', v_item, v_path, 724, 1568, 'scene_items', 'e2e', '{"items": []}', 2, true) RETURNING id INTO v_id;
    INSERT INTO public.extraction_items (extraction_id, idx, kind, category, slot, attributes, x0, y0, x1, y1, is_test)
    VALUES (v_id, 0, 'clothing', 'chore coat', 'outer', '{"color": "olive"}', 200, 200, 800, 520, true),
           (v_id, 1, 'lighting', 'floor lamp', NULL, '{"color": "brass"}', 820, 60, 980, 500, true);
    RETURN v_id;
END
$$;

-- ===================================================================== 4
-- Access.

ALTER TABLE things ENABLE ROW LEVEL SECURITY;
ALTER TABLE thing_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE thing_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON things, thing_images, thing_snapshots FROM anon, authenticated, PUBLIC;
REVOKE ALL ON SEQUENCE things_id_seq, thing_images_id_seq, thing_snapshots_id_seq FROM anon, authenticated, PUBLIC;
GRANT SELECT ON things, thing_images, thing_snapshots TO authenticated, valemont_readonly;
GRANT UPDATE (status, shelf, category, title, brand, color, notes) ON things TO authenticated;

DROP POLICY IF EXISTS things_owner_read ON things;
CREATE POLICY things_owner_read ON things FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS things_owner_edit ON things;
CREATE POLICY things_owner_edit ON things FOR UPDATE TO authenticated
    USING ((SELECT public.is_owner())) WITH CHECK ((SELECT public.is_owner()));
DROP POLICY IF EXISTS thing_images_owner_read ON thing_images;
CREATE POLICY thing_images_owner_read ON thing_images FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS thing_snapshots_owner_read ON thing_snapshots;
CREATE POLICY thing_snapshots_owner_read ON thing_snapshots FOR SELECT TO authenticated USING ((SELECT public.is_owner()));

REVOKE ALL ON FUNCTION public.things_guard(), public.thing_children_stamp() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.thing_save(jsonb, jsonb, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thing_save(jsonb, jsonb, jsonb, text) TO authenticated;
REVOKE ALL ON FUNCTION public.add_test_stored_extraction(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_test_stored_extraction(text) TO authenticated;

-- ===================================================================== 5
-- Self-test, rolled back.

DO $$
DECLARE
    v_owner  uuid := (SELECT owner_id FROM public.app_settings LIMIT 1);
    v_up     bigint;
    v_ext    bigint;
    v_lamp   bigint;
    v_coat   bigint;
    v_link   bigint;
    v_shot   bigint;
    v_n      int := 0;
    v_shotp  text := 'uploads/8b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg';
    v_dir    text := 'pieces/9b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e/';
    v_link_t jsonb := '{"source": "link", "kind": "lighting", "shelf": "spaces", "category": "floor lamp",
                        "title": "Arc floor lamp", "brand": "self-test", "url": "https://self-test.invalid/lamp", "domain": "self-test.invalid"}';
    v_snap   jsonb := '{"step": "jsonld", "http_status": 200, "price": 249, "currency": "USD"}';
BEGIN
    BEGIN
        IF v_owner IS NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: no owner in app_settings';
        END IF;
        PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);

        -- A link thing with two images and its price.
        v_link := public.thing_save(v_link_t,
            jsonb_build_array(jsonb_build_object('storage_path', v_dir || '0.jpg', 'source_url', 'https://cdn.x/a.jpg'),
                              jsonb_build_object('storage_path', v_dir || '1.webp')), v_snap);
        IF (SELECT count(*) FROM public.thing_images WHERE thing_id = v_link) <> 2
           OR (SELECT price FROM public.thing_snapshots WHERE thing_id = v_link) IS DISTINCT FROM 249.00
           OR (SELECT shelf || '/' || status || '/' || is_test::text FROM public.things WHERE id = v_link) IS DISTINCT FROM 'spaces/want/false' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a link thing, its images and price';
        END IF;

        -- A screenshot thing from a non-clothing item, cropped.
        v_up := public.inbox_upload(v_shotp, 724, 1568, 'https://example.invalid/s');
        INSERT INTO public.extractions (source, inbox_item_id, storage_path, width, height, schema, model, result, item_count)
        VALUES ('inbox', v_up, v_shotp, 724, 1568, 'scene_items', 'self-test', '{"items": []}', 2) RETURNING id INTO v_ext;
        INSERT INTO public.extraction_items (extraction_id, idx, kind, category, x0, y0, x1, y1)
        VALUES (v_ext, 0, 'lighting', 'floor lamp', 800, 60, 980, 500) RETURNING id INTO v_lamp;
        INSERT INTO public.extraction_items (extraction_id, idx, kind, category, slot, x0, y0, x1, y1)
        VALUES (v_ext, 1, 'clothing', 'chore coat', 'outer', 200, 200, 800, 520) RETURNING id INTO v_coat;
        v_shot := public.thing_save(
            jsonb_build_object('source', 'screenshot', 'kind', 'lighting', 'shelf', 'spaces', 'category', 'floor lamp',
                               'extraction_item_id', v_lamp, 'status', 'owned'),
            jsonb_build_array(jsonb_build_object('storage_path', v_shotp, 'crop', jsonb_build_array(800, 60, 980, 500))),
            '{"step": "screenshot"}');
        IF (SELECT x0 || ',' || x1 FROM public.thing_images WHERE thing_id = v_shot) IS DISTINCT FROM '800,980'
           OR (SELECT status FROM public.things WHERE id = v_shot) IS DISTINCT FROM 'owned' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a screenshot thing and its crop';
        END IF;

        -- The owner's edits: the allowed columns move.
        UPDATE public.things SET shelf = 'gear', status = 'owned', notes = 'by the desk' WHERE id = v_link;
        IF (SELECT shelf || status || notes FROM public.things WHERE id = v_link) IS DISTINCT FROM 'gearownedby the desk' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the owner''s edits';
        END IF;

        -- The refusals.
        BEGIN PERFORM public.thing_save(v_link_t, '[]', v_snap);                                    -- the same link twice
        EXCEPTION WHEN unique_violation THEN v_n := v_n + 1; END;
        BEGIN PERFORM public.thing_save(v_link_t || '{"url": "https://self-test.invalid/a", "shelf": "garage"}', '[]', v_snap);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                                   -- a shelf outside the two
        BEGIN PERFORM public.thing_save(v_link_t || '{"url": "https://self-test.invalid/b", "kind": "clothing"}', '[]', v_snap);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                                   -- clothing is the Rack's
        BEGIN PERFORM public.thing_save(v_link_t || '{"url": "https://self-test.invalid/c", "shelf": null}', '[]', v_snap);
        EXCEPTION WHEN not_null_violation THEN v_n := v_n + 1; END;                                -- no shelf
        BEGIN PERFORM public.thing_save(v_link_t - 'url' - 'domain', '[]', v_snap);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                                   -- a link thing without its link
        BEGIN PERFORM public.thing_save(jsonb_build_object('source', 'screenshot', 'kind', 'lighting', 'shelf', 'spaces', 'category', 'x',
                                                         'extraction_item_id', v_coat),
                                      jsonb_build_array(jsonb_build_object('storage_path', v_shotp)), '{"step": "screenshot"}');
        EXCEPTION WHEN raise_exception THEN                                                        -- a clothing item
            IF SQLERRM LIKE '%goes on the Rack%' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN PERFORM public.thing_save(jsonb_build_object('source', 'screenshot', 'kind', 'electronics', 'shelf', 'gear', 'category', 'x',
                                                         'extraction_item_id', v_lamp),
                                      jsonb_build_array(jsonb_build_object('storage_path', v_shotp)), '{"step": "screenshot"}');
        EXCEPTION WHEN raise_exception THEN                                                        -- a kind other than detected
            IF SQLERRM LIKE '%kind its item%' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN PERFORM public.thing_save(jsonb_build_object('source', 'screenshot', 'kind', 'lighting', 'shelf', 'spaces', 'category', 'x',
                                                         'extraction_item_id', v_lamp),
                                      jsonb_build_array(jsonb_build_object('storage_path', v_dir || '0.jpg')), '{"step": "screenshot"}');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                                   -- another image
        BEGIN PERFORM public.thing_save(jsonb_build_object('source', 'screenshot', 'kind', 'lighting', 'shelf', 'spaces', 'category', 'x',
                                                         'extraction_item_id', v_lamp), '[]', '{"step": "screenshot"}');
        EXCEPTION WHEN raise_exception THEN                                                        -- no image at all
            IF SQLERRM LIKE '%exactly its one screenshot%' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN PERFORM public.add_test_stored_extraction('not-the-marker');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                                   -- the helper needs the marker
        BEGIN PERFORM public.thing_save(v_link_t || '{"url": "https://self-test.invalid/d"}',
                                      jsonb_build_array(jsonb_build_object('storage_path', 'pieces/test/9b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e/0.jpg')), v_snap);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                                   -- a real thing with a test image
        BEGIN PERFORM public.thing_save(v_link_t || '{"url": "https://self-test.invalid/e"}', '[]', '{"step": "guessed"}');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                                   -- an unknown step
        BEGIN PERFORM public.thing_save(v_link_t || '{"url": "https://self-test.invalid/f"}', '[]', '{"step": "jsonld", "price": 10}');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                                   -- a price without its currency
        BEGIN PERFORM public.thing_save(v_link_t || '{"url": "https://self-test.invalid/g"}', '[]', v_snap, 'not-the-marker');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                                   -- a marker that does not verify
        BEGIN UPDATE public.things SET url = 'https://a.b/c' WHERE id = v_link;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                                   -- the link never changes
        BEGIN UPDATE public.things SET kind = 'decor' WHERE id = v_link;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                                   -- nor the kind
        BEGIN DELETE FROM public.things WHERE id = v_link;
        EXCEPTION WHEN raise_exception THEN                                                        -- archived, never deleted
            IF SQLERRM LIKE '%archived, never deleted%' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN PERFORM public.thing_save(jsonb_build_object('source', 'screenshot', 'kind', 'lighting', 'shelf', 'spaces', 'category', 'x'),
                                      '[]', '{"step": "screenshot"}');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                                   -- a screenshot thing without its item
        BEGIN UPDATE public.thing_snapshots SET price = 1 WHERE thing_id = v_link;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN DELETE FROM public.thing_images WHERE thing_id = v_link;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN TRUNCATE public.things, public.thing_images, public.thing_snapshots;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN TRUNCATE public.thing_snapshots;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN
            PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000000', true);
            PERFORM public.thing_save(v_link_t || '{"url": "https://self-test.invalid/h"}', '[]', v_snap);
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                                   -- nobody but the owner
        IF v_n <> 23 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: refusals (% of 23)', v_n;
        END IF;

        IF has_table_privilege('anon', 'public.things', 'SELECT')
           OR has_table_privilege('authenticated', 'public.things', 'INSERT')
           OR has_table_privilege('authenticated', 'public.thing_images', 'INSERT')
           OR has_table_privilege('authenticated', 'public.thing_snapshots', 'INSERT')
           OR has_column_privilege('authenticated', 'public.things', 'url', 'UPDATE')
           OR has_column_privilege('authenticated', 'public.things', 'kind', 'UPDATE')
           OR NOT has_column_privilege('authenticated', 'public.things', 'shelf', 'UPDATE')
           OR NOT has_table_privilege('valemont_readonly', 'public.thing_snapshots', 'SELECT')
           OR has_function_privilege('anon', 'public.thing_save(jsonb, jsonb, jsonb, text)', 'EXECUTE')
           OR NOT has_function_privilege('authenticated', 'public.thing_save(jsonb, jsonb, jsonb, text)', 'EXECUTE')
           OR has_function_privilege('anon', 'public.add_test_stored_extraction(text)', 'EXECUTE') THEN
            RAISE EXCEPTION 'SELFTEST FAILED: grants';
        END IF;
        IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
              AND tablename IN ('things', 'thing_images', 'thing_snapshots')) <> 4 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: policies';
        END IF;

        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN
            RAISE;
        END IF;
    END;
    RAISE NOTICE '101 self-test passed (rolled back)';
END
$$;

INSERT INTO migration_log (name) VALUES ('101_fitlab_things')
ON CONFLICT (name) DO NOTHING;
