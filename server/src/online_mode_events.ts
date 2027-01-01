import { EventEmitter } from "node:events";
import type { SurvivalRunDetails } from "./survival_run_details";

export interface SurvivalCompleted {
  runId: string;
  userId: string | null;
  score: number;
  wave: number;
  details?: SurvivalRunDetails;
}

/** Server-only event bus. The match does not depend on any external publisher. */
export const onlineModeEvents = new EventEmitter<{
  "survival-completed": [SurvivalCompleted];
}>();
