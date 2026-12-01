-- db/098_fitlab_pieces.sql
--
-- Fit Lab Phase 6.2, pieces and the Rack (owner, 2026-12-01: "go with your
-- recommendations"; docs/fitlab_phase62.md).
--
--   pieces           app table: one thing worn that the owner wants or owns. Its
--                    slot is NOT NULL, one of the six (§0.14a). Made from a
--                    screenshot's item (source 'screenshot', linked to its
--                    extraction item) or from a pasted product link (source
--                    'link', its url unique per kind). The owner edits only
--                    status, slot, category, title, brand, color and notes.
--   piece_images     APPEND-ONLY: a piece's images. A link piece's are copies in
--                    the private bucket under pieces/; a screenshot piece's is
--                    its screenshot with a crop box (0-1000).
--   piece_snapshots  APPEND-ONLY: what was read about the piece, when, and by
--                    which step (screenshot, shopify, jsonld, availability_map,
--                    og, blocked, manual): price and sizes over time, for Watch.
--
--   piece_save()     SECURITY DEFINER, the signed-in owner only (never anon): the
--                    piece, its images and its first snapshot in one
--                    transaction. Test rows only with the verified e2e marker.
--
-- Storage, read only: the owner adds "fitlab owner pieces" (INSERT, pieces/ only)
-- in the dashboard before this paste. Section 0 refuses unless exactly three
-- policies reference bucket 'fitlab': read (SELECT), upload (INSERT uploads/),
-- pieces (INSERT pieces/). Names are matched as prefixes.
--
-- None of these is a money table (retail prices are information). Prerequisites:
-- db/096, db/097. SUPABASE: paste the whole file and Run. No BEGIN/COMMIT.

-- ===================================================================== 0
-- The bucket and its three policies, asserted (read only).

DO $$
DECLARE
    v_n int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'fitlab' AND public = false) THEN
        RAISE EXCEPTION '098: the fitlab bucket is missing or public';
    END IF;
    SELECT count(*) INTO v_n FROM pg_policies
     WHERE schemaname = 'storage' AND tablename = 'objects'
       AND (coalesce(qual, '') || ' ' || coalesce(with_check, '')) LIKE '%''fitlab''%';
    IF v_n <> 3 THEN
        RAISE EXCEPTION '098: % storage policies reference bucket fitlab; expected exactly 3 (read, upload, pieces)', v_n;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
                     AND policyname LIKE 'fitlab owner read%' AND cmd = 'SELECT' AND roles = '{authenticated}'::name[]
                     AND qual LIKE '%''fitlab''%' AND qual LIKE '%is_owner()%') THEN
        RAISE EXCEPTION '098: "fitlab owner read" must be SELECT, for authenticated, bucket fitlab and is_owner()';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
                     AND policyname LIKE 'fitlab owner upload%' AND cmd = 'INSERT' AND roles = '{authenticated}'::name[]
                     AND with_check LIKE '%''fitlab''%' AND with_check LIKE '%is_owner()%' AND with_check LIKE '%''uploads/%''%') THEN
        RAISE EXCEPTION '098: "fitlab owner upload" must be INSERT, for authenticated, under uploads/';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
                     AND policyname LIKE 'fitlab owner pieces%' AND cmd = 'INSERT' AND roles = '{authenticated}'::name[]
                     AND with_check LIKE '%''fitlab''%' AND with_check LIKE '%is_owner()%' AND with_check LIKE '%''pieces/%''%') THEN
        RAISE EXCEPTION '098: "fitlab owner pieces" must be INSERT, for authenticated, with check bucket_id = ''fitlab'' and public.is_owner() and name like ''pieces/%%''';
    END IF;
END
$$;

-- ===================================================================== 1
-- Pieces.

CREATE TABLE IF NOT EXISTS pieces (
    id                  BIGSERIAL    PRIMARY KEY,
    source              TEXT         NOT NULL CHECK (source IN ('screenshot', 'link')),
    kind                TEXT         NOT NULL CHECK (kind IN ('clothing', 'footwear', 'accessory')),
    slot                TEXT         NOT NULL CHECK (slot IN ('head', 'outer', 'top', 'bottom', 'shoes', 'accessories')),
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
    CONSTRAINT pieces_source CHECK (
        (source = 'screenshot') = (extraction_item_id IS NOT NULL)
        AND (source <> 'link' OR (url IS NOT NULL AND domain IS NOT NULL))),
    CONSTRAINT pieces_url_domain CHECK ((url IS NULL) = (domain IS NULL))
);
-- One piece per link (per kind of row); an archived one still holds its link.
CREATE UNIQUE INDEX IF NOT EXISTS pieces_link_once ON pieces (is_test, url) WHERE source = 'link';
CREATE INDEX IF NOT EXISTS pieces_rack ON pieces (is_test, status, created_at DESC);

