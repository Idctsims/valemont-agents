-- db/099_fitlab_fits_finder.sql
--
-- Fit Lab 6.3 (the board and Fits) and 6.4 (the finder) (owner, 2026-12-01:
-- "go ahead and knock out 6.3 and 6.4"; docs/fitlab_phase63_64.md).
--
-- 6.3
--   fits             app table: a fit's identity (name, occasion and season tags,
--                    archived). Never deleted. Saved only through fit_save().
--   fit_versions     APPEND-ONLY: every save of a fit is a new version (numbered
--                    by trigger). Its layout is the table (owner, §0.14: B, the
--                    flat lay): each piece's place, size, turn and order, AND the
--                    slot it filled when saved (§0.14a), taken from the piece.
--                    The total and the size profile in force are kept with it.
--   piece_cutouts    APPEND-ONLY: a piece's background-removed image, made in the
--                    browser, stored under pieces/ (the existing "fitlab owner
--                    pieces" policy). method floodfill | model.
--   fit_save()       SECURITY DEFINER, the signed-in owner only (never anon).
--
-- 6.4
--   serp_calls       APPEND-ONLY, TRUNCATE-guarded: every SerpApi search, with the
--                    searches left SerpApi reported (the guard reads it; $0 rule:
--                    the free plan's 250 a month, refused at the floor).
--   finder_searches  APPEND-ONLY: an item's search results per lane (exact =
--                    Google Lens on the crop, similar = Google Shopping), cached
--                    30 days by cache_key so a repeat tap is free.
--
-- No new storage policy: section 0 asserts the same three as db/098.
-- None of these is a money table. Prerequisites: db/096-098.
-- SUPABASE: paste the whole file and Run. No BEGIN/COMMIT.

-- ===================================================================== 0
-- The bucket and its three policies, unchanged since db/098 (read only).

DO $$
DECLARE
    v_n int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'fitlab' AND public = false) THEN
        RAISE EXCEPTION '099: the fitlab bucket is missing or public';
    END IF;
    SELECT count(*) INTO v_n FROM pg_policies
     WHERE schemaname = 'storage' AND tablename = 'objects'
       AND (coalesce(qual, '') || ' ' || coalesce(with_check, '')) LIKE '%''fitlab''%';
    IF v_n <> 3 THEN
        RAISE EXCEPTION '099: % storage policies reference bucket fitlab; expected exactly 3 (read, upload, pieces)', v_n;
    END IF;
END
$$;

-- ===================================================================== 1
-- Fits and their versions.

CREATE TABLE IF NOT EXISTS fits (
    id          BIGSERIAL    PRIMARY KEY,
    name        TEXT         NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    occasion    TEXT[]       NOT NULL DEFAULT '{}' CHECK (cardinality(occasion) <= 6),
    season      TEXT[]       NOT NULL DEFAULT '{}'
                             CHECK (season <@ ARRAY['spring', 'summer', 'fall', 'winter', 'any']::text[]),
    archived    BOOLEAN      NOT NULL DEFAULT false,
    is_test     BOOLEAN      NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fits_recent ON fits (is_test, archived, updated_at DESC);

CREATE OR REPLACE FUNCTION public.fits_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'fits: a fit is archived, never deleted';
    END IF;
    IF TG_OP = 'INSERT' THEN
        IF EXISTS (SELECT 1 FROM unnest(NEW.occasion) t WHERE char_length(btrim(t)) NOT BETWEEN 1 AND 30) THEN
            RAISE EXCEPTION 'fits: an occasion tag is 1 to 30 characters';
        END IF;
        NEW.created_at := now();
        NEW.updated_at := now();
        RETURN NEW;
    END IF;
    IF NEW.id <> OLD.id OR NEW.is_test <> OLD.is_test OR NEW.created_at <> OLD.created_at THEN
        RAISE EXCEPTION 'fits: only the name, tags and archived change';
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(NEW.occasion) t WHERE char_length(btrim(t)) NOT BETWEEN 1 AND 30) THEN
        RAISE EXCEPTION 'fits: an occasion tag is 1 to 30 characters';
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS fits_guard ON fits;
CREATE TRIGGER fits_guard BEFORE INSERT OR UPDATE OR DELETE ON fits
    FOR EACH ROW EXECUTE FUNCTION public.fits_guard();
