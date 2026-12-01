-- db/100_fitlab_style.sql
--
-- Fit Lab 6.5 (owner, 2026-12-01; docs/fitlab_phase65.md): build a fit from a
-- reference image, the colour check, Style DNA.
--
--   style_ref_marks    APPEND-ONLY: an uploaded image marked (or unmarked) as a
--                      style reference; the newest mark per image wins.
--   v_style_refs       the images whose newest mark is on, with their extraction.
--   style_dna          APPEND-ONLY versions of the owner's Style DNA, written by the
--                      worker only. At most 4 real rebuilds a Chicago day (trigger).
--   fit_builds         APPEND-ONLY: a build from a reference: per worn item, the
--                      Rack piece chosen (or none), up to 2 runners-up, the reason.
--   fit_build_choices  APPEND-ONLY: the owner's edits on the Build page; the newest
--                      per (build, item) wins. The model's picks never change.
--   colour_checks      APPEND-ONLY: a stylist's colour check on a fit (a saved
--                      version, or an unsaved board).
--   style_dna_request  queues ONE `style_dna` job, 20 minutes after the last
--                      change (a mark, a marked reference's detection landing,
--                      a piece saved or moved, a fit saved); past
--                      the day's 4th rebuild it waits for 00:20 Chicago tomorrow.
--   ctx_fitlab()       replaced: adds style_dna, rack counts and recent fits.
--
-- Every piece a build, a choice or a fix names must be an owned or want piece in
-- the item's slot (owner, Dec 1: Rack first, same slot). None of these is a
-- money table. No storage change: section 0 asserts the same three policies.
-- Prerequisites: db/096-099.
-- SUPABASE: paste the whole file and Run. No BEGIN/COMMIT.

-- ===================================================================== 0
-- The bucket and its three policies, unchanged since db/098 (read only).

DO $$
DECLARE
    v_n int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'fitlab' AND public = false) THEN
        RAISE EXCEPTION '100: the fitlab bucket is missing or public';
    END IF;
    SELECT count(*) INTO v_n FROM pg_policies
     WHERE schemaname = 'storage' AND tablename = 'objects'
       AND (coalesce(qual, '') || ' ' || coalesce(with_check, '')) LIKE '%''fitlab''%';
    IF v_n <> 3 THEN
        RAISE EXCEPTION '100: % storage policies reference bucket fitlab; expected exactly 3 (read, upload, pieces)', v_n;
    END IF;
END
$$;

-- ===================================================================== 1
-- References.

CREATE TABLE IF NOT EXISTS style_ref_marks (
    id             BIGSERIAL    PRIMARY KEY,
    inbox_item_id  BIGINT       NOT NULL REFERENCES inbox_items (id),
    is_on          BOOLEAN      NOT NULL,
    is_test        BOOLEAN      NOT NULL DEFAULT false,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS style_ref_marks_item ON style_ref_marks (inbox_item_id, id DESC);

CREATE OR REPLACE VIEW v_style_refs WITH (security_invoker = true) AS
SELECT r.inbox_item_id, r.extraction_id, r.marked_at, r.is_test
  FROM (SELECT DISTINCT ON (m.inbox_item_id)
               m.inbox_item_id, m.is_on, m.created_at AS marked_at, m.is_test,
               (SELECT e.id FROM public.extractions e WHERE e.inbox_item_id = m.inbox_item_id
                 ORDER BY e.id DESC LIMIT 1) AS extraction_id
          FROM public.style_ref_marks m
         ORDER BY m.inbox_item_id, m.id DESC) r
 WHERE r.is_on;

-- ===================================================================== 2
-- Style DNA.

CREATE TABLE IF NOT EXISTS style_dna (
    id           BIGSERIAL    PRIMARY KEY,
    version      INTEGER      NOT NULL CHECK (version >= 1),
    summary      TEXT         NOT NULL CHECK (char_length(btrim(summary)) BETWEEN 1 AND 1200),
    palette      JSONB        NOT NULL CHECK (jsonb_typeof(palette) = 'array' AND jsonb_array_length(palette) <= 8),
    silhouettes  TEXT[]       NOT NULL DEFAULT '{}' CHECK (cardinality(silhouettes) <= 8),
    staples      TEXT[]       NOT NULL DEFAULT '{}' CHECK (cardinality(staples) <= 8),
    sources      JSONB        NOT NULL CHECK (jsonb_typeof(sources) = 'object'),
    model        TEXT         NOT NULL CHECK (char_length(model) BETWEEN 1 AND 80),
    ai_usage_id  BIGINT       REFERENCES ai_usage (id),
    is_test      BOOLEAN      NOT NULL DEFAULT false,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT style_dna_number UNIQUE (is_test, version)
);

-- The day's real rebuilds, and when the next one may run: 20 minutes from now,
-- or 00:20 Chicago tomorrow once 4 have run today.
CREATE OR REPLACE FUNCTION public.style_dna_today()
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT count(*)::int FROM public.style_dna d
     WHERE NOT d.is_test AND (d.created_at AT TIME ZONE 'America/Chicago')::date = public.owner_today();
$$;

CREATE OR REPLACE FUNCTION public.style_dna_next_run()
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT CASE WHEN public.style_dna_today() < 4 THEN now() + interval '20 minutes'
                ELSE ((public.owner_today() + 1)::timestamp + interval '20 minutes') AT TIME ZONE 'America/Chicago' END;
$$;

CREATE OR REPLACE FUNCTION public.style_dna_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_bad int;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('style_dna_rows'));
    IF NOT NEW.is_test AND public.style_dna_today() >= 4 THEN
        RAISE EXCEPTION 'style_dna: 4 rebuilds today already; the next runs tomorrow';
    END IF;
    SELECT count(*) INTO v_bad FROM jsonb_array_elements(NEW.palette) c
     WHERE jsonb_typeof(c) <> 'object' OR jsonb_typeof(c -> 'name') <> 'string'
        OR char_length(c ->> 'name') NOT BETWEEN 1 AND 40 OR coalesce(c ->> 'hex', '') !~ '^#[0-9a-f]{6}$';
    IF v_bad > 0 THEN
        RAISE EXCEPTION 'style_dna: each palette colour is {name, hex #rrggbb}';
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(NEW.silhouettes || NEW.staples) t WHERE char_length(btrim(t)) NOT BETWEEN 1 AND 80) THEN
        RAISE EXCEPTION 'style_dna: a silhouette or staple is 1 to 80 characters';
    END IF;
    NEW.version := coalesce((SELECT max(d.version) FROM public.style_dna d WHERE d.is_test = NEW.is_test), 0) + 1;
    NEW.created_at := now();
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS style_dna_stamp ON style_dna;
CREATE TRIGGER style_dna_stamp BEFORE INSERT ON style_dna FOR EACH ROW EXECUTE FUNCTION public.style_dna_stamp();

