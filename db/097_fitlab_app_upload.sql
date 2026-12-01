-- db/097_fitlab_app_upload.sql
--
-- Fit Lab Phase 6.1b (owner, 2026-12-01; docs/fitlab_phase61.md §9): uploading
-- screenshots in the app. The owner works from screenshots, so this is the main
-- way in; the Shortcut (db/096) stays as an optional extra.
--
-- The browser uploads each resized screenshot straight to the private `fitlab`
-- bucket under uploads/ with the owner's own session (the dashboard policy
-- "fitlab owner upload"); the server action signs it (which also proves the
-- object exists) and calls inbox_upload(), which records the item and queues
-- ONE vision_detect job, exactly as a Shortcut image does (db/096).
--
--   inbox_items.source  'shortcut' | 'app'. A Shortcut item carries its token;
--                       an app upload carries none (the owner's session is the
--                       credential). App uploads are images under uploads/;
--                       Shortcut images stay under inbox/. Test rows sit under
--                       <prefix>/test/ as before.
--   inbox_upload()      SECURITY DEFINER, for the signed-in owner only (never
--                       anon): at most 40 app uploads in 10 minutes; is_test
--                       only with the verified e2e marker.
--
-- Storage, read only (CLAUDE.md §5; postgres cannot CREATE POLICY on
-- storage.objects): the owner adds "fitlab owner upload" in the dashboard
-- before this paste. Section 0 refuses unless the bucket is private and the
-- policies that reference bucket 'fitlab' are exactly the two: the owner read
-- (SELECT) and the owner upload (INSERT, under uploads/). Names are matched as
-- prefixes (the dashboard appends a suffix, Nov 30).
--
-- Rows already in inbox_items (Shortcut items, all test) stay as they are:
-- source defaults to 'shortcut'. No row changes.
-- Prerequisites: db/096. SUPABASE: paste the whole file and Run. No BEGIN/COMMIT.

-- ===================================================================== 0
-- The bucket and its two policies, asserted (read only).

DO $$
DECLARE
    v_n int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'fitlab' AND public = false) THEN
        RAISE EXCEPTION '097: the fitlab bucket is missing or public';
    END IF;
    SELECT count(*) INTO v_n
      FROM pg_policies
     WHERE schemaname = 'storage' AND tablename = 'objects'
       AND (coalesce(qual, '') || ' ' || coalesce(with_check, '')) LIKE '%''fitlab''%';
    IF v_n <> 2 THEN
        RAISE EXCEPTION '097: % storage policies reference bucket fitlab; expected exactly 2 ("fitlab owner read" and "fitlab owner upload")', v_n;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
         WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname LIKE 'fitlab owner read%'
           AND cmd = 'SELECT' AND roles = '{authenticated}'::name[]
           AND qual LIKE '%''fitlab''%' AND qual LIKE '%is_owner()%') THEN
        RAISE EXCEPTION '097: "fitlab owner read" must be SELECT, for authenticated, using bucket_id = ''fitlab'' and public.is_owner()';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
         WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname LIKE 'fitlab owner upload%'
           AND cmd = 'INSERT' AND roles = '{authenticated}'::name[]
           AND with_check LIKE '%''fitlab''%' AND with_check LIKE '%is_owner()%' AND with_check LIKE '%''uploads/%''%') THEN
        RAISE EXCEPTION '097: "fitlab owner upload" must be INSERT, for authenticated, with check bucket_id = ''fitlab'' and public.is_owner() and name like ''uploads/%%''';
    END IF;
END
$$;

-- ===================================================================== 1
-- inbox_items: where an item came from.

ALTER TABLE inbox_items ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'shortcut';
ALTER TABLE inbox_items ALTER COLUMN token_id DROP NOT NULL;

ALTER TABLE inbox_items DROP CONSTRAINT IF EXISTS inbox_items_source;
ALTER TABLE inbox_items ADD CONSTRAINT inbox_items_source CHECK (
    source IN ('shortcut', 'app')
    AND (source = 'shortcut') = (token_id IS NOT NULL)
    AND (source <> 'app' OR kind = 'image'));

