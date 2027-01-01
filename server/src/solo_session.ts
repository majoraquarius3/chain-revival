import type { WebSocket } from "ws";
import { randomUUID } from "node:crypto";
import { PLAN_ATTACK_CENTER, PLAN_DEFEND } from "./ai_plan";
import { devGuestsAllowed, isValidDevGuestId } from "./dev_lobby";
import { LocalMatch } from "./match";
import { handlePrivateMatchCommand } from "./private_match_commands";
import { guestSessions } from "./guest_sessions";
import { onlineModeEvents } from "./online_mode_events";
import { getUserId } from "./supabase_auth";
import { getPlayerFlags } from "./supabase_client";
import { parseSurvivalDifficulty } from "./survival_waves";
import { TEAM_GERMANY, TEAM_USA } from "./types";

type Request = Record<string, unknown>;
const configuredLimit = Number(process.env.MAX_ONLINE_SOLO_SESSIONS ?? "8");
const MAX_SESSIONS = Number.isInteger(configuredLimit) && configuredLimit >= 0 && configuredLimit <= 64
  ? configuredLimit : 8;
const READY_TIMEOUT_MS = 45_000;
const MODES = {
  survival: { map: "ff_farm_survival", label: "Survival", plan: PLAN_ATTACK_CENTER, survival: true },
  bot_1v1: { map: "ff_farm", label: "1v1 vs AI", plan: PLAN_DEFEND, survival: false },
} as const;
const activeSessions = new Set<SoloSession>();
const activePlayers = new Set<string>();

/** An isolated, unranked match. It never enters public side/lobby bookkeeping. */
export class SoloSession {
  private match: LocalMatch | null = null;
  private playerKey: string | null = null;
  private closed = false;
  private readyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly ws: WebSocket, private readonly clientId: string) {}

  async start(hello: Request): Promise<void> {
    if (hello.soloMode !== "survival" && hello.soloMode !== "bot_1v1") {
      this.reject("That online mode is not available on this server.");
      return;
    }
    const mode = MODES[hello.soloMode];
    // Older clients cannot render new squads. Keep their original one-wave match.
    const survivalDifficulty = parseSurvivalDifficulty(hello.survivalDifficulty);
    if ("survivalDifficulty" in hello && (!mode.survival || !survivalDifficulty)) {
      this.reject("Choose a valid Survival difficulty.");
      return;
    }
    if (activeSessions.size >= MAX_SESSIONS) {
      this.reject("All online solo slots are busy. Try again shortly.");
      return;
    }
    activeSessions.add(this);
    this.readyTimer = setTimeout(() => this.reject("Online match loading timed out."), READY_TIMEOUT_MS);
    this.readyTimer.unref();
    let userId: string | null = null;
    let playerKey: string;
    const guestId = typeof hello.devGuestId === "string" ? hello.devGuestId : "";
    if ("guestToken" in hello) {
      const guest = !hello.authToken && !guestId && guestSessions.verify(hello.guestToken);
      if (!guest) {
        this.reject("Your guest session is unavailable. Return to the menu and try again.");
        return;
      }
      playerKey = guest.id;
    } else if (guestId) {
      if (!devGuestsAllowed() || !isValidDevGuestId(guestId) || hello.authToken) {
        this.reject("Dev guests are not available for this session.");
        return;
      }
      playerKey = guestId;
    } else {
      userId = typeof hello.authToken === "string" ? getUserId(hello.authToken) : null;
      if (!userId) {
        this.reject("Sign in to play online.");
        return;
      }
      // Bound the reservation if the account backend stops responding.
      let profileTimer: ReturnType<typeof setTimeout> | undefined;
      const flags = await Promise.race([
        getPlayerFlags(userId),
        new Promise<null>(resolve => { profileTimer = setTimeout(() => resolve(null), 4500); }),
      ]).finally(() => clearTimeout(profileTimer));
      if (this.closed || this.ws.readyState !== this.ws.OPEN) return;
      if (!flags) {
        this.reject("Could not verify your player profile. Please try again.");
        return;
      }
      if (flags.is_banned) {
        this.reject(flags.ban_reason ?? "This account is banned.");
        return;
      }
      playerKey = userId;
    }
    if (activePlayers.has(playerKey)) {
      this.reject("You already have an online solo match open.");
      return;
    }
    this.playerKey = playerKey;
    activePlayers.add(playerKey);
    try {
      const match = new LocalMatch(mode.map, {
        matchId: "solo-" + randomUUID(), singlePlayerTeam: TEAM_USA, survival: mode.survival,
        survivalDifficulty: survivalDifficulty ?? undefined,
      });
      this.match = match;
      match.setupAi({ aiTeams: [TEAM_GERMANY], plans: { [TEAM_GERMANY]: mode.plan } });
      match.onMatchEnded = info => {
        this.releaseSlot();
        if (info.survivalScore !== undefined && info.survivalWave !== undefined) {
          onlineModeEvents.emit("survival-completed", {
            runId: info.dbMatchId, userId, score: info.survivalScore, wave: info.survivalWave,
            details: info.survivalDetails,
          });
        }
      };
      match.attachClient(this.clientId, this.ws);
      this.send({ type: "welcome", message: `Private online ${mode.label}`, matchId: match.matchId, clientId: this.clientId, teamSize: 1 });
      this.send({ type: "side_assigned", side: "USA", teamId: TEAM_USA, matchId: match.matchId });
      match.setClientTeam(this.clientId, TEAM_USA);
      this.send({ type: "match_ready" });
      match.sendSnapshot(this.ws);
    } catch (err) {
      console.error("[Solo] Could not start match:", err);
      this.reject("Could not create the solo match. Please try again.");
    }
  }

  handle(message: Request): void {
    const match = this.match;
    if (!match) return;
    if (message.type === "survival_retreat") {
      match.requestSurvivalRetreat(this.clientId);
      return;
    }
    if (message.type === "leave_match") {
      this.dispose();
      this.ws.close(1000, "Left solo match");
      return;
    }
    if (message.type === "client_ready") {
      this.clearReadyTimer();
      match.handleClientReady(this.clientId);
      return;
    }
    if (message.type === "join_match") {
      match.sendSnapshot(this.ws);
      return;
    }
    if (message.type === "ping") {
      this.send({ type: "pong", serverTime: Date.now(), echoTimestamp: message.echoTimestamp });
      return;
    }
    handlePrivateMatchCommand(match, this.clientId, message);
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.clearReadyTimer();
    this.releaseSlot();
    this.match?.dispose();
    this.match = null;
  }

  private clearReadyTimer(): void {
    if (this.readyTimer) {
      clearTimeout(this.readyTimer);
      this.readyTimer = null;
    }
  }

  private releaseSlot(): void {
    activeSessions.delete(this);
    if (this.playerKey) activePlayers.delete(this.playerKey);
    this.playerKey = null;
  }

  private reject(reason: string): void {
    this.send({ type: "solo_rejected", reason });
    this.dispose();
    this.ws.close(1008, "Solo match unavailable");
  }

  private send(payload: unknown): void {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(JSON.stringify(payload));
  }
}
