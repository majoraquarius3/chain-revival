/**
 * Match-level AI orchestration. Runs on the authoritative server only.
 * Discovers AI-controlled teams, ticks AiCommanders, coordinates objectives,
 * and submits gameplay commands through the match's command handlers.
 *
 * Port of AiCommanderFramework.gd.
 */

import { towardWorldPoint } from "./facing";
import { combatRange, weaponFor } from "./hit_resolution";
import { isAutoTargetValid } from "./perception";
import { isStressPanicked } from "./stress_accuracy";
import { effectiveWeaponRange } from "./weapons";
import { AiCommander } from "./ai_commander";
import { AiTeamCoordinator } from "./ai_team_coordinator";
import { buildSnapshot } from "./ai_commander";
import type { AiObserver } from "./match_diagnostics";
import type { GameState } from "./game_state";
import type { SoldierState } from "./soldier_state";
import { findPath } from "./pathfinder";
import {
  executeMove,
  executeSquadHalt,
  toMoveResultPayload,
  executeFace,
  executeFireAt,
  executePosition,
  toFaceResultPayload,
  toFireAtResultPayload,
  toPositionResultPayload,
} from "./action_resolver";
import { executeGrenade, type GrenadeThrownPayload } from "./grenade_system";
import {
  TEAM_GERMANY,
  MOVE_SCOPE_SQUAD,
  vecEq,
  type Vec2i,
  type MoveCommandIntent,
  type MoveResultPayload,
  type FaceResultPayload,
  type FireAtResultPayload,
  type PositionResultPayload,
  type FaceCommandIntent,
  type FireAtCommandIntent,
  type PositionCommandIntent,
  type GrenadeCommandIntent,
} from "./types";
import { resolveToConcrete } from "./ai_plan";

/** Think every N simulation ticks (4 @ 20 Hz = ~5 Hz per commander). */
const THINK_EVERY_N_TICKS = 4;
/** Cap A* calls per tick across all AI. */
const MAX_AI_PATHFINDS_PER_TICK = 8;
const MAX_AI_THINKERS_PER_TICK = 2;
/** LRU path memo capacity. */
const PATH_MEMO_MAX = 96;

export interface AiFrameworkOptions {
  /** Which teams are AI-controlled. */
  aiTeams: number[];
  /** Plan ID per team (e.g. { 1: "attack_center", 2: "defend" }). */
  plans?: Record<number, string>;
  /** Let Survival continue toward the objective if it runs out of forward cover. */
  pressObjectiveWithoutContact?: boolean;
}

export type AiActionPayload = MoveResultPayload | FaceResultPayload | FireAtResultPayload |
  PositionResultPayload | GrenadeThrownPayload;

export class AiCommanderFramework {
  private commanders: Map<number, AiCommander> = new Map();
  private coordinator = new AiTeamCoordinator();
  private nextThinkAt = new Map<number, number>();
  private tickCounter = 0;
  private actionSequence = 0;
  private enabled = true;
  private pathfindsRemaining = MAX_AI_PATHFINDS_PER_TICK;
  private pathMemo: Map<string, Vec2i[]> = new Map();
  private pathMemoOrder: string[] = [];

  constructor(
    private readonly publishAction: (payload: AiActionPayload) => void,
    private readonly findRoute: typeof findPath = findPath,
  ) {}

  setup(state: GameState, options: AiFrameworkOptions): void {
    this.commanders.clear();
    this.nextThinkAt.clear();
    this.coordinator.clear();
    this.tickCounter = 0;
    this.actionSequence = 0;
    this.pathMemo.clear();
    this.pathMemoOrder = [];

    for (const teamId of options.aiTeams) {
      const planId = options.plans?.[teamId] ?? (teamId === TEAM_GERMANY ? "defend" : "attack_center");
      const resolved = resolveToConcrete(planId, state.rng);
      const commander = new AiCommander(teamId, teamId, resolved, options.pressObjectiveWithoutContact);
      this.commanders.set(teamId, commander);
    }
  }

  addFireteam(state: GameState, playerId: number, teamId: number, planId: string, soldierIds: number[]): void {
    this.commanders.set(playerId, new AiCommander(playerId, teamId,
      resolveToConcrete(planId, state.rng), true, new Set(soldierIds)));
  }

