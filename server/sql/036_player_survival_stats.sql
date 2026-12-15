-- Career survival totals for the website.
-- Run this in the Supabase SQL Editor after 035_player_died.sql.
-- It does not run automatically, and it does not change match recording,
-- scoring, prestige points, or rank.
--
-- The website reads this view instead of downloading match_history. Postgres
-- counts every row, so the PostgREST row cap cannot drop older matches.
-- Deaths are player_died = true. Survived are player_died = false.
-- Null outcomes stay out of both counts.
--
-- match_history is already readable by everyone. security_invoker keeps that
-- same rule on the view.
 
BEGIN;

CREATE OR REPLACE VIEW public.player_survival_stats
WITH (security_invoker = true) AS
SELECT
  player_id,
  count(*) FILTER (WHERE player_died IS TRUE)::integer AS deaths,
  count(*) FILTER (WHERE player_died IS FALSE)::integer AS survived,
  count(*) FILTER (WHERE player_died IS NOT NULL)::integer AS known_outcomes
FROM public.match_history
GROUP BY player_id;

COMMENT ON VIEW public.player_survival_stats IS
  'Per-account death totals. deaths counts player_died true, survived counts false, known_outcomes counts both. Null outcomes are excluded.';

REVOKE ALL ON public.player_survival_stats FROM PUBLIC;
GRANT SELECT ON public.player_survival_stats TO anon, authenticated, service_role;

COMMIT;
