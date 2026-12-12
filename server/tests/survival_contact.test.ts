import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { PLAN_ATTACK_CENTER } from "../src/ai_plan";
import { LocalMatch } from "../src/match";
import { MOVEMENT_RUN, MOVE_SCOPE_SQUAD, TEAM_GERMANY, TEAM_USA, type CombatShotsPayload } from "../src/types";

test("Survival pushes past obstructed sightings and both teams engage on the farm", () => {
  const match = new LocalMatch("ff_farm_survival", {
    survival: true, singlePlayerTeam: TEAM_USA, startDriver: false,
  });
  const firingTeams = new Set<number>();
  let botFireOrders = 0;
  let moved = false;
  try {
    match.attachClient("human", {
      OPEN: 1, readyState: 1,
      send(raw: string) {
        const packet = JSON.parse(raw);
        if (packet.type === "move_result" && packet.requestId === "approach") moved = packet.success;
        if (packet.type === "fire_at_result") botFireOrders++;
        if (packet.type === "combat_shots") {
          for (const shot of (packet as CombatShotsPayload).shots) {
            if (shot.fired) firingTeams.add(shot.shooterTeamId);
          }
        }
      },
    } as unknown as WebSocket);
    match.setClientTeam("human", TEAM_USA);
    match.setupAi({ aiTeams: [TEAM_GERMANY], plans: { [TEAM_GERMANY]: PLAN_ATTACK_CENTER } });
    // On the shipped farm this approach shows the opposing squad through
    // spotting cover before there is a usable shot. Don't force LOS or RNG.
    match.handleMove("human", {
      type: "move_command", requestId: "approach", matchId: match.matchId,
      teamId: TEAM_USA, soldierId: 1, scope: MOVE_SCOPE_SQUAD, movementMode: MOVEMENT_RUN,
      targetCell: { x: 25, y: 29 },
    });
    assert.ok(moved);
    for (let tick = 0; tick < 20 * 120 && match.matchPhase === "running"; tick++) match.advanceRealtime(50);
    assert.ok(firingTeams.has(TEAM_GERMANY), "bots must find a usable shot instead of aiming through walls");
    assert.ok(firingTeams.has(TEAM_USA), "the defending squad can fire back");
    assert.ok(botFireOrders < 25, "blocked sightings must not generate hundreds of repeated orders");
  } finally {
    match.dispose();
  }
});
