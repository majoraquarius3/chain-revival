import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import WebSocket from "ws";
import { GuestSessions } from "../src/guest_sessions";

type Frame = { type: string; [key: string]: unknown };
const fixtureSecret = "local-test-jwt-secret";
const accountId = "588988a0-10c7-4ea6-8a5d-faa18d42737b";

function login(): string {
  const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString("base64url");
  const data = encode({ alg: "HS256" }) + "." + encode({
    sub: accountId, exp: Math.floor(Date.now() / 1000) + 60, role: "authenticated",
  });
  return data + "." + createHmac("sha256", fixtureSecret).update(data).digest("base64url");
}

class Peer {
  readonly messages: Frame[] = [];
  readonly socket: WebSocket;
  readonly opened: Promise<void>;
  constructor(url: string, origin?: string) {
    this.socket = new WebSocket(url, { origin });
    this.opened = new Promise((resolve, reject) => {
      this.socket.once("open", resolve);
      this.socket.on("error", reject);
    });
    this.socket.on("message", data => this.messages.push(JSON.parse(data.toString()) as Frame));
  }
  async send(type: string, body: object = {}): Promise<void> {
    await this.opened;
    this.socket.send(JSON.stringify({ type, ...body }));
  }
  async wait(type: string, predicate: (m: Frame) => boolean = () => true): Promise<Frame> {
    for (let i = 0; i < 240; i++) {
      const frame = this.messages.find(m => m.type === type && predicate(m));
      if (frame) return frame;
      if (this.socket.readyState === WebSocket.CLOSED) break;
      await sleep(25);
    }
    assert.fail(`Expected ${type}; saw ${this.messages.map(m => m.type).join(", ")}`);
  }
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return (server.address() as AddressInfo).port;
}

async function launch(enabled: boolean, dbPort: number, withServer: (peer: (browser?: boolean) => Peer) => Promise<void>): Promise<void> {
  const addresses = createServer();
  const port = await listen(addresses);
  await new Promise<void>(resolve => addresses.close(() => resolve()));
  const server: ChildProcess = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    env: { ...process.env, BIND_HOST: "127.0.0.1", PORT: String(port), ALLOW_GUEST_PLAY: enabled ? "1" : "",
      ALLOW_DEV_GUESTS: "", WEB_GAME_ENABLED: "1", SUPABASE_URL: `http://127.0.0.1:${dbPort}`, SUPABASE_JWT_SECRET: fixtureSecret,
      SUPABASE_SERVICE_ROLE_KEY: "fixture", FLY_APP_NAME: "", LOBBY_CLEANUP_FLY_APP: "",
      DISCORD_MULTIPLAYER_WEBHOOK_URL: "", DISCORD_SURVIVAL_WEBHOOK_URL: "" },
  });
  const peers: Peer[] = [];
  const output: string[] = [];
  server.stdout?.on("data", chunk => output.push(String(chunk)));
  server.stderr?.on("data", chunk => output.push(String(chunk)));
  try {
    for (let i = 0; i < 240 && !output.join("").includes("Authoritative match"); i++) {
      if (server.exitCode !== null) break;
      await sleep(25);
    }
    assert.match(output.join(""), /Authoritative match/);
    await withServer((browser = false) => {
      const peer = new Peer(`ws://127.0.0.1:${port}${browser ? "/game/ws" : ""}`,
        browser ? `http://127.0.0.1:${port}` : undefined);
      peers.push(peer);
      return peer;
    });
  } catch (error) {
    console.error(output.join(""));
    throw error;
  } finally {
    for (const peer of peers) peer.socket.terminate();
    await new Promise<void>(resolve => {
      if (server.exitCode !== null || server.signalCode !== null) return resolve();
      server.once("exit", () => resolve());
      server.kill();
    });
  }
}

test("guest sessions are opt-in, bounded, distinct and expire", () => {
  let now = 1;
  const disabled = new GuestSessions(() => now, false);
  assert.equal(disabled.issue("local"), null);
  const enabled = new GuestSessions(() => now, true);
  const first = enabled.issue("local")!;
  const second = enabled.issue("local")!;
  assert.notEqual(first.name, second.name);
  assert.notEqual(first.token, second.token);
  assert.equal(enabled.verify(first.token)?.id, first.id);
  assert.equal(enabled.verify(first.name), null);
  for (let i = 0; i < 14; i++) assert.ok(enabled.issue("local"));
  assert.equal(enabled.issue("local"), null);
  now += 2 * 60 * 60_000;
  assert.equal(enabled.verify(first.token), null);
  assert.ok(enabled.issue("local"));
});

