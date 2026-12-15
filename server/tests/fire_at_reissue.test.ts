import assert from "node:assert/strict";
import { test } from "node:test";
import { executeFireAt } from "../src/action_resolver";
import { tryEngagedFire } from "../src/combat_system";
import { GameState } from "../src/game_state";
import { MapData } from "../src/map_data";
import { MOVE_SCOPE_SQUAD, TEAM_GERMANY, TEAM_USA, vec, type FireAtCommandIntent } from "../src/types";

test("reissuing a partial squad Fire At does not restart a soldier's aim or cooldown", () => {
  const state = new GameState(MapData.empty(24, 24));
  const bot = state.getSoldier(TEAM_GERMANY, 1)!;
  const facingAway = state.getSoldier(TEAM_GERMANY, 2)!;
  const target = state.getSoldier(TEAM_USA, 1)!;
  for (const soldier of state.soldiers) {
    if (![bot, facingAway, target].includes(soldier)) soldier.isDead = true;
  }
  bot.gridPosition = vec(10, 10);
  bot.facing = vec(0, 1);
  facingAway.gridPosition = vec(12, 10);
  facingAway.facing = vec(0, -1);
  target.gridPosition = vec(10, 11);
  state.rng.forceChance = false;
  for (let tick = 0; tick < 60; tick++) state.clock.consumeRealtime(50, () => {});
  const cmd: FireAtCommandIntent = {
    type: "fire_at_command", matchId: state.matchId, requestId: "test",
    teamId: TEAM_GERMANY, soldierId: 1, targetTeamId: TEAM_USA, targetSoldierId: 1,
    scope: MOVE_SCOPE_SQUAD,
  };
  const issue = () => executeFireAt(state, cmd, TEAM_GERMANY);
  const first = issue();
  assert.equal(first.targetUpdates.length, 1, "only one squad member can see the target");
  const ready = bot.fireReadyAfterMsec;
  assert.ok(ready > 0);
  while (state.clock.getTicksMsec() < ready) {
    state.clock.consumeRealtime(50, () => {});
    if (state.clock.getTicksMsec() % 2000 === 0) {
      issue();
      assert.equal(bot.fireReadyAfterMsec, ready, "reissue must keep the original aim deadline");
    }
  }
  assert.equal(tryEngagedFire(state, bot)?.fired, true);
  const next = bot.fireReadyAfterMsec;
  const lastShot = bot.lastShotMsec;
  state.clock.consumeRealtime(100, () => {});
  issue();
  assert.equal(bot.fireReadyAfterMsec, next, "reissue must keep the cooldown");
  assert.equal(bot.lastShotMsec, lastShot);
});
