import assert from "node:assert/strict";
import { test } from "node:test";
import { processCombatTick } from "../src/combat_system";
import { GameState } from "../src/game_state";
import { MapData } from "../src/map_data";
import { COMBAT_SCAN_TICKS } from "../src/perception";
import { type CombatShotPayload, FIRE_HOLD, TEAM_GERMANY, TEAM_USA, vec } from "../src/types";

test("opposing soldiers sharing a tile spot and fire without snapping north", () => {
  const state = new GameState(MapData.empty(24, 24));
  const usa = state.getSoldier(TEAM_USA, 1)!;
  const germany = state.getSoldier(TEAM_GERMANY, 1)!;
  for (const soldier of state.soldiers) if (soldier.soldierId !== 1) soldier.isDead = true;
  usa.gridPosition = vec(10, 10);
  germany.gridPosition = vec(10, 10);
  usa.facing = vec(1, 0);
  germany.facing = vec(0, 1);
  state.rng.forceChance = false; // Both sides get a chance to shoot.
  state.perception.rebuildVisibility(state);
  assert.ok(state.perception.isVisibleToTeam(TEAM_USA, TEAM_GERMANY, 1));
  assert.ok(state.perception.isVisibleToTeam(TEAM_GERMANY, TEAM_USA, 1));
  const ammo = [usa.ammoCurrent, germany.ammoCurrent];
  const shots: CombatShotPayload[] = [];
  for (let tick = 0; tick < 200; tick++) {
    state.clock.consumeRealtime(50, (id) => {
      state.perception.processTick(state, id);
      if (id % COMBAT_SCAN_TICKS === 0) shots.push(...processCombatTick(state).shots);
    });
  }
  assert.ok(usa.ammoCurrent < ammo[0] && germany.ammoCurrent < ammo[1]);
  assert.deepEqual(usa.facing, vec(1, 0));
  assert.deepEqual(germany.facing, vec(0, 1));
  assert.ok(shots.every(shot => shot.hitFinal >= 0.92));
  assert.ok(shots.length >= 2);

  const heldAmmo = usa.ammoCurrent;
  usa.fireControlState = FIRE_HOLD;
  for (let tick = 0; tick < 120; tick++) {
    state.clock.consumeRealtime(50, (id) => {
      state.perception.processTick(state, id);
      if (id % COMBAT_SCAN_TICKS === 0) processCombatTick(state);
    });
  }
  assert.equal(usa.ammoCurrent, heldAmmo);
});
