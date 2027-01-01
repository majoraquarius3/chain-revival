import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchSurvivalLeaderboard, handleSurvivalLeaderboardHttp } from "../src/survival_leaderboard";

const first = "c8f50636-e9df-4b3f-9a14-cbe19f604d4e";
const second = "c8f50636-e9df-4b3f-9a14-cbe19f604d4f";
const third = "c8f50636-e9df-4b3f-9a14-cbe19f604d4a";
const bests = [
  { player_id: first, score: 1000, wave: 4, run_id: "private-first", enemy_kills: 12, soldiers_lost: 1, soldiers_remaining: 3, outcome: "retreated", difficulty: "hard", duration_ms: 120000 },
  { player_id: second, score: 1000, wave: 3, run_id: "private-second" },
  { player_id: third, score: 50, wave: 1, run_id: "private-third" },
];
const profiles = [
  { id: second, display_name: "Bravo", email: "private@example.test" },
  { id: first, display_name: "Alpha", is_admin: true },
];
const output = [
  { playerId: first, displayName: "Alpha", score: 1000, wave: 4, details: {enemyKills: 12, soldiersLost: 1, soldiersRemaining: 3, outcome: "retreated" as const, difficulty: "hard" as const, durationMs: 120000} },
  { playerId: second, displayName: "Bravo", score: 1000, wave: 3, details: null },
];

test("survival leaderboard queries only ranked personal bests and public names", async () => {
  const urls: URL[] = [];
  const request: typeof fetch = async (input, init) => {
    const url = new URL(input.toString());
    urls.push(url);
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-only");
    assert.equal(init?.method ?? "GET", "GET");
    return Response.json(url.pathname.endsWith("survival_high_scores") ? bests : profiles);
  };
  const result = await fetchSurvivalLeaderboard("https://test.example", "test-only", request);
  assert.deepEqual(result, output);
  assert.equal(urls.length, 2);
  assert.equal(urls[0].pathname, "/rest/v1/survival_high_scores");
  assert.equal(urls[0].searchParams.get("select"), "player_id,score,wave,enemy_kills,soldiers_lost,soldiers_remaining,outcome,difficulty,duration_ms");
  assert.equal(urls[0].searchParams.get("order"), "score.desc,wave.desc,completed_at.asc,player_id.asc");
  assert.equal(urls[0].searchParams.get("limit"), "50");
  assert.equal(urls[1].pathname, "/rest/v1/player_profiles");
  assert.equal(urls[1].searchParams.get("id"), `in.(${first},${second},${third})`);
  assert.equal(urls[1].searchParams.get("select"), "id,display_name");
});

test("empty scores skip profile lookup; malformed scores, duplicate players and outages fail safely", async () => {
  let calls = 0;
  const empty: typeof fetch = async () => { calls++; return Response.json([]); };
  assert.deepEqual(await fetchSurvivalLeaderboard("https://test.example", "test-only", empty), []);
  assert.equal(calls, 1);
  for (const data of [null, [{...bests[0], wave: 0}], [bests[0], bests[0]], [{ ...bests[0], player_id: "guest" }]]) {
    await assert.rejects(fetchSurvivalLeaderboard("https://test.example", "test-only", async () => Response.json(data)));
  }
  await assert.rejects(fetchSurvivalLeaderboard("https://test.example", "test-only", async () => new Response("private", {status: 503})));
});

test("HTTP endpoint serves ranked scores, rejects writes and suppresses source errors", async () => {
  const run = async (url: string, method = "GET", read = async () => output) => {
    let status = 0;
    let body: unknown = null;
    const handled = await handleSurvivalLeaderboardHttp(
      { url, method } as Parameters<typeof handleSurvivalLeaderboardHttp>[0],
      { writeHead: (code: number) => { status = code; }, end: (data: string) => { body = JSON.parse(data); } } as Parameters<typeof handleSurvivalLeaderboardHttp>[1],
      read,
    );
    return { handled, status, body };
  };
  assert.deepEqual(await run("/api/survival-scores"), { handled: true, status: 200, body: { scores: output } });
  assert.deepEqual(await run("/api/survival-scores", "GET", async () => []), { handled: true, status: 200, body: { scores: [] } });
  assert.equal((await run("/api/survival-scores", "POST", async () => { throw new Error("should not read"); })).status, 405);
  assert.deepEqual(await run("/api/survival-scores", "GET", async () => { throw new Error("private"); }), {
    handled: true, status: 503, body: { error: "Survival scores temporarily unavailable" },
  });
  assert.equal((await run("/health")).handled, false);
});

test("legacy schema falls back to score and wave without invented run details", async () => {
  const request: typeof fetch = async input => {
    const url = new URL(input.toString());
    if (url.pathname.endsWith("player_profiles")) return Response.json(profiles);
    if (url.searchParams.get("select")?.includes("enemy_kills")) {
      return Response.json({code: "42703", message: "column survival_high_scores.enemy_kills does not exist"}, {status: 400});
    }
    return Response.json(bests.map(({player_id, score, wave}) => ({player_id, score, wave})));
  };
  const result = await fetchSurvivalLeaderboard("https://test.example", "test-only", request);
  assert.deepEqual(result, output.map(row => ({...row, details: null})));
});
