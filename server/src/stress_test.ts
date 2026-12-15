/**
 * Concurrent gameplay load for a dedicated test server.
 * See ../GAMEPLAY_TESTS.md. No production endpoints are supported.
 */
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { MapData } from "./map_data";
import {
  GameplayTestClient, openHumanTestMatch, openSoloTestMatch, testServerUrl,
  type TestMessage,
} from "./gameplay_test_client";
import type { SoldierSnapshot, Vec2i } from "./types";

const LATE_SAMPLE_MS = 50; // One nominal sim tick; heartbeat only emits every 10 ticks.
type OpenMatch = { clients: GameplayTestClient[]; snapshot: TestMessage };

function intEnv(key: string, fallback: number, min: number, max: number): number {
  const raw = process.env[key];
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${key} must be an integer in [${min}, ${max}]`);
  }
  return value;
}

function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.ceil(sorted.length * p) - 1]! * 10) / 10;
}

function targetCells(map: MapData, own: SoldierSnapshot): Vec2i[] {
  const from = own.gridPosition;
  const candidates = [[-4, 0], [4, 0], [0, -4], [0, 4], [3, 3], [-3, -3]];
  return candidates.map(([dx, dy]) => ({ x: from.x + dx!, y: from.y + dy! }))
    .filter((cell) => map.isInBounds(cell) && map.isWalkable(cell));
}

async function exercise(match: OpenMatch, label: string, durationMs: number, interval: number) {
  const { clients, snapshot } = match;
  const primary = clients[0]!;
  const map = MapData.loadFromRepo(snapshot.mapId!);
  const finish = performance.now() + durationMs;
  let accepted = 0;
  let rejected = 0;
  let errors = 0;
  let ended: string | null = null;
  let receivedSamples = 0;
  let firstTiming: TestMessage["testTiming"];
  let lastTiming: TestMessage["testTiming"];
  let previous: { wall: number; sim: number } | undefined;
  const lateness: number[] = [];
  const commandRtt: number[] = [];

  const observe = (message: TestMessage, at: number) => {
    if (message.matchId !== primary.id) return;
    if (message.type === "match_ended") ended = "match ended";
    if (message.type !== "scenario_time" || message.simMsec === undefined) return;
    if (message.testTiming !== undefined) {
      firstTiming ??= message.testTiming;
      lastTiming = message.testTiming;
    }
    const sim = message.simMsec;
    if (previous !== undefined && sim > previous.sim) {
      // Lateness observed over the wire includes both server scheduling and
      // transport/client scheduling. It is not a raw server tick sample.
      lateness.push(Math.max(0, (at - previous.wall) - (sim - previous.sim)));
    }
    previous = { wall: at, sim };
    receivedSamples++;
  };

  primary.listeners.add(observe);
  try {
    await Promise.all(clients.map(async (client, slot) => {
      const own = snapshot.soldiers!.filter((s) => s.teamId === client.teamId && !s.isDead);
      const soldier = own[slot % own.length];
      if (soldier === undefined) throw new Error(`No soldier for side ${client.teamId}`);
      const targets = targetCells(map, soldier);
      let sequence = 0;
      // Offset sends so every client does not repeatedly fire in lockstep.
      await sleep(slot * 17);
      while (performance.now() < finish && ended === null) {
        const started = performance.now();
        const step = sequence++;
        try {
          const result = step % 3 === 0 && targets.length > 0
            ? await client.command("move", soldier.soldierId, {
              targetCell: targets[Math.floor(step / 3) % targets.length],
              movementMode: 1,
              scope: 0,
            })
            : await client.command("fire_control", soldier.soldierId, {
              fireControlState: step % 2,
            });
          commandRtt.push(performance.now() - started);
          if (result.success === true) accepted++;
          else rejected++;
        } catch {
          errors++;
          break;
        }
        await sleep(Math.min(Math.max(0, finish - performance.now()), interval));
      }
    }));
  } finally {
    primary.listeners.delete(observe);
  }

  return {
    match: label,
    matchId: primary.id,
    clients: clients.length,
    accepted,
    rejected,
    errors,
    scenarioHeartbeats: receivedSamples,
    lateHeartbeats: lateness.filter((msec) => msec > LATE_SAMPLE_MS).length,
    serverLatePumps: firstTiming && lastTiming ? lastTiming.latePumps - firstTiming.latePumps : null,
    serverCatchupTicks: firstTiming && lastTiming ? lastTiming.catchupTicks - firstTiming.catchupTicks : null,
    serverDiscardedMsec: firstTiming && lastTiming ? lastTiming.discardedMsec - firstTiming.discardedMsec : null,
    heartbeatExcessP95Ms: percentile(lateness, 0.95),
    commandRttP95Ms: percentile(commandRtt, 0.95),
    ended,
  };
}

async function main() {
  const url = testServerUrl();
  const teamSize = intEnv("HUMAN_TEAM_SIZE", 1, 0, 5);
  if (teamSize !== 0 && teamSize !== 1 && teamSize !== 5) {
    throw new Error("HUMAN_TEAM_SIZE must be 0, 1, or 5");
  }
  const survivalCount = intEnv("SURVIVAL_MATCHES", 0, 0, 8);
  const botCount = intEnv("BOT_MATCHES", 0, 0, 8);
  if (survivalCount + botCount > 8) throw new Error("At most eight isolated solo sessions per run");
  const durationMs = intEnv("DURATION_SEC", 15, 2, 180) * 1_000;
  const interval = intEnv("COMMAND_INTERVAL_MS", 350, 200, 2_000);
  const mapId = process.env.MAP_ID ?? (teamSize === 5 ? "grand_battle" : "ff_farm");
  const requestedHuman = intEnv("HUMAN_MATCHES", teamSize === 0 ? 0 : 1, 0, 4);
  if (requestedHuman > 1) {
    throw new Error("The server currently has one human match per process. Refusing to count multiple lobbies as multiple live matches.");
  }
  if ((requestedHuman === 0) !== (teamSize === 0)) throw new Error("Set both HUMAN_MATCHES and HUMAN_TEAM_SIZE to 0 to skip human players");

  const starts: Array<{ label: string; promise: Promise<OpenMatch> }> = [];
  if (teamSize !== 0) {
    const map = MapData.loadFromRepo(mapId);
    if (!map.metadata.supportedTeamSizes.includes(teamSize)) throw new Error(`${mapId} does not support ${teamSize}v${teamSize}`);
    starts.push({ label: `human ${teamSize}v${teamSize}`, promise: openHumanTestMatch(url, teamSize, mapId) });
  }
  for (let i = 0; i < survivalCount; i++) starts.push({ label: `Survival ${i + 1}`, promise: openSoloTestMatch(url, "survival") });
  for (let i = 0; i < botCount; i++) starts.push({ label: `Bot 1v1 ${i + 1}`, promise: openSoloTestMatch(url, "bot_1v1") });
  if (!starts.length) throw new Error("No matches selected");

  const results = await Promise.allSettled(starts.map((s) => s.promise));
  const opened: Array<{ label: string; match: OpenMatch }> = [];
  try {
    results.forEach((item, i) => {
      if (item.status === "fulfilled") opened.push({ label: starts[i]!.label, match: item.value });
      else console.error(starts[i]!.label, item.reason);
    });
    if (opened.length !== starts.length) throw new Error("Not all requested matches started; no capacity result");
    if (new Set(opened.map(({ match }) => match.clients[0]!.id)).size !== opened.length) {
      throw new Error("Server returned a repeated match ID; no concurrency result");
    }
    const clientCount = opened.reduce((count, { match }) => count + match.clients.length, 0);
    console.log(`Loaded ${opened.length} distinct matches, ${clientCount} player clients. Waiting for deployment to end.`);
    await Promise.all(opened.map(({ match }) => {
      const client = match.clients[0]!;
      return client.waitFor("deployment_ended", (m) => m.type === "deployment_ended" && m.matchId === client.id, 35_000);
    }));
    const summary = await Promise.all(opened.map(({ match, label }) => exercise(match, label, durationMs, interval)));
    console.table(summary);
    console.log("Late heartbeat means wall time exceeded the simulation interval by >50ms; includes network/client delay.");
    if (summary.some((result) => result.serverLatePumps === null)) {
      console.log("Server tick timing not enabled; start the dev server with GAMEPLAY_TEST_METRICS=1 for per-match timing.");
    }
    if (summary.some((result) => result.accepted === 0 || result.errors !== 0 || result.ended || result.scenarioHeartbeats < 2)) {
      throw new Error("A match ended early or lacked completed gameplay measurements");
    }
  } finally {
    opened.forEach(({ match }) => match.clients.forEach((client) => client.close()));
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