CREATE OR REPLACE FUNCTION public.pieces_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'pieces: a piece is archived, never deleted';
    END IF;
    IF NEW.id <> OLD.id OR NEW.source <> OLD.source OR NEW.kind <> OLD.kind
       OR NEW.url IS DISTINCT FROM OLD.url OR NEW.domain IS DISTINCT FROM OLD.domain
       OR NEW.extraction_item_id IS DISTINCT FROM OLD.extraction_item_id
       OR NEW.is_test <> OLD.is_test OR NEW.created_at <> OLD.created_at THEN
        RAISE EXCEPTION 'pieces: only status, slot, category, title, brand, color and notes change';
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS pieces_guard ON pieces;
CREATE TRIGGER pieces_guard BEFORE UPDATE OR DELETE ON pieces
    FOR EACH ROW EXECUTE FUNCTION public.pieces_guard();
DROP TRIGGER IF EXISTS pieces_no_truncate ON pieces;
CREATE TRIGGER pieces_no_truncate BEFORE TRUNCATE ON pieces
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

-- ===================================================================== 2
-- A piece's images and snapshots.

CREATE TABLE IF NOT EXISTS piece_images (
    id            BIGSERIAL    PRIMARY KEY,
    piece_id      BIGINT       NOT NULL REFERENCES pieces (id),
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
    CONSTRAINT piece_images_crop CHECK (
        (x0 IS NULL AND y0 IS NULL AND x1 IS NULL AND y1 IS NULL) OR (x0 < x1 AND y0 < y1)),
    CONSTRAINT piece_images_test_path CHECK (is_test = (storage_path LIKE '%/test/%')),
    CONSTRAINT piece_images_sort UNIQUE (piece_id, sort)
);

