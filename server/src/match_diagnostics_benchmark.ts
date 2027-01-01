/** Local deterministic fixed-tick benchmark. No socket, account, database, or live server. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { performance } from "node:perf_hooks";
import { LocalMatch, type MatchEndedInfo } from "./match";
import type { WebSocket } from "ws";
import { PLAN_ATTACK_CENTER, PLAN_DEFEND } from "./ai_plan";
import { MOVEMENT_RUN, MOVE_SCOPE_SQUAD, TEAM_GERMANY, TEAM_USA } from "./types";

async function run(trace: boolean, contact: boolean) {
  let resolve!: (lines: readonly string[]) => void;
  const traceDone = new Promise<readonly string[]>(r => resolve = r);
  const match = new LocalMatch(contact ? "ff_farm_survival" : "ff_farm", { startDriver: false, scenarioTimeSec: 1800,
    singlePlayerTeam: TEAM_USA, ...(contact ? {survival:true,survivalDifficulty:"normal" as const} : {}),
    ...(trace ? { diagnosticSink: async (_id, lines) => resolve(lines) } : {}) });
  match.setupAi({ aiTeams: [TEAM_GERMANY], plans: {[TEAM_GERMANY]: contact ? PLAN_ATTACK_CENTER : PLAN_DEFEND} });
  if (contact) {
    match.attachClient("local-fixture", {OPEN:1,readyState:1,send() {}} as unknown as WebSocket);
    match.setClientTeam("local-fixture",TEAM_USA);
    match.handleMove("local-fixture",{type:"move_command",requestId:"fixture-approach",matchId:match.matchId,
      teamId:TEAM_USA,soldierId:1,scope:MOVE_SCOPE_SQUAD,movementMode:MOVEMENT_RUN,targetCell:{x:25,y:29}});
  }
  let end: MatchEndedInfo | undefined;
  match.onMatchEnded = info => { end = info; };
  const elapsed: number[] = [];
  const start = performance.now();
  while (match.matchPhase === "running" && match.clock.getTicksMsec() < (contact ? 120000 : 1800000)) {
    const tick = performance.now();
    match.advanceRealtime(50);
    elapsed.push(performance.now() - tick);
  }
  const wall = performance.now() - start;
  if (contact && match.matchPhase === "running") match.requestSurvivalRetreat("local-fixture");
  assert.ok(end?.replayData, "fixture must finish");
  if (!contact) assert.equal(match.clock.getTicksMsec(), 1800000);
  else assert.ok((end.replayData.events.filter(e => e.type === "combat_shots").length) > 0, "contact fixture must have combat");
  const publicJson = JSON.stringify(end.replayData);
  const digest = createHash("sha256").update(publicJson).update(JSON.stringify(match.gameState.getSnapshot())).digest("hex");
  match.dispose();
  const privateLines = trace ? await traceDone : [];
  const privateJson = privateLines.join("\n") + "\n";
  const sorted = elapsed.sort((a,b) => a-b);
  const compressedStart = performance.now();
  const gzipBytes = trace ? gzipSync(privateJson).length : 0;
  const compressionMs = performance.now() - compressedStart;
  return { trace, contact, ticks:elapsed.length, wallMs:wall, p99Ms:sorted[Math.floor(sorted.length*0.99)],
    publicBytes:Buffer.byteLength(publicJson), publicGzipBytes:gzipSync(publicJson).length,
    privateBytes:trace ? Buffer.byteLength(privateJson) : 0, gzipBytes, compressionMs,
    privateEvents:privateLines.length, footer:privateLines.at(-1), digest };
}
async function main() {
  const runs = [];
  const contact = process.argv.includes("--survival");
  for (const trace of contact ? [false,true] : [false,true,true,false]) {
    runs.push(await run(trace, contact));
  }
  assert.equal(new Set(runs.map(r => r.digest)).size, 1, "recording changes no replay or final state");
  console.log(JSON.stringify(runs, null, 2));
}
void main();