test("real WebSockets: guest and signed-in paths, guest forfeit and reconnect isolation", { timeout: 30_000 }, async () => {
  const writes: string[] = [];
  const db = createServer((req, res) => {
    if (req.method !== "GET") writes.push(req.url ?? "");
    res.setHeader("Content-Type", "application/json");
    res.end(req.url?.includes("jwks") ? '{"keys":[]}' : '[{"is_banned":false}]');
  });
  const dbPort = await listen(db);
  try {
    await launch(false, dbPort, async peer => {
      const p = peer();
      await p.send("guest_session");
      assert.match(String((await p.wait("guest_rejected")).reason), /not enabled/);
    });
    await launch(true, dbPort, async peer => {
      const issue = async () => {
        const p = peer(true);
        await p.send("guest_session");
        return p.wait("guest_session");
      };
      const guest = await issue();
      const opponent = await issue();
      assert.notEqual(guest.name, opponent.name);
      for (const [soloMode, map] of [["survival", "ff_farm_survival"], ["bot_1v1", "ff_farm"]]) {
        const p = peer(true);
        await p.send("hello", { guestToken: guest.token, soloMode });
        assert.equal((await p.wait("match_snapshot")).mapId, map);
        await p.wait("match_ready");
        await p.send("client_ready");
        await p.wait("scenario_time");
        await p.send("leave_match");
        while (p.socket.readyState !== WebSocket.CLOSED) await sleep(10);
      }

      const ranked = peer();
      await ranked.send("hello", { guestToken: guest.token });
      assert.match(String((await ranked.wait("guest_rejected")).reason), /ranked/);
      const host = peer();
      await host.send("hello", { guestToken: guest.token, guestRoom: "host" });
      const code = (await host.wait("guest_room")).code;
      assert.match(String(code), /^[A-F0-9]{16}$/);
      const visitor = peer(true);
      await visitor.send("hello", { guestToken: opponent.token, guestRoom: code });
      const { matchId } = await host.wait("welcome");
      assert.equal((await visitor.wait("welcome")).matchId, matchId);
      assert.equal((await host.wait("side_assigned")).side, "USA");
      assert.equal((await visitor.wait("side_assigned")).side, "GERMANY");
      await Promise.all([host.send("client_ready"), visitor.send("client_ready")]);
      await host.wait("scenario_time");
      visitor.socket.terminate();
      assert.equal((await host.wait("player_disconnected")).reconnectWindowSec, 30);

      const wrong = peer();
      await wrong.send("hello", { guestToken: (await issue()).token, guestRoom: code, guestReconnect: true });
      await wrong.wait("guest_rejected");
      const resumed = peer(true);
      await resumed.send("hello", { guestToken: opponent.token, guestRoom: code, guestReconnect: true });
      const welcome = await resumed.wait("welcome");
      assert.equal(welcome.reconnected, true);
      assert.equal(welcome.matchId, matchId);
      assert.equal((await resumed.wait("side_assigned")).side, "GERMANY");
      await resumed.wait("match_snapshot");
      await host.wait("player_reconnected");
      await resumed.send("leave_match");
      const ended = await host.wait("match_ended");
      assert.equal(ended.winner, 1);
      assert.equal(ended.usaPPEarned, 0);
      assert.equal(ended.germanyPPEarned, 0);
      assert.deepEqual(writes, []);

      const signed = peer(true);
      await signed.send("hello", { authToken: login(), soloMode: "survival" });
      assert.equal((await signed.wait("match_snapshot")).mapId, "ff_farm_survival");
      const unsignedBrowser = peer(true);
      await unsignedBrowser.send("hello");
      await unsignedBrowser.wait("browser_auth_rejected");
      const publicSigned = peer(true);
      await publicSigned.send("hello", { authToken: login() });
      assert.equal((await publicSigned.wait("welcome")).userId, accountId);
      await publicSigned.send("request_side", { side: "USA" });
      assert.equal((await publicSigned.wait("side_assigned")).side, "USA");
      const native = peer();
      await native.send("hello");
      assert.equal((await native.wait("welcome")).matchId, "local-mp-1");
    });
  } finally {
    await new Promise<void>(resolve => db.close(() => resolve()));
  }
});
