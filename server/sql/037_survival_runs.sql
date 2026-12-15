-- Run once in the Supabase SQL Editor before rolling out the new game server.
-- Keeps authoritative Survival Online runs separate from ranked match history.
BEGIN;

CREATE TABLE IF NOT EXISTS public.survival_runs (
  run_id uuid PRIMARY KEY,
  player_id uuid NOT NULL REFERENCES public.player_profiles(id) ON DELETE CASCADE,
  score integer NOT NULL CHECK (score >= 0),
  wave integer NOT NULL CHECK (wave >= 1),
  completed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS survival_runs_best_by_player_idx
  ON public.survival_runs (player_id, score DESC, wave DESC, completed_at, run_id);

ALTER TABLE public.survival_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.survival_runs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.survival_runs TO authenticated;
GRANT SELECT, INSERT ON public.survival_runs TO service_role;

DROP POLICY IF EXISTS "Players can read their own Survival runs" ON public.survival_runs;
CREATE POLICY "Players can read their own Survival runs"
  ON public.survival_runs FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = player_id);

-- A lower later run never overwrites a personal best. Use the higher wave,
-- then the earliest completion as a tie-break for equal scores.
CREATE OR REPLACE VIEW public.survival_high_scores
WITH (security_invoker = true) AS
SELECT DISTINCT ON (player_id) player_id, run_id, score, wave, completed_at
FROM public.survival_runs
ORDER BY player_id, score DESC, wave DESC, completed_at, run_id;

REVOKE ALL ON public.survival_high_scores FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.survival_high_scores TO authenticated, service_role;

COMMIT;
