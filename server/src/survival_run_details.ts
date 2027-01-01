import type { SurvivalDifficulty } from "./survival_waves";

export interface SurvivalRunDetails {
  enemyKills: number;
  soldiersLost: number;
  soldiersRemaining: number;
  outcome: "wiped_out" | "retreated" | "completed";
  difficulty: SurvivalDifficulty | null;
  durationMs: number;
}

export const DETAIL_COLUMNS = "enemy_kills,soldiers_lost,soldiers_remaining,outcome,difficulty,duration_ms";

export function isSurvivalRunDetails(value: unknown): value is SurvivalRunDetails {
  if (value === null || typeof value !== "object") return false;
  const d = value as Partial<SurvivalRunDetails>;
  const validInt = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 2147483647;
  return [d.enemyKills, d.soldiersLost, d.soldiersRemaining, d.durationMs].every(validInt)
    && (d.outcome === "wiped_out" || d.outcome === "retreated" || d.outcome === "completed")
    && (d.outcome === "wiped_out") === (d.soldiersRemaining === 0)
    && (d.difficulty === null || d.difficulty === "normal" || d.difficulty === "hard" || d.difficulty === "a_town");
}

export function readRunDetails(row: Record<string, unknown>): SurvivalRunDetails | null {
  const details = {
    enemyKills: row.enemy_kills, soldiersLost: row.soldiers_lost,
    soldiersRemaining: row.soldiers_remaining, outcome: row.outcome,
    difficulty: row.difficulty, durationMs: row.duration_ms,
  };
  return isSurvivalRunDetails(details) ? details : null;
}

/** Only an explicit missing-column response should trigger old-schema fallback. */
export function missingSurvivalColumns(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code, message } = error as { code?: string; message?: string };
  return (code === "PGRST204" || code === "42703") && typeof message === "string"
    && DETAIL_COLUMNS.split(",").some(column => message.includes(column));
}
