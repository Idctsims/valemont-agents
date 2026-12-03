-- db/103_feed_redecode_monitor_alerts.sql
--
-- Two owner decisions (2026-12-03):
--
-- 1. A Google News item whose link failed to decode at ingest may be decoded
--    LATER, once. 213 items (Nov 15 - Dec 3, worst Nov 16-20: Google's decode
--    endpoint failing for the worker, no code change of ours) were stored with
--    url NULL; a story's lead must have a url, so 207 kept stories had no lead
--    and never showed. Re-decoding from the owner's machine on Dec 3 worked
--    for 5 of 6 tried.
--      content_items gains redecode_attempts (tries after ingest) and
--      redecoded_at (set once, with the url). content_items_frozen allows,
--      on an item that is still url NULL and decode_failed, only:
--        (a) a failed try: redecode_attempts + 1, nothing else;
--        (b) the decode: url set, decode_failed false, redecoded_at set,
--            redecode_attempts + 1, nothing else.
--      Every other change still raises; the embedding clear is unchanged.
--      decode_failed = (url IS NULL) (db/032) keeps holding, so the item's
--      ingest failure is recorded by redecoded_at being set.
--
-- 2. monitor_alerts: the health monitor's one-push alerts' sent state, in the
--    database instead of process memory (the summary backlog's "already
--    alerted" was per process, so redeploys re-pushed it: Nov 24, 25, 30).
--    An app table, written by the worker only (DATABASE_URL); the owner reads.
--
-- SUPABASE: paste the whole file into the SQL Editor and Run. No BEGIN/COMMIT.

-- ===================================================================== 1 columns
ALTER TABLE public.content_items
    ADD COLUMN IF NOT EXISTS redecode_attempts smallint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS redecoded_at timestamptz;

ALTER TABLE public.content_items DROP CONSTRAINT IF EXISTS content_items_redecode_attempts;
ALTER TABLE public.content_items ADD CONSTRAINT content_items_redecode_attempts
    CHECK (redecode_attempts BETWEEN 0 AND 100);
ALTER TABLE public.content_items DROP CONSTRAINT IF EXISTS content_items_redecoded;
ALTER TABLE public.content_items ADD CONSTRAINT content_items_redecoded
    CHECK (redecoded_at IS NULL OR (url IS NOT NULL AND NOT decode_failed AND google_url IS NOT NULL
                                    AND redecode_attempts >= 1));

COMMENT ON COLUMN public.content_items.redecode_attempts IS
    'Google News decode tries after ingest (db/103); only on an item stored with url NULL.';
COMMENT ON COLUMN public.content_items.redecoded_at IS
    'When a link that failed to decode at ingest was decoded later (db/103). Set once, with url.';

-- ===================================================================== 2 the freeze
CREATE OR REPLACE FUNCTION public.content_items_frozen()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
    v_rest_new jsonb;
    v_rest_old jsonb;
BEGIN
    -- db/103: a link that failed to decode at ingest may be decoded later.
    IF OLD.url IS NULL AND OLD.decode_failed AND OLD.redecoded_at IS NULL THEN
        v_rest_new := to_jsonb(NEW) - 'embedding' - 'title_embedding' - 'youtube_key'
                      - 'url' - 'decode_failed' - 'redecoded_at' - 'redecode_attempts';
        v_rest_old := to_jsonb(OLD) - 'embedding' - 'title_embedding' - 'youtube_key'
                      - 'url' - 'decode_failed' - 'redecoded_at' - 'redecode_attempts';
        IF v_rest_new IS NOT DISTINCT FROM v_rest_old
           AND NEW.embedding::text IS NOT DISTINCT FROM OLD.embedding::text
           AND NEW.title_embedding::text IS NOT DISTINCT FROM OLD.title_embedding::text
           AND NEW.redecode_attempts = OLD.redecode_attempts + 1
           AND ((NEW.url IS NULL AND NEW.decode_failed AND NEW.redecoded_at IS NULL)
                OR (NEW.url IS NOT NULL AND NOT NEW.decode_failed AND NEW.redecoded_at IS NOT NULL)) THEN
            RETURN NEW;
        END IF;
    END IF;
    -- youtube_key is GENERATED (db/053): NULL in NEW inside a BEFORE trigger,
    -- and no UPDATE can set it.
    IF (NEW.embedding IS NOT NULL AND NEW.embedding::text IS DISTINCT FROM OLD.embedding::text)
       OR (NEW.title_embedding IS NOT NULL AND NEW.title_embedding::text IS DISTINCT FROM OLD.title_embedding::text)
       OR (to_jsonb(NEW) - 'embedding' - 'title_embedding' - 'youtube_key')
          IS DISTINCT FROM (to_jsonb(OLD) - 'embedding' - 'title_embedding' - 'youtube_key') THEN
        RAISE EXCEPTION 'content_items % is frozen: only clearing its embeddings is allowed', OLD.id;
    END IF;
    RETURN NEW;
END;
$function$;

-- ===================================================================== 3 monitor_alerts
CREATE TABLE IF NOT EXISTS public.monitor_alerts (
    alert      text PRIMARY KEY CHECK (alert ~ '^[a-z][a-z0-9_]{0,62}$'),
    alerted    boolean NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.monitor_alerts IS
    'The health monitor''s one-push alerts: sent (alerted) or re-armed, kept across restarts (db/103). Worker-written.';

ALTER TABLE public.monitor_alerts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS monitor_alerts_owner_read ON public.monitor_alerts;
CREATE POLICY monitor_alerts_owner_read ON public.monitor_alerts
    FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
REVOKE ALL ON public.monitor_alerts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.monitor_alerts TO authenticated;
GRANT SELECT ON public.monitor_alerts TO valemont_readonly;

-- ===================================================================== 4 self-test (rolled back)
DO $selftest$
DECLARE
    v_src   bigint;
    v_story bigint;
    v_item  bigint;
    v_keep  bigint;
    v_ok    boolean;
BEGIN
    BEGIN
        SELECT id INTO v_src FROM public.sources WHERE slug = '_e2e' AND is_test;
        IF v_src IS NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: no _e2e test source';
        END IF;
        INSERT INTO public.stories (pillars, title, is_test) VALUES (ARRAY['home'], 'self-test 103', true)
        RETURNING id INTO v_story;
        INSERT INTO public.content_items (source_id, external_id, url, google_url, title, published_at, story_id,
                                          decode_failed, is_test)
        VALUES (v_src, 'selftest:103a', NULL, 'https://news.google.com/rss/articles/selftest103a',
                'self-test undecoded', now(), v_story, true, true)
        RETURNING id INTO v_item;
        INSERT INTO public.content_items (source_id, external_id, url, google_url, title, published_at, story_id,
                                          is_test)
        VALUES (v_src, 'selftest:103b', 'https://selftest.invalid/103b',
                'https://news.google.com/rss/articles/selftest103b', 'self-test decoded', now(), v_story, true)
        RETURNING id INTO v_keep;

        -- (a) a failed try
        UPDATE public.content_items SET redecode_attempts = redecode_attempts + 1 WHERE id = v_item;
        IF (SELECT redecode_attempts FROM public.content_items WHERE id = v_item) <> 1 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a failed try was not counted';
        END IF;
        -- a try that skips a count is refused
        v_ok := false;
        BEGIN
            UPDATE public.content_items SET redecode_attempts = redecode_attempts + 2 WHERE id = v_item;
        EXCEPTION WHEN raise_exception THEN v_ok := SQLERRM LIKE '%is frozen%';
        END;
        IF NOT v_ok THEN RAISE EXCEPTION 'SELFTEST FAILED: attempts could jump'; END IF;
        -- the url alone, without its stamp, is refused
        v_ok := false;
        BEGIN
            UPDATE public.content_items SET url = 'https://selftest.invalid/103a', decode_failed = false,
                                            redecode_attempts = redecode_attempts + 1 WHERE id = v_item;
        EXCEPTION WHEN raise_exception THEN v_ok := SQLERRM LIKE '%is frozen%';
        END;
        IF NOT v_ok THEN RAISE EXCEPTION 'SELFTEST FAILED: a url could be set without redecoded_at'; END IF;
        -- a title change riding on a decode is refused
        v_ok := false;
        BEGIN
            UPDATE public.content_items SET url = 'https://selftest.invalid/103a', decode_failed = false,
                                            redecoded_at = now(), redecode_attempts = redecode_attempts + 1,
                                            title = 'edited' WHERE id = v_item;
        EXCEPTION WHEN raise_exception THEN v_ok := SQLERRM LIKE '%is frozen%';
        END;
        IF NOT v_ok THEN RAISE EXCEPTION 'SELFTEST FAILED: a decode could change the title'; END IF;
        -- (b) the decode
        UPDATE public.content_items SET url = 'https://selftest.invalid/103a', decode_failed = false,
                                        redecoded_at = now(), redecode_attempts = redecode_attempts + 1
         WHERE id = v_item;
        IF (SELECT url IS NULL OR decode_failed OR redecoded_at IS NULL OR redecode_attempts <> 2
              FROM public.content_items WHERE id = v_item) THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the decode was not stored';
        END IF;
        -- once decoded, the item is frozen again
        v_ok := false;
        BEGIN
            UPDATE public.content_items SET url = 'https://selftest.invalid/103c' WHERE id = v_item;
        EXCEPTION WHEN raise_exception THEN v_ok := SQLERRM LIKE '%is frozen%';
        END;
        IF NOT v_ok THEN RAISE EXCEPTION 'SELFTEST FAILED: a decoded url could be changed'; END IF;
        -- an item decoded at ingest gets no tries at all
        v_ok := false;
        BEGIN
            UPDATE public.content_items SET redecode_attempts = 1 WHERE id = v_keep;
        EXCEPTION WHEN raise_exception THEN v_ok := SQLERRM LIKE '%is frozen%';
        END;
        IF NOT v_ok THEN RAISE EXCEPTION 'SELFTEST FAILED: a decoded item took a try'; END IF;
        -- nor can its url be swapped under the guise of a late decode
        v_ok := false;
        BEGIN
            UPDATE public.content_items SET url = 'https://selftest.invalid/103d', redecoded_at = now(),
                                            redecode_attempts = redecode_attempts + 1 WHERE id = v_keep;
        EXCEPTION WHEN raise_exception THEN v_ok := SQLERRM LIKE '%is frozen%';
        END;
        IF NOT v_ok THEN RAISE EXCEPTION 'SELFTEST FAILED: an ingest-decoded url could be replaced'; END IF;
        -- the embedding clear still works
        UPDATE public.content_items SET embedding = NULL, title_embedding = NULL WHERE id = v_keep;

        -- monitor_alerts: one row per alert
        INSERT INTO public.monitor_alerts (alert, alerted) VALUES ('selftest_103', true);
        v_ok := false;
        BEGIN
            INSERT INTO public.monitor_alerts (alert, alerted) VALUES ('selftest_103', false);
        EXCEPTION WHEN unique_violation THEN v_ok := true;
        END;
        IF NOT v_ok THEN RAISE EXCEPTION 'SELFTEST FAILED: two rows for one alert'; END IF;
        v_ok := false;
        BEGIN
            INSERT INTO public.monitor_alerts (alert, alerted) VALUES ('Bad Name', false);
        EXCEPTION WHEN check_violation THEN v_ok := true;
        END;
        IF NOT v_ok THEN RAISE EXCEPTION 'SELFTEST FAILED: a bad alert name was accepted'; END IF;

        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN
            RAISE;
        END IF;
    END;
    RAISE NOTICE '103 self-test passed (rolled back)';
END
$selftest$;

-- ===================================================================== 5 record
INSERT INTO public.migration_log (name) VALUES ('103_feed_redecode_monitor_alerts');
