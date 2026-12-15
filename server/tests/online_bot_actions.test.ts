import assert from "node:assert/strict";
import { test } from "node:test";
import { AiCommanderFramework, type AiActionPayload } from "../src/ai_commander_framework";
import { GameState } from "../src/game_state";
import { MapData } from "../src/map_data";
import { MOVE_SCOPE_SINGLE, POSITION_DOWN, TEAM_GERMANY, TEAM_USA, vec } from "../src/types";

test("accepted bot commands publish authoritative poses, halts and throws", () => {
  const state = new GameState(MapData.empty(24, 24));
  const bot = state.getSoldier(TEAM_GERMANY, 1)!;
  const human = state.getSoldier(TEAM_USA, 1)!;
  bot.gridPosition = vec(10, 10);
  bot.facing = vec(1, 0);
  human.gridPosition = vec(10, 12);
  const packets: AiActionPayload[] = [];
  const framework = new AiCommanderFramework(packet => packets.push(packet));
  const command = (type: string, fields: Record<string, unknown>) => framework["submitCommand"](state, TEAM_GERMANY, {
    type, teamId: TEAM_GERMANY, soldierId: bot.soldierId, scope: MOVE_SCOPE_SINGLE, ...fields,
  });

  assert.ok(command("face_command", { targetCell: human.gridPosition }).success);
  const face = packets.at(-1);
  assert.equal(face?.type, "face_result");
  assert.deepEqual(face.faceUpdates[0].facing, vec(0, 1));
  assert.equal(command("face_command", { targetCell: human.gridPosition }).success, false, "already facing");

  assert.ok(command("move_command", { targetCell: vec(10, 11) }).success);
  assert.equal(bot.isMoving, true);
  bot.moveAccumMsec = 70;
  bot.stress = 50;
  const aim = { targetTeamId: TEAM_USA, targetSoldierId: human.soldierId };
  assert.equal(command("face_command", { targetCell: vec(11, 10) }).success, false);
  assert.equal(command("fire_at_command", aim).success, false);
  assert.equal(command("grenade_command", { targetCell: human.gridPosition }).success, false);
  assert.equal(bot.isMoving, true);
  assert.equal(bot.moveAccumMsec, 70, "contact must not restart the step");
  assert.ok(command("halt_command", {}).success, "an intentional tactical stop is still available");
  const halt = packets.at(-1);
  assert.equal(halt?.type, "move_result");
  assert.deepEqual(halt.movementHalts, [{ teamId: TEAM_GERMANY, soldierId: bot.soldierId, snapCell: vec(10, 10) }]);
  assert.ok(command("fire_at_command", aim).success);
  assert.equal(command("fire_at_command", aim).success, false, "leave the existing aim in progress");
  const fire = packets.at(-1);
  assert.equal(fire?.type, "fire_at_result");
  assert.equal(fire.syncFireAtUi, false);
  assert.deepEqual(fire.movementHalts, []);
  assert.equal(fire.targetUpdates[0].engagedTargetSoldierId, human.soldierId);
  assert.equal(bot.isMoving, false);

  assert.ok(command("position_command", { positionState: POSITION_DOWN }).success);
  const stance = packets.at(-1);
  assert.equal(stance?.type, "position_result");
  assert.ok(stance.stanceTransitionOrders.some(order => order.targetPositionState === POSITION_DOWN));

  assert.ok(command("grenade_command", { targetCell: human.gridPosition }).success);
  const thrown = packets.at(-1);
  assert.equal(thrown?.type, "grenade_thrown");
  assert.equal(thrown.throwerTeamId, TEAM_GERMANY);
  assert.equal(thrown.grenadeCount, bot.grenadeCount);
  assert.equal(thrown.grenadeExplodeAtMsec, bot.grenadeExplodeAtMsec);
  assert.equal(command("grenade_command", { targetCell: human.gridPosition }).success, false);
  assert.deepEqual(packets.map(p => p.type), ["face_result", "move_result", "move_result", "fire_at_result", "position_result", "grenade_thrown"]);
  assert.ok(packets.every(p => p.success && p.statusMessage === "" && p.matchId === state.matchId));
  assert.equal(new Set(packets.map(p => p.requestId)).size, packets.length);
});
