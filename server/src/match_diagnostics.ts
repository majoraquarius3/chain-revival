/** Private development-only diagnostic telemetry. Never part of ReplayData or a wire message. */
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, join, sep } from "node:path";
import { tmpdir } from "node:os";
import { gzip } from "node:zlib";
import { promisify } from "node:util";
import type { GameState } from "./game_state";

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_ACTIVE = 4;
const MAX_FILES = 16;
let active = 0;
let filesStarted = 0;
const compress = promisify(gzip);
export type DiagnosticMode = "multiplayer" | "guest_multiplayer" | "bot_1v1" | "survival";
export type DiagnosticEnd = "completed" | "forfeit" | "abandoned";
export type DiagnosticSink = (id: string, jsonLines: readonly string[]) => Promise<void>;
export type AiTrace = {
  commander: number; team: number; plan: string; previousState: string; state: string;
  objective: [string, number, number] | null; target: string;
  visible: number[][]; reaction: number[][] | null; survivalAssault: boolean | null;
  squad: number[][]; searches: number[][]; orders: Array<[string, number, number, number, number, number, number, boolean]>;
};
export type AiObserver = (trace: AiTrace) => void;

/** Environment guard deliberately disallows Fly, production, or configured Supabase. */
export function localDiagnosticSink(env = process.env): DiagnosticSink | undefined {
  const dir = env.MATCH_DIAGNOSTICS_DIR;
  if (!dir || !isAbsolute(dir) || env.ALLOW_DEV_GUESTS !== "1" ||
      env.NODE_ENV === "production" || env.FLY_APP_NAME || env.SUPABASE_URL ||
      env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_JWT_SECRET) return undefined;
  return async (id, lines) => {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("Invalid diagnostic run identifier");
    // This directory must be outside the web root; unique run IDs, no overwrite.
    const root = await realpath(dir);
    const temp = await realpath(tmpdir());
    if (!root.startsWith(temp + sep)) throw new Error("Diagnostic root must be below OS temp");
    const folder = join(root, id);
    await mkdir(folder, { mode: 0o700 });
    const data = await compress(lines.join("\n") + "\n");
    await writeFile(join(folder, "trace.jsonl.gz"), data, { mode: 0o600, flag: "wx" });
  };
}


export class MatchDiagnostics {
  private lines: string[] = [];
  private bytes = 0;
  private omittedSnapshots = 0;
  private truncatedAt: number | null = null;
  private finished = false;
  private lastSnapshot = -500;
  private saturated = false;

  static start(id: string, gs: GameState, mode: DiagnosticMode, sink: DiagnosticSink, difficulty: string | null): MatchDiagnostics | null {
    if (active >= MAX_ACTIVE || filesStarted >= MAX_FILES) {
      console.warn("[MatchDiagnostics] local capture limit reached; skipping trace");
      return null;
    }
    active++;
    filesStarted++;
    const recorder = new MatchDiagnostics(id, sink);
    const build = process.env.SERVER_BUILD_ID ?? "";
    recorder.add({ type: "header", schema: 1, runId: id, mode, map: gs.map.mapId,
      build: /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(build) ? build : null,
      difficulty, tickHz: gs.clock.tickHz, seed: gs.rng.getSeed(), initialRngCalls: gs.rng.callCount });
    recorder.snapshot(gs, true);
    return recorder;
  }

  private constructor(private readonly id: string, private readonly sink: DiagnosticSink) {}

  get enabled(): boolean { return !this.finished && !this.saturated; }

  private add(event: object): void {
    if (this.finished) return;
    if (this.saturated) return;
    const line = JSON.stringify(event);
    const bytes = Buffer.byteLength(line) + 1;
    // Reserve a small bounded footer. Keep the beginning of the match when full.
    if (this.bytes + bytes > MAX_BYTES - 1024) {
      this.saturated = true;
      this.truncatedAt = "t" in event && typeof event.t === "number" ? event.t : 0;
      return;
    }
    this.bytes += bytes;
    this.lines.push(line);
  }

  snapshot(gs: GameState, force = false): void {
    const t = gs.clock.getTicksMsec();
    if (!force && t - this.lastSnapshot < 500) return;
    this.lastSnapshot = t;
    if (!this.enabled) { if (this.saturated && !this.finished) this.omittedSnapshots++; return; }
    this.add({ type: "snapshot", t, rngCalls: gs.rng.callCount, remaining: gs.scenario.timeRemainingSec,
      // Soldier tuple layout is documented with the trace format. Only simulation state.
      soldiers: gs.soldiers.map(s => [s.teamId, s.soldierId, s.gridPosition.x, s.gridPosition.y,
        s.facing.x, s.facing.y, s.positionState, s.isDead ? 1 : 0, s.isMoving ? 1 : 0, s.movementMode,
        s.stress, s.isStunned(t) ? 1 : 0, s.ammoCurrent, s.fireControlState,
        s.engagedTargetTeamId, s.engagedTargetSoldierId, s.currentPath.at(-1)?.x ?? null,
        s.currentPath.at(-1)?.y ?? null, s.receivedSuppressionThisTick ? 1 : 0]) });
  }

  decision(t: number, trace: AiTrace): void {
    if (this.enabled) this.add({ type: "ai", t, ...trace });
  }

  finish(gs: GameState, result: DiagnosticEnd, endCause?: number): void {
    if (this.finished) return;
    this.snapshot(gs, true);
    this.finished = true;
    this.lines.push(JSON.stringify({ type: "footer", t: gs.clock.getTicksMsec(),
      result, endCause: endCause ?? null, truncated: this.saturated, truncatedAt: this.truncatedAt, omittedSnapshots: this.omittedSnapshots }));
    const lines = this.lines;
    this.lines = [];
    // No compression, disk I/O or Promise work in the simulation step.
    setImmediate(() => {
      void Promise.resolve().then(() => this.sink(this.id, lines))
        .catch(() => console.error("[MatchDiagnostics] local trace write failed"))
        .finally(() => { active--; });
    });
  }
}