CREATE TABLE IF NOT EXISTS piece_snapshots (
    id           BIGSERIAL      PRIMARY KEY,
    piece_id     BIGINT         NOT NULL REFERENCES pieces (id),
    step         TEXT           NOT NULL CHECK (step IN ('screenshot', 'shopify', 'jsonld', 'availability_map', 'og', 'blocked', 'manual')),
    http_status  SMALLINT       CHECK (http_status BETWEEN 100 AND 599),
    price        NUMERIC(12, 2) CHECK (price > 0),
    currency     TEXT           CHECK (currency ~ '^[A-Z]{3}$'),
    sizes        JSONB          NOT NULL DEFAULT '[]'::jsonb
                                CHECK (jsonb_typeof(sizes) = 'array' AND jsonb_array_length(sizes) <= 100),
    note         TEXT           CHECK (char_length(note) <= 300),
    is_test      BOOLEAN        NOT NULL DEFAULT false,
    fetched_at   TIMESTAMPTZ    NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS piece_snapshots_piece ON piece_snapshots (piece_id, id DESC);

CREATE OR REPLACE FUNCTION public.piece_children_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.is_test := (SELECT p.is_test FROM public.pieces p WHERE p.id = NEW.piece_id);
    IF TG_TABLE_NAME = 'piece_images' THEN
        NEW.created_at := now();
    ELSE
        NEW.fetched_at := now();
    END IF;
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS piece_images_stamp ON piece_images;
CREATE TRIGGER piece_images_stamp BEFORE INSERT ON piece_images
    FOR EACH ROW EXECUTE FUNCTION public.piece_children_stamp();
DROP TRIGGER IF EXISTS piece_images_immutable ON piece_images;
CREATE TRIGGER piece_images_immutable BEFORE UPDATE OR DELETE ON piece_images
    FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS piece_images_no_truncate ON piece_images;
CREATE TRIGGER piece_images_no_truncate BEFORE TRUNCATE ON piece_images
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();
DROP TRIGGER IF EXISTS piece_snapshots_stamp ON piece_snapshots;
CREATE TRIGGER piece_snapshots_stamp BEFORE INSERT ON piece_snapshots
    FOR EACH ROW EXECUTE FUNCTION public.piece_children_stamp();
DROP TRIGGER IF EXISTS piece_snapshots_immutable ON piece_snapshots;
CREATE TRIGGER piece_snapshots_immutable BEFORE UPDATE OR DELETE ON piece_snapshots
    FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS piece_snapshots_no_truncate ON piece_snapshots;
CREATE TRIGGER piece_snapshots_no_truncate BEFORE TRUNCATE ON piece_snapshots
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

-- ===================================================================== 3
-- Saving a piece: the piece, its images and its first snapshot, together.

CREATE OR REPLACE FUNCTION public.piece_save(p_piece jsonb, p_images jsonb, p_snapshot jsonb, p_marker text DEFAULT NULL)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_test  boolean := false;
    v_item  bigint := nullif(p_piece ->> 'extraction_item_id', '')::bigint;
    v_path  text;
    v_itest boolean;
    v_id    bigint;
    v_img   jsonb;
    v_i     int := 0;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_owner() THEN
        RAISE EXCEPTION 'piece_save: the owner only';
    END IF;
    IF p_marker IS NOT NULL THEN
        IF NOT public.e2e_marker_ok(p_marker) THEN
            RAISE EXCEPTION 'piece_save: the test marker does not verify';
        END IF;
        v_test := true;
    END IF;
    IF jsonb_typeof(p_images) IS DISTINCT FROM 'array' OR jsonb_array_length(p_images) > 10 THEN
        RAISE EXCEPTION 'piece_save: images must be a list of at most 10';
    END IF;
    IF v_item IS NOT NULL THEN
        -- A screenshot piece: its image is that screenshot, and it is real or test as its item is.
        SELECT e.storage_path, e.is_test INTO v_path, v_itest
          FROM public.extraction_items i JOIN public.extractions e ON e.id = i.extraction_id WHERE i.id = v_item;
        IF v_path IS NULL THEN
            RAISE EXCEPTION 'piece_save: that item has no stored screenshot';
        END IF;
        IF v_itest IS DISTINCT FROM v_test THEN
            RAISE EXCEPTION 'piece_save: a test item makes only a test piece, and a real one only a real piece';
        END IF;
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_images) x WHERE x ->> 'storage_path' IS DISTINCT FROM v_path) THEN
            RAISE EXCEPTION 'piece_save: a screenshot piece''s image is its screenshot';
        END IF;
    END IF;

    INSERT INTO public.pieces (source, kind, slot, category, title, brand, color, status, notes, url, domain,
                               extraction_item_id, is_test)
    VALUES (p_piece ->> 'source', p_piece ->> 'kind', p_piece ->> 'slot', p_piece ->> 'category',
            nullif(btrim(p_piece ->> 'title'), ''), nullif(btrim(p_piece ->> 'brand'), ''),
            nullif(btrim(p_piece ->> 'color'), ''), coalesce(p_piece ->> 'status', 'want'),
            nullif(p_piece ->> 'notes', ''), nullif(p_piece ->> 'url', ''), nullif(p_piece ->> 'domain', ''),
            v_item, v_test)
    RETURNING id INTO v_id;

    FOR v_img IN SELECT x FROM jsonb_array_elements(p_images) x LOOP
        INSERT INTO public.piece_images (piece_id, sort, storage_path, source_url, x0, y0, x1, y1)
        VALUES (v_id, v_i, v_img ->> 'storage_path', nullif(v_img ->> 'source_url', ''),
                (v_img -> 'crop' ->> 0)::smallint, (v_img -> 'crop' ->> 1)::smallint,
                (v_img -> 'crop' ->> 2)::smallint, (v_img -> 'crop' ->> 3)::smallint);
        v_i := v_i + 1;
    END LOOP;

    INSERT INTO public.piece_snapshots (piece_id, step, http_status, price, currency, sizes, note)
    VALUES (v_id, p_snapshot ->> 'step', (p_snapshot ->> 'http_status')::smallint,
            (p_snapshot ->> 'price')::numeric, nullif(p_snapshot ->> 'currency', ''),
            coalesce(p_snapshot -> 'sizes', '[]'::jsonb), nullif(p_snapshot ->> 'note', ''));
    RETURN v_id;
END
$$;

-- ===================================================================== 4
-- Access.

ALTER TABLE pieces ENABLE ROW LEVEL SECURITY;
ALTER TABLE piece_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE piece_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pieces, piece_images, piece_snapshots FROM anon, authenticated, PUBLIC;
REVOKE ALL ON SEQUENCE pieces_id_seq, piece_images_id_seq, piece_snapshots_id_seq FROM anon, authenticated, PUBLIC;
GRANT SELECT ON pieces, piece_images, piece_snapshots TO authenticated, valemont_readonly;
GRANT UPDATE (status, slot, category, title, brand, color, notes) ON pieces TO authenticated;

