import assert from "node:assert/strict";
import { test } from "node:test";

test("completed authenticated Survival runs use idempotent service-role inserts", async t => {
  const previousUrl = process.env.SUPABASE_URL;
  const previousKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = "https://example.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "local-test-only";
  t.after(() => {
    if (previousUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previousKey;
  });

  let legacyDb = false;
  const calls: { url: string; init: RequestInit }[] = [];
  const rows = new Map<string, Record<string, unknown>>();
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const row = JSON.parse(String(init.body));
    if (legacyDb && "enemy_kills" in row) return Response.json({ code: "PGRST204", message: "Could not find the enemy_kills column" }, {status: 400});
    if (!rows.has(row.run_id)) rows.set(row.run_id, row);
    return new Response(null, { status: 201 });
  });

  const { startSurvivalScorePersistence } = await import("../src/survival_scores");
  const { onlineModeEvents } = await import("../src/online_mode_events");
  startSurvivalScorePersistence();
  startSurvivalScorePersistence();
  const run = {
    runId: "4c6b35dc-93eb-4a2f-8dcc-28156eff9cfd",
    userId: "d236430d-f8b1-477a-b836-c98b34a2051a",
    score: 123, wave: 4,
    details: { enemyKills: 12, soldiersLost: 4, soldiersRemaining: 0, outcome: "wiped_out" as const, difficulty: "hard" as const, durationMs: 120000 },
  };

  onlineModeEvents.emit("survival-completed", { ...run, userId: null });
  onlineModeEvents.emit("survival-completed", { ...run, score: -1 });
  onlineModeEvents.emit("survival-completed", { ...run, wave: 0 });
  onlineModeEvents.emit("survival-completed", { ...run, runId: "not-a-db-uuid" });
  assert.equal(calls.length, 0);

  onlineModeEvents.emit("survival-completed", run);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://example.invalid/rest/v1/survival_runs?on_conflict=run_id");
  assert.equal(calls[0].init.method, "POST");
  const headers = new Headers(calls[0].init.headers);
  assert.equal(headers.get("Authorization"), "Bearer local-test-only");
  assert.equal(headers.get("Prefer"), "resolution=ignore-duplicates,return=minimal");
  const saved = { run_id: run.runId, player_id: run.userId, score: 123, wave: 4, enemy_kills: 12, soldiers_lost: 4, soldiers_remaining: 0, outcome: "wiped_out", difficulty: "hard", duration_ms: 120000 };
  assert.deepEqual(rows.get(run.runId), saved);

  onlineModeEvents.emit("survival-completed", { ...run, score: 300 });
  assert.equal(calls.length, 2);
  assert.equal(rows.size, 1);
  assert.deepEqual(rows.get(run.runId), saved);
  legacyDb = true;
  const { recordSurvivalRun } = await import("../src/supabase_client");
  const legacyRunId = "4c6b35dc-93eb-4a2f-8dcc-28156eff9cfe";
  await recordSurvivalRun({...run, runId: legacyRunId});
  assert.equal(calls.length, 4);
  assert.deepEqual(rows.get(legacyRunId), { run_id: legacyRunId, player_id: run.userId, score: run.score, wave: run.wave });
});
