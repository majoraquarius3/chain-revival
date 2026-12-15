// Read only the public-safe fields used by the community feed and website.
export const LOBBY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CACHE_MS = 5_000;
const GAME_SERVER_URL = process.env.PUBLIC_GAME_SERVER_URL ?? "wss://chain-revival-ax0q1g.fly.dev";
const FIELD_LIST = "id,room_number,host_regiment_id,match_name,map_id,team_size,current_players,max_players,status,created_at,server_url";

export interface PublicGame {
  id: string;
  name: string;
  mapId: string;
  roomNumber: number;
  teamSize: number;
  players: number;
  maxPlayers: number;
  status: "waiting" | "in_progress";
  joinable: boolean;
}

interface PublicLobbyEntry { game: PublicGame; createdAt: number }

export function publicLobby(row: Record<string, unknown>, serverUrl = GAME_SERVER_URL): PublicLobbyEntry | null {
  // Keep this in sync with BASE_ROOM_PATTERN in scripts/ui/lobby_browser.gd.
  const room = row.room_number;
  const players = row.current_players;
  const max = row.max_players;
  const teamSize = row.team_size;
  if (typeof room !== "number" || !Number.isInteger(room) || !(room === 1 || room === 2 || room >= 8)) return null;
  if (row.host_regiment_id != null || row.server_url !== serverUrl) return null;
  if (typeof row.id !== "string" || !LOBBY_UUID.test(row.id)) return null;
  if (row.status !== "waiting" && row.status !== "in_progress") return null;
  if (typeof players !== "number" || !Number.isInteger(players) || players < 1
    || typeof max !== "number" || !Number.isInteger(max) || max < 2 || players > max
    || typeof teamSize !== "number" || !Number.isInteger(teamSize) || teamSize < 1) return null;
  return {
    game: {
      id: row.id,
      name: typeof row.match_name === "string" ? row.match_name.trim().slice(0, 80) || "Open Game" : "Open Game",
      mapId: typeof row.map_id === "string" && /^[a-z0-9_-]{1,80}$/i.test(row.map_id) ? row.map_id : "unknown",
      roomNumber: room, teamSize, players, maxPlayers: max, status: row.status,
      joinable: row.status === "waiting" && players < max,
    },
    createdAt: typeof row.created_at === "string" ? Date.parse(row.created_at) : NaN,
  };
}

let cache: { entries: PublicLobbyEntry[]; at: number } | null = null;
let pending: Promise<PublicLobbyEntry[]> | null = null;

export async function readPublicLobbies(): Promise<PublicLobbyEntry[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.entries;
  if (pending) return pending;
  const supabase = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabase || !key) throw new Error("Public lobbies are not configured");
  pending = (async () => {
    const url = new URL("/rest/v1/lobbies", supabase);
    url.search = new URLSearchParams({
      select: FIELD_LIST, status: "in.(waiting,in_progress)", host_regiment_id: "is.null",
      or: "(room_number.in.(1,2),room_number.gte.8)",
      server_url: `eq.${GAME_SERVER_URL}`, order: "room_number.asc", limit: "32",
    }).toString();
    const res = await fetch(url, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) throw new Error(`Public lobby source returned HTTP ${res.status}`);
    const rows: unknown = await res.json();
    if (!Array.isArray(rows)) throw new Error("Invalid lobby list");
    const entries = rows.flatMap(row => {
      const entry = row && typeof row === "object" ? publicLobby(row) : null;
      return entry ? [entry] : [];
    });
    cache = { entries, at: Date.now() };
    return entries;
  })();
  try {
    return await pending;
  } finally {
    pending = null;
  }
}

/** A client may claim a lobby id in hello; only announce verified memberships. */
export async function hasLobbyMembers(id: string, userIds: readonly string[]): Promise<boolean> {
  if (!LOBBY_UUID.test(id) || userIds.some(id => !LOBBY_UUID.test(id))) return false;
  const users = new Set(userIds);
  if (users.size !== userIds.length) return false;
  const supabase = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabase || !key) return false;
  const url = new URL("/rest/v1/lobby_members", supabase);
  url.search = new URLSearchParams({ select: "user_id", lobby_id: `eq.${id}`, user_id: `in.(${userIds.join(",")})` }).toString();
  const res = await fetch(url, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(4_000),
  });
  if (!res.ok) return false;
  const rows: unknown = await res.json();
  return Array.isArray(rows) && rows.length === users.size && rows.every(row => users.has(row?.user_id));
}