DROP TRIGGER IF EXISTS fits_no_truncate ON fits;
CREATE TRIGGER fits_no_truncate BEFORE TRUNCATE ON fits
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

CREATE TABLE IF NOT EXISTS fit_versions (
    id               BIGSERIAL      PRIMARY KEY,
    fit_id           BIGINT         NOT NULL REFERENCES fits (id),
    version          INTEGER        NOT NULL CHECK (version >= 1),
    layout           JSONB          NOT NULL CHECK (jsonb_typeof(layout) = 'array'
                                                    AND jsonb_array_length(layout) BETWEEN 1 AND 30),
    background       TEXT           NOT NULL DEFAULT 'surface-2'
                                    CHECK (background IN ('bg', 'surface', 'surface-2', 'surface-3', 'wood')),
    total            NUMERIC(12, 2) CHECK (total > 0),
    currency         TEXT           CHECK (currency ~ '^[A-Z]{3}$'),
    size_profile_id  BIGINT         REFERENCES size_profiles (id),
    is_test          BOOLEAN        NOT NULL DEFAULT false,
    created_at       TIMESTAMPTZ    NOT NULL DEFAULT now(),
    CONSTRAINT fit_versions_number UNIQUE (fit_id, version),
    CONSTRAINT fit_versions_money CHECK ((total IS NULL) = (currency IS NULL))
);

CREATE OR REPLACE FUNCTION public.fit_versions_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('fit_versions'), NEW.fit_id::int);
    NEW.version := coalesce((SELECT max(v.version) FROM public.fit_versions v WHERE v.fit_id = NEW.fit_id), 0) + 1;
    NEW.is_test := (SELECT f.is_test FROM public.fits f WHERE f.id = NEW.fit_id);
    NEW.created_at := now();
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS fit_versions_stamp ON fit_versions;
CREATE TRIGGER fit_versions_stamp BEFORE INSERT ON fit_versions
    FOR EACH ROW EXECUTE FUNCTION public.fit_versions_stamp();
DROP TRIGGER IF EXISTS fit_versions_immutable ON fit_versions;
CREATE TRIGGER fit_versions_immutable BEFORE UPDATE OR DELETE ON fit_versions
    FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS fit_versions_no_truncate ON fit_versions;
CREATE TRIGGER fit_versions_no_truncate BEFORE TRUNCATE ON fit_versions
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

-- ===================================================================== 2
-- Cutouts.

CREATE TABLE IF NOT EXISTS piece_cutouts (
    id            BIGSERIAL    PRIMARY KEY,
    piece_id      BIGINT       NOT NULL REFERENCES pieces (id),
    storage_path  TEXT         NOT NULL CHECK (storage_path ~
                      '^pieces/(test/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/cut-[0-9]\.png$'),
    method        TEXT         NOT NULL CHECK (method IN ('floodfill', 'model')),
    is_test       BOOLEAN      NOT NULL DEFAULT false,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT piece_cutouts_test_path CHECK (is_test = (storage_path LIKE 'pieces/test/%'))
);
CREATE INDEX IF NOT EXISTS piece_cutouts_piece ON piece_cutouts (piece_id, id DESC);

-- ===================================================================== 3
-- The finder's calls and results.

CREATE TABLE IF NOT EXISTS serp_calls (
    id             BIGSERIAL    PRIMARY KEY,
    engine         TEXT         NOT NULL CHECK (engine IN ('google_lens', 'google_shopping')),
    ok             BOOLEAN      NOT NULL,
    searches_left  INTEGER      CHECK (searches_left >= 0),
    error          TEXT         CHECK (char_length(error) <= 300),
    is_test        BOOLEAN      NOT NULL DEFAULT false,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT serp_calls_error CHECK (ok = (error IS NULL))
);
CREATE INDEX IF NOT EXISTS serp_calls_recent ON serp_calls (created_at DESC);

