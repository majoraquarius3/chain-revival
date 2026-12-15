import type { GameState } from "./game_state";
import { SoldierState } from "./soldier_state";
import { TEAM_GERMANY, type Vec2i } from "./types";

/** The same difficulty names and cadence as the original Survival setup. */
export const SURVIVAL_INTERVAL_SEC = { normal: 60, hard: 30, a_town: 15 } as const;
export type SurvivalDifficulty = keyof typeof SURVIVAL_INTERVAL_SEC;

export function parseSurvivalDifficulty(value: unknown): SurvivalDifficulty | null {
  return value === "normal" || value === "hard" || value === "a_town" ? value : null;
}

const SQUAD_SIZE = 4;
const FALLBACK_SPAWNS = [{x:30,y:70}, {x:31,y:70}, {x:32,y:70}, {x:30,y:71}];

export class SurvivalWaves {
  wave = 1;
  private nextSpawnTick: number;
  private readonly intervalTicks: number;
  private readonly spawns: Vec2i[];
  private readonly objective: Vec2i;

  constructor(private readonly state: GameState, difficulty: SurvivalDifficulty) {
    this.intervalTicks = SURVIVAL_INTERVAL_SEC[difficulty] * state.clock.tickHz;
    this.nextSpawnTick = this.intervalTicks;
    this.spawns = state.map.team2Spawns.length > 0 ? state.map.team2Spawns : FALLBACK_SPAWNS;
    this.objective = state.map.victoryPoints[0] ?? state.map.team1Spawns[0] ?? {x:21,y:16};
    for (const soldier of state.soldiersOnTeam(TEAM_GERMANY)) {
      soldier.facing = this.facingFrom(soldier.gridPosition);
    }
    state.markPerceptionDirty();
  }

  deployIfDue(tickId: number): SoldierState[] {
    if (tickId < this.nextSpawnTick) return [];
    this.nextSpawnTick += this.intervalTicks;
    const firstSlot = this.wave * SQUAD_SIZE;
    this.wave += 1;
    const squad = Array.from({length: SQUAD_SIZE}, (_, i) => {
      const cell = this.spawns[(firstSlot + i) % this.spawns.length];
      return new SoldierState(firstSlot + i + 1, TEAM_GERMANY, cell, this.facingFrom(cell));
    });
    this.state.soldiers.push(...squad);
    this.state.markPerceptionDirty();
    return squad;
  }

  status() {
    const livingFireteams = new Set<number>();
    let enemiesKilled = 0;
    for (const soldier of this.state.soldiersOnTeam(TEAM_GERMANY)) {
      if (soldier.isDead) enemiesKilled += 1;
      else livingFireteams.add(Math.floor((soldier.soldierId - 1) / SQUAD_SIZE));
    }
    return {
      wave: this.wave,
      enemyFireteams: livingFireteams.size,
      enemiesKilled,
      nextDeploySec: Math.max(0, this.nextSpawnTick - this.state.clock.getTickId()) / this.state.clock.tickHz,
    };
  }

  private facingFrom(cell: Vec2i): Vec2i {
    const x = Math.sign(this.objective.x - cell.x);
    const y = Math.sign(this.objective.y - cell.y);
    return x === 0 && y === 0 ? { x: 0, y: -1 } : { x, y };
  }
}
