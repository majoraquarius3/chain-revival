import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import WebSocket from "ws";
import type { SoldierSnapshot, Vec2i } from "./types";

export type TestMode = "human_1v1" | "bot_1v1" | "survival";
export interface TestMessage {
  type: string;
  matchId?: string;
  requestId?: string;
  success?: boolean;
  statusMessage?: string;
  reason?: string;
  teamId?: number;
  mapId?: string;
  simMsec?: number;
  testTiming?: { pumpCount: number; latePumps: number; catchupTicks: number; discardedMsec: number };
  soldiers?: SoldierSnapshot[];
  movementSteps?: Array<{ teamId: number; soldierId: number; tile: Vec2i }>;
  movementHalts?: Array<{ teamId: number; soldierId: number; snapCell: Vec2i }>;
  moveOrders?: Array<{ teamId: number; soldierId: number; path: Vec2i[] }>;
  wave?: number;
}
type Listener = (message: TestMessage, at: number) => void;
const TERMINAL = new Set(["banned", "dev_guest_rejected", "kicked", "solo_match_rejected"]);

/** The harness can only target a disposable local server or a loopback tunnel. */
export function testServerUrl(raw = process.env.SERVER_URL ?? "ws://127.0.0.1:3000"): URL {
  const url = new URL(raw);
  if (url.protocol !== "ws:" || url.hostname !== "127.0.0.1" || url.username ||
      url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Use ws://127.0.0.1:<port> for a local test server or a tunnel to an authorized private staging machine.");
  }
  return url;
}

export class GameplayTestClient {
  readonly guestId = "dev-guest-" + randomUUID();
  readonly displayName = "Gameplay test " + this.guestId.slice(-8);
  readonly listeners = new Set<Listener>();
  private readonly history: TestMessage[] = [];
  private failure: Error | undefined;
  private readonly pending = new Set<(error: Error) => void>();
  private readonly ws: WebSocket;
  private sequence = 0;
  private matchId = "";
  teamId = 0;

  constructor(url: URL) {
    this.ws = new WebSocket(url, { handshakeTimeout: 5_000 });
    this.ws.on("error", (error) => this.fail(error));
    this.ws.on("close", (code) => this.fail(new Error("Socket closed (" + code + ")")));
    this.ws.on("message", (data) => {
      let message: TestMessage;
      try {
        message = JSON.parse(data.toString()) as TestMessage;
      } catch {
        this.fail(new Error("Expected a JSON message"));
        return;
      }
      if (!message || typeof message.type !== "string") return;
      if (TERMINAL.has(message.type)) {
        this.fail(new Error(message.reason ?? message.type));
        return;
      }
      this.history.push(message);
      if (this.history.length > 128) this.history.shift();
      const at = performance.now();
      for (const listener of this.listeners) listener(message, at);
    });
  }

  get id(): string { return this.matchId; }

  private fail(error: Error): void {
    this.failure ??= error;
    for (const callback of this.pending) callback(error);
  }

