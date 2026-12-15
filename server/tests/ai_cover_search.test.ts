import assert from "node:assert/strict";
import { test } from "node:test";
import { nearestCoverWithin } from "../src/ai_commander";
import { GameState } from "../src/game_state";
import { MapData } from "../src/map_data";
import { vec } from "../src/types";

test("short cover searches inspect only the local diamond, not the whole map", () => {
  const map = MapData.empty(100, 100);
  const state = new GameState(map);
  const walkable = map.isWalkable.bind(map);
  let checks = 0;
  map.isWalkable = cell => { checks++; return walkable(cell); };
  const none = vec(-999, -999);
  assert.deepEqual(nearestCoverWithin(state, vec(50, 50), none, 3), none);
  assert.ok(checks <= 24, "there are only 24 other tiles within three steps");
});

test("cover on the search boundary keeps original tie order and respects claims at map edges", () => {
  const map = MapData.empty();
  const state = new GameState(map);
  map.placeObject(vec(0, 4), "tree", "", { provides_cover: true });
  map.placeObject(vec(4, 0), "tree", "", { provides_cover: true });
  const origin = vec(0, 0);
  const none = vec(-999, -999);
  assert.deepEqual(nearestCoverWithin(state, origin, none, 2), none);
  assert.deepEqual(nearestCoverWithin(state, origin, none, 3), vec(0, 3));
  assert.deepEqual(nearestCoverWithin(state, origin, none, 3, [vec(0, 3)], true), vec(3, 0));
});