ALTER TABLE inbox_items DROP CONSTRAINT IF EXISTS inbox_items_storage_path_check;
ALTER TABLE inbox_items ADD CONSTRAINT inbox_items_storage_path_check CHECK (
    storage_path ~ '^(inbox|uploads)/(test/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$');

-- Shortcut images under inbox/, app uploads under uploads/; test rows under <prefix>/test/.
ALTER TABLE inbox_items DROP CONSTRAINT IF EXISTS inbox_items_test_path;
ALTER TABLE inbox_items ADD CONSTRAINT inbox_items_test_path CHECK (
    storage_path IS NULL
    OR (storage_path LIKE (CASE source WHEN 'app' THEN 'uploads/' ELSE 'inbox/' END) || '%'
        AND is_test = (storage_path LIKE (CASE source WHEN 'app' THEN 'uploads/test/' ELSE 'inbox/test/' END) || '%')));

CREATE INDEX IF NOT EXISTS inbox_items_app_recent ON inbox_items (received_at DESC) WHERE source = 'app';

-- A Shortcut item takes is_test from its token (db/096); an app upload's is set
-- by inbox_upload() alone (no grant lets anyone else insert).
CREATE OR REPLACE FUNCTION public.inbox_items_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.received_at := now();
    IF NEW.token_id IS NOT NULL THEN
        NEW.is_test := (SELECT t.is_test FROM public.inbox_tokens t WHERE t.id = NEW.token_id);
    END IF;
    RETURN NEW;
END
$$;

-- ===================================================================== 2
-- The owner's upload.

CREATE OR REPLACE FUNCTION public.inbox_upload(
    p_storage_path text, p_width integer, p_height integer, p_image_url text, p_marker text DEFAULT NULL)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_test boolean := false;
    v_id   bigint;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_owner() THEN
        RAISE EXCEPTION 'inbox_upload: the owner only';
    END IF;
    IF p_marker IS NOT NULL THEN
        IF NOT public.e2e_marker_ok(p_marker) THEN
            RAISE EXCEPTION 'inbox_upload: the test marker does not verify';
        END IF;
        v_test := true;
    END IF;
    IF p_image_url IS NULL OR p_image_url !~ '^https://' THEN
        RAISE EXCEPTION 'inbox_upload: an upload needs its signed https URL';
    END IF;
    -- One upload at a time per owner while counting: a batch never slips past the cap.
    PERFORM pg_advisory_xact_lock(hashtext('inbox_upload'));
    IF (SELECT count(*) FROM public.inbox_items i
         WHERE i.source = 'app' AND i.received_at > now() - interval '10 minutes') >= 40 THEN
        RAISE EXCEPTION 'inbox_upload: 40 uploads in 10 minutes; wait a few minutes';
    END IF;

    INSERT INTO public.inbox_items (source, kind, storage_path, width, height, is_test)
    VALUES ('app', 'image', p_storage_path, p_width, p_height, v_test)
    RETURNING id INTO v_id;
    INSERT INTO public.inbox_item_events (item_id, status) VALUES (v_id, 'queued');
    -- The signed URL lives only in the job (1 hour), as for a Shortcut image.
    INSERT INTO public.job_queue (kind, payload)
    VALUES ('vision_detect', jsonb_build_object('item_id', v_id, 'image_url', p_image_url));
    RETURN v_id;
END
$$;

