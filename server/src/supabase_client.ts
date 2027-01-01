/**
 * Supabase service-role client for server-side writes.
 * Uses raw fetch against the Supabase REST API (no SDK dependency).
 *
 * Requires env vars:
 *   SUPABASE_URL            - e.g. https://xyz.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY - the service_role secret from Supabase dashboard
 */

import type { SurvivalCompleted } from "./online_mode_events";
import { isSurvivalRunDetails, missingSurvivalColumns } from "./survival_run_details";

const SUPABASE_URL = process.env.SUPABASE_URL ?? "";
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

function isConfigured(): boolean {
  return SUPABASE_URL !== "" && SERVICE_ROLE_KEY !== "";
}

function headers(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    apikey: SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
  };
}

export interface PlayerFlags {
  is_banned: boolean;
  ban_reason: string | null;
  is_admin: boolean;
  is_moderator: boolean;
}

/**
 * Fetch a player's ban status and role flags from Supabase.
 * Returns null if the player doesn't exist or Supabase is unreachable.
 */
export async function getPlayerFlags(userId: string): Promise<PlayerFlags | null> {
  if (!isConfigured()) return null;

  try {
    const url = `${SUPABASE_URL}/rest/v1/player_profiles?id=eq.${userId}&select=is_banned,ban_reason,is_admin,is_moderator`;
    const res = await fetch(url, {
      method: "GET",
      headers: headers(),
    });

    if (!res.ok) {
      console.error("[Supabase] getPlayerFlags failed (%d)", res.status);
      return null;
    }

    const rows = await res.json() as PlayerFlags[];
    if (rows.length === 0) return null;
    return rows[0];
  } catch (err) {
    console.error("[Supabase] getPlayerFlags error:", err);
    return null;
  }
}

/**
 * Check if a user is banned. Returns the ban reason if banned, null if not.
 */
export async function checkBan(userId: string): Promise<string | null> {
  const flags = await getPlayerFlags(userId);
  if (!flags) return null;
  if (flags.is_banned) return flags.ban_reason ?? "No reason provided";
  return null;
}

/**
 * Set the active_match_id for a player (called when they join a match).
 */
export async function setActiveMatch(playerId: string, matchId: string): Promise<void> {
  if (!isConfigured()) return;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/set_active_match`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ p_player_id: playerId, p_match_id: matchId }),
    });
    if (!res.ok) {
      console.error("[Supabase] set_active_match failed (%d)", res.status);
    }
  } catch (err) {
    console.error("[Supabase] set_active_match error:", err);
  }
}

/**
 * Clear the active_match_id for a player (called when they disconnect).
 */
export async function clearActiveMatch(playerId: string): Promise<void> {
  if (!isConfigured()) return;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/clear_active_match`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ p_player_id: playerId }),
    });
    if (!res.ok) {
      console.error("[Supabase] clear_active_match failed (%d)", res.status);
    }
  } catch (err) {
    console.error("[Supabase] clear_active_match error:", err);
  }
}

export interface MatchResultParams {
  matchId: string;
  player1Id: string;
  player1Team: string;
  player1Won: boolean;
  player1Draw: boolean;
  player1Kill: number;
  player1Terrain: number;
  player1Total: number;
  player1Kills: number;
  player1Pp: number;
  player2Id: string;
  player2Team: string;
  player2Won: boolean;
  player2Draw: boolean;
  player2Kill: number;
  player2Terrain: number;
  player2Total: number;
  player2Kills: number;
  player2Pp: number;
  endCause: string;
  mapId?: string;
  teamSize?: number;
  durationSeconds?: number;
}

/**
 * Call the record_match_result RPC function in Supabase.
 * This atomically inserts match_history rows and increments
 * games_played/games_won on player_profiles.
 */
/**
 * Call the distribute_co_pp RPC for a single player.
 * Looks up the player's regiment, gives 20% of their PP to the CO,
 * and logs it. Safe to call for players not in a regiment (no-ops).
 */