DROP POLICY IF EXISTS pieces_owner_read ON pieces;
CREATE POLICY pieces_owner_read ON pieces FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS pieces_owner_edit ON pieces;
CREATE POLICY pieces_owner_edit ON pieces FOR UPDATE TO authenticated
    USING ((SELECT public.is_owner())) WITH CHECK ((SELECT public.is_owner()));
DROP POLICY IF EXISTS piece_images_owner_read ON piece_images;
CREATE POLICY piece_images_owner_read ON piece_images FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS piece_snapshots_owner_read ON piece_snapshots;
CREATE POLICY piece_snapshots_owner_read ON piece_snapshots FOR SELECT TO authenticated USING ((SELECT public.is_owner()));

REVOKE ALL ON FUNCTION public.pieces_guard(), public.piece_children_stamp() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.piece_save(jsonb, jsonb, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.piece_save(jsonb, jsonb, jsonb, text) TO authenticated;

-- ===================================================================== 5
-- Self-test, rolled back.

DO $$
DECLARE
    v_owner  uuid := (SELECT owner_id FROM public.app_settings LIMIT 1);
    v_up     bigint;
    v_ext    bigint;
    v_item   bigint;
    v_lamp   bigint;
    v_link   bigint;
    v_shot   bigint;
    v_n      int := 0;
    v_shotp  text := 'uploads/1b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg';
    v_dir    text := 'pieces/2b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e/';
    v_link_p jsonb := '{"source": "link", "kind": "clothing", "slot": "outer", "category": "chore coat",
                        "title": "Heavyweight Chore Coat", "brand": "DXL", "url": "https://www.dxl.com/p/x", "domain": "www.dxl.com"}';
    v_snap   jsonb := '{"step": "jsonld", "http_status": 200, "price": 128, "currency": "USD",
                        "sizes": [{"label": "4XLT", "available": true}]}';