REVOKE ALL ON FUNCTION public.inbox_upload(text, integer, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inbox_upload(text, integer, integer, text, text) TO authenticated;

-- ===================================================================== 3
-- Self-test, rolled back.

DO $$
DECLARE
    v_owner  uuid := (SELECT owner_id FROM public.app_settings LIMIT 1);
    v_id     bigint;
    v_tok    bigint;
    v_n      int := 0;
    v_i      int;
    v_real   text := 'uploads/0b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg';
    v_url    text := 'https://example.invalid/signed';
BEGIN
    BEGIN
        IF v_owner IS NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: no owner in app_settings';
        END IF;
        PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);

        v_id := public.inbox_upload(v_real, 724, 1568, v_url);
        IF (SELECT source || '/' || kind || '/' || is_test::text || '/' || coalesce(token_id::text, '-')
              FROM public.inbox_items WHERE id = v_id) IS DISTINCT FROM 'app/image/false/-' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: an app upload is source app, an image, real, with no token';
        END IF;
        IF (SELECT status FROM public.inbox_item_events WHERE item_id = v_id ORDER BY id DESC LIMIT 1) IS DISTINCT FROM 'queued'
           OR (SELECT count(*) FROM public.job_queue WHERE kind = 'vision_detect'
                 AND (payload ->> 'item_id')::bigint = v_id AND payload ->> 'image_url' = v_url) <> 1 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: an upload queues one event and one vision_detect job';
        END IF;

        -- A Shortcut item still works as in db/096, and still takes is_test from its token.
        INSERT INTO public.inbox_tokens (token_sha256, label, is_test) VALUES (repeat('e', 64), 'self-test', true)
        RETURNING id INTO v_tok;
        v_id := (public.inbox_receive(repeat('e', 64), 'url', 'https://a.b/c', NULL, NULL, NULL, NULL, NULL) ->> 'id')::bigint;
        IF (SELECT source || '/' || is_test::text FROM public.inbox_items WHERE id = v_id) IS DISTINCT FROM 'shortcut/true' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the Shortcut path (source shortcut, is_test from its token)';
        END IF;

        -- The refusals.
        BEGIN  -- an app upload outside uploads/
            PERFORM public.inbox_upload('inbox/0b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg', 10, 10, v_url);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- a real upload under uploads/test/
            PERFORM public.inbox_upload('uploads/test/0b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg', 10, 10, v_url);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- no signed URL
            PERFORM public.inbox_upload(v_real, 10, 10, NULL);
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN  -- a marker that does not verify
            PERFORM public.inbox_upload(v_real, 10, 10, v_url, 'not-the-marker');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN  -- an app row with a token
            INSERT INTO public.inbox_items (source, token_id, kind, storage_path, width, height)
            VALUES ('app', v_tok, 'image', 'uploads/test/0b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg', 10, 10);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- a Shortcut row without one
            INSERT INTO public.inbox_items (source, kind, url) VALUES ('shortcut', 'url', 'https://a.b');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- an app link (app uploads are images)
            INSERT INTO public.inbox_items (source, kind, url) VALUES ('app', 'url', 'https://a.b');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- a Shortcut image stored under uploads/
            INSERT INTO public.inbox_items (source, token_id, kind, storage_path, width, height)
            VALUES ('shortcut', v_tok, 'image', 'uploads/test/0b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg', 10, 10);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- an unknown source (a link with no token: only the source check refuses it)
            INSERT INTO public.inbox_items (source, kind, url) VALUES ('email', 'url', 'https://a.b');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- the 41st upload in 10 minutes (39 more after the first)
            FOR v_i IN 1..40 LOOP
                PERFORM public.inbox_upload(v_real, 10, 10, v_url);
            END LOOP;
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM LIKE '%40 uploads in 10 minutes%' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN  -- nobody but the owner
            PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000000', true);
            PERFORM public.inbox_upload(v_real, 10, 10, v_url);
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN  -- nor with no session at all
            PERFORM set_config('request.jwt.claim.sub', '', true);
            PERFORM public.inbox_upload(v_real, 10, 10, v_url);
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        IF v_n <> 12 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: refusals (% of 12)', v_n;
        END IF;

        IF has_function_privilege('anon', 'public.inbox_upload(text, integer, integer, text, text)', 'EXECUTE')
           OR NOT has_function_privilege('authenticated', 'public.inbox_upload(text, integer, integer, text, text)', 'EXECUTE')
           OR has_table_privilege('authenticated', 'public.inbox_items', 'INSERT') THEN
            RAISE EXCEPTION 'SELFTEST FAILED: grants';
        END IF;

        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN
            RAISE;
        END IF;
    END;
    RAISE NOTICE '097 self-test passed (rolled back)';
END
$$;

INSERT INTO migration_log (name) VALUES ('097_fitlab_app_upload')
ON CONFLICT (name) DO NOTHING;
