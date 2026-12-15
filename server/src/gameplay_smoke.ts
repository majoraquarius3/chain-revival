import { strict as assert } from "node:assert";
import { MapData } from "./map_data";
import { findPath } from "./pathfinder";
import { FIRE_AT_WILL, POSITION_DOWN, type Vec2i } from "./types";
import { openHumanTestMatch, openSoloTestMatch, testServerUrl, type TestMode } from "./gameplay_test_client";

async function check(mode: TestMode, server: URL): Promise<void> {
  const match = mode === "human_1v1" ? await openHumanTestMatch(server) : await openSoloTestMatch(server, mode);
  const client = match.clients[0]!;
  try {
    const map = MapData.loadFromRepo(match.snapshot.mapId!);
    const soldier = match.snapshot.soldiers!.find((s) => s.teamId === client.teamId && !s.isDead);
    assert(soldier, "No active soldier in snapshot");
    // Keep the order inside the deployment area so the smoke check doesn't
    // need to wait the full countdown, or fight unpredictable bots.
    const { x, y } = soldier.gridPosition;
    const targets: Vec2i[] = [];
    for (let dx = -8; dx <= 8; dx++) {
      for (let dy = -8; dy <= 8; dy++) {
        const cell = { x: x + dx, y: y + dy };
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 3 || !map.isDeploymentCell(client.teamId, cell)) continue;
        if (findPath(map, soldier.gridPosition, cell).length >= 4) targets.push(cell);
      }
    }
    let move;
    for (const targetCell of targets.slice(0, 8)) {
      move = await client.command("move", soldier.soldierId, { targetCell, scope: 0, movementMode: 1 });
      if (move.success && move.moveOrders?.some((o) => o.path.length >= 3)) break;
    }
    assert(move?.success && move.moveOrders?.length, `${mode}: movement was not accepted`);
    await client.waitFor("authoritative move step", (m) => m.type === "movement_tick" &&
      m.matchId === client.id && m.movementSteps?.some((s) =>
        s.teamId === client.teamId && s.soldierId === soldier.soldierId) === true);
    const stop = await client.command("position", soldier.soldierId, { positionState: POSITION_DOWN });
    assert(stop.success && stop.movementHalts?.some((s) => s.soldierId === soldier.soldierId), `${mode}: DOWN did not halt movement`);
    const fire = await client.command("fire_control", soldier.soldierId, { fireControlState: FIRE_AT_WILL });
    assert(fire.success, `${mode}: Fire at Will rejected: ${fire.statusMessage}`);
    console.log(`${mode}: started, moved on an authoritative tick, halted, and changed fire control`);
  } finally {
    match.clients.forEach((c) => c.close());
  }
}

async function main() {
  const server = testServerUrl();
  const which = process.argv[2] ?? "all";
  const all = ["human_1v1", "survival", "bot_1v1"] as const;
  const selected = which === "all" ? all : all.filter((mode) => mode === which);
  if (selected.length === 0) throw new Error("Expected all, human_1v1, survival, or bot_1v1");
  const results = await Promise.allSettled(selected.map((mode) => check(mode, server)));
  results.forEach((r, i) => {
    if (r.status === "rejected") {
      console.error(selected[i], r.reason);
      process.exitCode = 1;
    }
  });
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
