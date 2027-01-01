import type { IncomingMessage, ServerResponse } from "node:http";
import { DETAIL_COLUMNS, missingSurvivalColumns, readRunDetails, type SurvivalRunDetails } from "./survival_run_details";

const PATH = "/api/survival-scores";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT = 50;
const CACHE_MS = 10_000;

export interface PublicSurvivalScore {
  playerId: string;
  displayName: string;
  score: number;
  wave: number;
  details: SurvivalRunDetails | null;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validNumber(value: unknown, minimum: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum && value <= 2147483647;
}

function validBest(row: unknown): row is { player_id: string; score: number; wave: number } {
  return object(row) && typeof row.player_id === "string" && UUID.test(row.player_id)
    && validNumber(row.score, 0) && validNumber(row.wave, 1);
}

/**
 * Read the existing service-role-only personal-best view without opening raw
 * run history to the public. Only return fields already used in public player
 * profiles and the best score/wave, never run IDs or private profile fields.
 */
export async function fetchSurvivalLeaderboard(
  supabase: string,
  key: string,
  request: typeof fetch = fetch,
): Promise<PublicSurvivalScore[]> {
  const headers = { apikey: key, Authorization: `Bearer ${key}` };

  async function read(table: string, query: Record<string, string>, allowLegacy = false): Promise<unknown[]> {
    const url = new URL(`/rest/v1/${table}`, supabase);
    url.search = new URLSearchParams(query).toString();
    const response = await request(url, { headers, signal: AbortSignal.timeout(3_000) });
    if (!response.ok) {
      if (allowLegacy && response.status === 400 && missingSurvivalColumns(await response.json().catch(() => null))) {
        return read(table, { ...query, select: "player_id,score,wave" });
      }
      throw new Error(`Survival score source returned HTTP ${response.status}`);
    }
    const data: unknown = await response.json();
    if (!Array.isArray(data)) throw new Error("Invalid Survival score source");
    return data;
  }

  const best = await read("survival_high_scores", {
    select: "player_id,score,wave," + DETAIL_COLUMNS, order: "score.desc,wave.desc,completed_at.asc,player_id.asc",
    limit: String(LIMIT),
  }, true);
  if (best.length > LIMIT || !best.every(validBest)) throw new Error("Invalid Survival high scores");
  if (!best.length) return [];
  if (new Set(best.map(row => row.player_id)).size !== best.length) throw new Error("Duplicate Survival score");

  const profiles = await read("player_profiles", {
    select: "id,display_name", id: `in.(${best.map(row => row.player_id).join(",")})`, limit: String(LIMIT),
  });
  const names = new Map<string, string>();
  for (const profile of profiles) {
    if (!object(profile) || typeof profile.id !== "string" || !UUID.test(profile.id)
      || typeof profile.display_name !== "string") throw new Error("Invalid public profile");
    names.set(profile.id, profile.display_name.trim() || "Unknown");
  }
  // Do not publish a score for a profile that was deleted between queries.
  return best.flatMap(row => {
    const displayName = names.get(row.player_id);
    return displayName ? [{ playerId: row.player_id, displayName, score: row.score, wave: row.wave, details: readRunDetails(row) }] : [];
  });
}

let cache: { scores: PublicSurvivalScore[]; at: number } | null = null;
let pending: Promise<PublicSurvivalScore[]> | null = null;

async function readSurvivalLeaderboard(): Promise<PublicSurvivalScore[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.scores;
  if (pending) return pending;
  const supabase = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabase || !key) throw new Error("Survival score source is not configured");
  pending = fetchSurvivalLeaderboard(supabase, key);
  try {
    const scores = await pending;
    cache = { scores, at: Date.now() };
    return scores;
  } finally {
    pending = null;
  }
}

export async function handleSurvivalLeaderboardHttp(
  req: IncomingMessage,
  res: ServerResponse,
  read: () => Promise<PublicSurvivalScore[]> = readSurvivalLeaderboard,
): Promise<boolean> {
  if (req.url?.split("?", 1)[0] !== PATH) return false;
  const send = (status: number, body: unknown, extras: Record<string, string> = {}) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extras });
    res.end(JSON.stringify(body));
  };
  if (req.method !== "GET") {
    send(405, { error: "Method not allowed" }, { Allow: "GET" });
    return true;
  }
  try {
    send(200, { scores: await read() });
  } catch {
    send(503, { error: "Survival scores temporarily unavailable" });
  }
  return true;
}
