-- db/096_fitlab_inbox_vision.sql
--
-- Fit Lab Phase 6.1 (owner, 2026-11-30; docs/fitlab_phase61.md, docs/fitlab_plan.md §0):
-- the size profile, the Shortcut inbox and the vision service's results.
--
--   size_profiles          APPEND-ONLY, TRUNCATE-guarded. A save is a new version
--                          (numbered by trigger, per is_test). Height is required
--                          (§0.16, Q1); a weight field is refused.
--   inbox_tokens           the iOS Shortcut's tokens, stored only as sha256. Only
--                          revoked_at (set once, to now()) and last_used_at (it
--                          only advances) ever change; never deleted.
--   inbox_items            APPEND-ONLY: one row per thing the Shortcut sent
--                          (image | url | page). Written only by inbox_receive().
--   inbox_item_events      APPEND-ONLY: an item's status over time (queued,
--                          waiting_ingest, detected, failed + reason). The item row
--                          never changes; its latest event is its status.
--   extractions            APPEND-ONLY: one vision result (schema scene_items | slip),
--                          from an inbox image (once per item) or a local file.
--   extraction_items       APPEND-ONLY: each item found, with its box (0-1000) and,
--                          for anything worn, its slot (§0.14a), never NULL.
--   extraction_box_edits   APPEND-ONLY: the owner's nudge of a box; the newest wins.
--
-- The public path (owner, 2026-11-30, §0.10; CLAUDE.md §5, "One secret key per
-- route"): /api/inbox holds SUPABASE_INBOX_KEY (role service_role) and calls ONLY
-- inbox_token_check() and inbox_receive(), SECURITY DEFINER, executable by
-- service_role alone. No function here is executable by anon.
--
-- The fitlab Storage bucket and its "fitlab owner read" policy were made in the
-- dashboard by the owner (2026-11-30): a migration stays in public, and postgres
-- cannot CREATE POLICY on storage.objects. Section 0 only READS storage and
-- refuses the paste unless the bucket exists, is private, and the policies that
-- reference bucket 'fitlab' are exactly that one (owner, Nov 30). The dashboard
-- appends a suffix to a policy's name (read Nov 30: "fitlab owner read 1dyg7h8_0"),
-- so the name is matched as a prefix; its command, role and condition exactly.
--
-- None of these is a money table (CLAUDE.md §1): no mode column.
-- Prerequisites: db/020 (is_owner, reject_truncate, job_queue, context_providers),
-- db/027 / db/069 (e2e_marker_ok), db/054 (arsenal_stamp_created, reject_mutation).
-- SUPABASE: paste the whole file into the SQL Editor and Run. No BEGIN/COMMIT.

-- ===================================================================== 0
-- The bucket, asserted (read only).

DO $$
DECLARE
    v_n int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'fitlab' AND public = false) THEN
        RAISE EXCEPTION '096: the fitlab bucket is missing or public: create it in the dashboard first (docs/fitlab_phase61.md §3 Step 0)';
    END IF;
    SELECT count(*) INTO v_n
      FROM pg_policies
     WHERE schemaname = 'storage' AND tablename = 'objects'
       AND (coalesce(qual, '') || ' ' || coalesce(with_check, '')) LIKE '%''fitlab''%';
    IF v_n <> 1 THEN
        RAISE EXCEPTION '096: % storage policies reference bucket fitlab; expected exactly "fitlab owner read"', v_n;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
         WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname LIKE 'fitlab owner read%'
           AND cmd = 'SELECT' AND roles = '{authenticated}'::name[]
           AND qual LIKE '%''fitlab''%' AND qual LIKE '%is_owner()%') THEN
        RAISE EXCEPTION '096: "fitlab owner read" must be SELECT, for authenticated, using bucket_id = ''fitlab'' and public.is_owner()';
    END IF;
END
$$;

-- ===================================================================== 1
-- The size profile.

CREATE TABLE IF NOT EXISTS size_profiles (
    id          BIGSERIAL    PRIMARY KEY,
    version     INTEGER      NOT NULL CHECK (version >= 1),
    profile     JSONB        NOT NULL CONSTRAINT size_profiles_shape CHECK (
                    jsonb_typeof(profile) = 'object'
                    AND octet_length(profile::text) <= 16384
                    AND NOT (profile ? 'weight')
                    AND (CASE WHEN jsonb_typeof(profile -> 'height_in') = 'number'
                              THEN (profile ->> 'height_in')::numeric BETWEEN 48 AND 96 ELSE false END)
                    AND jsonb_typeof(profile -> 'tops') = 'object'
                    AND jsonb_typeof(profile -> 'tops' -> 'letter') = 'string'
                    AND jsonb_typeof(profile -> 'tops' -> 'tall') = 'boolean'
                    AND jsonb_typeof(profile -> 'waist') = 'number'
                    AND jsonb_typeof(profile -> 'inseam') = 'number'
                    AND jsonb_typeof(profile -> 'shoe') = 'object'
                    AND jsonb_typeof(profile -> 'shoe' -> 'size') = 'number'),
    is_test     BOOLEAN      NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT size_profiles_version UNIQUE (is_test, version)
);

CREATE OR REPLACE FUNCTION public.size_profiles_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    -- One version at a time per kind (real / test): the next number, never chosen by the writer.
    PERFORM pg_advisory_xact_lock(hashtext('size_profiles'), CASE WHEN NEW.is_test THEN 1 ELSE 0 END);
    NEW.version := coalesce((SELECT max(p.version) FROM public.size_profiles p WHERE p.is_test = NEW.is_test), 0) + 1;
    NEW.created_at := now();
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS size_profiles_stamp ON size_profiles;
CREATE TRIGGER size_profiles_stamp BEFORE INSERT ON size_profiles
    FOR EACH ROW EXECUTE FUNCTION public.size_profiles_stamp();
