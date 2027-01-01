/**
 * One local multiplayer match. Server owns GameState and the sim clock.
 *
 * Clock lifecycle (not a player-facing pause menu):
 * - created → running immediately (match exists before either client joins)
 * - running: consumeRealtime → fixed ticks → movement + sim timers
 * - paused: infrastructure only (tests / future host pause). Not wired to UI.
 * - ended: clock stop(); no further GameState ticks
 *
 * Connecting/disconnecting clients does not create or reset the clock.
 * setInterval is only a wake — gameplay steps come from monotonic elapsed time.
 */

import { randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import {
  executeFace,
  executeFireAt,
  executeFireControl,
  executeMove,
  executePosition,
  processMovementTick,
  toFaceResultPayload,
  toFireAtResultPayload,
  toFireControlResultPayload,
  toMoveResultPayload,
  toPositionResultPayload,
} from "./action_resolver";
import { COMBAT_SCAN_TICKS } from "./perception";
import { processCombatTick } from "./combat_system";
import {
  executeGrenade,
  processGrenadeExplosions,
  recoverStunTick,
  type GrenadeExplosionPayload,
} from "./grenade_system";
import { AiCommanderFramework, type AiFrameworkOptions } from "./ai_commander_framework";
import {
  processTick as processScenarioTick,
  retreatSurvival,
  onSoldierKilled as scenarioOnKill,
  totalPoints,
  endCauseMessage,
  winnerDisplayName,
  WINNER_USA,
  WINNER_GERMANY,
  WINNER_DRAW,
  END_CAUSE_FORFEIT,
  END_CAUSE_RETREAT,
} from "./scenario_rules";
import { SurvivalWaves, type SurvivalDifficulty } from "./survival_waves";
import type { SurvivalRunDetails } from "./survival_run_details";
import { PLAN_ATTACK_CENTER } from "./ai_plan";
import { GameState } from "./game_state";
import { MapData } from "./map_data";
import type { ClockPumpResult } from "./simulation_clock";
import {
  DEFAULT_MAP_ID,
  MATCH_ID,
  TEAM_USA,
  TEAM_GERMANY,
  type FaceCommandIntent,
  type FireAtCommandIntent,
  type FireControlCommandIntent,
  type GrenadeCommandIntent,
  type MoveCommandIntent,
  type MovementTickPayload,
  type PositionCommandIntent,
  type TargetSyncPayload,
  type Vec2i,
  type CombatShotsPayload,
  type VisibilityUpdatePayload,
} from "./types";
import { ReplayRecorder, type ReplayData } from "./replay_recorder";
import { MatchDiagnostics, localDiagnosticSink, type DiagnosticSink } from "./match_diagnostics";

// Set SERVER_BUILD_ID to a public release label or short commit SHA at deploy time.
const configuredBuildId = process.env.SERVER_BUILD_ID?.trim() ?? "";
const serverBuild = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(configuredBuildId)
  ? configuredBuildId : undefined;

export type MatchPhase = "created" | "running" | "paused" | "ended";

// -- Prestige Points constants (Phase 13) --
const PP_WIN_BONUS   = 100;
const PP_DRAW_BONUS  = 40;
const PP_PER_KILL    = 4;   // matches client KILL_POINTS * GPP_TO_PP
const PP_PER_TERRAIN = 1;   // matches client SPEC_AREA_POINTS

function calculatePP(won: boolean, draw: boolean, kills: number, terrainPoints: number): number {
  let pp = 0;
  if (won)       pp += PP_WIN_BONUS;
  else if (draw) pp += PP_DRAW_BONUS;
  pp += kills * PP_PER_KILL;
  pp += terrainPoints * PP_PER_TERRAIN;
  return pp;
}

/** Fired when a match ends. index.ts uses this to record results in Supabase. */
export interface MatchEndedInfo {
  matchId: string;
  dbMatchId: string;
  mapId: string;
  teamSize: number;
  durationMs: number;
  winner: number;
  endCause: number;
  usaKillPoints: number;
  usaTerrainPoints: number;
  usaTotalPoints: number;
  germanyKillPoints: number;
  germanyTerrainPoints: number;
  germanyTotalPoints: number;
  usaKills: number;
  germanyKills: number;
  usaPPEarned: number;
  germanyPPEarned: number;
  /** clientId -> teamId for all connected clients */
  clientTeams: Map<string, number | null>;
  replayData: ReplayData | null;
  survivalScore?: number;
  survivalWave?: number;
  survivalDetails?: SurvivalRunDetails;
}

export type OnMatchEndedCallback = (info: MatchEndedInfo) => void;

export interface MatchOptions {
  /** Production default true. Tests pass false and call advanceRealtime. */
  startDriver?: boolean;
  /** Override scenario time in seconds (default 900 = 15 min). */
  scenarioTimeSec?: number;
  /** A private single-player match uses this human side in place of two connected teams. */
  singlePlayerTeam?: number;
  matchId?: string;
  survival?: boolean;
  survivalDifficulty?: SurvivalDifficulty;
  unranked?: boolean;
  /** Injected only by local tests/benchmarks. Not a network option. */
  diagnosticSink?: DiagnosticSink;
}

const DIAG_INTERVAL_MSEC = 5000;

export interface MatchClient {
  clientId: string;
  ws: WebSocket;
  teamId: number | null;
}

export class LocalMatch {
  readonly matchId: string;
  private readonly singlePlayerTeam: number | null;
  private readonly survival: boolean;
  private readonly survivalWaves: SurvivalWaves | null;
  private readonly survivalDifficulty: SurvivalDifficulty | null;
  private readonly unranked: boolean;
  readonly dbMatchId: string;
  readonly gameState: GameState;
  private readonly clients = new Map<string, MatchClient>();
  private tickTimer: NodeJS.Timeout | null = null;
  private lastPumpHrTime: bigint | null = null;
  // Explicitly opt in on disposable development/staging servers only.
  private readonly testTiming = process.env.GAMEPLAY_TEST_METRICS === "1" && process.env.ALLOW_DEV_GUESTS === "1"
    ? { pumpCount: 0, latePumps: 0, catchupTicks: 0, discardedMsec: 0 }
    : null;
  private lastDiagMsec = 0;
  private phase: MatchPhase = "created";
  snapshotSends = 0;
  movementTickSends = 0;
  visibilitySends = 0;
  private aiFramework: AiCommanderFramework | null = null;
  private readonly replay = new ReplayRecorder();
  private diagnostics: MatchDiagnostics | null = null;
  private diagnosticAttempted = false;
  private readonly diagnosticSink?: DiagnosticSink;

  private waitForBothSides = true;
  private matchStarted = false;
  private deploymentRemainingSec = 0;
  private static readonly DEPLOYMENT_TIME_SEC = 15;
  private static readonly CLIENT_READY_TIMEOUT_MS = 60_000;
  private readyClients: Set<string> = new Set();
  private clientReadyTimer: ReturnType<typeof setTimeout> | null = null;

  /** Set by index.ts to record match results in Supabase. */
  onMatchEnded: OnMatchEndedCallback | null = null;
  onMatchStarted: (() => void) | null = null;

  constructor(mapId = DEFAULT_MAP_ID, options: MatchOptions = {}) {
    this.dbMatchId = randomUUID();
    this.diagnosticSink = options.diagnosticSink ?? localDiagnosticSink();
    this.matchId = options.matchId ?? MATCH_ID;
    this.singlePlayerTeam = options.singlePlayerTeam ?? null;
    this.survival = options.survival === true;
    this.unranked = options.unranked === true || this.singlePlayerTeam !== null;
    const map = MapData.loadFromRepo(mapId);
    this.gameState = new GameState(map, options.scenarioTimeSec, this.matchId);
    this.survivalDifficulty = this.survival ? options.survivalDifficulty ?? null : null;
    this.survivalWaves = this.survival && options.survivalDifficulty
      ? new SurvivalWaves(this.gameState, options.survivalDifficulty)
      : null;
    this.replay.captureInitialState(this.gameState);
    // Start paused, waiting for both sides to connect.
    this.phase = "created";
    this.waitForBothSides = true;
    this.matchStarted = false;
    if (options.startDriver === false) {
      // Tests manage the clock directly.
      this.waitForBothSides = false;
      this.phase = "running";
    }
    console.log(
      "Match %s created map=%s soldiers=%d tickHz=%d (waiting for both sides)",
      this.matchId,
      map.mapId,
      this.gameState.soldiers.length,
      this.gameState.clock.tickHz,
    );
  }

  get matchPhase(): MatchPhase {
    return this.phase;
  }

  get clock() {
    return this.gameState.clock;
  }

  get clientCount(): number {
    return this.clients.size;
  }

  setScenarioTime(sec: number): void {
    if (this.phase !== "created") return;
    this.gameState.scenario.scenarioTimeSec = sec;
    this.gameState.scenario.timeRemainingSec = sec;
  }

  attachClient(clientId: string, ws: WebSocket): void {
    this.clients.set(clientId, { clientId, ws, teamId: null });
  }

  setClientTeam(clientId: string, teamId: number): void {
    const client = this.clients.get(clientId);
    if (client !== undefined) {
      client.teamId = teamId;
    }
    this.checkBothSidesReady();
  }

  private checkBothSidesReady(): void {
    if (!this.waitForBothSides || this.matchStarted) {
      return;
    }
    let hasUsa = false;
    let hasGermany = false;
    for (const client of this.clients.values()) {
      if (client.teamId === 1) hasUsa = true;
      if (client.teamId === 2) hasGermany = true;
    }
    const hasRequiredPlayers = this.singlePlayerTeam === null
      ? hasUsa && hasGermany
      : this.singlePlayerTeam === TEAM_USA ? hasUsa : hasGermany;
    if (hasRequiredPlayers) {
      this.matchStarted = true;
      console.log(this.singlePlayerTeam === null
        ? "Both sides connected — waiting for clients to finish loading…"
        : "Solo player connected — waiting for client to finish loading…");
      this.broadcast({
        type: "match_starting",
        matchId: this.matchId,
        message: this.survivalWaves ? "Survival is ready." : this.singlePlayerTeam === null
          ? "Both sides connected. Deploy your soldiers!" : "Deploy your soldiers!",
        deploymentTimeSec: this.survivalWaves ? 0 : LocalMatch.DEPLOYMENT_TIME_SEC,
      });
      this.checkAllClientsReady();
      if (this.phase === "created") {
        this.clientReadyTimer = setTimeout(() => {
          this.forceStartDeployment();
        }, LocalMatch.CLIENT_READY_TIMEOUT_MS);
      }
    }
  }

  handleClientReady(clientId: string): void {
    const client = this.clients.get(clientId);
    if (client === undefined || client.teamId === null) {
      return;
    }
    this.readyClients.add(clientId);
    console.log("Client ready: %s (team %d) — %d/%d", clientId, client.teamId, this.readyClients.size, this.clients.size);
    this.checkAllClientsReady();
  }

  private checkAllClientsReady(): void {
    if (this.phase !== "created" || !this.matchStarted) {
      return;
    }
    for (const client of this.clients.values()) {
      if (client.teamId !== null && !this.readyClients.has(client.clientId)) {
        return;
      }
    }
    if (this.clientReadyTimer) {
      clearTimeout(this.clientReadyTimer);
      this.clientReadyTimer = null;
    }
    this.deploymentRemainingSec = this.survivalWaves ? 0 : LocalMatch.DEPLOYMENT_TIME_SEC;
    this.phase = "running";
    this.startDriver();
    this.onMatchStarted?.();
    console.log("All clients ready — deployment phase (%ds)!", this.deploymentRemainingSec);
    if (this.survivalWaves) {
      this.broadcast({ type: "deployment_ended", matchId: this.matchId, simMsec: this.clock.getTicksMsec() });
    }
  }

  private forceStartDeployment(): void {
    this.clientReadyTimer = null;
    if (this.phase !== "created" || !this.matchStarted) {
      return;
    }
    const assigned = [...this.clients.values()].filter(c => c.teamId !== null).length;
    console.log("Client-ready timeout (%ds) — starting deployment with %d/%d ready",
      LocalMatch.CLIENT_READY_TIMEOUT_MS / 1000, this.readyClients.size, assigned);
    this.deploymentRemainingSec = this.survivalWaves ? 0 : LocalMatch.DEPLOYMENT_TIME_SEC;
    this.phase = "running";
    this.startDriver();
    this.onMatchStarted?.();
  }

  removeClient(clientId: string): void {
    this.clients.delete(clientId);
  }

  /** Stop an abandoned private match without recording it as a completed result. */
  dispose(): void {
    this.diagnostics?.finish(this.gameState, "abandoned");
    if (this.clientReadyTimer) {
      clearTimeout(this.clientReadyTimer);
      this.clientReadyTimer = null;
    }
    this.stopDriver();
    this.clock.stop();
    this.phase = "ended";
    this.clients.clear();
  }

  sendSnapshot(ws: WebSocket): void {
    this.snapshotSends += 1;
    ws.send(JSON.stringify({
      ...this.gameState.getSnapshot(this.phase),
      ...(this.survivalWaves ? { survival: this.survivalWaves.status() } : {}),
      deploymentComplete: this.phase === "running" && this.deploymentRemainingSec <= 0,
      deployTimeRemainingSec: this.deploymentRemainingSec,
    }));
  }

  pauseSimulation(): void {
    if (this.phase === "ended") {
      return;
    }
    this.phase = "paused";
    this.clock.pause();
  }

  resumeSimulation(): void {
    if (this.phase !== "paused") {
      return;
    }
    this.phase = "running";
    this.clock.resume();
    this.lastPumpHrTime = process.hrtime.bigint();
  }

  endMatch(): void {
    this.phase = "ended";
    if (this.clientReadyTimer) {
      clearTimeout(this.clientReadyTimer);
      this.clientReadyTimer = null;
    }
    this.clock.stop();
    this.gameState.timers.clear();
    this.stopDriver();
    this.diagnostics?.finish(this.gameState, "abandoned");
  }

  /**
   * Force-end the match due to a player disconnect or kick.
   * The remaining side wins by forfeit. Broadcasts match_ended to remaining clients.
   */
  forceEndMatchForfeit(disconnectedTeamId: number): void {
    if (this.phase === "ended") return;
    this.phase = "ended";

    const winner = disconnectedTeamId === TEAM_USA ? WINNER_GERMANY : WINNER_USA;
    const isDraw = false;
    const usaWon = winner === WINNER_USA;
    const germanyWon = winner === WINNER_GERMANY;

    const usaKills = this.gameState.scenario.killCounts[1] ?? 0;
    const germanyKills = this.gameState.scenario.killCounts[2] ?? 0;
    const usaTerrainPts = this.gameState.scenario.terrainPoints[1] ?? 0;
    const germanyTerrainPts = this.gameState.scenario.terrainPoints[2] ?? 0;

    const usaPPEarned = this.unranked ? 0 : calculatePP(usaWon, isDraw, usaKills, usaTerrainPts);
    const germanyPPEarned = this.unranked ? 0 : calculatePP(germanyWon, isDraw, germanyKills, germanyTerrainPts);

    this.broadcast({
      type: "match_ended",
      matchId: this.matchId,
      simMsec: this.clock.getTicksMsec(),
      endCause: END_CAUSE_FORFEIT,
      winner,
      endCauseMessage: "The mission ended because a player disconnected.",
      winnerMessage: winnerDisplayName(winner),
      usaKillPoints: this.gameState.scenario.killPoints[1] ?? 0,
      usaTerrainPoints: usaTerrainPts,
      usaTotalPoints: totalPoints(this.gameState.scenario, 1),
      germanyKillPoints: this.gameState.scenario.killPoints[2] ?? 0,
      germanyTerrainPoints: germanyTerrainPts,
      germanyTotalPoints: totalPoints(this.gameState.scenario, 2),
      usaKills,
      germanyKills,
      usaPPEarned,
      germanyPPEarned,
      timeRemainingSec: this.gameState.scenario.timeRemainingSec,
    });
    this.stopDriver();
    this.diagnostics?.finish(this.gameState, "forfeit", END_CAUSE_FORFEIT);

    if (this.onMatchEnded) {
      const clientTeams = new Map<string, number | null>();
      for (const [cid, mc] of this.clients) {
        clientTeams.set(cid, mc.teamId);
      }
      this.onMatchEnded({
        matchId: this.matchId,
        dbMatchId: this.dbMatchId,
        mapId: this.gameState.map.mapId,
        teamSize: 0,
        durationMs: this.clock.getTicksMsec(),
        winner,
        endCause: END_CAUSE_FORFEIT,
        usaKillPoints: this.gameState.scenario.killPoints[1] ?? 0,
        usaTerrainPoints: usaTerrainPts,
        usaTotalPoints: totalPoints(this.gameState.scenario, 1),
        germanyKillPoints: this.gameState.scenario.killPoints[2] ?? 0,
        germanyTerrainPoints: germanyTerrainPts,
        germanyTotalPoints: totalPoints(this.gameState.scenario, 2),
        usaKills,
        germanyKills,
        usaPPEarned,
        germanyPPEarned,
        clientTeams,
        replayData: this.replay.getReplayData(),
      });
    }
  }

  /**
   * Testable pump: feed measured real elapsed msec (not Date.now gameplay delta).
   * Production driver uses process.hrtime.bigint() the same way.
   */
  advanceRealtime(elapsedMsec: number): ClockPumpResult {
    if (this.phase !== "running" || !this.clock.isRunning()) {
      return { steps: 0, discardedMsec: 0, capped: false };
    }
    return this.clock.consumeRealtime(elapsedMsec, (tickId, tickMsec) => {
      this.simulationTick(tickId, tickMsec);
    });
  }

  handleMove(clientId: string, intent: MoveCommandIntent): void {
    if (this.phase === "ended") {
      this.sendTo(clientId, {
        type: "move_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Match has ended.",
        moveOrders: [],
        movementHalts: [],
        stanceTransitionOrders: [],
        soldierUpdates: [],
      });
      return;
    }
    const client = this.clients.get(clientId);
    if (client === undefined || client.teamId === null) {
      this.sendTo(clientId, {
        type: "move_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Join a side before issuing orders.",
        moveOrders: [],
        movementHalts: [],
        stanceTransitionOrders: [],
        soldierUpdates: [],
      });
      return;
    }
    if (intent.matchId && intent.matchId !== this.matchId) {
      this.sendTo(clientId, {
        type: "move_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Unknown match.",
        moveOrders: [],
        movementHalts: [],
        stanceTransitionOrders: [],
        soldierUpdates: [],
      });
      return;
    }

    const deploymentLocked = this.deploymentRemainingSec > 0;
    const result = executeMove(this.gameState, intent, client.teamId, deploymentLocked);
    const payload = toMoveResultPayload(this.matchId, intent.requestId, result);
    this.broadcast(payload);
    console.log(
      "Move %s team=%d soldier=%d success=%s",
      intent.requestId,
      intent.teamId,
      intent.soldierId,
      result.success,
    );
  }

  handleFace(clientId: string, intent: FaceCommandIntent): void {
    if (this.phase === "ended") {
      this.sendTo(clientId, {
        type: "face_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Match has ended.",
        faceUpdates: [],
      });
      return;
    }
    const client = this.clients.get(clientId);
    if (client === undefined || client.teamId === null) {
      this.sendTo(clientId, {
        type: "face_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Join a side before issuing orders.",
        faceUpdates: [],
      });
      return;
    }
    if (intent.matchId && intent.matchId !== this.matchId) {
      this.sendTo(clientId, {
        type: "face_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Unknown match.",
        faceUpdates: [],
      });
      return;
    }
    const result = executeFace(this.gameState, intent, client.teamId);
    this.broadcast(toFaceResultPayload(this.matchId, intent.requestId, result));
    console.log(
      "Face %s team=%d soldier=%d success=%s",
      intent.requestId,
      client.teamId,
      intent.soldierId,
      result.success,
    );
  }

  handlePosition(clientId: string, intent: PositionCommandIntent): void {
    if (this.phase === "ended") {
      this.sendTo(clientId, {
        type: "position_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Match has ended.",
        positionState: 0,
        movementHalts: [],
        stanceTransitionOrders: [],
        soldierUpdates: [],
      });
      return;
    }
    const client = this.clients.get(clientId);
    if (client === undefined || client.teamId === null) {
      this.sendTo(clientId, {
        type: "position_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Join a side before issuing orders.",
        positionState: 0,
        movementHalts: [],
        stanceTransitionOrders: [],
        soldierUpdates: [],
      });
      return;
    }
    if (intent.matchId && intent.matchId !== this.matchId) {
      this.sendTo(clientId, {
        type: "position_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Unknown match.",
        positionState: 0,
        movementHalts: [],
        stanceTransitionOrders: [],
        soldierUpdates: [],
      });
      return;
    }
    const result = executePosition(this.gameState, intent, client.teamId);
    this.broadcast(toPositionResultPayload(this.matchId, intent.requestId, result));
    console.log(
      "Position %s team=%d soldier=%d success=%s",
      intent.requestId,
      client.teamId,
      intent.soldierId,
      result.success,
    );
  }

  handleFireControl(clientId: string, intent: FireControlCommandIntent): void {
    if (this.phase === "ended") {
      this.sendTo(clientId, {
        type: "fire_control_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Match has ended.",
        syncFireAtUi: false,
        targetUpdates: [],
      });
      return;
    }
    const client = this.clients.get(clientId);
    if (client === undefined || client.teamId === null) {
      this.sendTo(clientId, {
        type: "fire_control_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Join a side before issuing orders.",
        syncFireAtUi: false,
        targetUpdates: [],
      });
      return;
    }
    if (intent.matchId && intent.matchId !== this.matchId) {
      this.sendTo(clientId, {
        type: "fire_control_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Unknown match.",
        syncFireAtUi: false,
        targetUpdates: [],
      });
      return;
    }
    const result = executeFireControl(this.gameState, intent, client.teamId);
    this.broadcast(toFireControlResultPayload(this.matchId, intent.requestId, result));
  }

  handleFireAt(clientId: string, intent: FireAtCommandIntent): void {
    if (this.phase === "ended") {
      this.sendTo(clientId, {
        type: "fire_at_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Match has ended.",
        syncFireAtUi: false,
        movementHalts: [],
        faceUpdates: [],
        targetUpdates: [],
      });
      return;
    }
    const client = this.clients.get(clientId);
    if (client === undefined || client.teamId === null) {
      this.sendTo(clientId, {
        type: "fire_at_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Join a side before issuing orders.",
        syncFireAtUi: false,
        movementHalts: [],
        faceUpdates: [],
        targetUpdates: [],
      });
      return;
    }
    if (intent.matchId && intent.matchId !== this.matchId) {
      this.sendTo(clientId, {
        type: "fire_at_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Unknown match.",
        syncFireAtUi: false,
        movementHalts: [],
        faceUpdates: [],
        targetUpdates: [],
      });
      return;
    }
    const result = executeFireAt(this.gameState, intent, client.teamId);
    this.broadcast(toFireAtResultPayload(this.matchId, intent.requestId, result));
  }

  /** Enable AI for the specified teams. Call after match creation. */
  setupAi(options: AiFrameworkOptions): void {
    this.aiFramework = new AiCommanderFramework(payload => this.broadcast(payload));
    this.aiFramework.setup(this.gameState, { ...options, pressObjectiveWithoutContact: this.survival });
    if (this.survivalWaves) this.aiFramework.scopeInitialSurvivalFireteam(this.gameState,
      options.plans?.[TEAM_GERMANY] ?? PLAN_ATTACK_CENTER);
  }

  handleGrenade(clientId: string, intent: GrenadeCommandIntent): void {
    if (this.phase === "ended") {
      this.sendTo(clientId, {
        type: "grenade_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Match has ended.",
        throwerTeamId: intent.teamId,
        throwerId: intent.soldierId,
        targetCell: intent.targetCell,
        grenadeCount: 0,
        facing: { x: 0, y: 0 },
      });
      return;
    }
    const client = this.clients.get(clientId);
    if (client === undefined || client.teamId === null) {
      this.sendTo(clientId, {
        type: "grenade_result",
        matchId: this.matchId,
        requestId: intent.requestId,
        success: false,
        statusMessage: "Join a side before issuing orders.",
        throwerTeamId: intent.teamId,
        throwerId: intent.soldierId,
        targetCell: intent.targetCell,
        grenadeCount: 0,
        facing: { x: 0, y: 0 },
      });
      return;
    }
    const result = executeGrenade(this.gameState, intent, client.teamId);
    if (result.success) this.broadcast(result);
    else this.sendTo(clientId, result);
  }

  /**
   * One authoritative sim step. Movement (and later combat/AI) plug in here.
   * Does not broadcast the full GameState.
   */
  simulationTick(tickId: number, _tickMsec: number): void {
    if (this.diagnosticSink && !this.diagnosticAttempted) {
      this.diagnosticAttempted = true;
      this.diagnostics = MatchDiagnostics.start(this.dbMatchId, this.gameState,
        this.survival ? "survival" : this.singlePlayerTeam !== null ? "bot_1v1" :
          this.unranked ? "guest_multiplayer" : "multiplayer",
        this.diagnosticSink, this.survivalDifficulty);
    }
    const recovered = recoverStunTick(this.gameState);
    if (recovered.length > 0) {
      this.broadcast({
        type: "stun_recovered", matchId: this.matchId, simMsec: this.clock.getTicksMsec(), soldiers: recovered,
      });
    }
    const movement = processMovementTick(this.gameState);
    this.gameState.timers.pollDue(this.clock);
    if (movement.movementSteps.length > 0 || movement.movementCompletions.length > 0) {
      this.movementTickSends += 1;
      const payload: MovementTickPayload = {
        type: "movement_tick",
        matchId: this.matchId,
        simMsec: this.clock.getTicksMsec(),
        tickId,
        movementSteps: movement.movementSteps,
        movementCompletions: movement.movementCompletions,
      };
      this.broadcast(payload);
    }
    const perception = this.gameState.perception.processTick(this.gameState, tickId);
    if (perception.visibilityChanged) {
      this.visibilitySends += 1;
      const vis: VisibilityUpdatePayload = {
        type: "visibility_update",
        matchId: this.matchId,
        simMsec: this.clock.getTicksMsec(),
        tickId,
        sides: this.gameState.perception.visibilityPayload(),
      };
      this.broadcast(vis);
    }
    if (perception.targetUpdates.length > 0) {
      const targets: TargetSyncPayload = {
        type: "target_sync",
        matchId: this.matchId,
        simMsec: this.clock.getTicksMsec(),
        tickId,
        targetUpdates: perception.targetUpdates,
      };
      this.broadcast(targets);
    }
    // Deployment phase: count down, broadcast time, skip combat/scenario.
    if (this.deploymentRemainingSec > 0) {
      const deployTickSec = 1 / this.gameState.clock.tickHz;
      this.deploymentRemainingSec = Math.max(0, this.deploymentRemainingSec - deployTickSec);
      if (tickId % COMBAT_SCAN_TICKS === 0) {
        this.broadcast({
          type: "scenario_time",
          matchId: this.matchId,
          serverBuild,
          simMsec: this.clock.getTicksMsec(),
          timeRemainingSec: this.gameState.scenario.timeRemainingSec,
          deployTimeRemainingSec: this.deploymentRemainingSec,
        });
      }
      if (this.deploymentRemainingSec <= 0) {
        console.log("Deployment phase ended — scenario running!");
        this.broadcast({
          type: "deployment_ended",
          matchId: this.matchId,
          simMsec: this.clock.getTicksMsec(),
        });
      }
      this.diagnostics?.snapshot(this.gameState);
      return;
    }
    if (this.survivalWaves && this.gameState.soldiersOnTeam(TEAM_USA).some(s => !s.isDead)) {
      const squad = this.survivalWaves.deployIfDue(tickId);
      if (squad.length > 0) {
        this.aiFramework?.addFireteam(this.gameState, this.survivalWaves.wave + 1, TEAM_GERMANY,
          PLAN_ATTACK_CENTER, squad.map(s => s.soldierId));
        this.broadcast({
          type: "survival_reinforcements", matchId: this.matchId,
          simMsec: this.clock.getTicksMsec(), wave: this.survivalWaves.wave,
          soldiers: squad.map(s => s.toSnapshot()),
        });
      }
    }
    // AI commanders think on a staggered schedule (every ~4 ticks).
    if (this.aiFramework !== null) {
      const diagnostic = this.diagnostics;
      this.aiFramework.tick(this.gameState, diagnostic?.enabled
        ? trace => diagnostic.decision(this.clock.getTicksMsec(), trace) : undefined);
    }
    if (tickId % COMBAT_SCAN_TICKS === 0) {
      // Process grenade fuse expiry before combat shots
      const grenades = processGrenadeExplosions(this.gameState);
      for (const explosion of grenades.explosions) {
        const payload: GrenadeExplosionPayload = {
          type: "grenade_explode",
          matchId: this.matchId,
          simMsec: this.clock.getTicksMsec(),
          throwerTeamId: explosion.thrower.teamId,
          throwerId: explosion.thrower.soldierId,
          explosionCell: explosion.explosionCell,
          blastRadius: 2.0,
          killed: explosion.killed,
          stunned: explosion.stunned,
          messages: explosion.messages,
        };
        this.broadcast(payload);
      }

      const combat = processCombatTick(this.gameState);
      if (combat.shots.length > 0) {
        const payload: CombatShotsPayload = {
          type: "combat_shots",
          matchId: this.matchId,
          simMsec: this.clock.getTicksMsec(),
          tickId,
          shots: combat.shots,
        };
        this.broadcast(payload);
      }

      // Scenario clock + victory point capture + end conditions
      const tickSec = 0.5; // COMBAT_SCAN_TICKS * 50ms
      const scenarioEnded = processScenarioTick(this.gameState, this.gameState.scenario, tickSec, this.survivalWaves !== null);
      if (!scenarioEnded) {
        this.broadcast({
          type: "scenario_time",
          matchId: this.matchId,
          serverBuild,
          simMsec: this.clock.getTicksMsec(),
          timeRemainingSec: this.gameState.scenario.timeRemainingSec,
          ...(this.survivalWaves ? { survival: this.survivalWaves.status() } : {}),
          usaKillPoints: this.gameState.scenario.killPoints[1] ?? 0,
          germanyKillPoints: this.gameState.scenario.killPoints[2] ?? 0,
          // Stress decays here every scan; clients otherwise only see it rise via shots.
          stress: this.gameState.soldiers
            .filter((s) => !s.isDead)
            .map((s) => ({ teamId: s.teamId, soldierId: s.soldierId, stress: s.stress })),
        });
        if (this.gameState.scenario.vpDirty) {
          this.gameState.scenario.vpDirty = false;
          this.broadcast({
            type: "vp_update",
            matchId: this.matchId,
            simMsec: this.clock.getTicksMsec(),
            entries: this.gameState.scenario.vpEntries.map((e) => ({
              x: e.x,
              y: e.y,
              holder: e.holder,
              captureProgress: e.captureProgress ?? 0,
              capturingSide: e.capturingSide ?? "",
            })),
          });
        }
      }
      if (scenarioEnded) this.finishScenario();
    }
    this.diagnostics?.snapshot(this.gameState);
  }

  /** Deliberate retreat shows the usual debrief; dropping the socket only abandons the run. */
  requestSurvivalRetreat(clientId: string): void {
    if (!this.survivalWaves || this.phase !== "running" || this.clients.get(clientId)?.teamId !== TEAM_USA) return;
    if (retreatSurvival(this.gameState.scenario)) this.finishScenario();
  }

  private finishScenario(): void {
    this.phase = "ended";

    const usaKills = this.gameState.scenario.killCounts[1] ?? 0;
    const germanyKills = this.gameState.scenario.killCounts[2] ?? 0;
    const usaTerrainPts = this.gameState.scenario.terrainPoints[1] ?? 0;
    const germanyTerrainPts = this.gameState.scenario.terrainPoints[2] ?? 0;
    const winner = this.gameState.scenario.winner;
    const isDraw = winner === WINNER_DRAW;
    const usaWon = winner === WINNER_USA;
    const germanyWon = winner === WINNER_GERMANY;

    // Private play is not ranked. Report the wave reached and server-verified score.
    const usaPPEarned = !this.unranked
      ? calculatePP(usaWon, isDraw, usaKills, usaTerrainPts) : 0;
    const germanyPPEarned = !this.unranked
      ? calculatePP(germanyWon, isDraw, germanyKills, germanyTerrainPts) : 0;
    const survivalResult = this.survival ? {
      survivalScore: Math.max(0, totalPoints(this.gameState.scenario, TEAM_USA)),
      survivalWave: this.survivalWaves?.wave ?? 1,
    } : {};

    this.broadcast({
      type: "match_ended",
      matchId: this.matchId,
      simMsec: this.clock.getTicksMsec(),
      endCause: this.gameState.scenario.endCause,
      winner,
      endCauseMessage: endCauseMessage(this.gameState.scenario.endCause),
      winnerMessage: winnerDisplayName(winner),
      ...survivalResult,
      ...(this.survivalWaves ? { survival: this.survivalWaves.status() } : {}),
      usaKillPoints: this.gameState.scenario.killPoints[1] ?? 0,
      usaTerrainPoints: usaTerrainPts,
      usaTotalPoints: totalPoints(this.gameState.scenario, 1),
      germanyKillPoints: this.gameState.scenario.killPoints[2] ?? 0,
      germanyTerrainPoints: germanyTerrainPts,
      germanyTotalPoints: totalPoints(this.gameState.scenario, 2),
      usaKills,
      germanyKills,
      usaPPEarned,
      germanyPPEarned,
      timeRemainingSec: this.gameState.scenario.timeRemainingSec,
    });
    this.stopDriver();

    this.diagnostics?.finish(this.gameState, "completed", this.gameState.scenario.endCause);

    // Notify index.ts so it can record the result in Supabase
    if (this.onMatchEnded) {
      const clientTeams = new Map<string, number | null>();
      for (const [cid, mc] of this.clients) {
        clientTeams.set(cid, mc.teamId);
      }
      this.onMatchEnded({
        matchId: this.matchId,
        dbMatchId: this.dbMatchId,
        mapId: this.gameState.map.mapId,
        teamSize: 0,
        durationMs: this.clock.getTicksMsec(),
        winner,
        endCause: this.gameState.scenario.endCause,
        usaKillPoints: this.gameState.scenario.killPoints[1] ?? 0,
        usaTerrainPoints: usaTerrainPts,
        usaTotalPoints: totalPoints(this.gameState.scenario, 1),
        germanyKillPoints: this.gameState.scenario.killPoints[2] ?? 0,
        germanyTerrainPoints: germanyTerrainPts,
        germanyTotalPoints: totalPoints(this.gameState.scenario, 2),
        usaKills,
        germanyKills,
        usaPPEarned,
        germanyPPEarned,
        clientTeams,
        replayData: this.replay.getReplayData(),
        ...survivalResult,
        ...(this.survival ? { survivalDetails: this.survivalRunDetails() } : {}),
      });
    }
  }

  /** Count actual enemies and own losses, not points or credited friendly-fire kills. */
  private survivalRunDetails(): SurvivalRunDetails {
    const own = this.gameState.soldiersOnTeam(TEAM_USA);
    const remaining = own.filter(s => !s.isDead).length;
    return {
      enemyKills: this.gameState.soldiersOnTeam(TEAM_GERMANY).filter(s => s.isDead).length,
      soldiersLost: own.length - remaining,
      soldiersRemaining: remaining,
      outcome: remaining === 0 ? "wiped_out"
        : this.gameState.scenario.endCause === END_CAUSE_RETREAT ? "retreated" : "completed",
      difficulty: this.survivalDifficulty,
      durationMs: this.clock.getTicksMsec(),
    };
  }

  private startDriver(): void {
    const period = this.clock.tickMsec();
    this.lastPumpHrTime = process.hrtime.bigint();
    this.tickTimer = setInterval(() => {
      this.pumpRealtime();
    }, period);
    this.tickTimer.unref?.();
  }

  private stopDriver(): void {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private pumpRealtime(): void {
    const now = process.hrtime.bigint();
    if (this.lastPumpHrTime === null) {
      this.lastPumpHrTime = now;
      return;
    }
    const elapsedMsec = Number(now - this.lastPumpHrTime) / 1_000_000;
    this.lastPumpHrTime = now;
    const timing = this.testTiming;
    if (timing !== null && this.phase === "running") {
      timing.pumpCount++;
      // A late pump arrived at least a full tick behind its nominal wake.
      if (elapsedMsec >= 2 * this.clock.tickMsec()) timing.latePumps++;
    }
    const pump = this.advanceRealtime(elapsedMsec);
    if (timing !== null) {
      timing.catchupTicks += Math.max(0, pump.steps - 1);
      timing.discardedMsec += pump.discardedMsec;
    }
    this.maybeLogDiagnostics(pump);
  }

  private maybeLogDiagnostics(pump: ClockPumpResult): void {
    const simMsec = this.clock.getTicksMsec();
    if (pump.capped) {
      console.warn(
        "[SimClock] catch-up cap match=%s tickId=%d discardedMsec=%d maxCatchup=%d",
        this.matchId,
        this.clock.getTickId(),
        pump.discardedMsec,
        this.clock.maxCatchupTicks,
      );
    }
    if (simMsec - this.lastDiagMsec < DIAG_INTERVAL_MSEC) {
      return;
    }
    this.lastDiagMsec = simMsec;
    console.log(
      "[SimClock] match=%s tickId=%d simMsec=%d phase=%s clients=%d running=%s",
      this.matchId,
      this.clock.getTickId(),
      simMsec,
      this.phase,
      this.clients.size,
      this.clock.isRunning(),
    );
  }

  private sendTo(clientId: string, payload: unknown): void {
    const client = this.clients.get(clientId);
    if (client !== undefined && client.ws.readyState === client.ws.OPEN) {
      client.ws.send(JSON.stringify(payload));
    }
  }

  private broadcast(payload: unknown): void {
    this.replay.recordBroadcast(payload);
    const timing = this.testTiming;
    const message = timing !== null && payload && typeof payload === "object" &&
      "type" in payload && payload.type === "scenario_time"
      ? { ...payload, testTiming: timing }
      : payload;
    const text = JSON.stringify(message);
    for (const client of this.clients.values()) {
      if (client.ws.readyState === client.ws.OPEN) {
        client.ws.send(text);
      }
    }
  }
}

export function parseMoveIntent(message: Record<string, unknown>): MoveCommandIntent | null {
  const requestId = typeof message.requestId === "string" ? message.requestId : "";
  if (requestId.length === 0) {
    return null;
  }
  const target = message.targetCell;
  if (typeof target !== "object" || target === null) {
    return null;
  }
  const cell = target as Record<string, unknown>;
  const targetCell: Vec2i = {
    x: Number(cell.x ?? 0),
    y: Number(cell.y ?? 0),
  };
  return {
    type: "move_command",
    matchId: typeof message.matchId === "string" ? message.matchId : MATCH_ID,
    requestId,
    teamId: Number(message.teamId ?? 0),
    soldierId: Number(message.soldierId ?? 0),
    targetCell,
    scope: Number(message.scope ?? 0),
    movementMode: Number(message.movementMode ?? 0),
  };
}

function parseCell(value: unknown): Vec2i | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const cell = value as Record<string, unknown>;
  return {
    x: Number(cell.x ?? 0),
    y: Number(cell.y ?? 0),
  };
}

export function parseFaceIntent(message: Record<string, unknown>): FaceCommandIntent | null {
  const requestId = typeof message.requestId === "string" ? message.requestId : "";
  if (requestId.length === 0) {
    return null;
  }
  const targetCell = parseCell(message.targetCell);
  if (targetCell === null) {
    return null;
  }
  let aimWorld: Vec2i | null = null;
  if (message.aimWorld !== undefined && message.aimWorld !== null) {
    aimWorld = parseCell(message.aimWorld);
  }
  return {
    type: "face_command",
    matchId: typeof message.matchId === "string" ? message.matchId : MATCH_ID,
    requestId,
    teamId: Number(message.teamId ?? 0),
    soldierId: Number(message.soldierId ?? 0),
    targetCell,
    scope: Number(message.scope ?? 0),
    aimWorld,
  };
}

export function parsePositionIntent(message: Record<string, unknown>): PositionCommandIntent | null {
  const requestId = typeof message.requestId === "string" ? message.requestId : "";
  if (requestId.length === 0) {
    return null;
  }
  return {
    type: "position_command",
    matchId: typeof message.matchId === "string" ? message.matchId : MATCH_ID,
    requestId,
    teamId: Number(message.teamId ?? 0),
    soldierId: Number(message.soldierId ?? 0),
    positionState: Number(message.positionState ?? 0),
  };
}

export function parseFireControlIntent(
  message: Record<string, unknown>,
): FireControlCommandIntent | null {
  const requestId = typeof message.requestId === "string" ? message.requestId : "";
  if (requestId.length === 0) {
    return null;
  }
  return {
    type: "fire_control_command",
    matchId: typeof message.matchId === "string" ? message.matchId : MATCH_ID,
    requestId,
    teamId: Number(message.teamId ?? 0),
    soldierId: Number(message.soldierId ?? 0),
    fireControlState: Number(message.fireControlState ?? 0),
  };
}

export function parseGrenadeIntent(message: Record<string, unknown>): GrenadeCommandIntent | null {
  const requestId = typeof message.requestId === "string" ? message.requestId : "";
  if (requestId.length === 0) {
    return null;
  }
  const targetCell = parseCell(message.targetCell);
  if (targetCell === null) {
    return null;
  }
  return {
    type: "grenade_command",
    matchId: typeof message.matchId === "string" ? message.matchId : MATCH_ID,
    requestId,
    teamId: Number(message.teamId ?? 0),
    soldierId: Number(message.soldierId ?? 0),
    targetCell,
  };
}

export function parseFireAtIntent(message: Record<string, unknown>): FireAtCommandIntent | null {
  const requestId = typeof message.requestId === "string" ? message.requestId : "";
  if (requestId.length === 0) {
    return null;
  }
  return {
    type: "fire_at_command",
    matchId: typeof message.matchId === "string" ? message.matchId : MATCH_ID,
    requestId,
    teamId: Number(message.teamId ?? 0),
    soldierId: Number(message.soldierId ?? 0),
    targetTeamId: Number(message.targetTeamId ?? -1),
    targetSoldierId: Number(message.targetSoldierId ?? -1),
    scope: Number(message.scope ?? 0),
    targetCell: parseCell(message.targetCell) ?? undefined,
    aimWorld:
      message.aimWorld !== undefined && message.aimWorld !== null
        ? parseCell(message.aimWorld)
        : null,
  };
}
