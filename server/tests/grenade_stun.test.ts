import assert from "node:assert/strict";
import { test } from "node:test";
import { GRENADE_STUN_MIN_SEC, stunDurationAtDistance } from "../src/grenade_system";

test("grenade stun is at least 5s anywhere in the blast", () => {
  assert.equal(GRENADE_STUN_MIN_SEC, 5.0);
  assert.equal(stunDurationAtDistance(0), 6.0);
  assert.equal(stunDurationAtDistance(1), 5.0);
  assert.equal(stunDurationAtDistance(2), 5.0);
});

import { executeGrenade, processGrenadeExplosions, resolveGrenade } from "../src/grenade_system";
import { LocalMatch } from "../src/match";

test("accepted throws report the remaining grenade count and pending fuse", () => {
  const match = new LocalMatch("ff_farm", { startDriver: false });
  const state = match.gameState;
  const soldier = state.getSoldier(1, 1)!;
  const before = soldier.grenadeCount;
  const intent = { type: "grenade_command" as const, requestId: "throw-1", teamId: 1, soldierId: 1, targetCell: soldier.gridPosition };
  const result = executeGrenade(state, intent, 1);
  assert.equal(result.success, true);
  assert.equal(result.grenadeCount, before - 1);
  assert.ok(result.grenadeExplodeAtMsec! > 0);
  assert.equal(soldier.toSnapshot().grenadeExplodeAtMsec, result.grenadeExplodeAtMsec);
  assert.deepEqual(soldier.toSnapshot().pendingGrenadeTarget, result.targetCell);
  assert.equal(executeGrenade(state, { ...intent, requestId: "duplicate" }, 1).success, false);
  assert.equal(soldier.grenadeCount, before - 1);
  state.clock.advanceMsec(result.grenadeExplodeAtMsec! + 1);
  assert.equal(processGrenadeExplosions(state).explosions.length, 1);
  assert.equal(soldier.toSnapshot().grenadeExplodeAtMsec, 0);
});

test("authoritative stun expiry sends recovery once without a subsequent order", () => {
  const match = new LocalMatch("ff_farm", { startDriver: false });
  const messages: Array<Record<string, unknown>> = [];
  const client = { OPEN: 1, readyState: 1, send: (raw: string) => messages.push(JSON.parse(raw)) };
  match.attachClient("listener", client as never);
  const state = match.gameState;
  const soldier = state.getSoldier(1, 1)!;
  soldier.positionState = 1;
  soldier.movementMode = 2;
  soldier.stunnedUntilMsec = 5000;
  soldier.standOnStunRecovery = true;
  assert.equal(soldier.toSnapshot().stunnedUntilMsec, 5000);
  state.clock.advanceMsec(4950);
  match.simulationTick(99, 50);
  assert.equal(messages.some(msg => msg.type === "stun_recovered"), false);
  state.clock.advanceMsec(50);
  match.simulationTick(100, 50);
  match.simulationTick(101, 50);
  assert.deepEqual(messages.filter(msg => msg.type === "stun_recovered").map(msg => msg.soldiers), [
    [{ teamId: 1, soldierId: 1, positionState: 0, movementMode: 0 }],
  ]);
  assert.equal(soldier.toSnapshot().stunnedUntilMsec, 0);
});

test("stunning a thrower does not cancel an already accepted grenade", () => {
  const match = new LocalMatch("ff_farm", { startDriver: false });
  const state = match.gameState;
  const soldier = state.getSoldier(1, 1)!;
  const enemy = state.getSoldier(2, 1)!;
  state.rng.forceChance = false;
  const intent = { type: "grenade_command" as const, requestId: "throw-1", teamId: 1, soldierId: 1, targetCell: soldier.gridPosition };
  const result = executeGrenade(state, intent, 1);
  assert.equal(result.success, true);
  const blast = resolveGrenade(state, enemy, soldier.gridPosition);
  assert.ok(blast.stunned.some(entry => entry.teamId === 1 && entry.soldierId === 1));
  assert.equal(soldier.grenadeExplodeAtMsec, result.grenadeExplodeAtMsec);
  assert.equal(executeGrenade(state, { ...intent, requestId: "while-stunned" }, 1).success, false);
  state.clock.advanceMsec(result.grenadeExplodeAtMsec! + 1);
  assert.equal(processGrenadeExplosions(state).explosions[0]?.thrower, soldier);
});

test("an overlapping blast cannot shorten the server's pending stun", () => {
  const state = new LocalMatch("ff_farm", { startDriver: false }).gameState;
  const soldier = state.getSoldier(1, 1)!;
  const enemy = state.getSoldier(2, 1)!;
  state.rng.forceChance = false;
  const center = soldier.gridPosition;
  const first = resolveGrenade(state, enemy, center).stunned.find(entry => entry.teamId === 1 && entry.soldierId === 1)!;
  assert.equal(first.stunnedUntilMsec, 6000);
  state.clock.advanceMsec(100);
  // A fresh secondary stun would end before this previously active one.
  soldier.stunnedUntilMsec = 8000;
  const second = resolveGrenade(state, enemy, center).stunned.find(entry => entry.teamId === 1 && entry.soldierId === 1)!;
  assert.equal(second.stunnedUntilMsec, 8000);
  assert.equal(second.durationSec, 7.9);
  state.clock.advanceMsec(2400);
  const third = resolveGrenade(state, enemy, center).stunned.find(entry => entry.teamId === 1 && entry.soldierId === 1)!;
  assert.equal(third.stunnedUntilMsec, 8500);
});