DROP TRIGGER IF EXISTS size_profiles_immutable ON size_profiles;
CREATE TRIGGER size_profiles_immutable BEFORE UPDATE OR DELETE ON size_profiles
    FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS size_profiles_no_truncate ON size_profiles;
CREATE TRIGGER size_profiles_no_truncate BEFORE TRUNCATE ON size_profiles
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

-- ===================================================================== 2
-- The Shortcut's tokens.

CREATE TABLE IF NOT EXISTS inbox_tokens (
    id            BIGSERIAL    PRIMARY KEY,
    token_sha256  TEXT         NOT NULL UNIQUE CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
    label         TEXT         NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 60),
    is_test       BOOLEAN      NOT NULL DEFAULT false,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    revoked_at    TIMESTAMPTZ,
    last_used_at  TIMESTAMPTZ
);

CREATE OR REPLACE FUNCTION public.inbox_tokens_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.created_at := now();
        NEW.revoked_at := NULL;
        NEW.last_used_at := NULL;
        RETURN NEW;
    END IF;
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'inbox_tokens: a token is revoked, never deleted';
    END IF;
    IF NEW.id <> OLD.id OR NEW.token_sha256 <> OLD.token_sha256 OR NEW.label <> OLD.label
       OR NEW.is_test <> OLD.is_test OR NEW.created_at <> OLD.created_at THEN
        RAISE EXCEPTION 'inbox_tokens: only revoked_at and last_used_at change';
    END IF;
    IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
        RAISE EXCEPTION 'inbox_tokens: a token is revoked once';
    END IF;
    IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
        NEW.revoked_at := now();
    END IF;
    IF NEW.last_used_at IS DISTINCT FROM OLD.last_used_at
       AND (NEW.last_used_at IS NULL OR (OLD.last_used_at IS NOT NULL AND NEW.last_used_at < OLD.last_used_at)) THEN
        RAISE EXCEPTION 'inbox_tokens: last_used_at only advances';
    END IF;
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS inbox_tokens_guard ON inbox_tokens;
CREATE TRIGGER inbox_tokens_guard BEFORE INSERT OR UPDATE OR DELETE ON inbox_tokens
    FOR EACH ROW EXECUTE FUNCTION public.inbox_tokens_guard();
DROP TRIGGER IF EXISTS inbox_tokens_no_truncate ON inbox_tokens;
CREATE TRIGGER inbox_tokens_no_truncate BEFORE TRUNCATE ON inbox_tokens
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

-- ===================================================================== 3
-- What the Shortcut sent, and its status over time.

CREATE TABLE IF NOT EXISTS inbox_items (
    id            BIGSERIAL    PRIMARY KEY,
    token_id      BIGINT       NOT NULL REFERENCES inbox_tokens (id),
    kind          TEXT         NOT NULL CHECK (kind IN ('image', 'url', 'page')),
    url           TEXT         CHECK (url ~ '^https?://' AND char_length(url) <= 2048),
    page          JSONB        CHECK (jsonb_typeof(page) = 'object' AND octet_length(page::text) <= 262144),
    storage_path  TEXT         CHECK (storage_path ~ '^inbox/(test/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'),
    width         INTEGER      CHECK (width BETWEEN 1 AND 4096),
    height        INTEGER      CHECK (height BETWEEN 1 AND 4096),
    is_test       BOOLEAN      NOT NULL DEFAULT false,
    received_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT inbox_items_shape CHECK (CASE kind
        WHEN 'image' THEN storage_path IS NOT NULL AND width IS NOT NULL AND height IS NOT NULL AND url IS NULL AND page IS NULL
        WHEN 'url'   THEN url IS NOT NULL AND page IS NULL AND storage_path IS NULL AND width IS NULL AND height IS NULL
        ELSE              url IS NOT NULL AND page IS NOT NULL AND storage_path IS NULL AND width IS NULL AND height IS NULL END),
    CONSTRAINT inbox_items_test_path CHECK (storage_path IS NULL OR is_test = (storage_path LIKE 'inbox/test/%'))
);
CREATE INDEX IF NOT EXISTS inbox_items_token_recent ON inbox_items (token_id, received_at DESC);

CREATE OR REPLACE FUNCTION public.inbox_items_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.received_at := now();
    NEW.is_test := (SELECT t.is_test FROM public.inbox_tokens t WHERE t.id = NEW.token_id);
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS inbox_items_stamp ON inbox_items;
CREATE TRIGGER inbox_items_stamp BEFORE INSERT ON inbox_items
    FOR EACH ROW EXECUTE FUNCTION public.inbox_items_stamp();
DROP TRIGGER IF EXISTS inbox_items_immutable ON inbox_items;
CREATE TRIGGER inbox_items_immutable BEFORE UPDATE OR DELETE ON inbox_items
    FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS inbox_items_no_truncate ON inbox_items;
CREATE TRIGGER inbox_items_no_truncate BEFORE TRUNCATE ON inbox_items
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

-- ===================================================================== 4
-- The vision service's results.

