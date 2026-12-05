-- db/107_fitlab_compare.sql
--
-- Fit Lab: compare a fit with its Inspo (owner, 2026-12-04: "have a inspo pick
-- and directly compile a comparable fit directly beside it"). A fit may point
-- at one Inspo image, the look it is compared against: the board shows that
-- image beside the table, the fit's page shows the two side by side, and the
-- export can draw both.
--
--   fits.inspo_extraction_id  the Inspo image (an extractions row): set when a
--                             fit is made from one (fit_save's new p_inspo, or
--                             a build's reference), and changed or cleared later
--                             by the owner (UPDATE of that one column). Only a
--                             stored Inspo image (schema scene_items, its file
--                             kept), real or test as the fit is.
--   fits_guard()              db/099's, plus that check; the column joins the
--                             ones the owner may change.
--   fit_save()                db/099's with p_inspo (bigint, default NULL) last:
--                             a new fit takes it; an edit sets it only when it is
--                             given (NULL leaves it as it is). The 7-argument
--                             function is dropped; the web calls it by name.
--
-- Nothing else changes: fit_versions keep the look; the link is the fit's
-- identity, like its name. Not a money table. Prerequisites: db/096, db/099.
-- SUPABASE: paste the whole file and run it once; it ends with a rolled-back
-- self-test that raises on any wrong result.

-- ===================================================================== 1
-- The link.

ALTER TABLE fits ADD COLUMN IF NOT EXISTS inspo_extraction_id BIGINT REFERENCES extractions (id);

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
    ELSE
        IF NEW.id <> OLD.id OR NEW.is_test <> OLD.is_test OR NEW.created_at <> OLD.created_at THEN
            RAISE EXCEPTION 'fits: only the name, tags, archived and the inspo change';
        END IF;
        IF EXISTS (SELECT 1 FROM unnest(NEW.occasion) t WHERE char_length(btrim(t)) NOT BETWEEN 1 AND 30) THEN
            RAISE EXCEPTION 'fits: an occasion tag is 1 to 30 characters';
        END IF;
        NEW.updated_at := now();
    END IF;
    -- The inspo: a stored Inspo image, real or test as the fit is. Checked only
    -- when it is set or changed, so an old link never blocks a rename.
    IF NEW.inspo_extraction_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR NEW.inspo_extraction_id IS DISTINCT FROM OLD.inspo_extraction_id)
       AND NOT EXISTS (SELECT 1 FROM public.extractions e
                        WHERE e.id = NEW.inspo_extraction_id AND e.schema = 'scene_items'
                          AND e.storage_path IS NOT NULL AND e.is_test = NEW.is_test) THEN
        RAISE EXCEPTION 'fits: inspo % is not an Inspo image on this side', NEW.inspo_extraction_id;
    END IF;
    RETURN NEW;
END
$$;

-- ===================================================================== 2
-- Saving a fit, with its inspo.

DROP FUNCTION IF EXISTS public.fit_save(bigint, text, text[], text[], jsonb, text, text);

CREATE OR REPLACE FUNCTION public.fit_save(
    p_fit_id bigint, p_name text, p_occasion text[], p_season text[], p_layout jsonb, p_background text,
    p_marker text DEFAULT NULL, p_inspo bigint DEFAULT NULL)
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
        INSERT INTO public.fits (name, occasion, season, is_test, inspo_extraction_id)
        VALUES (p_name, coalesce(p_occasion, '{}'), coalesce(p_season, '{}'), v_test, p_inspo)
        RETURNING id INTO v_fit;
    ELSE
        IF (SELECT f.is_test FROM public.fits f WHERE f.id = v_fit) IS DISTINCT FROM v_test THEN
            RAISE EXCEPTION 'fit_save: no such fit';
        END IF;
        UPDATE public.fits SET name = p_name, occasion = coalesce(p_occasion, '{}'), season = coalesce(p_season, '{}'),
                               inspo_extraction_id = coalesce(p_inspo, inspo_extraction_id)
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

-- ===================================================================== 3
-- Access.

GRANT UPDATE (inspo_extraction_id) ON fits TO authenticated;
REVOKE ALL ON FUNCTION public.fits_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fit_save(bigint, text, text[], text[], jsonb, text, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fit_save(bigint, text, text[], text[], jsonb, text, text, bigint) TO authenticated;

-- ===================================================================== 4
-- Self-test, rolled back.

DO $$
DECLARE
    v_owner  uuid := (SELECT owner_id FROM public.app_settings LIMIT 1);
    v_a      bigint;
    v_up1    bigint;
    v_up2    bigint;
    v_up3    bigint;
    v_e1     bigint;
    v_e2     bigint;
    v_slip   bigint;
    v_local  bigint;
    v_tfit   bigint;
    v_r      jsonb;
    v_fit    bigint;
    v_fit2   bigint;
    v_n      int := 0;
    v_lay    jsonb;
BEGIN
    BEGIN
        IF v_owner IS NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: no owner in app_settings';
        END IF;
        PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
        v_a := public.piece_save('{"source": "link", "kind": "clothing", "slot": "outer", "category": "coat", "domain": "self-test.invalid", "url": "https://self-test.invalid/107"}',
                                 '[]', '{"step": "jsonld", "price": 128, "currency": "USD"}');
        v_lay := jsonb_build_array(jsonb_build_object('piece_id', v_a, 'x', 300, 'y', 200, 'w', 400));

        -- Two real Inspo images, a stored slip, a local image, a test fit.
        v_up1 := public.inbox_upload('uploads/5b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f21.jpg', 724, 1568, 'https://example.invalid/s');
        v_up2 := public.inbox_upload('uploads/5b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f22.jpg', 724, 1568, 'https://example.invalid/s');
        v_up3 := public.inbox_upload('uploads/5b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f23.jpg', 724, 1568, 'https://example.invalid/s');
        INSERT INTO public.extractions (source, inbox_item_id, storage_path, width, height, schema, model, result, item_count)
        VALUES ('inbox', v_up1, 'x', 1, 1, 'scene_items', 'x', '{}', 0) RETURNING id INTO v_e1;
        INSERT INTO public.extractions (source, inbox_item_id, storage_path, width, height, schema, model, result, item_count)
        VALUES ('inbox', v_up2, 'x', 1, 1, 'scene_items', 'x', '{}', 0) RETURNING id INTO v_e2;
        INSERT INTO public.extractions (source, inbox_item_id, storage_path, width, height, schema, model, result, item_count)
        VALUES ('inbox', v_up3, 'x', 1, 1, 'slip', 'x', '{}', 0) RETURNING id INTO v_slip;
        INSERT INTO public.extractions (source, label, width, height, schema, model, result, item_count)
        VALUES ('local', 'self-test', 10, 10, 'scene_items', 'x', '{}', 0) RETURNING id INTO v_local;
        INSERT INTO public.fits (name, is_test) VALUES ('self-test test fit', true) RETURNING id INTO v_tfit;

        -- A new fit with its inspo; an edit without one keeps it; an edit with one changes it.
        v_r := public.fit_save(NULL, 'Compared', '{}', '{}', v_lay, 'surface-2', NULL, v_e1);
        v_fit := (v_r ->> 'fit_id')::bigint;
        IF (SELECT inspo_extraction_id FROM public.fits WHERE id = v_fit) IS DISTINCT FROM v_e1 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a new fit takes its inspo';
        END IF;
        PERFORM public.fit_save(v_fit, 'Compared, again', '{}', '{}', v_lay, 'wood');
        IF (SELECT inspo_extraction_id FROM public.fits WHERE id = v_fit) IS DISTINCT FROM v_e1
           OR (SELECT count(*) FROM public.fit_versions WHERE fit_id = v_fit) <> 2 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: an edit without an inspo keeps it';
        END IF;
        PERFORM public.fit_save(v_fit, 'Compared, again', '{}', '{}', v_lay, 'wood', NULL, v_e2);
        IF (SELECT inspo_extraction_id FROM public.fits WHERE id = v_fit) IS DISTINCT FROM v_e2 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: an edit with an inspo changes it';
        END IF;
        -- The 7-argument call still works (no inspo), and the owner's UPDATE sets and clears it.
        v_fit2 := (public.fit_save(NULL, 'Plain', '{}', '{}', v_lay, 'bg', NULL) ->> 'fit_id')::bigint;
        IF (SELECT inspo_extraction_id FROM public.fits WHERE id = v_fit2) IS NOT NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a fit without an inspo';
        END IF;
        UPDATE public.fits SET inspo_extraction_id = v_e1 WHERE id = v_fit2;
        UPDATE public.fits SET name = 'Plain, renamed' WHERE id = v_fit2;
        UPDATE public.fits SET inspo_extraction_id = NULL WHERE id = v_fit2;
        IF (SELECT inspo_extraction_id FROM public.fits WHERE id = v_fit2) IS NOT NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the owner clears the inspo';
        END IF;

        -- The refusals.
        BEGIN UPDATE public.fits SET inspo_extraction_id = v_slip WHERE id = v_fit2;          -- a slip, not Inspo
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM LIKE 'fits: inspo%' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN UPDATE public.fits SET inspo_extraction_id = v_local WHERE id = v_fit2;         -- no stored image
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM LIKE 'fits: inspo%' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN UPDATE public.fits SET inspo_extraction_id = -1 WHERE id = v_fit2;              -- no such image
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM LIKE 'fits: inspo%' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN UPDATE public.fits SET inspo_extraction_id = v_e1 WHERE id = v_tfit;            -- a real image on a test fit
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM LIKE 'fits: inspo%' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN PERFORM public.fit_save(NULL, 'x', '{}', '{}', v_lay, 'bg', NULL, v_slip);       -- fit_save too
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM LIKE 'fits: inspo%' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN PERFORM public.fit_save(v_fit, 'x', '{}', '{}', v_lay, 'bg', NULL, v_local);
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM LIKE 'fits: inspo%' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN UPDATE public.fits SET is_test = true WHERE id = v_fit2;                         -- db/099's rules hold
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN DELETE FROM public.fits WHERE id = v_fit2;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN UPDATE public.fits SET occasion = ARRAY[''] WHERE id = v_fit2;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN
            PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000000', true);
            PERFORM public.fit_save(NULL, 'x', '{}', '{}', v_lay, 'bg', NULL, v_e1);
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- nobody but the owner
        IF v_n <> 10 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: refusals (% of 10)', v_n;
        END IF;

        IF NOT has_column_privilege('authenticated', 'public.fits', 'inspo_extraction_id', 'UPDATE')
           OR has_column_privilege('authenticated', 'public.fits', 'is_test', 'UPDATE')
           OR has_table_privilege('authenticated', 'public.fits', 'INSERT')
           OR has_table_privilege('anon', 'public.fits', 'SELECT')
           OR NOT has_column_privilege('valemont_readonly', 'public.fits', 'inspo_extraction_id', 'SELECT')
           OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                       WHERE n.nspname = 'public' AND p.proname = 'fit_save' AND p.pronargs <> 8)
           OR has_function_privilege('anon', 'public.fit_save(bigint, text, text[], text[], jsonb, text, text, bigint)', 'EXECUTE')
           OR NOT has_function_privilege('authenticated', 'public.fit_save(bigint, text, text[], text[], jsonb, text, text, bigint)', 'EXECUTE') THEN
            RAISE EXCEPTION 'SELFTEST FAILED: grants';
        END IF;

        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN
            RAISE;
        END IF;
    END;
    RAISE NOTICE '107 self-test passed (rolled back)';
END
$$;

INSERT INTO migration_log (name) VALUES ('107_fitlab_compare')
ON CONFLICT (name) DO NOTHING;