-- ===================================================================== 3
-- Builds and the owner's choices.

CREATE TABLE IF NOT EXISTS fit_builds (
    id             BIGSERIAL    PRIMARY KEY,
    extraction_id  BIGINT       NOT NULL REFERENCES extractions (id),
    style_dna_id   BIGINT       REFERENCES style_dna (id),
    rows           JSONB        NOT NULL CHECK (jsonb_typeof(rows) = 'array' AND jsonb_array_length(rows) BETWEEN 1 AND 12),
    model          TEXT         NOT NULL CHECK (char_length(model) BETWEEN 1 AND 80),
    ai_usage_id    BIGINT       REFERENCES ai_usage (id),
    is_test        BOOLEAN      NOT NULL DEFAULT false,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fit_builds_extraction ON fit_builds (extraction_id, id DESC);

CREATE TABLE IF NOT EXISTS fit_build_choices (
    id          BIGSERIAL    PRIMARY KEY,
    build_id    BIGINT       NOT NULL REFERENCES fit_builds (id),
    item_id     BIGINT       NOT NULL REFERENCES extraction_items (id),
    piece_id    BIGINT       REFERENCES pieces (id),
    excluded    BOOLEAN      NOT NULL DEFAULT false,
    is_test     BOOLEAN      NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT fit_build_choices_shape CHECK ((piece_id IS NULL) = excluded)
);
CREATE INDEX IF NOT EXISTS fit_build_choices_build ON fit_build_choices (build_id, item_id, id DESC);

-- A piece may stand for an item only when it is on the Rack (owned or want),
-- in the item's slot, and real or test as the item is.
CREATE OR REPLACE FUNCTION public.fitlab_piece_fits_item(p_piece bigint, p_item bigint)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT EXISTS (SELECT 1 FROM public.pieces p JOIN public.extraction_items i ON i.id = p_item
                    WHERE p.id = p_piece AND p.status IN ('owned', 'want')
                      AND p.slot = i.slot AND p.is_test = i.is_test);
$$;

CREATE OR REPLACE FUNCTION public.fit_builds_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_row   jsonb;
    v_item  bigint;
    v_alt   jsonb;
BEGIN
    NEW.created_at := now();
    NEW.is_test := (SELECT e.is_test FROM public.extractions e WHERE e.id = NEW.extraction_id);
    FOR v_row IN SELECT x FROM jsonb_array_elements(NEW.rows) x LOOP
        v_item := (v_row ->> 'item_id')::bigint;
        IF NOT EXISTS (SELECT 1 FROM public.extraction_items i WHERE i.id = v_item AND i.extraction_id = NEW.extraction_id) THEN
            RAISE EXCEPTION 'fit_builds: item % is not in this reference', v_row ->> 'item_id';
        END IF;
        IF jsonb_typeof(v_row -> 'piece_id') = 'number'
           AND NOT public.fitlab_piece_fits_item((v_row ->> 'piece_id')::bigint, v_item) THEN
            RAISE EXCEPTION 'fit_builds: piece % is not a Rack piece in item %''s slot', v_row ->> 'piece_id', v_item;
        END IF;
        IF jsonb_typeof(v_row -> 'alternates') IS DISTINCT FROM 'array' OR jsonb_array_length(v_row -> 'alternates') > 2
           OR char_length(coalesce(v_row ->> 'reason', '')) > 200 THEN
            RAISE EXCEPTION 'fit_builds: a row has at most 2 runners-up and a reason of 200 characters';
        END IF;
        FOR v_alt IN SELECT a FROM jsonb_array_elements(v_row -> 'alternates') a LOOP
            IF NOT public.fitlab_piece_fits_item((v_alt #>> '{}')::bigint, v_item) THEN
                RAISE EXCEPTION 'fit_builds: runner-up % is not a Rack piece in item %''s slot', v_alt #>> '{}', v_item;
            END IF;
        END LOOP;
    END LOOP;
    RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION public.fit_build_choices_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.created_at := now();
    NEW.is_test := (SELECT b.is_test FROM public.fit_builds b WHERE b.id = NEW.build_id);
    IF NOT EXISTS (SELECT 1 FROM public.fit_builds b JOIN public.extraction_items i ON i.extraction_id = b.extraction_id
                    WHERE b.id = NEW.build_id AND i.id = NEW.item_id) THEN
        RAISE EXCEPTION 'fit_build_choices: item % is not in this build''s reference', NEW.item_id;
    END IF;
    IF NEW.piece_id IS NOT NULL AND NOT public.fitlab_piece_fits_item(NEW.piece_id, NEW.item_id) THEN
        RAISE EXCEPTION 'fit_build_choices: piece % is not a Rack piece in this item''s slot', NEW.piece_id;
    END IF;
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS fit_builds_stamp ON fit_builds;
CREATE TRIGGER fit_builds_stamp BEFORE INSERT ON fit_builds FOR EACH ROW EXECUTE FUNCTION public.fit_builds_stamp();
DROP TRIGGER IF EXISTS fit_build_choices_stamp ON fit_build_choices;
CREATE TRIGGER fit_build_choices_stamp BEFORE INSERT ON fit_build_choices FOR EACH ROW EXECUTE FUNCTION public.fit_build_choices_stamp();

-- ===================================================================== 4
-- Colour checks.

CREATE TABLE IF NOT EXISTS colour_checks (
    id            BIGSERIAL    PRIMARY KEY,
    fit_id        BIGINT       REFERENCES fits (id),
    fit_version   INTEGER      CHECK (fit_version >= 1),
    piece_ids     BIGINT[]     NOT NULL CHECK (cardinality(piece_ids) BETWEEN 2 AND 30),
    style_dna_id  BIGINT       REFERENCES style_dna (id),
    result        JSONB        NOT NULL,
    model         TEXT         NOT NULL CHECK (char_length(model) BETWEEN 1 AND 80),
    ai_usage_id   BIGINT       REFERENCES ai_usage (id),
    is_test       BOOLEAN      NOT NULL DEFAULT false,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT colour_checks_version CHECK ((fit_id IS NULL) = (fit_version IS NULL)),
    CONSTRAINT colour_checks_result CHECK (
        jsonb_typeof(result) = 'object'
        AND result ->> 'verdict' IN ('works', 'close', 'clashes')
        AND jsonb_typeof(result -> 'summary') = 'string'
        AND jsonb_typeof(result -> 'pieces') = 'array'
        AND jsonb_typeof(result -> 'fixes') = 'array'
        AND jsonb_array_length(result -> 'fixes') <= 3)
);
CREATE INDEX IF NOT EXISTS colour_checks_fit ON colour_checks (fit_id, fit_version, id DESC);

CREATE OR REPLACE FUNCTION public.colour_checks_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.created_at := now();
    NEW.is_test := (SELECT p.is_test FROM public.pieces p WHERE p.id = NEW.piece_ids[1]);
    IF NEW.is_test IS NULL OR (SELECT count(*) FROM public.pieces p
                                WHERE p.id = ANY (NEW.piece_ids) AND p.is_test = NEW.is_test) <> cardinality(NEW.piece_ids) THEN
        RAISE EXCEPTION 'colour_checks: every piece must be on the Rack';
    END IF;
    IF NEW.fit_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.fit_versions v WHERE v.fit_id = NEW.fit_id AND v.version = NEW.fit_version AND v.is_test = NEW.is_test) THEN
        RAISE EXCEPTION 'colour_checks: no such fit version';
    END IF;
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS colour_checks_stamp ON colour_checks;
CREATE TRIGGER colour_checks_stamp BEFORE INSERT ON colour_checks FOR EACH ROW EXECUTE FUNCTION public.colour_checks_stamp();

CREATE OR REPLACE FUNCTION public.style_ref_marks_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.created_at := now();
    NEW.is_test := (SELECT i.is_test FROM public.inbox_items i WHERE i.id = NEW.inbox_item_id AND i.kind = 'image');
    IF NEW.is_test IS NULL THEN
        RAISE EXCEPTION 'style_ref_marks: only an uploaded image can be a reference';
    END IF;
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS style_ref_marks_stamp ON style_ref_marks;
CREATE TRIGGER style_ref_marks_stamp BEFORE INSERT ON style_ref_marks FOR EACH ROW EXECUTE FUNCTION public.style_ref_marks_stamp();

-- Append-only, all five.
DROP TRIGGER IF EXISTS style_ref_marks_immutable ON style_ref_marks;
CREATE TRIGGER style_ref_marks_immutable BEFORE UPDATE OR DELETE ON style_ref_marks FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS style_dna_immutable ON style_dna;
CREATE TRIGGER style_dna_immutable BEFORE UPDATE OR DELETE ON style_dna FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS fit_builds_immutable ON fit_builds;
CREATE TRIGGER fit_builds_immutable BEFORE UPDATE OR DELETE ON fit_builds FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS fit_build_choices_immutable ON fit_build_choices;
CREATE TRIGGER fit_build_choices_immutable BEFORE UPDATE OR DELETE ON fit_build_choices FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS colour_checks_immutable ON colour_checks;
CREATE TRIGGER colour_checks_immutable BEFORE UPDATE OR DELETE ON colour_checks FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS style_ref_marks_no_truncate ON style_ref_marks;
CREATE TRIGGER style_ref_marks_no_truncate BEFORE TRUNCATE ON style_ref_marks FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();
DROP TRIGGER IF EXISTS style_dna_no_truncate ON style_dna;
CREATE TRIGGER style_dna_no_truncate BEFORE TRUNCATE ON style_dna FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();
DROP TRIGGER IF EXISTS fit_builds_no_truncate ON fit_builds;
CREATE TRIGGER fit_builds_no_truncate BEFORE TRUNCATE ON fit_builds FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();
DROP TRIGGER IF EXISTS fit_build_choices_no_truncate ON fit_build_choices;
CREATE TRIGGER fit_build_choices_no_truncate BEFORE TRUNCATE ON fit_build_choices FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();
DROP TRIGGER IF EXISTS colour_checks_no_truncate ON colour_checks;
CREATE TRIGGER colour_checks_no_truncate BEFORE TRUNCATE ON colour_checks FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

-- ===================================================================== 5
-- The Style DNA queue: one job, 20 minutes after the last real change.

CREATE OR REPLACE FUNCTION public.style_dna_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_next timestamptz;
BEGIN
    IF NEW.is_test THEN
        RETURN NULL;  -- a test row never moves the real Style DNA
    END IF;
    -- A reference marked at upload is detected later: its extraction landing is a change too.
    -- (Nested: plpgsql would compile NEW.inbox_item_id for the other tables too.)
    IF TG_TABLE_NAME = 'extractions' THEN
        IF NOT EXISTS (SELECT 1 FROM public.v_style_refs r WHERE r.inbox_item_id = NEW.inbox_item_id) THEN
            RETURN NULL;
        END IF;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('style_dna'));
    v_next := public.style_dna_next_run();
    -- The queued job moves to 20 minutes from now (or, past the cap, tomorrow 00:20).
    UPDATE public.job_queue SET run_after = v_next
     WHERE kind = 'style_dna' AND status = 'queued';
    IF NOT FOUND THEN
        INSERT INTO public.job_queue (kind, payload, run_after) VALUES ('style_dna', '{}'::jsonb, v_next);
    END IF;
    RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS style_ref_marks_style_dna ON style_ref_marks;
CREATE TRIGGER style_ref_marks_style_dna AFTER INSERT ON style_ref_marks
    FOR EACH ROW EXECUTE FUNCTION public.style_dna_request();
DROP TRIGGER IF EXISTS pieces_style_dna ON pieces;
CREATE TRIGGER pieces_style_dna AFTER INSERT ON pieces
    FOR EACH ROW EXECUTE FUNCTION public.style_dna_request();
DROP TRIGGER IF EXISTS pieces_status_style_dna ON pieces;
CREATE TRIGGER pieces_status_style_dna AFTER UPDATE OF status ON pieces
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.style_dna_request();
DROP TRIGGER IF EXISTS extractions_style_dna ON extractions;
CREATE TRIGGER extractions_style_dna AFTER INSERT ON extractions
    FOR EACH ROW EXECUTE FUNCTION public.style_dna_request();
DROP TRIGGER IF EXISTS fit_versions_style_dna ON fit_versions;
CREATE TRIGGER fit_versions_style_dna AFTER INSERT ON fit_versions
    FOR EACH ROW EXECUTE FUNCTION public.style_dna_request();

-- ===================================================================== 6
-- The e2e helper: one TEST Style DNA row, behind the verified marker.

CREATE OR REPLACE FUNCTION public.add_test_style_dna(p_marker text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_id bigint;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_owner() OR NOT public.e2e_marker_ok(p_marker) THEN
        RAISE EXCEPTION 'add_test_style_dna: the owner with the verified test marker only';
    END IF;
    INSERT INTO public.style_dna (summary, palette, silhouettes, staples, sources, model, is_test)
    VALUES ('You build on earth tones and relaxed, structured shapes (test).',
            '[{"name": "olive", "hex": "#5b6b3a"}, {"name": "cream", "hex": "#efe6d2"}, {"name": "brown", "hex": "#6b4a2e"}]',
            ARRAY['relaxed straight-leg trousers'], ARRAY['heavyweight tee'],
            '{"refs": 3, "pieces": 3, "fits": 0, "inspo": 0}', 'test', true)
    RETURNING id INTO v_id;
    RETURN v_id;
END
$$;

-- ===================================================================== 7
-- ctx_fitlab, replaced: db/096's keys plus Style DNA, the Rack and recent fits.

CREATE OR REPLACE FUNCTION public.ctx_fitlab()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'about', 'Fit Lab: the owner''s size profile (versioned; entered by the owner, never inferred), '
                 'the latest Inspo extractions (items found in shared screenshots), Style DNA (a summary of the '
                 'owner''s style from references, the Rack and fits), Rack counts, and the latest fits with '
                 'their latest colour check.',
        'size_profile', (SELECT jsonb_build_object('version', p.version, 'saved_at', p.created_at, 'profile', p.profile)
                           FROM public.size_profiles p WHERE NOT p.is_test ORDER BY p.version DESC LIMIT 1),
        'recent_inspo', coalesce((
            SELECT jsonb_agg(x.j ORDER BY x.at DESC)
              FROM (SELECT e.created_at AS at,
                           jsonb_build_object('id', e.id, 'at', e.created_at, 'items', e.item_count,
                                              'what', (SELECT jsonb_agg(DISTINCT i.category)
                                                         FROM public.extraction_items i
                                                        WHERE i.extraction_id = e.id)) AS j
                      FROM public.extractions e
                     WHERE NOT e.is_test AND e.schema = 'scene_items'
                     ORDER BY e.created_at DESC LIMIT 5) x), '[]'::jsonb),
        'style_dna', (SELECT jsonb_build_object('version', d.version, 'at', d.created_at, 'summary', d.summary,
                                                'palette', d.palette, 'silhouettes', to_jsonb(d.silhouettes),
                                                'staples', to_jsonb(d.staples))
                        FROM public.style_dna d WHERE NOT d.is_test ORDER BY d.version DESC LIMIT 1),
        'rack', coalesce((SELECT jsonb_object_agg(r.slot, r.counts)
                            FROM (SELECT p.slot, jsonb_object_agg(p.status, p.n) AS counts
                                    FROM (SELECT slot, status, count(*) AS n FROM public.pieces
                                           WHERE NOT is_test GROUP BY slot, status) p
                                   GROUP BY p.slot) r), '{}'::jsonb),
        'recent_fits', coalesce((
            SELECT jsonb_agg(f.j ORDER BY f.at DESC)
              FROM (SELECT ft.updated_at AS at,
                           jsonb_build_object(
                               'id', ft.id, 'name', ft.name,
                               'pieces', (SELECT jsonb_agg(jsonb_build_object('slot', el ->> 'slot', 'title', pc.title,
                                                                              'color', pc.color))
                                            FROM jsonb_array_elements(v.layout) el
                                            LEFT JOIN public.pieces pc ON pc.id = (el ->> 'piece_id')::bigint),
                               'colour', (SELECT jsonb_build_object('verdict', c.result ->> 'verdict',
                                                                    'summary', c.result ->> 'summary', 'at', c.created_at)
                                            FROM public.colour_checks c
                                           WHERE c.fit_id = ft.id AND c.fit_version = v.version
                                           ORDER BY c.id DESC LIMIT 1)) AS j
                      FROM public.fits ft
                      JOIN LATERAL (SELECT fv.version, fv.layout FROM public.fit_versions fv
                                     WHERE fv.fit_id = ft.id ORDER BY fv.version DESC LIMIT 1) v ON true
                     WHERE NOT ft.is_test AND NOT ft.archived
                     ORDER BY ft.updated_at DESC LIMIT 5) f), '[]'::jsonb));
$$;

-- ===================================================================== 8
-- Access.

ALTER TABLE style_ref_marks ENABLE ROW LEVEL SECURITY;
ALTER TABLE style_dna ENABLE ROW LEVEL SECURITY;
ALTER TABLE fit_builds ENABLE ROW LEVEL SECURITY;
ALTER TABLE fit_build_choices ENABLE ROW LEVEL SECURITY;
ALTER TABLE colour_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON style_ref_marks, style_dna, fit_builds, fit_build_choices, colour_checks, v_style_refs
    FROM anon, authenticated, PUBLIC;
REVOKE ALL ON SEQUENCE style_ref_marks_id_seq, style_dna_id_seq, fit_builds_id_seq, fit_build_choices_id_seq,
    colour_checks_id_seq FROM anon, authenticated, PUBLIC;
GRANT SELECT ON style_ref_marks, style_dna, fit_builds, fit_build_choices, colour_checks, v_style_refs
    TO authenticated, valemont_readonly;
GRANT INSERT ON style_ref_marks, fit_builds, fit_build_choices, colour_checks TO authenticated;
GRANT USAGE ON SEQUENCE style_ref_marks_id_seq, fit_builds_id_seq, fit_build_choices_id_seq, colour_checks_id_seq
    TO authenticated;

DROP POLICY IF EXISTS style_ref_marks_owner_read ON style_ref_marks;
CREATE POLICY style_ref_marks_owner_read ON style_ref_marks FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS style_ref_marks_owner_insert ON style_ref_marks;
CREATE POLICY style_ref_marks_owner_insert ON style_ref_marks FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_owner()));
DROP POLICY IF EXISTS style_dna_owner_read ON style_dna;
CREATE POLICY style_dna_owner_read ON style_dna FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS fit_builds_owner_read ON fit_builds;
CREATE POLICY fit_builds_owner_read ON fit_builds FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS fit_builds_owner_insert ON fit_builds;
CREATE POLICY fit_builds_owner_insert ON fit_builds FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_owner()));
DROP POLICY IF EXISTS fit_build_choices_owner_read ON fit_build_choices;
CREATE POLICY fit_build_choices_owner_read ON fit_build_choices FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS fit_build_choices_owner_insert ON fit_build_choices;
CREATE POLICY fit_build_choices_owner_insert ON fit_build_choices FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_owner()));
DROP POLICY IF EXISTS colour_checks_owner_read ON colour_checks;
CREATE POLICY colour_checks_owner_read ON colour_checks FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS colour_checks_owner_insert ON colour_checks;
CREATE POLICY colour_checks_owner_insert ON colour_checks FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_owner()));