CREATE TABLE IF NOT EXISTS extractions (
    id             BIGSERIAL    PRIMARY KEY,
    source         TEXT         NOT NULL CHECK (source IN ('inbox', 'local')),
    inbox_item_id  BIGINT       UNIQUE REFERENCES inbox_items (id),
    storage_path   TEXT,
    label          TEXT         CHECK (char_length(btrim(label)) BETWEEN 1 AND 200),
    width          INTEGER      NOT NULL CHECK (width BETWEEN 1 AND 4096),
    height         INTEGER      NOT NULL CHECK (height BETWEEN 1 AND 4096),
    schema         TEXT         NOT NULL CHECK (schema IN ('scene_items', 'slip')),
    model          TEXT         NOT NULL CHECK (char_length(model) BETWEEN 1 AND 60),
    ai_usage_id    BIGINT,
    result         JSONB        NOT NULL CHECK (jsonb_typeof(result) = 'object' AND octet_length(result::text) <= 262144),
    item_count     INTEGER      NOT NULL CHECK (item_count BETWEEN 0 AND 100),
    is_test        BOOLEAN      NOT NULL DEFAULT false,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT extractions_source CHECK (
        (source = 'inbox') = (inbox_item_id IS NOT NULL AND storage_path IS NOT NULL AND label IS NULL)
        AND (source = 'local') = (inbox_item_id IS NULL AND storage_path IS NULL AND label IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS extractions_recent ON extractions (is_test, created_at DESC);

CREATE OR REPLACE FUNCTION public.extractions_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_item public.inbox_items%ROWTYPE;
BEGIN
    NEW.created_at := now();
    IF NEW.inbox_item_id IS NOT NULL THEN
        SELECT * INTO v_item FROM public.inbox_items WHERE id = NEW.inbox_item_id;
        IF v_item.kind IS DISTINCT FROM 'image' THEN
            RAISE EXCEPTION 'extractions: inbox item % is not an image', NEW.inbox_item_id;
        END IF;
        NEW.is_test := v_item.is_test;
        NEW.storage_path := v_item.storage_path;
        NEW.width := v_item.width;
        NEW.height := v_item.height;
    END IF;
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS extractions_stamp ON extractions;
CREATE TRIGGER extractions_stamp BEFORE INSERT ON extractions
    FOR EACH ROW EXECUTE FUNCTION public.extractions_stamp();
DROP TRIGGER IF EXISTS extractions_immutable ON extractions;
CREATE TRIGGER extractions_immutable BEFORE UPDATE OR DELETE ON extractions
    FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS extractions_no_truncate ON extractions;
CREATE TRIGGER extractions_no_truncate BEFORE TRUNCATE ON extractions
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

CREATE TABLE IF NOT EXISTS extraction_items (
    id             BIGSERIAL    PRIMARY KEY,
    extraction_id  BIGINT       NOT NULL REFERENCES extractions (id),
    idx            SMALLINT     NOT NULL CHECK (idx BETWEEN 0 AND 99),
    kind           TEXT         NOT NULL CHECK (kind IN ('clothing', 'footwear', 'accessory', 'furniture',
                                                         'lighting', 'decor', 'electronics', 'vehicle', 'other')),
    category       TEXT         NOT NULL CHECK (char_length(btrim(category)) BETWEEN 1 AND 80),
    slot           TEXT         CHECK (slot IN ('head', 'outer', 'top', 'bottom', 'shoes', 'accessories')),
    slot_flagged   BOOLEAN      NOT NULL DEFAULT false,
    attributes     JSONB        NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(attributes) = 'object'),
    brand_guess    TEXT         CHECK (char_length(brand_guess) BETWEEN 1 AND 120),
    confidence     JSONB        NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(confidence) = 'object'),
    x0             SMALLINT     NOT NULL CHECK (x0 BETWEEN 0 AND 1000),
    y0             SMALLINT     NOT NULL CHECK (y0 BETWEEN 0 AND 1000),
    x1             SMALLINT     NOT NULL CHECK (x1 BETWEEN 0 AND 1000),
    y1             SMALLINT     NOT NULL CHECK (y1 BETWEEN 0 AND 1000),
    is_test        BOOLEAN      NOT NULL DEFAULT false,
    CONSTRAINT extraction_items_box CHECK (x0 < x1 AND y0 < y1),
    -- §0.14a: anything worn carries one of the six slots, never NULL; nothing else has one.
    CONSTRAINT extraction_items_slot CHECK ((kind IN ('clothing', 'footwear', 'accessory')) = (slot IS NOT NULL)),
    CONSTRAINT extraction_items_flag CHECK (NOT slot_flagged OR slot = 'accessories'),
    CONSTRAINT extraction_items_idx UNIQUE (extraction_id, idx)
);

CREATE OR REPLACE FUNCTION public.extraction_items_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.is_test := (SELECT e.is_test FROM public.extractions e WHERE e.id = NEW.extraction_id);
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS extraction_items_stamp ON extraction_items;
CREATE TRIGGER extraction_items_stamp BEFORE INSERT ON extraction_items
    FOR EACH ROW EXECUTE FUNCTION public.extraction_items_stamp();
DROP TRIGGER IF EXISTS extraction_items_immutable ON extraction_items;
CREATE TRIGGER extraction_items_immutable BEFORE UPDATE OR DELETE ON extraction_items
    FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS extraction_items_no_truncate ON extraction_items;
CREATE TRIGGER extraction_items_no_truncate BEFORE TRUNCATE ON extraction_items
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

CREATE TABLE IF NOT EXISTS extraction_box_edits (
    id          BIGSERIAL    PRIMARY KEY,
    item_id     BIGINT       NOT NULL REFERENCES extraction_items (id),
    x0          SMALLINT     NOT NULL CHECK (x0 BETWEEN 0 AND 1000),
    y0          SMALLINT     NOT NULL CHECK (y0 BETWEEN 0 AND 1000),
    x1          SMALLINT     NOT NULL CHECK (x1 BETWEEN 0 AND 1000),
    y1          SMALLINT     NOT NULL CHECK (y1 BETWEEN 0 AND 1000),
    is_test     BOOLEAN      NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT extraction_box_edits_box CHECK (x0 < x1 AND y0 < y1)
);
CREATE INDEX IF NOT EXISTS extraction_box_edits_item ON extraction_box_edits (item_id, id DESC);

CREATE OR REPLACE FUNCTION public.extraction_box_edits_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.created_at := now();
    NEW.is_test := (SELECT i.is_test FROM public.extraction_items i WHERE i.id = NEW.item_id);
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS extraction_box_edits_stamp ON extraction_box_edits;
CREATE TRIGGER extraction_box_edits_stamp BEFORE INSERT ON extraction_box_edits
    FOR EACH ROW EXECUTE FUNCTION public.extraction_box_edits_stamp();
DROP TRIGGER IF EXISTS extraction_box_edits_immutable ON extraction_box_edits;
CREATE TRIGGER extraction_box_edits_immutable BEFORE UPDATE OR DELETE ON extraction_box_edits
    FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS extraction_box_edits_no_truncate ON extraction_box_edits;
CREATE TRIGGER extraction_box_edits_no_truncate BEFORE TRUNCATE ON extraction_box_edits
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

CREATE TABLE IF NOT EXISTS inbox_item_events (
    id             BIGSERIAL    PRIMARY KEY,
    item_id        BIGINT       NOT NULL REFERENCES inbox_items (id),
    status         TEXT         NOT NULL CHECK (status IN ('queued', 'waiting_ingest', 'detected', 'failed')),
    reason         TEXT         CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
    extraction_id  BIGINT       REFERENCES extractions (id),
    is_test        BOOLEAN      NOT NULL DEFAULT false,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT inbox_item_events_reason CHECK ((status = 'failed') = (reason IS NOT NULL)),
    CONSTRAINT inbox_item_events_extraction CHECK ((status = 'detected') = (extraction_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS inbox_item_events_item ON inbox_item_events (item_id, id DESC);

CREATE OR REPLACE FUNCTION public.inbox_item_events_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.created_at := now();
    NEW.is_test := (SELECT i.is_test FROM public.inbox_items i WHERE i.id = NEW.item_id);
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS inbox_item_events_stamp ON inbox_item_events;
CREATE TRIGGER inbox_item_events_stamp BEFORE INSERT ON inbox_item_events
    FOR EACH ROW EXECUTE FUNCTION public.inbox_item_events_stamp();
DROP TRIGGER IF EXISTS inbox_item_events_immutable ON inbox_item_events;
CREATE TRIGGER inbox_item_events_immutable BEFORE UPDATE OR DELETE ON inbox_item_events
    FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS inbox_item_events_no_truncate ON inbox_item_events;
CREATE TRIGGER inbox_item_events_no_truncate BEFORE TRUNCATE ON inbox_item_events
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

-- ===================================================================== 5
-- The public path's two functions (service_role only).

CREATE OR REPLACE FUNCTION public.inbox_token_check(p_sha256 text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_t public.inbox_tokens%ROWTYPE;
BEGIN
    SELECT * INTO v_t FROM public.inbox_tokens WHERE token_sha256 = p_sha256;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'unknown');
    END IF;
    IF v_t.revoked_at IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'revoked');
    END IF;
    IF (SELECT count(*) FROM public.inbox_items i
         WHERE i.token_id = v_t.id AND i.received_at > now() - interval '10 minutes') >= 20 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'rate');
    END IF;
    RETURN jsonb_build_object('ok', true, 'token_id', v_t.id, 'is_test', v_t.is_test);
END
$$;

CREATE OR REPLACE FUNCTION public.inbox_receive(
    p_sha256 text, p_kind text, p_url text, p_page jsonb,
    p_storage_path text, p_width integer, p_height integer, p_image_url text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_t    public.inbox_tokens%ROWTYPE;
    v_id   bigint;
BEGIN
    -- The token row locked: two sends at once count against the same 20.
    SELECT * INTO v_t FROM public.inbox_tokens WHERE token_sha256 = p_sha256 FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'unknown');
    END IF;
    IF v_t.revoked_at IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'revoked');
    END IF;
    IF (SELECT count(*) FROM public.inbox_items i
         WHERE i.token_id = v_t.id AND i.received_at > now() - interval '10 minutes') >= 20 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'rate');
    END IF;
    IF p_kind = 'image' AND (p_image_url IS NULL OR p_image_url !~ '^https://') THEN
        RAISE EXCEPTION 'inbox_receive: an image needs its signed https URL';
    END IF;

    INSERT INTO public.inbox_items (token_id, kind, url, page, storage_path, width, height)
    VALUES (v_t.id, p_kind, p_url, p_page, p_storage_path, p_width, p_height)
    RETURNING id INTO v_id;
    UPDATE public.inbox_tokens SET last_used_at = now() WHERE id = v_t.id;

    IF p_kind = 'image' THEN
        INSERT INTO public.inbox_item_events (item_id, status) VALUES (v_id, 'queued');
        -- The signed URL lives only in the job (1 hour); never in an append-only row.
        INSERT INTO public.job_queue (kind, payload)
        VALUES ('vision_detect', jsonb_build_object('item_id', v_id, 'image_url', p_image_url));
        RETURN jsonb_build_object('ok', true, 'id', v_id, 'status', 'queued');
    END IF;
    -- A link or a Safari capture waits for Phase 6.2's ingest; never dropped.
    INSERT INTO public.inbox_item_events (item_id, status) VALUES (v_id, 'waiting_ingest');
    RETURN jsonb_build_object('ok', true, 'id', v_id, 'status', 'waiting_ingest');