export async function distributeCoPP(matchId: string, playerId: string, ppEarned: number): Promise<void> {
  if (!isConfigured()) return;
  if (ppEarned <= 0) return;

  const body = {
    p_match_id: matchId,
    p_player_id: playerId,
    p_pp_earned: ppEarned,
  };

  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/distribute_co_pp`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      console.error("[Supabase] distribute_co_pp failed (%d): %s", res.status, text);
    } else {
      console.log("[Supabase] CO PP distributed for player %s (earned %d)", playerId, ppEarned);
    }
  } catch (err) {
    console.error("[Supabase] distribute_co_pp error:", err);
  }
}

export interface PlayerResultParams {
  matchId: string;
  playerId: string;
  team: string;
  won: boolean;
  draw: boolean;
  kills: number;
  killPoints: number;
  terrainPoints: number;
  totalPoints: number;
  endCause: string;
  opponentId: string | null;
  pp: number;
  mapId?: string;
  teamSize?: number;
  durationSeconds?: number;
}

export async function recordPlayerResult(params: PlayerResultParams): Promise<void> {
  if (!isConfigured()) {
    console.warn("[Supabase] Not configured. Player result not recorded.");
    return;
  }

  const body: Record<string, unknown> = {
    p_match_id: params.matchId,
    p_player_id: params.playerId,
    p_team: params.team,
    p_won: params.won,
    p_draw: params.draw,
    p_kills: params.kills,
    p_kill_points: params.killPoints,
    p_terrain_points: params.terrainPoints,
    p_total_points: params.totalPoints,
    p_end_cause: params.endCause,
    p_opponent_id: params.opponentId,
    p_pp: params.pp,
    p_map_id: params.mapId ?? null,
    p_team_size: params.teamSize ?? null,
    p_duration_seconds: params.durationSeconds ?? null,
  };

  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/record_player_result`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      console.error("[Supabase] record_player_result failed (%d): %s", res.status, text);
    } else {
      console.log("[Supabase] Player result recorded for %s in match %s", params.playerId, params.matchId);
    }
  } catch (err) {
    console.error("[Supabase] record_player_result error:", err);
  }
}

export async function recordMatchResult(params: MatchResultParams): Promise<void> {
  if (!isConfigured()) {
    console.warn("[Supabase] Not configured (missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY). Match result not recorded.");
    return;
  }

  const body: Record<string, unknown> = {
    p_match_id: params.matchId,
    p_player1_id: params.player1Id,
    p_player1_team: params.player1Team,
    p_player1_won: params.player1Won,
    p_player1_draw: params.player1Draw,
    p_player1_kill: params.player1Kill,
    p_player1_terrain: params.player1Terrain,
    p_player1_total: params.player1Total,
    p_player1_kills: params.player1Kills,
    p_player1_pp: params.player1Pp,
    p_player2_id: params.player2Id,
    p_player2_team: params.player2Team,
    p_player2_won: params.player2Won,
    p_player2_draw: params.player2Draw,
    p_player2_kill: params.player2Kill,
    p_player2_terrain: params.player2Terrain,
    p_player2_total: params.player2Total,
    p_player2_kills: params.player2Kills,
    p_player2_pp: params.player2Pp,
    p_end_cause: params.endCause,
    p_map_id: params.mapId ?? null,
    p_team_size: params.teamSize ?? null,
    p_duration_seconds: params.durationSeconds ?? null,
  };

  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/record_match_result`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      console.error("[Supabase] record_match_result failed (%d): %s", res.status, text);
    } else {
      console.log("[Supabase] Match result recorded for match %s", params.matchId);
    }
  } catch (err) {
    console.error("[Supabase] record_match_result error:", err);
  }
}

export interface SaveReplayParams {
  matchId: string;
  mapId: string;
  mapWidth: number;
  mapHeight: number;
  teamSize: number;
  initialState: unknown;
  events: unknown;
  durationMs: number;
  eventCount: number;
}

export async function saveReplay(params: SaveReplayParams): Promise<void> {
  if (!isConfigured()) {
    console.warn("[Supabase] Not configured. Replay not saved.");
    return;
  }

  const body = {
    match_id: params.matchId,
    map_id: params.mapId,
    map_width: params.mapWidth,
    map_height: params.mapHeight,
    team_size: params.teamSize,
    initial_state: params.initialState,
    events: params.events,
    duration_ms: params.durationMs,
    event_count: params.eventCount,
  };

  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/match_replays`, {
      method: "POST",
      headers: { ...headers(), Prefer: "return=minimal" },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      console.error("[Supabase] saveReplay failed (%d): %s", res.status, text);
    } else {
      console.log("[Supabase] Replay saved for match %s (%d events, %dms)",
        params.matchId, params.eventCount, params.durationMs);
    }
  } catch (err) {
    console.error("[Supabase] saveReplay error:", err);
  }
}

