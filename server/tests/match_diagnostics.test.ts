import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { LocalMatch } from "../src/match";
import { localDiagnosticSink, MatchDiagnostics, type DiagnosticSink } from "../src/match_diagnostics";
import { PLAN_ATTACK_CENTER, PLAN_DEFEND } from "../src/ai_plan";
import { TEAM_GERMANY, TEAM_USA } from "../src/types";

function collector() {
  let resolve!: (lines: Record<string, unknown>[]) => void;
  const done = new Promise<Record<string, unknown>[]>(r => { resolve = r; });
  const sink: DiagnosticSink = async (_id, lines) => { resolve(lines.map(s => JSON.parse(s))); };
  return { done, sink };
}

test("diagnostics opt-in requires an isolated local dev configuration", () => {
  const good = { ALLOW_DEV_GUESTS: "1", MATCH_DIAGNOSTICS_DIR: "/tmp/replays" };
  assert.ok(localDiagnosticSink(good));
  for (const env of [{}, {...good, NODE_ENV:"production"}, {...good, FLY_APP_NAME:"app"},
    {...good, SUPABASE_URL:"https://db.test"}, {...good, ALLOW_DEV_GUESTS:"0"},
    {...good, MATCH_DIAGNOSTICS_DIR:"relative"}]) {
    assert.equal(localDiagnosticSink(env), undefined);
  }
});

test("authoritative solo snapshots and real decision inputs are private and finish only once", async () => {
  const { done, sink } = collector();
  const opts = { startDriver: false, survival: true, survivalDifficulty: "normal" as const,
    singlePlayerTeam: TEAM_USA, matchId: "secret-client-identifier" };
  const traced = new LocalMatch("ff_farm_survival", {...opts, diagnosticSink: sink});
  const plain = new LocalMatch("ff_farm_survival", opts);
  for (const m of [traced, plain]) m.setupAi({ aiTeams: [TEAM_GERMANY], plans: {[TEAM_GERMANY]: PLAN_ATTACK_CENTER} });
  for (let i = 0; i < 100; i++) { traced.advanceRealtime(50); plain.advanceRealtime(50); }
  assert.deepEqual(traced.gameState.getSnapshot(), plain.gameState.getSnapshot());
  assert.equal(traced.gameState.rng.callCount, plain.gameState.rng.callCount);
  traced.dispose();
  traced.dispose();
  plain.dispose();
  const lines = await done;
  assert.equal(lines[0].mode, "survival");
  assert.equal(lines[0].difficulty, "normal");
  assert.equal(lines.at(-1)?.result, "abandoned");
  assert.equal(lines.filter(e => e.type === "footer").length, 1);
  const ai = lines.filter(e => e.type === "ai");
  assert.ok(ai.length > 0);
  assert.ok(ai.some(e => Array.isArray(e.orders) && e.orders.length > 0));

  const samples = lines.filter(e => e.type === "snapshot");
  assert.ok(samples.length >= 10);
  assert.ok(samples.every((e, i) => i === 0 || i === samples.length - 1 ||
    Number(e.t) - Number(samples[i-1].t) === 500));
  assert.ok(!JSON.stringify(lines).includes("secret-client-identifier"));
});

test("caps trace bytes and preserves a final truncation marker", async () => {
  const { done, sink } = collector();
  const match = new LocalMatch("ff_farm", {startDriver:false});
  const recorder = MatchDiagnostics.start(match.dbMatchId, match.gameState, "multiplayer", sink, null)!;
  const large = { commander: 1, team: 1, plan: "x".repeat(1024 * 1024), previousState: "test", state: "test", objective: null,
    target: "", visible: [], reaction: null, survivalAssault: null, squad: [], searches: [], orders: [] };
  for (let i = 0; i < 10; i++) recorder.decision(i, large);
  assert.equal(recorder.enabled, false);
  recorder.finish(match.gameState, "completed", 0);
  const events = await done;
  assert.equal(events.at(-1)?.truncated, true);
  assert.equal(events.at(-1)?.result, "completed");
  assert.ok(Buffer.byteLength(events.map(x => JSON.stringify(x)).join("\n") + "\n") <= 8*1024*1024);
  match.dispose();
});

test("defensive objective planning records actual cover search output", async () => {
  const { done, sink } = collector();
  const match = new LocalMatch("ff_farm", {startDriver:false, diagnosticSink:sink,
    singlePlayerTeam: TEAM_USA});
  match.setupAi({aiTeams:[TEAM_GERMANY],plans:{[TEAM_GERMANY]:PLAN_DEFEND}});
  for (let i=0; i<20; i++) match.advanceRealtime(50);
  match.forceEndMatchForfeit(TEAM_USA);
  match.dispose();
  const lines = await done;
  assert.ok(lines.some(e => e.type==="ai" && Array.isArray(e.searches) && e.searches.length>0));
  assert.equal(lines.at(-1)?.result,"forfeit");
});

test("local file sink compresses privately and refuses overwrite", async () => {
  const dir = await mkdtemp(join(tmpdir(), "chain-diagnostic-test-"));
  try {
    const sink = localDiagnosticSink({ ALLOW_DEV_GUESTS:"1", MATCH_DIAGNOSTICS_DIR:dir })!;
    const id = "00000000-0000-4000-8000-000000000000";
    await sink(id, ['{"type":"header"}','{"type":"footer"}']);
    const f = join(dir,id,"trace.jsonl.gz");
    assert.equal(gunzipSync(await readFile(f)).toString(),'{"type":"header"}\n{"type":"footer"}\n');
    if (process.platform !== "win32") {
      assert.equal((await stat(f)).mode & 0o777, 0o600);
      assert.equal((await stat(join(dir,id))).mode & 0o777, 0o700);
    }
    await assert.rejects(sink(id, ["replacement"]));
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
});
