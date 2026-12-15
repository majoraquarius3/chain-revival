import { LOBBY_UUID, hasLobbyMembers, readPublicLobbies, type PublicGame } from "./public_lobbies";

type EventType = "open" | "start" | "result";
const multiplayerWebhook = discordWebhook(process.env.DISCORD_MULTIPLAYER_WEBHOOK_URL);
const startedPollingAt = Date.now();
const sentKeys = new Map<string, number>();
const MAX_KEYS = 2_048;
let pending = Promise.resolve();
let queued = 0;

export function discordWebhook(value: string | undefined): URL | null {
  try {
    if (!value) return null;
    const url = new URL(value);
    return url.origin === "https://discord.com" && !url.username && !url.password
      && /^\/api(?:\/v\d+)?\/webhooks\/\d+\/[\w-]+$/.test(url.pathname)
      && !url.search && !url.hash ? url : null;
  } catch {
    return null;
  }
}

export function discordText(value: string): string {
  // Only interpolate text, never markup, mentions, URLs, or Discord commands.
  return value.replace(/[\r\n\t]/g, " ").replace(/[\\`*_~|<>&@:#\[\]()]/g, "").trim().slice(0, 80);
}

export function queueDiscord(webhook: URL | null, key: string, content: string): void {
  if (!webhook || sentKeys.has(key) || queued >= 64) return;
  sentKeys.set(key, Date.now());
  if (sentKeys.size > MAX_KEYS) sentKeys.delete(sentKeys.keys().next().value!);
  queued++;
  pending = pending.then(async () => {
    try {
      const res = await fetch(webhook, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
        redirect: "error", signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) console.warn("[Discord feed] Delivery rejected (HTTP %d)", res.status);
      await res.body?.cancel();
    } catch {
      // Do not log errors that may contain the webhook's bearer token.
      console.warn("[Discord feed] Delivery unavailable");
    } finally {
      queued--;
    }
  });
}

export function multiplayerJoinLink(
  event: EventType,
  game: Pick<PublicGame, "id" | "joinable">,
  configuredOrigin = process.env.PUBLIC_WEBSITE_ORIGIN ?? "https://chain-revival.com",
): string {
  let origin = "https://chain-revival.com";
  try {
    const url = new URL(configuredOrigin);
    if (url.protocol === "https:" && !url.username && !url.password) origin = url.origin;
  } catch {
    // Invalid overrides fall back to the official site.
  }
  const path = event === "open" && game.joinable && LOBBY_UUID.test(game.id)
    ? `/join/${game.id}`
    : "/live-games";
  return `${origin}${path}`;
}

export function announceMultiplayer(event: EventType, game: PublicGame, result?: string): void {
  const name = discordText(game.name) || "Open Game";
  const map = discordText(game.mapId);
  const matchup = `${game.teamSize}v${game.teamSize}`;
  const content = event === "open" ? `🟢 Lobby open: **${name}** · ${matchup} · ${map} · room ${game.roomNumber}`
    : event === "start" ? `🎮 Match started: **${name}** · ${matchup} · ${map}`
      : `🏁 Match result: **${name}** · ${result ?? "Unknown result"}`;
  const join = multiplayerJoinLink(event, game);
  queueDiscord(multiplayerWebhook, `multiplayer:${game.id}:${event}`, `${content}\n[Join Lobby](${join})`);
}

export async function matchLobby(records: readonly { lobbyId?: string | null; userId?: string | null }[]): Promise<PublicGame | null> {
  const id = records[0]?.lobbyId;
  if (!multiplayerWebhook || !id || records.length < 2 || records.some(rec => rec.lobbyId !== id || !rec.userId)) return null;
  try {
    const [entries, allMembers] = await Promise.all([
      readPublicLobbies(),
      hasLobbyMembers(id, records.map(rec => rec.userId!)),
    ]);
    return allMembers ? entries.find(entry => entry.game.id === id)?.game ?? null : null;
  } catch {
    return null;
  }
}

export function startLobbyAnnouncements(): void {
  if (!multiplayerWebhook) return;
  let polling = false;
  const poll = async () => {
    if (polling) return;
    polling = true;
    try {
      for (const { game, createdAt } of await readPublicLobbies()) {
        if (game.joinable && createdAt >= startedPollingAt) announceMultiplayer("open", game);
      }
    } catch {
      // Supabase outages must not affect simulation or produce log spam.
    } finally {
      polling = false;
    }
  };
  setInterval(() => void poll(), 5_000).unref();
}