CREATE TABLE IF NOT EXISTS finder_searches (
    id            BIGSERIAL    PRIMARY KEY,
    item_id       BIGINT       NOT NULL REFERENCES extraction_items (id),
    lane          TEXT         NOT NULL CHECK (lane IN ('exact', 'similar')),
    cache_key     TEXT         NOT NULL CHECK (cache_key ~ '^[0-9a-f]{64}$'),
    query         TEXT         CHECK (char_length(query) <= 300),
    results       JSONB        NOT NULL CHECK (jsonb_typeof(results) = 'array' AND jsonb_array_length(results) <= 30),
    serp_call_id  BIGINT       NOT NULL REFERENCES serp_calls (id),
    is_test       BOOLEAN      NOT NULL DEFAULT false,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS finder_searches_cache ON finder_searches (cache_key, created_at DESC);

-- The children take is_test from their parent and the database's clock.
CREATE OR REPLACE FUNCTION public.fitlab_child_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.created_at := now();
    IF TG_TABLE_NAME = 'piece_cutouts' THEN
        NEW.is_test := (SELECT p.is_test FROM public.pieces p WHERE p.id = NEW.piece_id);
    ELSIF TG_TABLE_NAME = 'finder_searches' THEN
        NEW.is_test := (SELECT i.is_test FROM public.extraction_items i WHERE i.id = NEW.item_id);
    END IF;
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS piece_cutouts_stamp ON piece_cutouts;
CREATE TRIGGER piece_cutouts_stamp BEFORE INSERT ON piece_cutouts FOR EACH ROW EXECUTE FUNCTION public.fitlab_child_stamp();
DROP TRIGGER IF EXISTS serp_calls_stamp ON serp_calls;
CREATE TRIGGER serp_calls_stamp BEFORE INSERT ON serp_calls FOR EACH ROW EXECUTE FUNCTION public.fitlab_child_stamp();
DROP TRIGGER IF EXISTS finder_searches_stamp ON finder_searches;
CREATE TRIGGER finder_searches_stamp BEFORE INSERT ON finder_searches FOR EACH ROW EXECUTE FUNCTION public.fitlab_child_stamp();
DROP TRIGGER IF EXISTS piece_cutouts_immutable ON piece_cutouts;
CREATE TRIGGER piece_cutouts_immutable BEFORE UPDATE OR DELETE ON piece_cutouts FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS serp_calls_immutable ON serp_calls;
CREATE TRIGGER serp_calls_immutable BEFORE UPDATE OR DELETE ON serp_calls FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS finder_searches_immutable ON finder_searches;
CREATE TRIGGER finder_searches_immutable BEFORE UPDATE OR DELETE ON finder_searches FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS piece_cutouts_no_truncate ON piece_cutouts;
CREATE TRIGGER piece_cutouts_no_truncate BEFORE TRUNCATE ON piece_cutouts FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();
DROP TRIGGER IF EXISTS serp_calls_no_truncate ON serp_calls;
CREATE TRIGGER serp_calls_no_truncate BEFORE TRUNCATE ON serp_calls FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();
DROP TRIGGER IF EXISTS finder_searches_no_truncate ON finder_searches;
CREATE TRIGGER finder_searches_no_truncate BEFORE TRUNCATE ON finder_searches FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

-- ===================================================================== 4
-- Saving a fit: a new fit, or a new version of one.

CREATE OR REPLACE FUNCTION public.fit_save(
    p_fit_id bigint, p_name text, p_occasion text[], p_season text[], p_layout jsonb, p_background text,
    p_marker text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_test     boolean := false;
    v_fit      bigint := p_fit_id;
    v_el       jsonb;
    v_piece    public.pieces%ROWTYPE;
    v_layout   jsonb := '[]'::jsonb;
    v_x        numeric; v_y numeric; v_w numeric; v_r numeric; v_z numeric;
    v_total    numeric := 0;
    v_cur      text;
    v_missing  boolean := false;
    v_price    numeric;
    v_pcur     text;
    v_version  int;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_owner() THEN
        RAISE EXCEPTION 'fit_save: the owner only';
    END IF;
    IF p_marker IS NOT NULL THEN
        IF NOT public.e2e_marker_ok(p_marker) THEN
            RAISE EXCEPTION 'fit_save: the test marker does not verify';
        END IF;
        v_test := true;
    END IF;
    IF jsonb_typeof(p_layout) IS DISTINCT FROM 'array' OR jsonb_array_length(p_layout) NOT BETWEEN 1 AND 30 THEN
        RAISE EXCEPTION 'fit_save: a fit holds 1 to 30 pieces';
    END IF;

    IF v_fit IS NULL THEN
        INSERT INTO public.fits (name, occasion, season, is_test)
        VALUES (p_name, coalesce(p_occasion, '{}'), coalesce(p_season, '{}'), v_test)
        RETURNING id INTO v_fit;
    ELSE
        IF (SELECT f.is_test FROM public.fits f WHERE f.id = v_fit) IS DISTINCT FROM v_test THEN
            RAISE EXCEPTION 'fit_save: no such fit';
        END IF;
        UPDATE public.fits SET name = p_name, occasion = coalesce(p_occasion, '{}'), season = coalesce(p_season, '{}')
         WHERE id = v_fit;
    END IF;

    -- Each piece: real or test as the fit is; its place checked; its slot taken
    -- from the piece as it stands now (§0.14a), so the version keeps it.
    FOR v_el IN SELECT x FROM jsonb_array_elements(p_layout) x LOOP
        SELECT * INTO v_piece FROM public.pieces WHERE id = (v_el ->> 'piece_id')::bigint;
        IF v_piece.id IS NULL OR v_piece.is_test <> v_test THEN
            RAISE EXCEPTION 'fit_save: piece % is not on this Rack', v_el ->> 'piece_id';
        END IF;
        v_x := (v_el ->> 'x')::numeric; v_y := (v_el ->> 'y')::numeric; v_w := (v_el ->> 'w')::numeric;
        v_r := coalesce((v_el ->> 'rot')::numeric, 0); v_z := coalesce((v_el ->> 'z')::numeric, 0);
        IF v_x IS NULL OR v_y IS NULL OR v_w IS NULL OR v_x NOT BETWEEN 0 AND 1000 OR v_y NOT BETWEEN 0 AND 1000
           OR v_w NOT BETWEEN 20 AND 1000 OR v_r NOT BETWEEN -180 AND 180 OR v_z NOT BETWEEN 0 AND 99 THEN
            RAISE EXCEPTION 'fit_save: piece % is placed outside the table', v_piece.id;
        END IF;
        v_layout := v_layout || jsonb_build_array(jsonb_build_object(
            'piece_id', v_piece.id, 'slot', v_piece.slot, 'x', round(v_x), 'y', round(v_y), 'w', round(v_w),
            'rot', round(v_r), 'z', round(v_z), 'cutout', coalesce((v_el ->> 'cutout')::boolean, false)));
        SELECT s.price, s.currency INTO v_price, v_pcur FROM public.piece_snapshots s
         WHERE s.piece_id = v_piece.id ORDER BY s.id DESC LIMIT 1;
        IF v_price IS NULL OR (v_cur IS NOT NULL AND v_pcur IS DISTINCT FROM v_cur) THEN
            v_missing := true;
        ELSE
            v_total := v_total + v_price;
            v_cur := v_pcur;
        END IF;
    END LOOP;

    INSERT INTO public.fit_versions (fit_id, version, layout, background, total, currency, size_profile_id)
    VALUES (v_fit, 1, v_layout, coalesce(p_background, 'surface-2'),
            CASE WHEN v_missing OR v_cur IS NULL THEN NULL ELSE v_total END,
            CASE WHEN v_missing OR v_cur IS NULL THEN NULL ELSE v_cur END,
            (SELECT p.id FROM public.size_profiles p WHERE p.is_test = v_test ORDER BY p.version DESC LIMIT 1))
    RETURNING version INTO v_version;
    RETURN jsonb_build_object('fit_id', v_fit, 'version', v_version);
END
$$;

-- ===================================================================== 5
-- Access.

ALTER TABLE fits ENABLE ROW LEVEL SECURITY;
ALTER TABLE fit_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE piece_cutouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE serp_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE finder_searches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON fits, fit_versions, piece_cutouts, serp_calls, finder_searches FROM anon, authenticated, PUBLIC;
REVOKE ALL ON SEQUENCE fits_id_seq, fit_versions_id_seq, piece_cutouts_id_seq, serp_calls_id_seq, finder_searches_id_seq
    FROM anon, authenticated, PUBLIC;
GRANT SELECT ON fits, fit_versions, piece_cutouts, serp_calls, finder_searches TO authenticated, valemont_readonly;
GRANT UPDATE (name, occasion, season, archived) ON fits TO authenticated;
GRANT INSERT ON piece_cutouts, serp_calls, finder_searches TO authenticated;
GRANT USAGE ON SEQUENCE piece_cutouts_id_seq, serp_calls_id_seq, finder_searches_id_seq TO authenticated;

DROP POLICY IF EXISTS fits_owner_read ON fits;
CREATE POLICY fits_owner_read ON fits FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS fits_owner_edit ON fits;
CREATE POLICY fits_owner_edit ON fits FOR UPDATE TO authenticated USING ((SELECT public.is_owner())) WITH CHECK ((SELECT public.is_owner()));
DROP POLICY IF EXISTS fit_versions_owner_read ON fit_versions;
CREATE POLICY fit_versions_owner_read ON fit_versions FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS piece_cutouts_owner_read ON piece_cutouts;
CREATE POLICY piece_cutouts_owner_read ON piece_cutouts FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS piece_cutouts_owner_insert ON piece_cutouts;
CREATE POLICY piece_cutouts_owner_insert ON piece_cutouts FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_owner()));
DROP POLICY IF EXISTS serp_calls_owner_read ON serp_calls;
CREATE POLICY serp_calls_owner_read ON serp_calls FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS serp_calls_owner_insert ON serp_calls;
CREATE POLICY serp_calls_owner_insert ON serp_calls FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_owner()));
DROP POLICY IF EXISTS finder_searches_owner_read ON finder_searches;
CREATE POLICY finder_searches_owner_read ON finder_searches FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS finder_searches_owner_insert ON finder_searches;
CREATE POLICY finder_searches_owner_insert ON finder_searches FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_owner()));