END
$$;

-- ===================================================================== 6
-- Test helpers (the verified e2e marker; test rows only).

CREATE OR REPLACE FUNCTION public.add_test_inbox_token(p_marker text, p_sha256 text, p_label text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_id bigint;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_owner() OR NOT public.e2e_marker_ok(p_marker) THEN
        RAISE EXCEPTION 'add_test_inbox_token: the owner with the e2e marker only';
    END IF;
    INSERT INTO public.inbox_tokens (token_sha256, label, is_test) VALUES (p_sha256, p_label, true)
    RETURNING id INTO v_id;
    RETURN v_id;
END
$$;

CREATE OR REPLACE FUNCTION public.add_test_size_profile(p_marker text, p_profile jsonb)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_id bigint;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_owner() OR NOT public.e2e_marker_ok(p_marker) THEN
        RAISE EXCEPTION 'add_test_size_profile: the owner with the e2e marker only';
    END IF;
    INSERT INTO public.size_profiles (profile, version, is_test) VALUES (p_profile, 1, true)
    RETURNING id INTO v_id;
    RETURN v_id;
END
$$;

-- A local test extraction with three items, for the Inspo page's e2e and screenshots.
CREATE OR REPLACE FUNCTION public.add_test_extraction(p_marker text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_id bigint;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_owner() OR NOT public.e2e_marker_ok(p_marker) THEN
        RAISE EXCEPTION 'add_test_extraction: the owner with the e2e marker only';
    END IF;
    INSERT INTO public.extractions (source, label, width, height, schema, model, result, item_count, is_test)
    VALUES ('local', 'e2e outfit', 724, 1568, 'scene_items', 'e2e', '{"items": []}', 3, true)
    RETURNING id INTO v_id;
    INSERT INTO public.extraction_items (extraction_id, idx, kind, category, slot, attributes, brand_guess,
                                         confidence, x0, y0, x1, y1)
    VALUES (v_id, 0, 'clothing', 'chore coat', 'outer', '{"color": "olive", "material": "cotton canvas"}', NULL,
            '{"category": 0.92, "color": 0.81}', 200, 200, 800, 520),
           (v_id, 1, 'clothing', 'pleated trouser', 'bottom', '{"color": "charcoal"}', NULL,
            '{"category": 0.88}', 300, 550, 700, 800),
           (v_id, 2, 'lighting', 'floor lamp', NULL, '{"finish": "brass"}', NULL,
            '{"category": 0.74}', 820, 60, 980, 500);
    RETURN v_id;
END
$$;

-- ===================================================================== 7
-- Wags' view (a provider; not a brief section).

CREATE OR REPLACE FUNCTION public.ctx_fitlab()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'about', 'Fit Lab: the owner''s size profile (versioned; entered by the owner, never inferred) '
                 'and the latest Inspo extractions (items found in shared screenshots).',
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
                     ORDER BY e.created_at DESC LIMIT 5) x), '[]'::jsonb));
