import { EventEmitter } from "node:events";

export interface SurvivalCompleted {
  runId: string;
  userId: string | null;
  score: number;
  wave: number;
}

/** Server-only event bus. The match does not depend on any external publisher. */
export const onlineModeEvents = new EventEmitter<{
  "survival-completed": [SurvivalCompleted];
}>();
