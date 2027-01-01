import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { PLAN_ATTACK_CENTER } from "../src/ai_plan";
import { LocalMatch, type MatchEndedInfo } from "../src/match";
import { END_CAUSE_EXTERMINATION, END_CAUSE_RETREAT, WINNER_USA } from "../src/scenario_rules";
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

for (const [difficulty, interval] of [["normal", 60], ["hard", 30], ["a_town", 15]] as const) {
  test(`endless Survival: ${difficulty} spawns on time after clearing wave one and while wave two lives`, () => {
    const match = new LocalMatch("ff_farm_survival", {
      singlePlayerTeam: TEAM_USA, survival: true, survivalDifficulty: difficulty,
      startDriver: false, scenarioTimeSec: 1,
    });
    try {
      const { ws, messages } = fakeClient();
      match.attachClient("defender", ws);
      match.setClientTeam("defender", TEAM_USA);
      const ended: MatchEndedInfo[] = [];
      match.onMatchEnded = info => ended.push(info);

      match.sendSnapshot(ws);
      assert.deepEqual(messages.at(-1)?.survival, {
        wave: 1, enemyFireteams: 1, enemiesKilled: 0, nextDeploySec: interval,
      });
      for (const enemy of match.gameState.soldiersOnTeam(TEAM_GERMANY)) enemy.isDead = true;
      match.gameState.scenario.killPoints[TEAM_USA] = 16;
      const waveMessages = () => messages.filter(m => m.type === "survival_reinforcements");
      const advance = (ticks: number) => { for (let i = 0; i < ticks; i++) match.advanceRealtime(50); };
      advance(interval * 20 - 1);
      assert.equal(match.matchPhase, "running", "clearing a wave or reaching zero on the match clock does not end Survival");
      assert.equal(waveMessages().length, 0);
      advance(1);
      let wave = waveMessages()[0];
      assert.equal(wave.wave, 2);
      assert.equal(wave.simMsec, interval * 1000);
      const waveTwo = wave.soldiers as Array<{soldierId: number; gridPosition: Vec2i}>;
      assert.deepEqual(waveTwo.map(s => s.soldierId), [5, 6, 7, 8]);
      const spawns = match.gameState.map.team2Spawns;
      assert.deepEqual(waveTwo.map(s => s.gridPosition), [4, 5, 6, 7].map(i => spawns[i % spawns.length]));
      advance(interval * 20);
      wave = waveMessages()[1];
      assert.equal(wave.wave, 3);
      assert.equal(wave.simMsec, interval * 2000);
      assert.deepEqual((wave.soldiers as Array<{soldierId: number}>).map(s => s.soldierId), [9, 10, 11, 12]);
      assert.deepEqual(messages.filter(m => m.type === "scenario_time").at(-1)?.survival, {
        wave: 3, enemyFireteams: 2, enemiesKilled: 4, nextDeploySec: interval,
      });

      for (const soldier of match.gameState.soldiersOnTeam(TEAM_USA)) soldier.isDead = true;
      advance(40);
      assert.equal(match.matchPhase, "ended");
      assert.equal(ended.length, 1);
      assert.equal(ended[0].endCause, END_CAUSE_EXTERMINATION);
      assert.equal(ended[0].survivalWave, 3);
      assert.equal(ended[0].survivalScore, ended[0].usaTotalPoints);
      assert.deepEqual(ended[0].survivalDetails, { enemyKills: 4,
        soldiersLost: match.gameState.soldiersOnTeam(TEAM_USA).length, soldiersRemaining: 0,
        outcome: "wiped_out", difficulty, durationMs: ended[0].durationMs });
    } finally {
      match.dispose();
    }
  });
}

test("each overlapping Survival wave moves independently and explicit retreat ends the run once", () => {
  const match = new LocalMatch("ff_farm_survival", {
    singlePlayerTeam: TEAM_USA, survival: true, survivalDifficulty: "a_town", startDriver: false,
  });
  try {
    const { ws, messages } = fakeClient();
    match.attachClient("defender", ws);
    match.setClientTeam("defender", TEAM_USA);
    for (const soldier of match.gameState.soldiersOnTeam(TEAM_USA)) soldier.fireControlState = FIRE_HOLD;
    match.setupAi({ aiTeams: [TEAM_GERMANY], plans: { [TEAM_GERMANY]: PLAN_ATTACK_CENTER } });
    for (let i = 0; i < 20 * 31; i++) match.advanceRealtime(50);
    const touchedSlots = new Set<number>();
    const firstDestination = new Map<number, Vec2i>();
    for (const msg of messages.filter(m => m.type === "move_result")) {
      const result = msg as unknown as MoveResultPayload;
      const orders = [...result.moveOrders, ...result.movementHalts].map(s => s.soldierId);
      const squads = new Set(orders.map(id => Math.floor((id - 1) / 4)));
      assert.equal(squads.size, 1, "one squad's move or stop must not change another squad's paths");
      for (const id of orders) touchedSlots.add(id);
      for (const order of result.moveOrders) {
        if (!firstDestination.has(order.soldierId)) {
          firstDestination.set(order.soldierId, order.path.at(-1)!);
        }
      }
    }
    assert.ok(touchedSlots.has(1));
    assert.ok(touchedSlots.has(5), "the reinforcement squad received an authoritative path");
    for (const [lead, lane] of [[1, "West Field"], [5, "Big House"], [9, "Stone House"]] as const) {
      const end = firstDestination.get(lead)!;
      const waypoint = match.gameState.map.labels.get(lane)!;
      assert.ok(end && Math.abs(end.x - waypoint.x) + Math.abs(end.y - waypoint.y) <= 4,
        `wave with lead ${lead} must approach via ${lane}: ${JSON.stringify(end)}`);
    }
    const results: MatchEndedInfo[] = [];
    match.onMatchEnded = result => results.push(result);
    match.requestSurvivalRetreat("spectator");
    assert.equal(match.matchPhase, "running");
    const own = match.gameState.soldiersOnTeam(TEAM_USA);
    const enemies = match.gameState.soldiersOnTeam(TEAM_GERMANY);
    own[0].isDead = true;
    enemies[0].isDead = true;
    match.requestSurvivalRetreat("defender");
    match.requestSurvivalRetreat("defender");
    assert.equal(results.length, 1);
    assert.equal(results[0].endCause, END_CAUSE_RETREAT);
    assert.equal(results[0].survivalWave, 3);
    assert.deepEqual(results[0].survivalDetails, {
      enemyKills: enemies.filter(s => s.isDead).length,
      soldiersLost: own.filter(s => s.isDead).length,
      soldiersRemaining: own.filter(s => !s.isDead).length,
      outcome: "retreated", difficulty: "a_town", durationMs: results[0].durationMs,
    });
  } finally {
    match.dispose();
  }
});