REVOKE ALL ON FUNCTION public.fits_guard(), public.fit_versions_stamp(), public.fitlab_child_stamp() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fit_save(bigint, text, text[], text[], jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fit_save(bigint, text, text[], text[], jsonb, text, text) TO authenticated;

-- ===================================================================== 6
-- Self-test, rolled back.

DO $$
DECLARE
    v_owner  uuid := (SELECT owner_id FROM public.app_settings LIMIT 1);
    v_a      bigint;
    v_b      bigint;
    v_r      jsonb;
    v_fit    bigint;
    v_call   bigint;
    v_up     bigint;
    v_ext    bigint;
    v_item   bigint;
    v_n      int := 0;
    v_piece  jsonb := '{"source": "link", "kind": "clothing", "slot": "outer", "category": "coat", "domain": "self-test.invalid"}';
    v_lay    jsonb;
BEGIN
    BEGIN
        IF v_owner IS NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: no owner in app_settings';
        END IF;
        PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
        v_a := public.piece_save(v_piece || '{"url": "https://self-test.invalid/a"}', '[]',
                                 '{"step": "jsonld", "price": 128, "currency": "USD"}');
        v_b := public.piece_save(v_piece || '{"url": "https://self-test.invalid/b", "slot": "bottom", "category": "trouser"}', '[]',
                                 '{"step": "jsonld", "price": 98.5, "currency": "USD"}');
        v_lay := jsonb_build_array(
            jsonb_build_object('piece_id', v_a, 'x', 300, 'y', 200, 'w', 400, 'rot', -4, 'z', 1, 'cutout', true),
            jsonb_build_object('piece_id', v_b, 'x', 650, 'y', 600, 'w', 300));

        -- A new fit, then an edit: version 1, then version 2, the slots kept, the total summed.
        v_r := public.fit_save(NULL, 'Sunday, cold', ARRAY['weekend'], ARRAY['winter'], v_lay, 'surface-2');
        v_fit := (v_r ->> 'fit_id')::bigint;
        IF (v_r ->> 'version')::int <> 1
           OR (SELECT total || currency FROM public.fit_versions WHERE fit_id = v_fit) IS DISTINCT FROM '226.50USD'
           OR (SELECT layout -> 0 ->> 'slot' FROM public.fit_versions WHERE fit_id = v_fit) IS DISTINCT FROM 'outer'
           OR (SELECT layout -> 1 ->> 'slot' FROM public.fit_versions WHERE fit_id = v_fit) IS DISTINCT FROM 'bottom' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: version 1, its slots and total';
        END IF;
        v_r := public.fit_save(v_fit, 'Sunday, colder', ARRAY['weekend'], ARRAY['winter'], v_lay -> 0 || '[]'::jsonb, 'wood');
        IF (v_r ->> 'version')::int <> 2
           OR (SELECT name FROM public.fits WHERE id = v_fit) IS DISTINCT FROM 'Sunday, colder'
           OR (SELECT count(*) FROM public.fit_versions WHERE fit_id = v_fit) <> 2 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: an edit is a new version, the old one kept';
        END IF;

        -- A cutout, a SerpApi call and a cached search.
        INSERT INTO public.piece_cutouts (piece_id, storage_path, method)
        VALUES (v_a, 'pieces/3b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e/cut-0.png', 'floodfill');
        INSERT INTO public.serp_calls (engine, ok, searches_left) VALUES ('google_lens', true, 211) RETURNING id INTO v_call;
        v_up := public.inbox_upload('uploads/4b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg', 724, 1568, 'https://example.invalid/s');
        INSERT INTO public.extractions (source, inbox_item_id, storage_path, width, height, schema, model, result, item_count)
        VALUES ('inbox', v_up, 'uploads/4b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg', 724, 1568, 'scene_items', 'x', '{}', 1)
        RETURNING id INTO v_ext;
        INSERT INTO public.extraction_items (extraction_id, idx, kind, category, slot, x0, y0, x1, y1)
        VALUES (v_ext, 0, 'clothing', 'coat', 'outer', 1, 1, 9, 9) RETURNING id INTO v_item;
        INSERT INTO public.finder_searches (item_id, lane, cache_key, query, results, serp_call_id)
        VALUES (v_item, 'exact', repeat('a', 64), NULL, '[{"title": "x"}]', v_call);

        -- The refusals.
        BEGIN PERFORM public.fit_save(NULL, 'x', '{}', '{}', '[]', 'bg');                  -- an empty fit
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN PERFORM public.fit_save(NULL, 'x', '{}', '{}', jsonb_build_array(jsonb_build_object('piece_id', -1, 'x', 1, 'y', 1, 'w', 100)), 'bg');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- a piece not on the Rack
        BEGIN PERFORM public.fit_save(NULL, 'x', '{}', '{}', jsonb_build_array(jsonb_build_object('piece_id', v_a, 'x', 1200, 'y', 1, 'w', 100)), 'bg');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- off the table
        BEGIN PERFORM public.fit_save(NULL, 'x', '{}', '{}', jsonb_build_array(jsonb_build_object('piece_id', v_a, 'x', 1, 'y', 1, 'w', 5)), 'bg');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- too small to see
        BEGIN PERFORM public.fit_save(NULL, 'x', '{}', '{}', v_lay, 'neon');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                             -- a background outside the tokens
        BEGIN PERFORM public.fit_save(NULL, 'x', '{}', ARRAY['monsoon'], v_lay, 'bg');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                             -- a season outside the four
        BEGIN PERFORM public.fit_save(NULL, 'x', '{}', '{}', v_lay, 'bg', 'not-the-marker');
        EXCEPTION WHEN raise_exception THEN                                                  -- a marker that does not verify
            IF SQLERRM LIKE '%test marker does not verify%' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN UPDATE public.fit_versions SET background = 'bg' WHERE fit_id = v_fit;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN DELETE FROM public.fits WHERE id = v_fit;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN UPDATE public.fits SET occasion = ARRAY[''] WHERE id = v_fit;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- an empty tag
        BEGIN PERFORM public.fit_save(NULL, 'x', ARRAY['  '], '{}', v_lay, 'bg');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- an empty tag on a new fit
        BEGIN INSERT INTO public.piece_cutouts (piece_id, storage_path, method)
              VALUES (v_a, 'uploads/3b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.png', 'floodfill');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                             -- a cutout outside pieces/
        BEGIN INSERT INTO public.piece_cutouts (piece_id, storage_path, method)
              VALUES (v_a, 'pieces/test/3b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e/cut-0.png', 'floodfill');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                             -- a test cutout on a real piece
        BEGIN INSERT INTO public.serp_calls (engine, ok) VALUES ('bing', true);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN INSERT INTO public.serp_calls (engine, ok) VALUES ('google_lens', false);      -- a failure needs its error
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN INSERT INTO public.finder_searches (item_id, lane, cache_key, results, serp_call_id)
              VALUES (v_item, 'nearby', repeat('b', 64), '[]', v_call);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN UPDATE public.serp_calls SET searches_left = 250 WHERE id = v_call;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN TRUNCATE public.fits, public.fit_versions;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN TRUNCATE public.serp_calls, public.finder_searches;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN
            PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000000', true);
            PERFORM public.fit_save(NULL, 'x', '{}', '{}', v_lay, 'bg');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- nobody but the owner
        IF v_n <> 20 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: refusals (% of 20)', v_n;
        END IF;

        IF has_table_privilege('anon', 'public.fits', 'SELECT')
           OR has_table_privilege('authenticated', 'public.fits', 'INSERT')
           OR has_table_privilege('authenticated', 'public.fit_versions', 'INSERT')
           OR has_table_privilege('authenticated', 'public.fits', 'DELETE')
           OR has_column_privilege('authenticated', 'public.fits', 'is_test', 'UPDATE')
           OR NOT has_column_privilege('authenticated', 'public.fits', 'archived', 'UPDATE')
           OR NOT has_table_privilege('authenticated', 'public.serp_calls', 'INSERT')
           OR has_table_privilege('authenticated', 'public.serp_calls', 'UPDATE')
           OR NOT has_table_privilege('valemont_readonly', 'public.finder_searches', 'SELECT')
           OR has_function_privilege('anon', 'public.fit_save(bigint, text, text[], text[], jsonb, text, text)', 'EXECUTE')
           OR NOT has_function_privilege('authenticated', 'public.fit_save(bigint, text, text[], text[], jsonb, text, text)', 'EXECUTE') THEN
            RAISE EXCEPTION 'SELFTEST FAILED: grants';
        END IF;
        IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
              AND tablename IN ('fits', 'fit_versions', 'piece_cutouts', 'serp_calls', 'finder_searches')) <> 9 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: policies';
        END IF;

        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN
            RAISE;
        END IF;
    END;
    RAISE NOTICE '099 self-test passed (rolled back)';
END
$$;

INSERT INTO migration_log (name) VALUES ('099_fitlab_fits_finder')
ON CONFLICT (name) DO NOTHING;