  private async opened(): Promise<void> {
    if (this.failure) throw this.failure;
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      const onOpen = () => { cleanup(); resolve(); };
      const onError = (error: Error) => { cleanup(); reject(error); };
      const timer = setTimeout(() => onError(new Error("Timed out waiting for WebSocket")), 6_000);
      const cleanup = () => {
        clearTimeout(timer);
        this.ws.off("open", onOpen);
        this.pending.delete(onError);
      };
      this.pending.add(onError);
      this.ws.once("open", onOpen);
    });
  }

  async hello(properties: Record<string, unknown>): Promise<void> {
    await this.opened();
    this.send({ type: "hello", clientName: this.displayName, devGuestId: this.guestId, ...properties });
    const welcome = await this.waitFor("welcome");
    if (!welcome.matchId) throw new Error("Server welcome did not include a match ID");
    this.matchId = welcome.matchId;
  }

  async selectSide(side?: "USA" | "GERMANY"): Promise<void> {
    if (side) this.send({ type: "request_side", side });
    const reply = await this.waitFor("side_assigned or side_denied", (m) =>
      m.type === "side_assigned" || m.type === "side_denied");
    if (!reply.teamId) throw new Error(reply.reason ?? "Side assignment failed");
    this.teamId = reply.teamId;
    if (reply.matchId && reply.matchId !== this.id) throw new Error("Side assigned in a different match");
  }

  async load(): Promise<TestMessage> {
    await this.waitFor("match_ready");
    const snap = await this.waitFor("match_snapshot", (m) => m.type === "match_snapshot" && m.matchId === this.id);
    this.send({ type: "client_ready" });
    await this.waitFor("scenario_time", (m) => m.type === "scenario_time" && m.matchId === this.id);
    return snap;
  }

  async command(type: string, soldierId: number, properties: Record<string, unknown> = {}): Promise<TestMessage> {
    const requestId = this.guestId + "-" + ++this.sequence;
    this.send({ ...properties, type: type + "_command", teamId: this.teamId, matchId: this.id, soldierId, requestId });
    return this.waitFor(type + "_result", (m) => m.type === type + "_result" && m.matchId === this.id && m.requestId === requestId, 3_000);
  }

  waitFor(label: string, predicate: (m: TestMessage) => boolean = (m) => m.type === label, timeout = 8_000): Promise<TestMessage> {
    if (this.failure) return Promise.reject(this.failure);
    const cached = this.history.find(predicate);
    if (cached) return Promise.resolve(cached);
    return new Promise((resolve, reject) => {
      const receive = (message: TestMessage) => {
        if (!predicate(message)) return;
        cleanup();
        resolve(message);
      };
      const fail = (error: Error) => { cleanup(); reject(error); };
      const timer = setTimeout(() => fail(new Error("Timed out waiting for " + label + " in " + (this.id || "unassigned match"))), timeout);
      const cleanup = () => {
        clearTimeout(timer);
        this.listeners.delete(receive);
        this.pending.delete(fail);
      };
      this.listeners.add(receive);
      this.pending.add(fail);
    });
  }

  private send(message: Record<string, unknown>): void {
    if (this.ws.readyState !== WebSocket.OPEN) throw new Error("Socket is not open");
    this.ws.send(JSON.stringify(message));
  }

  close(): void {
    this.ws.terminate();
  }
}

async function lobbyAction(server: URL, path: "host" | "join", data: Record<string, unknown>): Promise<{ id: string }> {
  const url = new URL("/dev/lobby/" + path, server);
  url.protocol = "http:";
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error("Dev lobby " + path + " failed (" + response.status + "): " + (await response.text()).slice(0, 250));
  const { room } = await response.json() as { room?: { id?: string } };
  if (!room?.id) throw new Error("Dev lobby response missing room ID");
  return { id: room.id };
}

export async function openHumanTestMatch(server: URL, teamSize: 1 | 5 = 1, mapId = "ff_farm") {
  const clients = Array.from({ length: teamSize * 2 }, () => new GameplayTestClient(server));
  try {
    // Dedicated server only: room 1 belongs to this harness.
    let roomId = "";
    for (const [i, client] of clients.entries()) {
      const room = await lobbyAction(server, i === 0 ? "host" : "join", {
        devGuestId: client.guestId,
        displayName: client.displayName,
        roomNumber: 1,
        matchName: "Automated gameplay test",
        mapId,
        teamSize,
        matchLengthSec: 600,
        serverUrl: server.origin,
      });
      roomId = room.id;
    }
    await Promise.all(clients.map((client) => client.hello({ lobbyId: roomId, mapId, teamSize, matchLengthSec: 600 })));
    await Promise.all(clients.map((client, i) => client.selectSide(i < teamSize ? "USA" : "GERMANY")));
    const snapshots = await Promise.all(clients.map((client) => client.load()));
    if (!snapshots[0]?.soldiers?.length || snapshots[0].mapId !== mapId) throw new Error("Unexpected human match snapshot");
    return { clients, snapshot: snapshots[0] };
  } catch (error) {
    clients.forEach((client) => client.close());
    throw error;
  }
}

export async function openSoloTestMatch(server: URL, soloMode: Exclude<TestMode, "human_1v1">) {
  const client = new GameplayTestClient(server);
  try {
    await client.hello({ soloMode });
    await client.selectSide();
    const snapshot = await client.load();
    if (!snapshot.soldiers?.length) throw new Error("Empty solo match snapshot");
    return { clients: [client], snapshot };
  } catch (error) {
    client.close();
    throw error;
  }
}
