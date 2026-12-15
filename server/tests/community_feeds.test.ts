import assert from "node:assert/strict";
import { test } from "node:test";
import { publicLobby } from "../src/public_lobbies";
import { discordText, discordWebhook } from "../src/discord_feeds";

const server = "wss://test.example.com";
const lobby = {
  id: "c8f50636-e9df-4b3f-9a14-cbe19f604d4e", room_number: 8,
  host_regiment_id: null, server_url: server, host_id: "private",
  match_name: "Open game", map_id: "ff_farm", team_size: 1,
  status: "waiting", current_players: 1, max_players: 2,
};

test("list exposes only safe fields for an open public room on this server", () => {
  assert.deepEqual(publicLobby(lobby, server)?.game, {
    id: lobby.id, name: lobby.match_name, mapId: lobby.map_id, teamSize: 1, roomNumber: 8,
    status: "waiting", players: 1, maxPlayers: 2, joinable: true,
  });
  for (const row of [
    { ...lobby, room_number: 3 }, { ...lobby, room_number: 5 },
    { ...lobby, room_number: null }, { ...lobby, host_regiment_id: "regiment" },
    { ...lobby, server_url: "wss://unrelated.example.com" }, { ...lobby, status: "finished" },
  ]) {
    assert.equal(publicLobby(row, server), null);
  }
  assert.equal(publicLobby({...lobby, current_players: 2}, server)?.game.joinable, false);
  assert.equal(publicLobby({...lobby, status: "in_progress"}, server)?.game.joinable, false);
});

test("webhook accepts only a modern HTTPS Discord channel webhook and sanitizes display text", () => {
  assert.equal(discordWebhook("https://discord.com/api/webhooks/1/fake-token")?.host, "discord.com");
  for (const invalid of [undefined, "http://discord.com/api/webhooks/1/fake-token",
    "https://discord.com.evil.example/api/webhooks/1/fake-token",
    "https://discord.com/api/webhooks/1/fake-token?wait=true",
    "https://discord.com/api/channels/1"]) {
    assert.equal(discordWebhook(invalid), null);
  }
  assert.equal(discordText("@everyone\n**test** <@123>"), "everyone test 123");
});

test("Survival announcements format verified scores and suppress guest or invalid runs", async () => {
  const { formatSurvivalScore } = await import("../src/discord_survival");
  const completed = { runId: lobby.id, userId: lobby.id, score: 1234, wave: 3 };
  assert.equal(formatSurvivalScore(completed, "Alpha@everyone"), "🏅 Survival completed: **Alphaeveryone** · Score **1,234** · Wave **3**");
  assert.equal(formatSurvivalScore({ ...completed, userId: null }, "Guest"), null);
  assert.equal(formatSurvivalScore({ ...completed, score: -1 }, "Alpha"), null);
});

test("live games API returns public details, rejects bad IDs, and handles outages", async () => {
  const { handleLiveGamesHttp } = await import("../src/live_games_http");
  const game = publicLobby(lobby, server)!;
  const run = async (url: string, method = "GET", read = async () => [game]) => {
    let status = 0;
    let body: unknown = null;
    const handled = await handleLiveGamesHttp(
      { url, method } as Parameters<typeof handleLiveGamesHttp>[0],
      { writeHead: (code: number) => { status = code; }, end: (data: string) => { body = JSON.parse(data); } } as Parameters<typeof handleLiveGamesHttp>[1],
      read,
    );
    return { handled, status, body };
  };
  assert.deepEqual(await run("/api/live-games"), { handled: true, status: 200, body: { games: [game.game] } });
  assert.deepEqual(await run(`/api/live-games/${lobby.id}`), { handled: true, status: 200, body: { game: game.game } });
  assert.equal((await run("/api/live-games/not-a-uuid")).status, 404);
  assert.equal((await run("/api/live-games", "POST")).status, 405);
  assert.equal((await run("/api/live-games", "GET", async () => { throw new Error("secret"); })).status, 503);
  assert.equal((await run("/health")).handled, false);
});

test("Discord joins open seats directly and sends start/result readers to Live Games", async () => {
  const { multiplayerJoinLink } = await import("../src/discord_feeds");
  const game = publicLobby(lobby, server)!.game;
  const site = "https://demo.example.com";
  assert.equal(multiplayerJoinLink("open", game, site), `${site}/join/${game.id}`);
  assert.equal(multiplayerJoinLink("open", { ...game, joinable: false }, site), `${site}/live-games`);
  assert.equal(multiplayerJoinLink("start", game, site), `${site}/live-games`);
  assert.equal(multiplayerJoinLink("result", game, site), `${site}/live-games`);
  assert.equal(multiplayerJoinLink("result", game, "javascript:alert(1)"), "https://chain-revival.com/live-games");
});