$$;

-- ===================================================================== 8
-- Access. RLS on everything; anon nothing; the owner reads (and writes only
-- where named); valemont_readonly reads; the worker writes through postgres.

ALTER TABLE size_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE inbox_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE inbox_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE inbox_item_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE extractions ENABLE ROW LEVEL SECURITY;
ALTER TABLE extraction_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE extraction_box_edits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON size_profiles, inbox_tokens, inbox_items, inbox_item_events, extractions, extraction_items,
              extraction_box_edits FROM anon, authenticated, PUBLIC;
REVOKE ALL ON SEQUENCE size_profiles_id_seq, inbox_tokens_id_seq, inbox_items_id_seq, inbox_item_events_id_seq,
                       extractions_id_seq, extraction_items_id_seq, extraction_box_edits_id_seq
    FROM anon, authenticated, PUBLIC;

GRANT SELECT ON size_profiles, inbox_tokens, inbox_items, inbox_item_events, extractions, extraction_items,
                extraction_box_edits TO authenticated, valemont_readonly;
GRANT INSERT ON size_profiles, inbox_tokens, extraction_box_edits TO authenticated;
GRANT UPDATE (revoked_at) ON inbox_tokens TO authenticated;
GRANT USAGE ON SEQUENCE size_profiles_id_seq, inbox_tokens_id_seq, extraction_box_edits_id_seq TO authenticated;

DROP POLICY IF EXISTS size_profiles_owner_read ON size_profiles;
CREATE POLICY size_profiles_owner_read ON size_profiles FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS size_profiles_owner_insert ON size_profiles;
CREATE POLICY size_profiles_owner_insert ON size_profiles FOR INSERT TO authenticated
    WITH CHECK ((SELECT public.is_owner()) AND NOT is_test);

DROP POLICY IF EXISTS inbox_tokens_owner_read ON inbox_tokens;
CREATE POLICY inbox_tokens_owner_read ON inbox_tokens FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS inbox_tokens_owner_insert ON inbox_tokens;
CREATE POLICY inbox_tokens_owner_insert ON inbox_tokens FOR INSERT TO authenticated
    WITH CHECK ((SELECT public.is_owner()) AND NOT is_test);
DROP POLICY IF EXISTS inbox_tokens_owner_revoke ON inbox_tokens;
CREATE POLICY inbox_tokens_owner_revoke ON inbox_tokens FOR UPDATE TO authenticated
    USING ((SELECT public.is_owner())) WITH CHECK ((SELECT public.is_owner()));

DROP POLICY IF EXISTS inbox_items_owner_read ON inbox_items;
CREATE POLICY inbox_items_owner_read ON inbox_items FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS inbox_item_events_owner_read ON inbox_item_events;
CREATE POLICY inbox_item_events_owner_read ON inbox_item_events FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS extractions_owner_read ON extractions;
CREATE POLICY extractions_owner_read ON extractions FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS extraction_items_owner_read ON extraction_items;
CREATE POLICY extraction_items_owner_read ON extraction_items FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS extraction_box_edits_owner_read ON extraction_box_edits;
CREATE POLICY extraction_box_edits_owner_read ON extraction_box_edits FOR SELECT TO authenticated
    USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS extraction_box_edits_owner_insert ON extraction_box_edits;
