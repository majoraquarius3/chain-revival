import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { SoloSession } from "../src/solo_session";

function connection(clientId: string) {
  const packets: Record<string, unknown>[] = [];
  const socket = {
    OPEN: 1,
    readyState: 1,
    send(raw: string) { packets.push(JSON.parse(raw)); },
    close() { this.readyState = 3; },
  } as unknown as WebSocket;
  return { packets, solo: new SoloSession(socket, clientId) };
}

test("online bot 1v1 allocates separate Farm Fight matches, with one real player each", async () => {
  const previous = process.env.ALLOW_DEV_GUESTS;
  process.env.ALLOW_DEV_GUESTS = "1";
  const a = connection("a");
  const b = connection("b");
  try {
    await a.solo.start({ soloMode: "bot_1v1", devGuestId: "dev-guest-smokebot-a" });
    await b.solo.start({ soloMode: "bot_1v1", devGuestId: "dev-guest-smokebot-b" });
    const snapshotA = a.packets.find(p => p.type === "match_snapshot");
    const snapshotB = b.packets.find(p => p.type === "match_snapshot");
    assert.equal(snapshotA?.mapId, "ff_farm");
    assert.equal(snapshotB?.mapId, "ff_farm");
    assert.notEqual(snapshotA?.matchId, snapshotB?.matchId);
    assert.equal(a.packets.find(p => p.type === "side_assigned")?.side, "USA");
    assert.ok(a.packets.some(p => p.type === "match_ready"));

    a.solo.handle({ type: "client_ready" });
    a.solo.handle({ type: "join_match" });
    b.solo.handle({ type: "join_match" });
    assert.equal(a.packets.at(-1)?.matchPhase, "running");
    assert.equal(b.packets.at(-1)?.matchPhase, "created");
  } finally {
    a.solo.dispose();
    b.solo.dispose();
    if (previous === undefined) delete process.env.ALLOW_DEV_GUESTS;
    else process.env.ALLOW_DEV_GUESTS = previous;
  }
});
