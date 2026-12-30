-- db/115_faster_reads.sql
--
-- Home, News, Sports News, Tech and the Screening Room open faster (owner, 2026-12-29).
-- Two read functions, same signature, same columns, same rows, less work:
--
--   feed_for_you       ranked the last 3 days (Tech 7) but read every story and every
--                      score ever kept to find them: up to 7 s on production, and past the
--                      signed-in role's 8 s limit when several ran at once.
--   screening_for_you  worked out the owner's whole history with a title once per
--                      candidate; now once per title the owner has touched.
--
-- No table, column, trigger or grant changes (CREATE OR REPLACE keeps the grants). One
-- index, on a first fetch's items by publish date.
-- Self-test: the old bodies are kept beside the new ones for the length of this paste, and
-- every page is compared on the real rows, both ways, in one statement each. Any
-- difference raises, and the SQL Editor rolls the whole file back.
-- Paste-by-hand: no BEGIN/COMMIT.

CREATE INDEX IF NOT EXISTS content_items_backfill_published ON content_items (published_at) WHERE backfill;

-- ===================================================================== 1. the bodies as they were, for the self-test
CREATE OR REPLACE FUNCTION public.feed_for_you_before_115(p_pillar text, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0, p_sport text DEFAULT NULL::text, p_category text DEFAULT NULL::text, p_cross_cap integer DEFAULT NULL::integer)
 RETURNS TABLE(id bigint, pos bigint, rank double precision, score real, follow_tier smallint, floored boolean, cross_pillar boolean, components jsonb, reaction text, pillars text[], sport text, title text, summary text, why_it_matters text, entities text[], topics text[], item_count integer, first_seen_at timestamp with time zone, last_seen_at timestamp with time zone, lead_item_id bigint, lead_url text, lead_published_at timestamp with time zone, source_slug text, source_name text, boost_hours real, category text, official boolean, published_precision text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
    WITH k AS (
        SELECT 18.0::float8 AS half_life_h,   -- rank.HALF_LIFE_H
               72           AS window_h,      -- rank.WINDOW_H
               168          AS tech_window_h, -- rank.TECH_WINDOW_H
               72.0::float8 AS tech_official_half_life_h, -- rank.TECH_OFFICIAL_HALF_LIFE_H
               3            AS floor_max,     -- rank.FLOOR_MAX
               6            AS floor_position,-- rank.FLOOR_POSITION
               48.0::float8 AS floor_max_age_h, -- rank.FLOOR_MAX_AGE_H
               5            AS cross_cap,     -- rank.CROSS_CAP
               30           AS page_size,     -- rank.PAGE_SIZE
               6            AS entity_cap,    -- rank.ENTITY_CAP
               9            AS entity_cap_boosted -- rank.ENTITY_CAP_BOOSTED
    ),
    win AS (
        SELECT w.sport AS w_sport, w.entity_id AS w_entity, e.name AS w_name, w.boost_hours AS w_hours
          FROM public.boost_windows w
          LEFT JOIN public.entities e ON e.id = w.entity_id
         WHERE w.starts_at <= now() AND now() < w.ends_at
    ),
    t1 AS (
        SELECT DISTINCT e.name AS t_name
          FROM public.follows f
          JOIN public.entities e ON e.id = f.entity_id
         WHERE f.tier = 1 AND (f.pillar IS NULL OR f.pillar = p_pillar)
    ),
    cand AS (
        SELECT v.id AS sid, v.pillars AS c_pillars, v.sport AS c_sport, v.title AS c_title,
               v.summary AS c_summary, v.why_it_matters AS c_why, v.entities AS c_entities,
               v.topics AS c_topics, v.item_count AS c_item_count, v.first_seen_at AS c_first,
               v.last_seen_at AS c_last, v.lead_item_id AS c_lead, v.lead_url AS c_url,
               v.lead_published_at AS c_pub, v.source_slug AS c_slug, v.source_name AS c_source,
               v.category AS c_category, v.source_official AS c_official,
               v.lead_published_precision AS c_precision,
               -- A tech story with no score yet ranks at 0 (listed, not hidden).
               coalesce(sc.score, 0)::real AS c_score, sc.follow_tier AS c_tier,
               coalesce(sc.floor, false) AS c_floor,
               coalesce(sc.cross_pillar, false) AS c_cross,
               coalesce(sc.components, '{}'::jsonb) AS c_components,
               NULLIF(r.reaction, 'undo') AS c_reaction,
               greatest(extract(epoch FROM (now() - v.lead_published_at)) / 3600.0, 0) AS age_h,
               coalesce((SELECT max(w.w_hours) FROM win w
                          WHERE w.w_sport = v.sport
                            AND ((w.w_entity IS NULL AND p_pillar = 'sports')
                                 OR (w.w_entity IS NOT NULL
                                     AND coalesce(sc.components -> 'follows', '[]'::jsonb) ? w.w_name))),
                        0)::real AS boost_h
          FROM public.v_feed_stories v
          LEFT JOIN public.v_story_scores_latest sc ON sc.story_id = v.id AND sc.pillar = p_pillar
          LEFT JOIN public.v_feed_reaction_latest r ON r.story_id = v.id AND r.pillar = p_pillar
         CROSS JOIN k
         -- The window counts from first seen; a first-fetch BACKFILL item counts
         -- from when it was published (db/048; a date-only one from the end of
         -- its stated day), so a months-old release backfilled at deploy does
         -- not sit on page one for a week.
         WHERE (CASE WHEN v.lead_backfill
                     THEN v.lead_published_at + CASE WHEN v.lead_published_precision = 'date'
                                                     THEN interval '24 hours' ELSE interval '0' END
                     ELSE v.first_seen_at END)
               > now() - make_interval(
                   hours => CASE WHEN p_pillar = 'tech' THEN k.tech_window_h ELSE k.window_h END)
           -- Home and Sports list scored stories only; Tech also its unscored ones.
           AND (sc.story_id IS NOT NULL OR (p_pillar = 'tech' AND 'tech' = ANY (v.pillars)))
           -- The pillar's own stories, plus tier-1 cross-ins between Home and
           -- Sports only: never into Tech, never out of it. A cap of 0 leaves
           -- cross-ins out entirely (/news).
           AND (p_pillar = ANY (v.pillars)
                OR (sc.cross_pillar AND coalesce(p_cross_cap, k.cross_cap) > 0
                    AND p_pillar <> 'tech' AND NOT ('tech' = ANY (v.pillars))))
           AND coalesce(r.reaction, '') NOT IN ('neutral', 'not_interested')
           AND (p_sport IS NULL OR v.sport = p_sport)
           AND (p_category IS NULL OR v.category = p_category)
    ),
    base AS (
        SELECT c.*,
               -- An official tech story decays at its own, slower half-life
               -- (db/046); every other story, and every boost, at 18 h.
               c.c_score + ln(2.0) * c.boost_h::float8 / k.half_life_h
                         - ln(2.0) * c.age_h / CASE WHEN p_pillar = 'tech' AND c.c_official
                                                    THEN k.tech_official_half_life_h
                                                    ELSE k.half_life_h END AS r
          FROM cand c CROSS JOIN k
    ),
    f AS (
        SELECT b.sid FROM base b CROSS JOIN k
         WHERE b.c_floor AND b.age_h < k.floor_max_age_h
         ORDER BY b.r DESC, b.sid DESC
         LIMIT (SELECT floor_max FROM k)
    ),
    ref AS (
        SELECT b.r FROM base b
         WHERE NOT b.c_floor
         ORDER BY b.r DESC, b.sid DESC
         OFFSET (SELECT floor_position - 1 FROM k) LIMIT 1
    ),
    eff AS (
        SELECT b.*,
               (b.sid IN (SELECT sid FROM f)) AS in_f,
               (b.sid IN (SELECT sid FROM f) AND b.r < (SELECT r FROM ref)) AS lifted,
               CASE WHEN b.sid IN (SELECT sid FROM f) AND b.r < (SELECT r FROM ref)
                    THEN (SELECT r FROM ref) + 1e-6 / (1.0 + ((SELECT r FROM ref) - b.r))
                    ELSE b.r END AS e
          FROM base b
    ),
    ent AS (
        SELECT x.sid, t.t_name,
               row_number() OVER (PARTITION BY t.t_name ORDER BY x.in_f DESC, x.e DESC, x.sid DESC) AS n
          FROM eff x
          JOIN t1 t ON coalesce(x.c_components -> 'follows', '[]'::jsonb) ? t.t_name
         WHERE p_pillar = 'sports'
    ),
    over_cap AS (
        SELECT DISTINCT en.sid
          FROM ent en CROSS JOIN k
         WHERE en.n > CASE WHEN EXISTS (SELECT 1 FROM win w WHERE w.w_name = en.t_name)
                           THEN k.entity_cap_boosted ELSE k.entity_cap END
    ),
    allowed AS (
        SELECT e.sid FROM eff e
         WHERE e.c_cross
         ORDER BY e.in_f DESC, e.e DESC, e.sid DESC
         LIMIT (SELECT coalesce(p_cross_cap, cross_cap) FROM k)
    ),
    page1 AS (
        SELECT e.sid FROM eff e
         WHERE (NOT e.c_cross OR e.sid IN (SELECT sid FROM allowed))
           AND e.sid NOT IN (SELECT sid FROM over_cap)
         ORDER BY e.e DESC, e.sid DESC
         LIMIT (SELECT page_size FROM k)
    ),
    ordered AS (
        SELECT e.*, row_number() OVER (ORDER BY (e.sid IN (SELECT sid FROM page1)) DESC,
                                                e.e DESC, e.sid DESC) AS n
          FROM eff e
    )
    SELECT o.sid, o.n, o.e, o.c_score, o.c_tier, o.lifted, o.c_cross, o.c_components, o.c_reaction,
           o.c_pillars, o.c_sport, o.c_title, o.c_summary, o.c_why, o.c_entities, o.c_topics,
           o.c_item_count, o.c_first, o.c_last, o.c_lead, o.c_url, o.c_pub, o.c_slug, o.c_source,
           o.boost_h, o.c_category, o.c_official, o.c_precision
      FROM ordered o
     ORDER BY o.n
     LIMIT p_limit OFFSET p_offset;
$function$;

CREATE OR REPLACE FUNCTION public.screening_for_you_before_115(p_limit integer DEFAULT 12, p_with_tests boolean DEFAULT false)
 RETURNS TABLE(pos integer, title_id bigint, tmdb_id integer, kind text, name text, release_date date, poster_path text, score real, because_title_id bigint, because_name text, tonight text[], is_test boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
    WITH e AS (
        SELECT t.id, t.tmdb_id, t.kind, t.name, t.release_date, t.poster_path, s.score, s.because_title_id,
               t.tonight, t.is_test
          FROM public.title_scores s
          JOIN public.titles t ON t.id = s.title_id
          JOIN public.screening_candidates c ON c.title_id = t.id
         WHERE (CASE WHEN t.is_test THEN p_with_tests
                     -- The pool of the last 3 days, at the quality floor
                     -- (recs.QUALITY_MIN_AVG, recs.QUALITY_MIN_COUNT).
                     ELSE c.last_seen_at > now() - interval '3 days'
                          AND t.vote_average >= 6.8 AND t.vote_count >= 200 END)
           AND NOT public.screening_excluded(t.id)
    ),
    r AS (
        -- recs.balance: the best 4 of each kind are guaranteed a place.
        SELECT e.*, (row_number() OVER (PARTITION BY e.kind ORDER BY e.score DESC, e.id) <= 4) AS guaranteed
          FROM e
    ),
    chosen AS (
        SELECT * FROM r ORDER BY r.guaranteed DESC, r.score DESC, r.id LIMIT greatest(p_limit, 0)
    )
    SELECT (row_number() OVER (ORDER BY c.score DESC, c.id))::integer, c.id, c.tmdb_id, c.kind, c.name,
           c.release_date, c.poster_path, c.score, c.because_title_id, b.name, c.tonight, c.is_test
      FROM chosen c
      LEFT JOIN public.titles b ON b.id = c.because_title_id
     ORDER BY c.score DESC, c.id;
$function$;

REVOKE ALL ON FUNCTION public.feed_for_you_before_115(text, integer, integer, text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.screening_for_you_before_115(integer, boolean) FROM PUBLIC, anon, authenticated;

-- ===================================================================== 2. the new bodies
CREATE OR REPLACE FUNCTION public.feed_for_you(p_pillar text, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0, p_sport text DEFAULT NULL::text, p_category text DEFAULT NULL::text, p_cross_cap integer DEFAULT NULL::integer)
 RETURNS TABLE(id bigint, pos bigint, rank double precision, score real, follow_tier smallint, floored boolean, cross_pillar boolean, components jsonb, reaction text, pillars text[], sport text, title text, summary text, why_it_matters text, entities text[], topics text[], item_count integer, first_seen_at timestamp with time zone, last_seen_at timestamp with time zone, lead_item_id bigint, lead_url text, lead_published_at timestamp with time zone, source_slug text, source_name text, boost_hours real, category text, official boolean, published_precision text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
    WITH k AS (
        SELECT 18.0::float8 AS half_life_h,   -- rank.HALF_LIFE_H
               72           AS window_h,      -- rank.WINDOW_H
               168          AS tech_window_h, -- rank.TECH_WINDOW_H
               72.0::float8 AS tech_official_half_life_h, -- rank.TECH_OFFICIAL_HALF_LIFE_H
               3            AS floor_max,     -- rank.FLOOR_MAX
               6            AS floor_position,-- rank.FLOOR_POSITION
               48.0::float8 AS floor_max_age_h, -- rank.FLOOR_MAX_AGE_H
               5            AS cross_cap,     -- rank.CROSS_CAP
               30           AS page_size,     -- rank.PAGE_SIZE
               6            AS entity_cap,    -- rank.ENTITY_CAP
               9            AS entity_cap_boosted -- rank.ENTITY_CAP_BOOSTED
    ),
    win AS (
        SELECT w.sport AS w_sport, w.entity_id AS w_entity, e.name AS w_name, w.boost_hours AS w_hours
          FROM public.boost_windows w
          LEFT JOIN public.entities e ON e.id = w.entity_id
         WHERE w.starts_at <= now() AND now() < w.ends_at
    ),
    t1 AS (
        SELECT DISTINCT e.name AS t_name
          FROM public.follows f
          JOIN public.entities e ON e.id = f.entity_id
         WHERE f.tier = 1 AND (f.pillar IS NULL OR f.pillar = p_pillar)
    ),
    -- db/115: only the stories the window below could keep, found by index.
    -- By first seen; and, for a first-fetch backfill, by when it was published
    -- (a day more, for a date-only one). The exact window is still cand's.
    near AS MATERIALIZED (
        SELECT st.id AS n_id, st.pillars AS n_pillars
          FROM public.stories st
         WHERE st.first_seen_at > now() - make_interval(hours => CASE WHEN p_pillar = 'tech' THEN 168 ELSE 72 END)
        UNION
        SELECT st.id, st.pillars
          FROM public.content_items i
          JOIN public.stories st ON st.id = i.story_id AND st.lead_item_id = i.id
         WHERE i.backfill
           AND i.published_at > now() - make_interval(hours => CASE WHEN p_pillar = 'tech' THEN 192 ELSE 96 END)
    ),
    -- Each one's latest score, by its index (v_story_scores_latest's rule), and
    -- only the ones cand could list in this pillar.
    scored AS MATERIALIZED (
        SELECT near.n_id, sc.*
          FROM near
          LEFT JOIN LATERAL (
              SELECT x.story_id, x.score, x.components, x.follow_tier, x.floor, x.cross_pillar
                FROM public.story_scores x
               WHERE x.story_id = near.n_id AND x.pillar = p_pillar
               ORDER BY x.scored_at DESC, x.id DESC
               LIMIT 1) sc ON true
         WHERE p_pillar = ANY (near.n_pillars) OR sc.cross_pillar
    ),
    cand AS (
        SELECT v.id AS sid, v.pillars AS c_pillars, v.sport AS c_sport, v.title AS c_title,
               v.summary AS c_summary, v.why_it_matters AS c_why, v.entities AS c_entities,
               v.topics AS c_topics, v.item_count AS c_item_count, v.first_seen_at AS c_first,
               v.last_seen_at AS c_last, v.lead_item_id AS c_lead, v.lead_url AS c_url,
               v.lead_published_at AS c_pub, v.source_slug AS c_slug, v.source_name AS c_source,
               v.category AS c_category, v.source_official AS c_official,
               v.lead_published_precision AS c_precision,
               -- A tech story with no score yet ranks at 0 (listed, not hidden).
               coalesce(sc.score, 0)::real AS c_score, sc.follow_tier AS c_tier,
               coalesce(sc.floor, false) AS c_floor,
               coalesce(sc.cross_pillar, false) AS c_cross,
               coalesce(sc.components, '{}'::jsonb) AS c_components,
               NULLIF(r.reaction, 'undo') AS c_reaction,
               greatest(extract(epoch FROM (now() - v.lead_published_at)) / 3600.0, 0) AS age_h,
               coalesce((SELECT max(w.w_hours) FROM win w
                          WHERE w.w_sport = v.sport
                            AND ((w.w_entity IS NULL AND p_pillar = 'sports')
                                 OR (w.w_entity IS NOT NULL
                                     AND coalesce(sc.components -> 'follows', '[]'::jsonb) ? w.w_name))),
                        0)::real AS boost_h
          FROM scored sc
         -- OFFSET 0: look each one up by its id, never read the whole table.
         CROSS JOIN LATERAL (SELECT * FROM public.v_feed_stories v0 WHERE v0.id = sc.n_id OFFSET 0) v
          LEFT JOIN public.v_feed_reaction_latest r ON r.story_id = v.id AND r.pillar = p_pillar
         CROSS JOIN k
         -- The window counts from first seen; a first-fetch BACKFILL item counts
         -- from when it was published (db/048; a date-only one from the end of
         -- its stated day), so a months-old release backfilled at deploy does
         -- not sit on page one for a week.
         WHERE (CASE WHEN v.lead_backfill
                     THEN v.lead_published_at + CASE WHEN v.lead_published_precision = 'date'
                                                     THEN interval '24 hours' ELSE interval '0' END
                     ELSE v.first_seen_at END)
               > now() - make_interval(
                   hours => CASE WHEN p_pillar = 'tech' THEN k.tech_window_h ELSE k.window_h END)
           -- Home and Sports list scored stories only; Tech also its unscored ones.
           AND (sc.story_id IS NOT NULL OR (p_pillar = 'tech' AND 'tech' = ANY (v.pillars)))
           -- The pillar's own stories, plus tier-1 cross-ins between Home and
           -- Sports only: never into Tech, never out of it. A cap of 0 leaves
           -- cross-ins out entirely (/news).
           AND (p_pillar = ANY (v.pillars)
                OR (sc.cross_pillar AND coalesce(p_cross_cap, k.cross_cap) > 0
                    AND p_pillar <> 'tech' AND NOT ('tech' = ANY (v.pillars))))
           AND coalesce(r.reaction, '') NOT IN ('neutral', 'not_interested')
           AND (p_sport IS NULL OR v.sport = p_sport)
           AND (p_category IS NULL OR v.category = p_category)
    ),
    base AS (
        SELECT c.*,
               -- An official tech story decays at its own, slower half-life
               -- (db/046); every other story, and every boost, at 18 h.
               c.c_score + ln(2.0) * c.boost_h::float8 / k.half_life_h
                         - ln(2.0) * c.age_h / CASE WHEN p_pillar = 'tech' AND c.c_official
                                                    THEN k.tech_official_half_life_h
                                                    ELSE k.half_life_h END AS r
          FROM cand c CROSS JOIN k
    ),
    f AS (
        SELECT b.sid FROM base b CROSS JOIN k
         WHERE b.c_floor AND b.age_h < k.floor_max_age_h
         ORDER BY b.r DESC, b.sid DESC
         LIMIT (SELECT floor_max FROM k)
    ),
    ref AS (
        SELECT b.r FROM base b
         WHERE NOT b.c_floor
         ORDER BY b.r DESC, b.sid DESC
         OFFSET (SELECT floor_position - 1 FROM k) LIMIT 1
    ),
    eff AS (
        SELECT b.*,
               (b.sid IN (SELECT sid FROM f)) AS in_f,
               (b.sid IN (SELECT sid FROM f) AND b.r < (SELECT r FROM ref)) AS lifted,
               CASE WHEN b.sid IN (SELECT sid FROM f) AND b.r < (SELECT r FROM ref)
                    THEN (SELECT r FROM ref) + 1e-6 / (1.0 + ((SELECT r FROM ref) - b.r))
                    ELSE b.r END AS e
          FROM base b
    ),
    ent AS (
        SELECT x.sid, t.t_name,
               row_number() OVER (PARTITION BY t.t_name ORDER BY x.in_f DESC, x.e DESC, x.sid DESC) AS n
          FROM eff x
          JOIN t1 t ON coalesce(x.c_components -> 'follows', '[]'::jsonb) ? t.t_name
         WHERE p_pillar = 'sports'
    ),
    over_cap AS (
        SELECT DISTINCT en.sid
          FROM ent en CROSS JOIN k
         WHERE en.n > CASE WHEN EXISTS (SELECT 1 FROM win w WHERE w.w_name = en.t_name)
                           THEN k.entity_cap_boosted ELSE k.entity_cap END
    ),
    allowed AS (
        SELECT e.sid FROM eff e
         WHERE e.c_cross
         ORDER BY e.in_f DESC, e.e DESC, e.sid DESC
         LIMIT (SELECT coalesce(p_cross_cap, cross_cap) FROM k)
    ),
    page1 AS (
        SELECT e.sid FROM eff e
         WHERE (NOT e.c_cross OR e.sid IN (SELECT sid FROM allowed))
           AND e.sid NOT IN (SELECT sid FROM over_cap)
         ORDER BY e.e DESC, e.sid DESC
         LIMIT (SELECT page_size FROM k)
    ),
    ordered AS (
        SELECT e.*, row_number() OVER (ORDER BY (e.sid IN (SELECT sid FROM page1)) DESC,
                                                e.e DESC, e.sid DESC) AS n
          FROM eff e
    )
    SELECT o.sid, o.n, o.e, o.c_score, o.c_tier, o.lifted, o.c_cross, o.c_components, o.c_reaction,
           o.c_pillars, o.c_sport, o.c_title, o.c_summary, o.c_why, o.c_entities, o.c_topics,
           o.c_item_count, o.c_first, o.c_last, o.c_lead, o.c_url, o.c_pub, o.c_slug, o.c_source,
           o.boost_h, o.c_category, o.c_official, o.c_precision
      FROM ordered o
     ORDER BY o.n
     LIMIT p_limit OFFSET p_offset;
$function$;

CREATE OR REPLACE FUNCTION public.screening_for_you(p_limit integer DEFAULT 12, p_with_tests boolean DEFAULT false)
 RETURNS TABLE(pos integer, title_id bigint, tmdb_id integer, kind text, name text, release_date date, poster_path text, score real, because_title_id bigint, because_name text, tonight text[], is_test boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
    -- db/115: only a title the owner has touched can be excluded, so only those
    -- are asked: a reaction, a seed or a shelf (screening_excluded reads nothing else).
    WITH touched AS MATERIALIZED (
        SELECT x.title_id FROM public.title_reactions x
        UNION SELECT sd.title_id FROM public.screening_seeds sd
        UNION SELECT ws.title_id FROM public.watch_status ws
    ),
    gone AS MATERIALIZED (
        SELECT t.title_id FROM touched t WHERE t.title_id IS NOT NULL AND public.screening_excluded(t.title_id)
    ),
    e AS (
        SELECT t.id, t.tmdb_id, t.kind, t.name, t.release_date, t.poster_path, s.score, s.because_title_id,
               t.tonight, t.is_test
          FROM public.title_scores s
          JOIN public.titles t ON t.id = s.title_id
          JOIN public.screening_candidates c ON c.title_id = t.id
         WHERE (CASE WHEN t.is_test THEN p_with_tests
                     -- The pool of the last 3 days, at the quality floor
                     -- (recs.QUALITY_MIN_AVG, recs.QUALITY_MIN_COUNT).
                     ELSE c.last_seen_at > now() - interval '3 days'
                          AND t.vote_average >= 6.8 AND t.vote_count >= 200 END)
           AND NOT EXISTS (SELECT 1 FROM gone g WHERE g.title_id = t.id)
    ),
    r AS (
        -- recs.balance: the best 4 of each kind are guaranteed a place.
        SELECT e.*, (row_number() OVER (PARTITION BY e.kind ORDER BY e.score DESC, e.id) <= 4) AS guaranteed
          FROM e
    ),
    chosen AS (
        SELECT * FROM r ORDER BY r.guaranteed DESC, r.score DESC, r.id LIMIT greatest(p_limit, 0)
    )
    SELECT (row_number() OVER (ORDER BY c.score DESC, c.id))::integer, c.id, c.tmdb_id, c.kind, c.name,
           c.release_date, c.poster_path, c.score, c.because_title_id, b.name, c.tonight, c.is_test
      FROM chosen c
      LEFT JOIN public.titles b ON b.id = c.because_title_id
     ORDER BY c.score DESC, c.id;
$function$;

-- ===================================================================== 3. self-test
DO $selftest$
DECLARE
    c record;
    v_n integer;
    v_bad integer;
BEGIN
    FOR c IN
        SELECT * FROM (VALUES
            ('home',   NULL::text, NULL::text, NULL::integer),
            ('home',   NULL,       NULL,       0),
            ('home',   NULL,       NULL,       2),
            ('sports', NULL,       NULL,       NULL),
            ('sports', 'nfl',      NULL,       NULL),
            ('tech',   NULL,       NULL,       NULL)
        ) AS x (pillar, sport, category, cap)
    LOOP
        WITH a AS (SELECT * FROM public.feed_for_you_before_115(c.pillar, 100000, 0, c.sport, c.category, c.cap)),
             b AS (SELECT * FROM public.feed_for_you(c.pillar, 100000, 0, c.sport, c.category, c.cap)),
             d AS ((SELECT * FROM a EXCEPT ALL SELECT * FROM b) UNION ALL (SELECT * FROM b EXCEPT ALL SELECT * FROM a))
        SELECT (SELECT count(*) FROM a), (SELECT count(*) FROM d) INTO v_n, v_bad;
        IF v_bad <> 0 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: feed_for_you(%, %, %, %): % rows differ of %', c.pillar, c.sport, c.category, c.cap, v_bad, v_n;
        END IF;
        RAISE NOTICE 'feed_for_you(%, %, cap %): % rows, all the same', c.pillar, c.sport, c.cap, v_n;
    END LOOP;

    FOR c IN SELECT * FROM (VALUES (12, false), (100000, false), (100000, true)) AS x (lim, tests)
    LOOP
        WITH a AS (SELECT * FROM public.screening_for_you_before_115(c.lim, c.tests)),
             b AS (SELECT * FROM public.screening_for_you(c.lim, c.tests)),
             d AS ((SELECT * FROM a EXCEPT ALL SELECT * FROM b) UNION ALL (SELECT * FROM b EXCEPT ALL SELECT * FROM a))
        SELECT (SELECT count(*) FROM a), (SELECT count(*) FROM d) INTO v_n, v_bad;
        IF v_bad <> 0 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: screening_for_you(%, %): % rows differ of %', c.lim, c.tests, v_bad, v_n;
        END IF;
        RAISE NOTICE 'screening_for_you(%, %): % rows, all the same', c.lim, c.tests, v_n;
    END LOOP;

    IF has_function_privilege('anon', 'public.feed_for_you(text, integer, integer, text, text, integer)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.screening_for_you(integer, boolean)', 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'public.feed_for_you(text, integer, integer, text, text, integer)', 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'public.screening_for_you(integer, boolean)', 'EXECUTE')
       OR NOT has_function_privilege('valemont_readonly', 'public.feed_for_you(text, integer, integer, text, text, integer)', 'EXECUTE') THEN
        RAISE EXCEPTION 'SELFTEST FAILED: grants changed';
    END IF;
    RAISE NOTICE '115 self-test passed';
END;
$selftest$;

DROP FUNCTION public.feed_for_you_before_115(text, integer, integer, text, text, integer);
DROP FUNCTION public.screening_for_you_before_115(integer, boolean);

INSERT INTO migration_log (name) VALUES ('115_faster_reads')
ON CONFLICT (name) DO NOTHING;