CREATE POLICY extraction_box_edits_owner_insert ON extraction_box_edits FOR INSERT TO authenticated
    WITH CHECK ((SELECT public.is_owner()));

REVOKE ALL ON FUNCTION public.size_profiles_stamp(), public.inbox_tokens_guard(), public.inbox_items_stamp(),
    public.extractions_stamp(), public.extraction_items_stamp(), public.extraction_box_edits_stamp(),
    public.inbox_item_events_stamp() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.inbox_token_check(text),
    public.inbox_receive(text, text, text, jsonb, text, integer, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inbox_token_check(text),
    public.inbox_receive(text, text, text, jsonb, text, integer, integer, text) TO service_role;
REVOKE ALL ON FUNCTION public.add_test_inbox_token(text, text, text), public.add_test_size_profile(text, jsonb),
    public.add_test_extraction(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_test_inbox_token(text, text, text), public.add_test_size_profile(text, jsonb),
    public.add_test_extraction(text) TO authenticated;
REVOKE ALL ON FUNCTION public.ctx_fitlab() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ctx_fitlab() TO authenticated, valemont_readonly;

INSERT INTO context_providers (key, label, fn, brief_section, sort)
VALUES ('fitlab', 'Fit Lab', 'public.ctx_fitlab()'::regprocedure, false, 53)
ON CONFLICT (key) DO NOTHING;

-- ===================================================================== 9
-- Self-test: every rule above, then rolled back. Nothing survives.

DO $$
DECLARE
    v_tok    bigint;
    v_rev    bigint;
    v_r      jsonb;
    v_item   bigint;
    v_url    bigint;
    v_ext    bigint;
    v_it     bigint;
    v_p1     bigint;
    v_p2     bigint;
    v_n      int := 0;
    v_i      int;
    v_sha    text := repeat('a', 64);
    v_shar   text := repeat('b', 64);
    v_shap   text := repeat('c', 64);
    v_prof   jsonb := '{"height_in": 77, "tops": {"letter": "4XL", "tall": true}, "waist": 46, "inseam": 34,
                        "shoe": {"size": 14, "width": "2E"}}';
    v_path   text := 'inbox/test/0b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg';
BEGIN
    BEGIN
        -- Tokens: a real-looking test token, a revoked one.
        INSERT INTO public.inbox_tokens (token_sha256, label, is_test) VALUES (v_sha, 'self-test', true)
        RETURNING id INTO v_tok;
        INSERT INTO public.inbox_tokens (token_sha256, label, is_test, revoked_at, last_used_at)
        VALUES (v_shar, 'self-test revoked', true, '2000-01-01', '2000-01-01')
        RETURNING id INTO v_rev;
        IF (SELECT revoked_at FROM public.inbox_tokens WHERE id = v_rev) IS NOT NULL
           OR (SELECT created_at FROM public.inbox_tokens WHERE id = v_rev) IS DISTINCT FROM now() THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a new token must start unrevoked, stamped now';
        END IF;
        UPDATE public.inbox_tokens SET revoked_at = '2000-01-01' WHERE id = v_rev;
        IF (SELECT revoked_at FROM public.inbox_tokens WHERE id = v_rev) IS DISTINCT FROM now() THEN
            RAISE EXCEPTION 'SELFTEST FAILED: revoked_at is the database''s now()';
        END IF;

        -- The public path: an image, a link, a page; then the refusals.
        v_r := public.inbox_receive(v_sha, 'image', NULL, NULL, v_path, 724, 1568, 'https://example.invalid/signed');
        IF NOT (v_r ->> 'ok')::boolean OR v_r ->> 'status' IS DISTINCT FROM 'queued' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: image receive %', v_r;
        END IF;
        v_item := (v_r ->> 'id')::bigint;
        IF (SELECT count(*) FROM public.job_queue WHERE kind = 'vision_detect'
              AND (payload ->> 'item_id')::bigint = v_item
              AND payload ->> 'image_url' = 'https://example.invalid/signed') <> 1 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the image did not queue exactly one vision_detect job';
        END IF;
        IF NOT (SELECT is_test FROM public.inbox_items WHERE id = v_item)
           OR (SELECT status FROM public.inbox_item_events WHERE item_id = v_item ORDER BY id DESC LIMIT 1) IS DISTINCT FROM 'queued'
           OR (SELECT last_used_at FROM public.inbox_tokens WHERE id = v_tok) IS DISTINCT FROM now() THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the image item, its event or the token''s last use';
        END IF;
        v_r := public.inbox_receive(v_sha, 'url', 'https://www.dxl.com/p/x', NULL, NULL, NULL, NULL, NULL);
        v_url := (v_r ->> 'id')::bigint;
        IF v_r ->> 'status' IS DISTINCT FROM 'waiting_ingest'
           OR (SELECT status FROM public.inbox_item_events WHERE item_id = v_url ORDER BY id DESC LIMIT 1) IS DISTINCT FROM 'waiting_ingest' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a link waits for ingest';
        END IF;
        v_r := public.inbox_receive(v_sha, 'page', 'https://skims.com/products/x', '{"jsonld": []}', NULL, NULL, NULL, NULL);
        IF v_r ->> 'status' IS DISTINCT FROM 'waiting_ingest' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a page capture waits for ingest';
        END IF;
        IF public.inbox_receive(v_shap, 'url', 'https://a.b/c', NULL, NULL, NULL, NULL, NULL) ->> 'reason' IS DISTINCT FROM 'unknown'
           OR public.inbox_receive(v_shar, 'url', 'https://a.b/c', NULL, NULL, NULL, NULL, NULL) ->> 'reason' IS DISTINCT FROM 'revoked'
           OR public.inbox_token_check(v_shap) ->> 'reason' IS DISTINCT FROM 'unknown'
           OR public.inbox_token_check(v_shar) ->> 'reason' IS DISTINCT FROM 'revoked'
           OR NOT (public.inbox_token_check(v_sha) ->> 'ok')::boolean THEN
            RAISE EXCEPTION 'SELFTEST FAILED: unknown and revoked tokens';
        END IF;
        FOR v_i IN 4..20 LOOP
            PERFORM public.inbox_receive(v_sha, 'url', 'https://a.b/' || v_i, NULL, NULL, NULL, NULL, NULL);
        END LOOP;
        IF public.inbox_token_check(v_sha) ->> 'reason' IS DISTINCT FROM 'rate'
           OR public.inbox_receive(v_sha, 'url', 'https://a.b/21', NULL, NULL, NULL, NULL, NULL) ->> 'reason' IS DISTINCT FROM 'rate' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the 21st send in 10 minutes is refused';
        END IF;

        -- The vision result: written by the worker (postgres), its fields forced from the item.
        INSERT INTO public.extractions (source, inbox_item_id, storage_path, width, height, schema, model, result, item_count)
        VALUES ('inbox', v_item, 'inbox/test/ffffffff-ffff-4fff-8fff-ffffffffffff.jpg', 1, 1, 'scene_items',
                'claude-sonnet-5-5', '{"items": []}', 2)
        RETURNING id INTO v_ext;
        IF (SELECT storage_path FROM public.extractions WHERE id = v_ext) IS DISTINCT FROM v_path
           OR (SELECT width FROM public.extractions WHERE id = v_ext) IS DISTINCT FROM 724
           OR NOT (SELECT is_test FROM public.extractions WHERE id = v_ext) THEN
            RAISE EXCEPTION 'SELFTEST FAILED: an extraction takes its path, size and is_test from its item';
        END IF;
        INSERT INTO public.extraction_items (extraction_id, idx, kind, category, slot, x0, y0, x1, y1)
        VALUES (v_ext, 0, 'clothing', 'chore coat', 'outer', 200, 200, 800, 520)
        RETURNING id INTO v_it;
        INSERT INTO public.extraction_items (extraction_id, idx, kind, category, x0, y0, x1, y1)
        VALUES (v_ext, 1, 'lighting', 'floor lamp', 820, 60, 980, 500);
        INSERT INTO public.inbox_item_events (item_id, status, extraction_id) VALUES (v_item, 'detected', v_ext);
        INSERT INTO public.extraction_box_edits (item_id, x0, y0, x1, y1) VALUES (v_it, 210, 190, 790, 530);
        IF NOT (SELECT is_test FROM public.extraction_box_edits WHERE item_id = v_it)
           OR NOT (SELECT is_test FROM public.extraction_items WHERE id = v_it) THEN
            RAISE EXCEPTION 'SELFTEST FAILED: items and edits inherit is_test';
        END IF;

        -- Size profiles: numbered by the database, one version after another.
        INSERT INTO public.size_profiles (profile, version, is_test) VALUES (v_prof, 99, true) RETURNING id INTO v_p1;
        INSERT INTO public.size_profiles (profile, version, is_test) VALUES (v_prof, 99, true) RETURNING id INTO v_p2;
        IF (SELECT version FROM public.size_profiles WHERE id = v_p2) - (SELECT version FROM public.size_profiles WHERE id = v_p1) IS DISTINCT FROM 1 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: size profile versions';
        END IF;

        -- ctx_fitlab answers its three keys.
        IF NOT (public.ctx_fitlab() ?& ARRAY['about', 'size_profile', 'recent_inspo']) THEN
            RAISE EXCEPTION 'SELFTEST FAILED: ctx_fitlab keys';
        END IF;

        -- The refusals.
        BEGIN UPDATE public.size_profiles SET profile = v_prof WHERE id = v_p1;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN DELETE FROM public.size_profiles WHERE id = v_p1;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN TRUNCATE public.size_profiles;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN  -- height is required
            INSERT INTO public.size_profiles (profile, version) VALUES (v_prof - 'height_in', 1);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- a height out of range
            INSERT INTO public.size_profiles (profile, version) VALUES (jsonb_set(v_prof, '{height_in}', '120'), 1);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- no weight field, ever (owner, Nov 30)
            INSERT INTO public.size_profiles (profile, version) VALUES (v_prof || '{"weight": 300}', 1);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- a height given as text
            INSERT INTO public.size_profiles (profile, version) VALUES (jsonb_set(v_prof, '{height_in}', '"77"'), 1);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN UPDATE public.inbox_tokens SET label = 'renamed' WHERE id = v_tok;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN UPDATE public.inbox_tokens SET revoked_at = now() + interval '1 day' WHERE id = v_rev;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN UPDATE public.inbox_tokens SET last_used_at = '2000-01-01' WHERE id = v_tok;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN DELETE FROM public.inbox_tokens WHERE id = v_rev;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN UPDATE public.inbox_items SET url = 'https://x.y' WHERE id = v_url;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN DELETE FROM public.inbox_item_events WHERE item_id = v_item;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN UPDATE public.extractions SET item_count = 9 WHERE id = v_ext;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN UPDATE public.extraction_items SET slot = 'top' WHERE id = v_it;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN DELETE FROM public.extraction_box_edits WHERE item_id = v_it;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN  -- every table that references another, in one statement (db/042's lesson)
            TRUNCATE public.inbox_tokens, public.inbox_items, public.inbox_item_events, public.extractions,
                     public.extraction_items, public.extraction_box_edits;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        BEGIN  -- clothing without a slot (§0.14a)
            INSERT INTO public.extraction_items (extraction_id, idx, kind, category, x0, y0, x1, y1)
            VALUES (v_ext, 5, 'clothing', 'hoodie', 0, 0, 10, 10);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- a lamp with a slot
            INSERT INTO public.extraction_items (extraction_id, idx, kind, category, slot, x0, y0, x1, y1)
            VALUES (v_ext, 6, 'lighting', 'lamp', 'top', 0, 0, 10, 10);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- a slot outside the six
            INSERT INTO public.extraction_items (extraction_id, idx, kind, category, slot, x0, y0, x1, y1)
            VALUES (v_ext, 7, 'clothing', 'vest', 'torso', 0, 0, 10, 10);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- an inside-out box
            INSERT INTO public.extraction_items (extraction_id, idx, kind, category, slot, x0, y0, x1, y1)
            VALUES (v_ext, 8, 'clothing', 'tee', 'top', 500, 0, 400, 10);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- a flagged slot that is not accessories
            INSERT INTO public.extraction_items (extraction_id, idx, kind, category, slot, slot_flagged, x0, y0, x1, y1)
            VALUES (v_ext, 9, 'clothing', 'odd thing', 'top', true, 0, 0, 10, 10);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- an image with no stored file
            INSERT INTO public.inbox_items (token_id, kind) VALUES (v_tok, 'image');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- a test token's image outside inbox/test/
            INSERT INTO public.inbox_items (token_id, kind, storage_path, width, height)
            VALUES (v_tok, 'image', 'inbox/0b0c4e3a-1f2d-4c5b-9a8e-7d6c5b4a3f2e.jpg', 10, 10);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- a failed event with no reason
            INSERT INTO public.inbox_item_events (item_id, status) VALUES (v_item, 'failed');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1; END;
        BEGIN  -- a second extraction for one item
            INSERT INTO public.extractions (source, inbox_item_id, storage_path, width, height, schema, model, result, item_count)
            VALUES ('inbox', v_item, v_path, 1, 1, 'scene_items', 'x', '{}', 0);
        EXCEPTION WHEN unique_violation THEN v_n := v_n + 1; END;
        BEGIN  -- an image sent without its signed URL
            PERFORM public.inbox_receive(repeat('d', 64), 'image', NULL, NULL, v_path, 1, 1, NULL);
            INSERT INTO public.inbox_tokens (token_sha256, label, is_test) VALUES (repeat('d', 64), 'x', true);
            PERFORM public.inbox_receive(repeat('d', 64), 'image', NULL, NULL, v_path, 1, 1, NULL);
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1; END;
        IF v_n <> 27 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: refusals (% of 27)', v_n;
        END IF;

        -- The access rules, as the roles hold them.
        IF has_table_privilege('anon', 'public.size_profiles', 'SELECT')
           OR has_table_privilege('anon', 'public.inbox_tokens', 'SELECT')
           OR has_table_privilege('anon', 'public.extractions', 'SELECT')
           OR has_table_privilege('authenticated', 'public.inbox_items', 'INSERT')
           OR has_table_privilege('authenticated', 'public.extractions', 'INSERT')
           OR has_table_privilege('authenticated', 'public.size_profiles', 'UPDATE')
           OR has_table_privilege('authenticated', 'public.inbox_tokens', 'DELETE')
           OR has_column_privilege('authenticated', 'public.inbox_tokens', 'last_used_at', 'UPDATE')
           OR NOT has_column_privilege('authenticated', 'public.inbox_tokens', 'revoked_at', 'UPDATE')
           OR NOT has_table_privilege('authenticated', 'public.extraction_box_edits', 'INSERT')
           OR NOT has_table_privilege('valemont_readonly', 'public.extraction_items', 'SELECT')
           OR NOT has_table_privilege('valemont_readonly', 'public.inbox_item_events', 'SELECT') THEN
            RAISE EXCEPTION 'SELFTEST FAILED: table grants';
        END IF;
        IF has_function_privilege('anon', 'public.inbox_receive(text, text, text, jsonb, text, integer, integer, text)', 'EXECUTE')
           OR has_function_privilege('authenticated', 'public.inbox_receive(text, text, text, jsonb, text, integer, integer, text)', 'EXECUTE')
           OR has_function_privilege('anon', 'public.inbox_token_check(text)', 'EXECUTE')
           OR has_function_privilege('authenticated', 'public.inbox_token_check(text)', 'EXECUTE')
           OR NOT has_function_privilege('service_role', 'public.inbox_receive(text, text, text, jsonb, text, integer, integer, text)', 'EXECUTE')
           OR NOT has_function_privilege('service_role', 'public.inbox_token_check(text)', 'EXECUTE')
           OR has_function_privilege('anon', 'public.add_test_inbox_token(text, text, text)', 'EXECUTE')
           OR has_function_privilege('anon', 'public.ctx_fitlab()', 'EXECUTE')
           OR NOT has_function_privilege('valemont_readonly', 'public.ctx_fitlab()', 'EXECUTE') THEN
            RAISE EXCEPTION 'SELFTEST FAILED: function grants';
        END IF;
        IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename IN
              ('size_profiles', 'inbox_tokens', 'inbox_items', 'inbox_item_events', 'extractions',
               'extraction_items', 'extraction_box_edits')) <> 11 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: policies';
        END IF;
        IF (SELECT brief_section FROM public.context_providers WHERE key = 'fitlab') IS DISTINCT FROM false THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the fitlab provider (not a brief section)';
        END IF;

        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN
            RAISE;
        END IF;
    END;
    RAISE NOTICE '096 self-test passed (rolled back)';
END
$$;

INSERT INTO migration_log (name) VALUES ('096_fitlab_inbox_vision')
ON CONFLICT (name) DO NOTHING;