REVOKE ALL ON FUNCTION public.style_dna_stamp(), public.fit_builds_stamp(), public.fit_build_choices_stamp(),
    public.colour_checks_stamp(), public.style_ref_marks_stamp(), public.style_dna_request() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.style_dna_today(), public.style_dna_next_run(), public.fitlab_piece_fits_item(bigint, bigint)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.style_dna_today(), public.style_dna_next_run(), public.fitlab_piece_fits_item(bigint, bigint)
    TO authenticated, valemont_readonly;
REVOKE ALL ON FUNCTION public.add_test_style_dna(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_test_style_dna(text) TO authenticated;
REVOKE ALL ON FUNCTION public.ctx_fitlab() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ctx_fitlab() TO authenticated, valemont_readonly;

-- ===================================================================== 9
-- Self-test, rolled back.

DO $$
DECLARE
    v_owner  uuid := (SELECT owner_id FROM public.app_settings LIMIT 1);
    v_piece  jsonb := '{"source": "link", "kind": "clothing", "category": "x", "domain": "self-test.invalid"}';
    v_tee    bigint; v_boot bigint; v_old bigint;
    v_up     bigint; v_ext bigint; v_top bigint; v_shoes bigint;
    v_up2    bigint; v_ext2 bigint; v_other bigint;
    v_build  bigint;
    v_fit    bigint;
    v_jobs   int;
    v_at     timestamptz;
    v_n      int := 0;
    v_ok     jsonb := '{"verdict": "close", "summary": "s", "pieces": [], "fixes": []}';
BEGIN
    BEGIN
        IF v_owner IS NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: no owner in app_settings';
        END IF;
        PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
        DELETE FROM public.job_queue WHERE kind = 'style_dna' AND status = 'queued';

        -- A test reference never moves the real Style DNA.
        INSERT INTO public.inbox_items (kind, source, storage_path, width, height, is_test)
        VALUES ('image', 'app', 'uploads/test/7b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg', 10, 10, true) RETURNING id INTO v_up;
        INSERT INTO public.style_ref_marks (inbox_item_id, is_on) VALUES (v_up, true);
        IF EXISTS (SELECT 1 FROM public.job_queue WHERE kind = 'style_dna' AND status = 'queued') THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a test reference queued a style_dna job';
        END IF;

        v_tee :=public.piece_save(v_piece || '{"url": "https://self-test.invalid/t", "slot": "top"}', '[]', '{"step": "manual"}');
        v_boot := public.piece_save(v_piece || '{"url": "https://self-test.invalid/b", "slot": "shoes", "status": "owned"}', '[]', '{"step": "manual"}');
        v_old := public.piece_save(v_piece || '{"url": "https://self-test.invalid/o", "slot": "top"}', '[]', '{"step": "manual"}');
        DELETE FROM public.job_queue WHERE kind = 'style_dna' AND status = 'queued';
        UPDATE public.pieces SET status = 'archived' WHERE id = v_old;

        -- One queued job (the status change alone queued it), debounced, for every real change.
        SELECT count(*), max(run_after) INTO v_jobs, v_at FROM public.job_queue WHERE kind = 'style_dna' AND status = 'queued';
        IF v_jobs <> 1 OR (public.style_dna_today() < 4 AND abs(extract(epoch FROM v_at - now()) - 1200) > 2) THEN
            RAISE EXCEPTION 'SELFTEST FAILED: one style_dna job, 20 minutes out (% jobs)', v_jobs;
        END IF;

        -- A reference, marked; the view follows the newest mark.
        v_up := public.inbox_upload('uploads/5b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg', 724, 1568, 'https://example.invalid/s');
        INSERT INTO public.extractions (source, inbox_item_id, storage_path, width, height, schema, model, result, item_count)
        VALUES ('inbox', v_up, 'uploads/5b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg', 724, 1568, 'scene_items', 'x', '{}', 2)
        RETURNING id INTO v_ext;
        INSERT INTO public.extraction_items (extraction_id, idx, kind, category, slot, x0, y0, x1, y1)
        VALUES (v_ext, 0, 'clothing', 'tee', 'top', 1, 1, 9, 9) RETURNING id INTO v_top;
        INSERT INTO public.extraction_items (extraction_id, idx, kind, category, slot, x0, y0, x1, y1)
        VALUES (v_ext, 1, 'footwear', 'boot', 'shoes', 1, 1, 9, 9) RETURNING id INTO v_shoes;
        INSERT INTO public.style_ref_marks (inbox_item_id, is_on) VALUES (v_up, true);
        IF (SELECT extraction_id FROM public.v_style_refs WHERE inbox_item_id = v_up) IS DISTINCT FROM v_ext THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a marked reference shows with its extraction';
        END IF;
        INSERT INTO public.style_ref_marks (inbox_item_id, is_on) VALUES (v_up, false);
        IF EXISTS (SELECT 1 FROM public.v_style_refs WHERE inbox_item_id = v_up) THEN
            RAISE EXCEPTION 'SELFTEST FAILED: an unmarked reference leaves the view';
        END IF;
        IF (SELECT count(*) FROM public.job_queue WHERE kind = 'style_dna' AND status = 'queued') <> 1 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: still one job after more changes';
        END IF;

        -- Marked at upload, detected later: the extraction landing queues the job again;
        -- an unmarked image's extraction does not.
        v_up2 := public.inbox_upload('uploads/6b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg', 724, 1568, 'https://example.invalid/s');
        INSERT INTO public.style_ref_marks (inbox_item_id, is_on) VALUES (v_up2, true);
        DELETE FROM public.job_queue WHERE kind = 'style_dna' AND status = 'queued';
        INSERT INTO public.extractions (source, inbox_item_id, storage_path, width, height, schema, model, result, item_count)
        VALUES ('inbox', v_up2, 'uploads/6b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg', 724, 1568, 'scene_items', 'x', '{}', 1)
        RETURNING id INTO v_ext2;
        INSERT INTO public.extraction_items (extraction_id, idx, kind, category, slot, x0, y0, x1, y1)
        VALUES (v_ext2, 0, 'clothing', 'tee', 'top', 1, 1, 9, 9) RETURNING id INTO v_other;
        IF (SELECT count(*) FROM public.job_queue WHERE kind = 'style_dna' AND status = 'queued') <> 1 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a marked reference''s detection queues Style DNA';
        END IF;
        DELETE FROM public.job_queue WHERE kind = 'style_dna' AND status = 'queued';
        INSERT INTO public.extractions (source, label, width, height, schema, model, result, item_count)
        VALUES ('local', 'self-test', 10, 10, 'scene_items', 'x', '{}', 0);
        IF EXISTS (SELECT 1 FROM public.job_queue WHERE kind = 'style_dna' AND status = 'queued') THEN
            RAISE EXCEPTION 'SELFTEST FAILED: an unmarked extraction queued Style DNA';
        END IF;

        -- A build and the owner's choices.
        INSERT INTO public.fit_builds (extraction_id, rows, model)
        VALUES (v_ext, jsonb_build_array(
                    jsonb_build_object('item_id', v_top, 'piece_id', v_tee, 'alternates', '[]'::jsonb, 'reason', 'r'),
                    jsonb_build_object('item_id', v_shoes, 'piece_id', NULL, 'alternates', '[]'::jsonb, 'reason', 'r')), 'x')
        RETURNING id INTO v_build;
        INSERT INTO public.fit_build_choices (build_id, item_id, piece_id, excluded) VALUES (v_build, v_shoes, v_boot, false);
        INSERT INTO public.fit_build_choices (build_id, item_id, piece_id, excluded) VALUES (v_build, v_top, NULL, true);

        -- A colour check on a saved version and on an unsaved board.
        v_fit := (public.fit_save(NULL, 'self-test', '{}', '{}', jsonb_build_array(
                     jsonb_build_object('piece_id', v_tee, 'x', 300, 'y', 300, 'w', 300),
                     jsonb_build_object('piece_id', v_boot, 'x', 600, 'y', 800, 'w', 300)), 'bg') ->> 'fit_id')::bigint;
        INSERT INTO public.colour_checks (fit_id, fit_version, piece_ids, result, model) VALUES (v_fit, 1, ARRAY[v_tee, v_boot], v_ok, 'x');
        INSERT INTO public.colour_checks (piece_ids, result, model) VALUES (ARRAY[v_tee, v_boot], v_ok, 'x');

        -- Style DNA: the 5th real rebuild of a day is refused, and the job waits for tomorrow.
        WHILE public.style_dna_today() < 4 LOOP
            INSERT INTO public.style_dna (summary, palette, silhouettes, staples, sources, model)
            VALUES ('self-test', '[{"name": "olive", "hex": "#5b6b3a"}]', ARRAY['boxy'], ARRAY['tee'], '{}', 'x');
        END LOOP;
        INSERT INTO public.style_ref_marks (inbox_item_id, is_on) VALUES (v_up, true);
        IF (SELECT run_after FROM public.job_queue WHERE kind = 'style_dna' AND status = 'queued')
           <= ((public.owner_today() + 1)::timestamp AT TIME ZONE 'America/Chicago') THEN
            RAISE EXCEPTION 'SELFTEST FAILED: past the cap the job waits for tomorrow';
        END IF;
        IF (SELECT public.ctx_fitlab() -> 'style_dna' ->> 'summary') IS DISTINCT FROM 'self-test'
           OR (SELECT jsonb_typeof(public.ctx_fitlab() -> 'recent_fits')) IS DISTINCT FROM 'array'
           OR (SELECT jsonb_typeof(public.ctx_fitlab() -> 'rack')) IS DISTINCT FROM 'object' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: ctx_fitlab shows the newest Style DNA, the Rack and recent fits';
        END IF;

        -- The refusals.
        BEGIN INSERT INTO public.style_dna (summary, palette, silhouettes, staples, sources, model)
              VALUES ('x', '[]', '{}', '{}', '{}', 'x');
        EXCEPTION WHEN raise_exception THEN                                                  -- the 5th of the day
            IF SQLERRM LIKE '%4 rebuilds%' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN INSERT INTO public.style_dna (summary, palette, silhouettes, staples, sources, model, is_test)
              VALUES ('x', '[{"name": "red", "hex": "red"}]', '{}', '{}', '{}', 'x', true);
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- a hex that isn't one
        BEGIN INSERT INTO public.style_dna (summary, palette, silhouettes, staples, sources, model, is_test)
              VALUES ('x', '[]', ARRAY[''], '{}', '{}', 'x', true);
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- an empty silhouette
        BEGIN INSERT INTO public.style_dna (summary, palette, silhouettes, staples, sources, model, is_test)
              VALUES ('', '[]', '{}', '{}', '{}', 'x', true);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                             -- an empty summary
        BEGIN INSERT INTO public.fit_build_choices (build_id, item_id, piece_id, excluded) VALUES (v_build, v_top, v_boot, false);
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- another slot
        BEGIN INSERT INTO public.fit_build_choices (build_id, item_id, piece_id, excluded) VALUES (v_build, v_top, v_old, false);
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- an archived piece
        BEGIN INSERT INTO public.fit_build_choices (build_id, item_id, piece_id, excluded) VALUES (v_build, v_other, v_tee, false);
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- an item of another reference
        BEGIN INSERT INTO public.fit_build_choices (build_id, item_id, piece_id, excluded) VALUES (v_build, v_top, NULL, false);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                             -- no piece and not excluded
        BEGIN INSERT INTO public.fit_builds (extraction_id, rows, model)
              VALUES (v_ext, jsonb_build_array(jsonb_build_object('item_id', v_shoes, 'piece_id', v_tee, 'alternates', '[]'::jsonb)), 'x');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- a build row in another slot
        BEGIN INSERT INTO public.fit_builds (extraction_id, rows, model)
              VALUES (v_ext, jsonb_build_array(jsonb_build_object('item_id', v_top, 'piece_id', NULL, 'alternates', jsonb_build_array(v_old))), 'x');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- an archived runner-up
        BEGIN INSERT INTO public.fit_builds (extraction_id, rows, model)
              VALUES (v_ext, jsonb_build_array(jsonb_build_object('item_id', v_other, 'piece_id', NULL, 'alternates', '[]'::jsonb)), 'x');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- an item of another reference
        BEGIN INSERT INTO public.fit_builds (extraction_id, rows, model) VALUES (v_ext, '[]', 'x');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                             -- an empty build
        BEGIN INSERT INTO public.colour_checks (piece_ids, result, model) VALUES (ARRAY[v_tee, v_boot], v_ok || '{"verdict": "ok"}', 'x');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                             -- a verdict outside the three
        BEGIN INSERT INTO public.colour_checks (piece_ids, result, model)
              VALUES (ARRAY[v_tee, v_boot], v_ok || '{"fixes": [{}, {}, {}, {}]}', 'x');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                             -- 4 fixes
        BEGIN INSERT INTO public.colour_checks (piece_ids, result, model) VALUES (ARRAY[v_tee], v_ok, 'x');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;                             -- one piece
        BEGIN INSERT INTO public.colour_checks (fit_id, piece_ids, result, model) VALUES (v_fit, ARRAY[v_tee, v_boot], v_ok, 'x');
        EXCEPTION WHEN check_violation OR raise_exception THEN v_n := v_n + 1; END;          -- a fit without its version
        BEGIN INSERT INTO public.colour_checks (fit_id, fit_version, piece_ids, result, model) VALUES (v_fit, 9, ARRAY[v_tee, v_boot], v_ok, 'x');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- a version that doesn't exist
        BEGIN INSERT INTO public.colour_checks (piece_ids, result, model) VALUES (ARRAY[v_tee, -1], v_ok, 'x');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- a piece not on the Rack
        BEGIN INSERT INTO public.style_ref_marks (inbox_item_id, is_on) VALUES (-1, true);
        EXCEPTION WHEN raise_exception OR foreign_key_violation THEN v_n := v_n + 1; END;    -- not an uploaded image
        BEGIN UPDATE public.fit_builds SET model = 'y' WHERE id = v_build;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN DELETE FROM public.fit_build_choices WHERE build_id = v_build;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN UPDATE public.style_dna SET summary = 'y' WHERE NOT is_test;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN DELETE FROM public.colour_checks WHERE fit_id = v_fit;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN UPDATE public.style_ref_marks SET is_on = true WHERE inbox_item_id = v_up;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN TRUNCATE public.fit_builds, public.fit_build_choices;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN TRUNCATE public.style_dna, public.fit_builds, public.fit_build_choices, public.colour_checks;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN TRUNCATE public.style_ref_marks;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN PERFORM public.add_test_style_dna('not-the-marker');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;                             -- a marker that does not verify
        IF v_n <> 28 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: refusals (% of 28)', v_n;
        END IF;

        IF has_table_privilege('anon', 'public.style_dna', 'SELECT')
           OR has_table_privilege('anon', 'public.v_style_refs', 'SELECT')
           OR has_table_privilege('authenticated', 'public.style_dna', 'INSERT')
           OR NOT has_table_privilege('authenticated', 'public.fit_builds', 'INSERT')
           OR NOT has_table_privilege('authenticated', 'public.colour_checks', 'INSERT')
           OR has_table_privilege('authenticated', 'public.colour_checks', 'UPDATE')
           OR has_table_privilege('authenticated', 'public.fit_build_choices', 'DELETE')
           OR NOT has_table_privilege('valemont_readonly', 'public.style_ref_marks', 'SELECT')
           OR NOT has_table_privilege('valemont_readonly', 'public.v_style_refs', 'SELECT')
           OR has_function_privilege('anon', 'public.ctx_fitlab()', 'EXECUTE')
           OR has_function_privilege('anon', 'public.add_test_style_dna(text)', 'EXECUTE')
           OR has_function_privilege('authenticated', 'public.style_dna_request()', 'EXECUTE')
           OR NOT has_function_privilege('valemont_readonly', 'public.ctx_fitlab()', 'EXECUTE') THEN
            RAISE EXCEPTION 'SELFTEST FAILED: grants';
        END IF;
        IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
              AND tablename IN ('style_ref_marks', 'style_dna', 'fit_builds', 'fit_build_choices', 'colour_checks')) <> 9 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: policies';
        END IF;

        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN
            RAISE;
        END IF;
    END;
    RAISE NOTICE '100 self-test passed (rolled back)';
END
$$;

INSERT INTO migration_log (name) VALUES ('100_fitlab_style')
ON CONFLICT (name) DO NOTHING;