BEGIN
    BEGIN
        IF v_owner IS NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: no owner in app_settings';
        END IF;
        PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);

        -- A link piece with two images and its snapshot.
        v_link := public.piece_save(v_link_p,
            jsonb_build_array(jsonb_build_object('storage_path', v_dir || '0.jpg', 'source_url', 'https://cdn.x/a.jpg'),
                              jsonb_build_object('storage_path', v_dir || '1.webp')), v_snap);
        IF (SELECT count(*) FROM public.piece_images WHERE piece_id = v_link) <> 2
           OR (SELECT price FROM public.piece_snapshots WHERE piece_id = v_link) IS DISTINCT FROM 128.00
           OR (SELECT status || '/' || is_test::text FROM public.pieces WHERE id = v_link) IS DISTINCT FROM 'want/false' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a link piece, its images and snapshot';
        END IF;

        -- A screenshot piece from an uploaded screenshot's item, cropped.
        v_up := public.inbox_upload(v_shotp, 724, 1568, 'https://example.invalid/s');
        INSERT INTO public.extractions (source, inbox_item_id, storage_path, width, height, schema, model, result, item_count)
        VALUES ('inbox', v_up, v_shotp, 724, 1568, 'scene_items', 'self-test', '{"items": []}', 2) RETURNING id INTO v_ext;
        INSERT INTO public.extraction_items (extraction_id, idx, kind, category, slot, x0, y0, x1, y1)
        VALUES (v_ext, 0, 'clothing', 'chore coat', 'outer', 200, 200, 800, 520) RETURNING id INTO v_item;
        INSERT INTO public.extraction_items (extraction_id, idx, kind, category, x0, y0, x1, y1)
        VALUES (v_ext, 1, 'lighting', 'floor lamp', 800, 60, 980, 500) RETURNING id INTO v_lamp;
        v_shot := public.piece_save(
            jsonb_build_object('source', 'screenshot', 'kind', 'clothing', 'slot', 'outer', 'category', 'chore coat',
                               'extraction_item_id', v_item, 'status', 'owned'),
            jsonb_build_array(jsonb_build_object('storage_path', v_shotp, 'crop', jsonb_build_array(200, 200, 800, 520))),
            '{"step": "screenshot", "price": 98.5, "currency": "USD"}');
        IF (SELECT x0 || ',' || x1 FROM public.piece_images WHERE piece_id = v_shot) IS DISTINCT FROM '200,800'
           OR (SELECT status FROM public.pieces WHERE id = v_shot) IS DISTINCT FROM 'owned' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a screenshot piece and its crop';
        END IF;

        -- The owner's edits: the allowed columns move and updated_at with them.
        UPDATE public.pieces SET status = 'owned', slot = 'top', notes = 'fits' WHERE id = v_link;
        IF (SELECT status || slot || notes FROM public.pieces WHERE id = v_link) IS DISTINCT FROM 'ownedtopfits' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the owner''s edits';
        END IF;

        -- The refusals.
        BEGIN PERFORM public.piece_save(v_link_p, '[]', v_snap);  -- the same link twice
        EXCEPTION WHEN unique_violation THEN v_n := v_n + 1; END;
        BEGIN PERFORM public.piece_save(v_link_p || '{"url": "https://www.dxl.com/p/y", "slot": null}', '[]', v_snap);
        EXCEPTION WHEN not_null_violation THEN v_n := v_n + 1; END;  -- no slot (§0.14a)
        BEGIN PERFORM public.piece_save(v_link_p || '{"url": "https://www.dxl.com/p/z", "slot": "torso"}', '[]', v_snap);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;  -- a slot outside the six
        BEGIN PERFORM public.piece_save(v_link_p || '{"url": "https://www.dxl.com/p/q", "kind": "lighting"}', '[]', v_snap);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;  -- the Rack is for things worn
        BEGIN PERFORM public.piece_save(v_link_p - 'url' - 'domain', '[]', v_snap);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;  -- a link piece without its link
        BEGIN PERFORM public.piece_save(jsonb_build_object('source', 'screenshot', 'kind', 'clothing', 'slot', 'outer', 'category', 'x'), '[]', v_snap);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;  -- a screenshot piece without its item
        BEGIN PERFORM public.piece_save(jsonb_build_object('source', 'screenshot', 'kind', 'clothing', 'slot', 'outer', 'category', 'x',
                                                         'extraction_item_id', v_item),
                                      jsonb_build_array(jsonb_build_object('storage_path', v_dir || '0.jpg')), v_snap);
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;  -- a screenshot piece with another image
        BEGIN PERFORM public.piece_save(v_link_p || '{"url": "https://www.dxl.com/p/r"}',
                                      jsonb_build_array(jsonb_build_object('storage_path', 'pieces/test/2b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e/0.jpg')), v_snap);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;  -- a real piece with a test image
        BEGIN PERFORM public.piece_save(v_link_p || '{"url": "https://www.dxl.com/p/s"}', '[]', '{"step": "guessed"}');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;  -- an unknown step
        BEGIN PERFORM public.piece_save(v_link_p || '{"url": "https://www.dxl.com/p/t"}', '[]', v_snap, 'not-the-marker');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;  -- a marker that does not verify
        BEGIN UPDATE public.pieces SET url = 'https://a.b/c' WHERE id = v_link;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;  -- the link never changes
        BEGIN DELETE FROM public.pieces WHERE id = v_link;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN UPDATE public.piece_snapshots SET price = 1 WHERE piece_id = v_link;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN DELETE FROM public.piece_images WHERE piece_id = v_link;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN TRUNCATE public.pieces, public.piece_images, public.piece_snapshots;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN  -- nobody but the owner
            PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000000', true);
            PERFORM public.piece_save(v_link_p || '{"url": "https://www.dxl.com/p/u"}', '[]', v_snap);
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        IF v_n <> 16 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: refusals (% of 16)', v_n;
        END IF;

        IF has_table_privilege('anon', 'public.pieces', 'SELECT')
           OR has_table_privilege('authenticated', 'public.pieces', 'INSERT')
           OR has_table_privilege('authenticated', 'public.piece_images', 'INSERT')
           OR has_table_privilege('authenticated', 'public.piece_snapshots', 'INSERT')
           OR has_column_privilege('authenticated', 'public.pieces', 'url', 'UPDATE')
           OR has_column_privilege('authenticated', 'public.pieces', 'is_test', 'UPDATE')
           OR NOT has_column_privilege('authenticated', 'public.pieces', 'status', 'UPDATE')
           OR NOT has_table_privilege('valemont_readonly', 'public.piece_snapshots', 'SELECT')
           OR has_function_privilege('anon', 'public.piece_save(jsonb, jsonb, jsonb, text)', 'EXECUTE')
           OR NOT has_function_privilege('authenticated', 'public.piece_save(jsonb, jsonb, jsonb, text)', 'EXECUTE') THEN
            RAISE EXCEPTION 'SELFTEST FAILED: grants';
        END IF;
        IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
              AND tablename IN ('pieces', 'piece_images', 'piece_snapshots')) <> 4 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: policies';
        END IF;

        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN
            RAISE;
        END IF;
    END;
    RAISE NOTICE '098 self-test passed (rolled back)';
END
$$;

INSERT INTO migration_log (name) VALUES ('098_fitlab_pieces')
ON CONFLICT (name) DO NOTHING;
