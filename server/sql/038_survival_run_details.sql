-- Apply after 037, before releasing the richer Survival statistics.
-- Nullable additions preserve historical scores without guessing unknown values.
BEGIN;

ALTER TABLE public.survival_runs
  ADD COLUMN IF NOT EXISTS enemy_kills integer CHECK (enemy_kills >= 0),
  ADD COLUMN IF NOT EXISTS soldiers_lost integer CHECK (soldiers_lost >= 0),
  ADD COLUMN IF NOT EXISTS soldiers_remaining integer CHECK (soldiers_remaining >= 0),
  ADD COLUMN IF NOT EXISTS outcome text CHECK (outcome IN ('wiped_out', 'retreated', 'completed')),
  ADD COLUMN IF NOT EXISTS difficulty text CHECK (difficulty IN ('normal', 'hard', 'a_town')),
  ADD COLUMN IF NOT EXISTS duration_ms integer CHECK (duration_ms >= 0);

-- Partial detail sets should never look like zero losses or a completed run.
DO $migration$
BEGIN
  ALTER TABLE public.survival_runs ADD CONSTRAINT survival_run_details_complete
    CHECK (
      (enemy_kills IS NULL AND soldiers_lost IS NULL AND soldiers_remaining IS NULL
        AND outcome IS NULL AND difficulty IS NULL AND duration_ms IS NULL)
      OR
      (enemy_kills IS NOT NULL AND soldiers_lost IS NOT NULL AND soldiers_remaining IS NOT NULL
        AND outcome IS NOT NULL AND duration_ms IS NOT NULL
        AND ((outcome = 'wiped_out') = (soldiers_remaining = 0)))
    );
EXCEPTION WHEN duplicate_object THEN NULL;
END;
$migration$;

-- Keep the original best-score tie-break and view's existing column order.
CREATE OR REPLACE VIEW public.survival_high_scores
WITH (security_invoker = true) AS
SELECT DISTINCT ON (player_id) player_id, run_id, score, wave, completed_at,
  enemy_kills, soldiers_lost, soldiers_remaining, outcome, difficulty, duration_ms
FROM public.survival_runs
ORDER BY player_id, score DESC, wave DESC, completed_at, run_id;

-- Lifetime totals are only visible to the signed-in player through base-table
-- RLS (or the service role). NULL distinguishes no detailed history from zero.
CREATE OR REPLACE VIEW public.survival_lifetime_stats
WITH (security_invoker = true) AS
SELECT player_id, count(*) AS total_runs,
  count(enemy_kills) AS detailed_runs,
  sum(enemy_kills) AS total_kills,
  sum(soldiers_lost) AS total_soldiers_lost,
  count(*) FILTER (WHERE outcome = 'wiped_out') AS wipeouts
FROM public.survival_runs
GROUP BY player_id;

REVOKE ALL ON public.survival_high_scores, public.survival_lifetime_stats FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.survival_high_scores, public.survival_lifetime_stats TO authenticated, service_role;
COMMIT;