  scopeInitialSurvivalFireteam(state: GameState, planId: string): void {
    this.addFireteam(state, TEAM_GERMANY, TEAM_GERMANY, planId,
      state.soldiersOnTeam(TEAM_GERMANY).map(s => s.soldierId));
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  hasCommanders(): boolean {
    return this.commanders.size > 0;
  }

  /** Run one AI think cycle. Called from the match simulation tick. */
  tick(state: GameState, observer?: AiObserver): void {
    if (!this.enabled || this.commanders.size === 0) {
      return;
    }

    this.tickCounter += 1;

    // Run the oldest due commander first. A large set of waves spreads
    // across ticks instead of causing several A* bursts on the same tick.
    const due: AiCommander[] = [];
    for (const commander of this.commanders.values()) {
      if (commander.soldierIds && ![...commander.soldierIds].some(id =>
        state.getSoldier(commander.teamId, id)?.isDead === false)) {
        this.commanders.delete(commander.playerId);
        this.nextThinkAt.delete(commander.playerId);
        this.coordinator.setClaim(commander.playerId, {x:-999,y:-999});
        continue;
      }
      const offset = (commander.playerId - 1) % THINK_EVERY_N_TICKS;
      if (!this.nextThinkAt.has(commander.playerId)) {
        this.nextThinkAt.set(commander.playerId, this.tickCounter + THINK_EVERY_N_TICKS - offset - 1);
      }
      if (this.nextThinkAt.get(commander.playerId)! <= this.tickCounter) due.push(commander);
    }
    due.sort((a, b) => this.nextThinkAt.get(a.playerId)! - this.nextThinkAt.get(b.playerId)!);
    const thinkers = due.slice(0, MAX_AI_THINKERS_PER_TICK);
    for (const commander of thinkers) this.nextThinkAt.set(commander.playerId, this.tickCounter + THINK_EVERY_N_TICKS);

    if (thinkers.length === 0) {
      return;
    }

    // One shared battlefield read for all thinkers.
    const thinkerIds = thinkers.map(c => c.playerId);
    const snapshot = buildSnapshot(state, thinkerIds, this.commanders);

    // Shared A* budget.
    this.pathfindsRemaining = MAX_AI_PATHFINDS_PER_TICK;

    const budgetedFindPath = (from: Vec2i, to: Vec2i): Vec2i[] => {
      return this.budgetedFindPath(state, from, to);
    };

    const nowMsec = state.clock.getTicksMsec();

    for (const commander of thinkers) {
      const claimed = commander.soldierIds ? [] : this.coordinator.claimedCellsFor(commander.playerId);

      const submitCommand = (command: Record<string, unknown>): { success: boolean } => {
        return this.submitCommand(state, commander.teamId, command, commander.soldierIds);
      };

      const cell = commander.tick(
        state,
        budgetedFindPath,
        submitCommand,
        claimed,
        nowMsec,
        snapshot,
        observer,
      );

      if (!commander.soldierIds) this.coordinator.setClaim(commander.playerId, cell);
    }

    this.coordinator.resolveDuplicateClaims(
      Array.from(this.commanders.values()),
    );
  }

  private budgetedFindPath(state: GameState, from: Vec2i, to: Vec2i): Vec2i[] {
    const key = `${from.x},${from.y}>${to.x},${to.y}`;

    const cached = this.pathMemo.get(key);
    if (cached !== undefined) {
      return cached.map((c) => ({ ...c }));
    }

    if (this.pathfindsRemaining <= 0) {
      return [];
    }
    this.pathfindsRemaining -= 1;

    const path = this.findRoute(state.map, from, to);
    // The match map is static; memoize a genuinely unreachable route too.
    this.storePathMemo(key, path);
    return path;
  }

  private storePathMemo(key: string, path: Vec2i[]): void {
    if (this.pathMemo.has(key)) {
      this.pathMemo.set(key, path.map((c) => ({ ...c })));
      return;
    }
    if (this.pathMemoOrder.length >= PATH_MEMO_MAX) {
      const oldest = this.pathMemoOrder.shift();
      if (oldest !== undefined) {
        this.pathMemo.delete(oldest);
      }
    }
    this.pathMemoOrder.push(key);
    this.pathMemo.set(key, path.map((c) => ({ ...c })));
  }

  private submitCommand(
    state: GameState,
    teamId: number,
    command: Record<string, unknown>,
    soldierIds?: ReadonlySet<number>,
  ): { success: boolean } {
    const type = command.type as string;

    switch (type) {
      case "move_command": {
        const intent: MoveCommandIntent = {
          type: "move_command",
          matchId: state.matchId,
          requestId: `ai-move-${++this.actionSequence}`,
          teamId: Number(command.teamId),
          soldierId: Number(command.soldierId),
          targetCell: command.targetCell as Vec2i,
          scope: Number(command.scope ?? 0),
          movementMode: Number(command.movementMode ?? 0),
        };
        // Reserve enough search capacity for the entire order. A squad
        // should not split because another wave used the last path slot.
        const pathsNeeded = intent.scope === MOVE_SCOPE_SQUAD
          ? state.soldiersOnTeam(teamId).filter(s => !s.isDead && (!soldierIds || soldierIds.has(s.soldierId))).length
          : 1;
        if (pathsNeeded > this.pathfindsRemaining) return { success: false };
        const result = executeMove(state, intent, teamId, false, soldierIds,
          (_map, from, to) => this.budgetedFindPath(state, from, to));
        if (result.moveOrders.length === 0) return { success: false };
        // Position ticks alone make an idle sprite slide. Send the accepted
        // path before its first movement tick, just like a human order.
        const payload = toMoveResultPayload(state.matchId, intent.requestId, result);
        // Do not overwrite the player's command feedback with AI status text.
        this.publishAction({ ...payload, statusMessage: "" });
        return { success: true };
      }

      case "halt_command": {
        const result = executeSquadHalt(state, teamId, soldierIds);
        if (!result.success) return { success: false };
        this.publishAction(toMoveResultPayload(state.matchId, `ai-halt-${++this.actionSequence}`, result));
        return { success: true };
      }

      case "face_command": {
        const intent: FaceCommandIntent = {
          type: "face_command",
          matchId: state.matchId,
          requestId: `ai-face-${++this.actionSequence}`,
          teamId: Number(command.teamId),
          soldierId: Number(command.soldierId),
          targetCell: command.targetCell as Vec2i,
          scope: Number(command.scope ?? 0),
          aimWorld: null,
        };
        const eligible = this.stationaryParticipants(state, teamId, intent, soldierIds, soldier => {
          const facing = towardWorldPoint(soldier.gridPosition, intent.targetCell, null);
          return !vecEq(facing, soldier.facing) && (facing.x !== 0 || facing.y !== 0);
        });
        if (eligible.size === 0) return { success: false };
        const result = executeFace(state, intent, teamId, eligible);
        if (result.success) this.publishAction({ ...toFaceResultPayload(state.matchId, intent.requestId, result), statusMessage: "" });
        return { success: result.success };
      }

      case "fire_at_command": {
        const intent: FireAtCommandIntent = {
          type: "fire_at_command",
          matchId: state.matchId,
          requestId: `ai-fire-${++this.actionSequence}`,
          teamId: Number(command.teamId),
          soldierId: Number(command.soldierId),
          targetTeamId: Number(command.targetTeamId ?? -1),
          targetSoldierId: Number(command.targetSoldierId ?? -1),
          scope: Number(command.scope ?? 0),
          targetCell: command.targetCell as Vec2i | undefined,
        };
        const target = state.getSoldier(intent.targetTeamId, intent.targetSoldierId);
        if (!target || target.isDead || target.teamId === teamId) return { success: false };
        const eligible = this.stationaryParticipants(state, teamId, intent, soldierIds, soldier => {
          if (soldier.ammoCurrent <= 0 || isStressPanicked(soldier.stress)) return false;
          if (soldier.sustainedFire && soldier.engagedTargetTeamId === target.teamId &&
              soldier.engagedTargetSoldierId === target.soldierId) return false;
          const weapon = weaponFor(soldier);
          return weapon !== null && combatRange(soldier.gridPosition, target.gridPosition) <= effectiveWeaponRange(weapon) &&
            isAutoTargetValid(soldier, target, state);
        });
        if (eligible.size === 0) return { success: false };
        const result = executeFireAt(state, intent, teamId, eligible);
        if (result.success) {
          // Publish facing and target changes without touching the human order UI.
          this.publishAction({ ...toFireAtResultPayload(state.matchId, intent.requestId, result), statusMessage: "", syncFireAtUi: false });
        }
        return { success: result.targetUpdates.length > 0 };
      }

      case "grenade_command": {
        const intent: GrenadeCommandIntent = {
          type: "grenade_command",
          matchId: state.matchId,
          requestId: `ai-position-${++this.actionSequence}`,
          teamId: Number(command.teamId),
          soldierId: Number(command.soldierId),
          targetCell: command.targetCell as Vec2i,
        };
        const thrower = state.getSoldier(teamId, intent.soldierId);
        if (!thrower || thrower.isMoving || (soldierIds && !soldierIds.has(thrower.soldierId))) return { success: false };
        const result = executeGrenade(state, intent, teamId);
        if (result.success) this.publishAction({ ...result, statusMessage: "" });
        return { success: result.success };
      }

      case "position_command": {
        const intent: PositionCommandIntent = {
          type: "position_command",
          matchId: state.matchId,
          requestId: `ai-grenade-${++this.actionSequence}`,
          teamId: Number(command.teamId),
          soldierId: Number(command.soldierId),
          positionState: Number(command.positionState ?? 0),
        };
        const result = executePosition(state, intent, teamId);
        if (result.success) this.publishAction({ ...toPositionResultPayload(state.matchId, intent.requestId, result), statusMessage: "" });
        return { success: result.success };
      }

      default:
        return { success: false };
    }
  }
  private stationaryParticipants(
    state: GameState, teamId: number, intent: {scope: number; soldierId: number},
    soldierIds: ReadonlySet<number> | undefined, allowed: (soldier: SoldierState) => boolean,
  ): Set<number> {
    const now = state.clock.getTicksMsec();
    return new Set(state.soldiersOnTeam(teamId).filter(soldier =>
      (intent.scope === MOVE_SCOPE_SQUAD || intent.soldierId === soldier.soldierId) &&
      (!soldierIds || soldierIds.has(soldier.soldierId)) &&
      !soldier.isMoving && !soldier.isDead && !soldier.isStunned(now) && allowed(soldier)
    ).map(soldier => soldier.soldierId));
  }

}
