import assert from "node:assert/strict";
import { test } from "node:test";
import { AiCommanderFramework } from "../src/ai_commander_framework";
import { PLAN_ATTACK_CENTER } from "../src/ai_plan";
import { GameState } from "../src/game_state";
import { MapData } from "../src/map_data";
import { findPath } from "../src/pathfinder";
import { SoldierState } from "../src/soldier_state";
import { TEAM_GERMANY, vec } from "../src/types";

test("a burst of Survival waves shares the real path budget without starving late squads", () => {
  const state = new GameState(MapData.loadFromRepo("ff_farm_survival"));
  let searches = 0;
  const movers = new Set<number>();
  const framework = new AiCommanderFramework(msg => {
    if (msg.type === "move_result") for (const order of msg.moveOrders) movers.add(order.soldierId);
  }, (map, from, to) => {
    searches++;
    return findPath(map, from, to);
  });
  framework.scopeInitialSurvivalFireteam(state, PLAN_ATTACK_CENTER);
  for (let wave = 2; wave <= 12; wave++) {
    const ids = [];
    for (let i = 0; i < 4; i++) {
      const id = (wave - 1) * 4 + i + 1;
      ids.push(id);
      const spawns = state.map.team2Spawns;
      state.soldiers.push(new SoldierState(id, TEAM_GERMANY, spawns[(id - 1) % spawns.length], vec(0, -1)));
    }
    framework.addFireteam(state, wave + 1, TEAM_GERMANY, PLAN_ATTACK_CENTER, ids);
  }

  let totalSearches = 0;
  for (let tick = 0; tick < 20; tick++) {
    searches = 0;
    state.clock.consumeRealtime(50, () => framework.tick(state));
    assert.ok(searches <= 8, "limit real A* searches, including accepted squad routes");
    totalSearches += searches;
  }
  assert.ok(totalSearches > 8, "fixture must exercise the shared budget");
  for (let wave = 1; wave <= 12; wave++) {
    assert.ok(movers.has((wave - 1) * 4 + 1), `wave ${wave} must not starve`);
  }
});