const LOBBY_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function patchLobbyMember(lobbyId: string, userId: string, body: Record<string, unknown>): Promise<void> {
  if (!isConfigured() || !LOBBY_ID_PATTERN.test(lobbyId) || !LOBBY_ID_PATTERN.test(userId)) return;
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/lobby_members?lobby_id=eq.${lobbyId}&user_id=eq.${userId}`,
      { method: "PATCH", headers: headers(), body: JSON.stringify(body) },
    );
    if (!res.ok && res.status !== 404) {
      console.error("[Supabase] lobby member update failed (%d)", res.status);
    }
  } catch (err) {
    console.error("[Supabase] lobby member update error:", err);
  }
}

/** The game server is the authority for which side a room member is on. */
export async function setLobbyMemberSide(lobbyId: string, userId: string, side: "USA" | "GERMANY"): Promise<void> {
  await patchLobbyMember(lobbyId, userId, { side, connected: true });
}

export async function setLobbyMemberConnected(lobbyId: string, userId: string, connected: boolean): Promise<void> {
  await patchLobbyMember(lobbyId, userId, { connected });
}

/** Global cleanup belongs only to the configured Fly app, never a local server sharing its database. */
export async function finishAllLobbies(): Promise<void> {
  const cleanupApp = process.env.LOBBY_CLEANUP_FLY_APP;
  if (!cleanupApp || process.env.FLY_APP_NAME !== cleanupApp || !isConfigured()) return;
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/lobbies?status=eq.in_progress`,
      {
        method: "PATCH",
        headers: { ...headers(), Prefer: "return=minimal" },
        body: JSON.stringify({ status: "finished" }),
      },
    );
    if (!res.ok) {
      console.error("[Supabase] finishAllLobbies failed (%d)", res.status);
    } else {
      console.log("[Supabase] Marked in_progress lobbies as finished.");
    }
  } catch (err) {
    console.error("[Supabase] finishAllLobbies error:", err);
  }
}

/** Look up the player's existing public display name, never user-supplied event text. */
export async function getPublicDisplayName(userId: string): Promise<string | null> {
  if (!isConfigured() || !LOBBY_ID_PATTERN.test(userId)) return null;
  try {
    const url = new URL("/rest/v1/player_profiles", SUPABASE_URL);
    url.search = new URLSearchParams({ id: `eq.${userId}`, select: "display_name", limit: "1" }).toString();
    const res = await fetch(url, { headers: headers(), signal: AbortSignal.timeout(4_000) });
    if (!res.ok) return null;
    const rows: unknown = await res.json();
    const name = Array.isArray(rows) ? rows[0]?.display_name : null;
    return typeof name === "string" && name.trim() !== "" ? name : null;
  } catch {
    return null;
  }
}

const SURVIVAL_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PG_INT_MAX = 2_147_483_647;

/** Save a server-verified completed run; a repeated run ID is a no-op. */
export async function recordSurvivalRun(run: SurvivalCompleted): Promise<void> {
  if (!isConfigured() || !run.userId || !SURVIVAL_UUID.test(run.userId)
    || !SURVIVAL_UUID.test(run.runId) || !Number.isInteger(run.score)
    || run.score < 0 || run.score > PG_INT_MAX || !Number.isInteger(run.wave)
    || run.wave < 1 || run.wave > PG_INT_MAX) return;

  const url = `${SUPABASE_URL}/rest/v1/survival_runs?on_conflict=run_id`;
  const base = { run_id: run.runId, player_id: run.userId, score: run.score, wave: run.wave };
  const details = isSurvivalRunDetails(run.details) ? run.details : null;
  let hasDetails = details !== null;
  let body = JSON.stringify(details ? {
    ...base, enemy_kills: details.enemyKills, soldiers_lost: details.soldiersLost,
    soldiers_remaining: details.soldiersRemaining, outcome: details.outcome,
    difficulty: details.difficulty, duration_ms: details.durationMs,
  } : base);
  let failure = "request error";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, attempt * 250));
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { ...headers(), Prefer: "resolution=ignore-duplicates,return=minimal" },
        body,
        signal: AbortSignal.timeout(4500),
      });
      if (res.ok) return;
      failure = `HTTP ${res.status}`;
      if (hasDetails && res.status === 400 && missingSurvivalColumns(await res.json().catch(() => null))) {
        console.warn("[Supabase] Survival detail migration not installed; preserving score only");
        hasDetails = false;
        body = JSON.stringify(base);
        attempt--;
        continue;
      }
      if (res.status !== 429 && res.status < 500) break;
    } catch {
      failure = "network error or timeout";
    }
  }
  console.error("[Supabase] Could not save Survival run %s: %s", run.runId, failure);
}
