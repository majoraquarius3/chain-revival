import { randomBytes, randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import { guestSessions } from "./guest_sessions";
import { LocalMatch } from "./match";
import { handlePrivateMatchCommand } from "./private_match_commands";
import { TEAM_GERMANY, TEAM_USA, teamIdToSide } from "./types";

const MAX_ROOMS = 8;
const WAITING_MS = 5 * 60_000;
const RECONNECT_MS = 30_000;
type Message = Record<string, unknown>;
type Seat = {
  id: string; ws: WebSocket; clientId: string; teamId: number;
  reconnectTimer?: ReturnType<typeof setTimeout>;
  heartbeat?: ReturnType<typeof setInterval>;
};

const rooms = new Map<string, GuestRoom>();
const occupied = new Map<string, GuestRoom>();

function send(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
}

function reject(ws: WebSocket, reason: string): null {
  send(ws, { type: "guest_rejected", reason });
  setTimeout(() => ws.close(1008, "Guest room unavailable"), 500).unref();
  return null;
}

/** Invite-only Farm Fight 1v1. No public lobby or persistent player bookkeeping. */
export function enterGuestRoom(ws: WebSocket, clientId: string, hello: Message): GuestRoom | null {
  const guest = !hello.authToken && !hello.devGuestId && guestSessions.verify(hello.guestToken);
  if (!guest) return reject(ws, "Your guest session is unavailable. Return to the menu and try again.");
  const code = typeof hello.guestRoom === "string" ? hello.guestRoom : "";
  const existing = occupied.get(guest.id);
  if (hello.guestReconnect === true) {
    if (existing?.code === code && existing.resume(guest.id, ws, clientId)) return existing;
    return reject(ws, "Your previous guest seat is no longer available.");
  }
  if (existing) return reject(ws, "You already have a guest room open.");
  let room: GuestRoom | undefined;
  if (code === "host") {
    if (rooms.size >= MAX_ROOMS) return reject(ws, "All guest rooms are busy. Try again shortly.");
    let roomCode: string;
    do { roomCode = randomBytes(8).toString("hex").toUpperCase(); } while (rooms.has(roomCode));
    room = new GuestRoom(roomCode);
    rooms.set(roomCode, room);
  } else {
    room = rooms.get(code.toUpperCase());
    if (!room || room.seats.size !== 1) return reject(ws, "That guest room is closed, full, or the code is incorrect.");
  }
  room.add({ id: guest.id, ws, clientId, teamId: room.seats.size === 0 ? TEAM_USA : TEAM_GERMANY });
  return room;
}

export class GuestRoom {
  readonly seats = new Map<string, Seat>();
  private waiting = setTimeout(() => this.close("Guest room expired while waiting for a player."), WAITING_MS);
  private match: LocalMatch | null = null;

  constructor(readonly code: string) { this.waiting.unref(); }

  add(seat: Seat): void {
    this.seats.set(seat.clientId, seat);
    occupied.set(seat.id, this);
    this.monitor(seat);
    send(seat.ws, { type: "guest_room", code: this.code });
    if (this.seats.size !== 2) return;
    clearTimeout(this.waiting);
    try {
      this.match = new LocalMatch("ff_farm", { matchId: "guest-" + randomUUID(), unranked: true });
      this.match.onMatchEnded = () => this.close();
      for (const player of this.seats.values()) this.welcome(player);
    } catch (err) {
      console.error("[GuestRoom] Match creation failed:", err);
      this.close("Could not start the guest match.");
    }
  }

  resume(id: string, ws: WebSocket, clientId: string): boolean {
    const seat = [...this.seats.values()].find(player => player.id === id);
    if (!seat || !this.match || this.match.matchPhase === "ended") return false;
    this.seats.delete(seat.clientId);
    this.match.removeClient(seat.clientId);
    clearTimeout(seat.reconnectTimer);
    clearInterval(seat.heartbeat);
    seat.ws.terminate(); // A stale socket may still look connected after a drop.
    const next = { id, ws, clientId, teamId: seat.teamId };
    this.seats.set(clientId, next);
    this.monitor(next);
    this.welcome(next, true);
    this.notifyOpponent(next, { type: "player_reconnected", side: teamIdToSide(seat.teamId) });
    return true;
  }

  private monitor(seat: Seat): void {
    let alive = true;
    seat.ws.on("pong", () => { alive = true; });
    seat.heartbeat = setInterval(() => {
      if (!alive) { seat.ws.terminate(); return; }
      alive = false;
      if (seat.ws.readyState === seat.ws.OPEN) seat.ws.ping();
    }, 10_000);
    seat.heartbeat.unref();
  }

  private notifyOpponent(seat: Seat, payload: unknown): void {
    for (const other of this.seats.values()) if (other !== seat) send(other.ws, payload);
  }

  private welcome(seat: Seat, reconnected = false): void {
    const match = this.match!;
    match.attachClient(seat.clientId, seat.ws);
    send(seat.ws, { type: "welcome", message: "Unranked guest match", clientId: seat.clientId,
      matchId: match.matchId, teamSize: 1, reconnected });
    send(seat.ws, { type: "side_assigned", side: teamIdToSide(seat.teamId), teamId: seat.teamId, matchId: match.matchId });
    match.setClientTeam(seat.clientId, seat.teamId);
    send(seat.ws, { type: "match_ready" });
    match.sendSnapshot(seat.ws);
  }

  handle(clientId: string, message: Message): void {
    const seat = this.seats.get(clientId);
    if (!seat) return;
    const match = this.match;
    if (message.type === "leave_match") { this.leave(clientId); return; }
    if (message.type === "ping") { send(seat.ws, { type: "pong", serverTime: Date.now() }); return; }
    if (!match) return;
    if (message.type === "client_ready") { match.handleClientReady(clientId); return; }
    if (message.type === "join_match") { match.sendSnapshot(seat.ws); return; }
    handlePrivateMatchCommand(match, clientId, message);
  }

  disconnect(clientId: string): void {
    const seat = this.seats.get(clientId);
    if (!seat) return;
    if (!this.match) { this.close("The host closed the guest room."); return; }
    clearInterval(seat.heartbeat);
    this.match.removeClient(clientId);
    this.notifyOpponent(seat, { type: "player_disconnected", side: teamIdToSide(seat.teamId),
      reconnectWindowSec: RECONNECT_MS / 1000 });
    seat.reconnectTimer = setTimeout(() => this.leave(clientId), RECONNECT_MS);
    seat.reconnectTimer.unref();
  }

  leave(clientId: string): void {
    const seat = this.seats.get(clientId);
    if (!seat) return;
    const match = this.match;
    if (match) match.forceEndMatchForfeit(seat.teamId);
    else this.close("The host closed the guest room.");
  }

  private close(reason?: string): void {
    clearTimeout(this.waiting);
    rooms.delete(this.code);
    for (const seat of this.seats.values()) {
      occupied.delete(seat.id);
      clearTimeout(seat.reconnectTimer);
      clearInterval(seat.heartbeat);
      if (reason) reject(seat.ws, reason);
    }
    this.seats.clear();
    this.match?.dispose();
    this.match = null;
  }
}
