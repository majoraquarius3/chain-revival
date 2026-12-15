import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { PLAN_ATTACK_CENTER, PLAN_DEFEND } from "../src/ai_plan";
import { LocalMatch } from "../src/match";
import { TEAM_GERMANY, TEAM_USA, type MovementTickPayload, type MoveResultPayload } from "../src/types";

for (const { mode, map, plan } of [
  { mode: "Survival Online", map: "ff_farm_survival", plan: PLAN_ATTACK_CENTER },
  { mode: "1v1 vs AI Online", map: "ff_farm", plan: PLAN_DEFEND },
]) {
  test(`${mode} sends accepted bot paths before the bot's first position tick`, () => {
    const match = new LocalMatch(map, {
      matchId: `test-ai-motion-${map}`,
      singlePlayerTeam: TEAM_USA,
      survival: map === "ff_farm_survival",
      startDriver: false,
    });
    const packets: { type: string }[] = [];
    const ws = {
      OPEN: 1, readyState: 1,
      send(raw: string) { packets.push(JSON.parse(raw)); },
    } as unknown as WebSocket;
    try {
      match.attachClient("human", ws);
      match.setClientTeam("human", TEAM_USA);
      match.setupAi({ aiTeams: [TEAM_GERMANY], plans: { [TEAM_GERMANY]: plan } });
      for (let tick = 0; tick < 80; tick++) match.advanceRealtime(50);

      const started = new Set<number>();
      const seenRequests = new Set<string>();
      let botSteps = 0;
      for (const packet of packets) {
        if (packet.type === "move_result") {
          const orderPacket = packet as MoveResultPayload;
          assert.equal(orderPacket.matchId, match.matchId);
          assert.equal(orderPacket.success, true);
          assert.equal(orderPacket.statusMessage, "");
          assert.ok(orderPacket.moveOrders.length > 0, "no rejected or duplicate no-op orders");
          assert.ok(!seenRequests.has(orderPacket.requestId));
          seenRequests.add(orderPacket.requestId);
          for (const order of orderPacket.moveOrders) {
            assert.equal(order.teamId, TEAM_GERMANY);
            assert.ok(order.path.length > 1);
            assert.ok(order.speedMult > 0);
            started.add(order.soldierId);
          }
        } else if (packet.type === "movement_tick") {
          for (const step of (packet as MovementTickPayload).movementSteps) {
            if (step.teamId !== TEAM_GERMANY) continue;
            assert.ok(started.has(step.soldierId), "bot slid without a prior move order");
            botSteps++;
          }
        }
      }
      assert.ok(botSteps > 0, "the AI must actually move for the test to count");
      assert.equal(started.size, 4);
    } finally {
      match.dispose();
    }
  });
}
