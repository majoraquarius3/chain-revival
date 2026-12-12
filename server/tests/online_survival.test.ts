import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { PLAN_ATTACK_CENTER } from "../src/ai_plan";
import { LocalMatch, type MatchEndedInfo } from "../src/match";
import { END_CAUSE_EXTERMINATION, WINNER_USA } from "../src/scenario_rules";
import { FIRE_HOLD, MATCH_ID, TEAM_GERMANY, TEAM_USA, type MoveResultPayload, type Vec2i } from "../src/types";

function fakeClient() {
  const messages: Record<string, unknown>[] = [];
  const ws = {
    readyState: 1, OPEN: 1,
    send(text: string) { messages.push(JSON.parse(text)); },
  } as unknown as WebSocket;
  return { ws, messages };
}

test("private Survival starts with one ready human; human multiplayer still waits for its second side", () => {
  const solo = new LocalMatch("ff_farm_survival", {
    matchId: "solo-survival-test", singlePlayerTeam: TEAM_USA, survival: true,
  });
  const human = new LocalMatch("ff_farm");
  try {
    const usa = fakeClient();
    solo.attachClient("solo-usa", usa.ws);
    solo.setClientTeam("solo-usa", TEAM_USA);
    solo.sendSnapshot(usa.ws);
    assert.equal(solo.matchPhase, "created");
    assert.equal(usa.messages.find(m => m.type === "match_snapshot")?.matchId, "solo-survival-test");
    assert.equal(usa.messages.find(m => m.type === "match_snapshot")?.mapId, "ff_farm_survival");
    assert.equal(solo.gameState.soldiersOnTeam(TEAM_GERMANY).length, 4);
    solo.handleClientReady("solo-usa");
    assert.equal(solo.matchPhase, "running");

    const versus = fakeClient();
    human.attachClient("human-usa", versus.ws);
    human.setClientTeam("human-usa", TEAM_USA);
    human.handleClientReady("human-usa");
    assert.equal(human.matchPhase, "created");
    assert.equal(human.matchId, MATCH_ID);
    assert.ok(!versus.messages.some(m => m.type === "match_starting"));
  } finally {
    solo.dispose();
    human.dispose();
  }
});

test("wiping out the first wave yields one unranked Survival result from the server", () => {
  const match = new LocalMatch("ff_farm_survival", {
    matchId: "solo-wave-clear", singlePlayerTeam: TEAM_USA, survival: true, startDriver: false,
  });
  try {
    const ended: MatchEndedInfo[] = [];
    const { ws, messages } = fakeClient();
    match.attachClient("solo-usa", ws);
    match.setClientTeam("solo-usa", TEAM_USA);
    match.onMatchEnded = info => ended.push(info);
    // Reproduce the elimination condition in a fixture; never a network command.
    for (const enemy of match.gameState.soldiersOnTeam(TEAM_GERMANY)) enemy.isDead = true;
    match.gameState.scenario.killPoints[TEAM_USA] = 16;
    for (let i = 0; i < 20; i++) match.advanceRealtime(50);
    assert.equal(match.matchPhase, "ended");
    assert.equal(ended.length, 1);
    assert.equal(ended[0].endCause, END_CAUSE_EXTERMINATION);
    assert.equal(ended[0].winner, WINNER_USA);
    assert.equal(ended[0].survivalWave, 1);
    assert.equal(ended[0].survivalScore, ended[0].usaTotalPoints);
    assert.equal(ended[0].usaPPEarned, 0);
    assert.equal(messages.find(m => m.type === "match_ended")?.survivalScore, ended[0].survivalScore);
  } finally {
    match.dispose();
  }
});

test("Survival AI halts in place, takes cover, and resumes its opening advance", () => {
  const match = new LocalMatch("ff_farm_survival", {
    matchId: "survival-opening", singlePlayerTeam: TEAM_USA, survival: true, startDriver: false,
  });
  const defenders = match.gameState.soldiersOnTeam(TEAM_USA);
  const attackers = match.gameState.soldiersOnTeam(TEAM_GERMANY);
  // Leave the human at spawn without firing. The old loop happened even in
  // this case, so suppression cannot explain the bots reversing course.
  for (const soldier of defenders) soldier.fireControlState = FIRE_HOLD;
  const distanceToDefenders = (p: Vec2i) => Math.min(...defenders.map(({ gridPosition: q }) =>
    Math.abs(q.x - p.x) + Math.abs(q.y - p.y)));
  const halted = new Set<number>();
  const resumed = new Set<number>();
  const routeCounts = new Map<string, number>();
  let longestBackwardOrder = 0;
  let approached = false;
  try {
    match.attachClient("observer", {
      OPEN: 1, readyState: 1,
      send(raw: string) {
        const payload = JSON.parse(raw) as MoveResultPayload;
        if (payload.type !== "move_result") return;
        if (payload.movementHalts.length > 0) {
          assert.equal(payload.moveOrders.length, 0, "a stop must not assign a replacement path");
          assert.equal(payload.statusMessage, "");
          for (const halt of payload.movementHalts) {
            assert.equal(halt.teamId, TEAM_GERMANY);
            const bot = match.gameState.getSoldier(halt.teamId, halt.soldierId)!;
            assert.deepEqual(halt.snapCell, bot.gridPosition);
            assert.equal(bot.isMoving, false);
            assert.deepEqual(bot.currentPath, []);
            halted.add(bot.soldierId);
          }
        }
        for (const order of payload.moveOrders) {
          if (order.teamId !== TEAM_GERMANY) continue;
          const start = order.path[0];
          const end = order.path.at(-1)!;
          longestBackwardOrder = Math.max(longestBackwardOrder, distanceToDefenders(end) - distanceToDefenders(start));
          const route = `${order.soldierId}:${start.x},${start.y}>${end.x},${end.y}`;
          routeCounts.set(route, (routeCounts.get(route) ?? 0) + 1);
          if (halted.has(order.soldierId)) resumed.add(order.soldierId);
        }
      },
    } as unknown as WebSocket);
    match.setClientTeam("observer", TEAM_USA);
    match.setupAi({ aiTeams: [TEAM_GERMANY], plans: { [TEAM_GERMANY]: PLAN_ATTACK_CENTER } });

    for (let tick = 0; tick < 20 * 120 && match.matchPhase === "running"; tick++) {
      match.advanceRealtime(50);
      if (tick < 20 * 90 && attackers.filter(s => distanceToDefenders(s.gridPosition) <= 12).length >= 3) {
        approached = true;
      }
    }
    assert.equal(halted.size, 4, "the opening exercised real bot halts");
    assert.equal(resumed.size, 4, "the bots resumed moving after stopping");
    assert.ok(approached, "the bots pressed past the midfield cover toward the defenders");
    assert.ok(longestBackwardOrder <= 6, "cover moves must not send bots back across the map");
    assert.ok(Math.max(...routeCounts.values()) <= 2, "the same paths must not be reissued in a loop");
  } finally {
    match.dispose();
  }
});
