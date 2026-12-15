import { onlineModeEvents } from "./online_mode_events";
import { recordSurvivalRun } from "./supabase_client";

let listening = false;

/** Save scores independently of Discord; only the match server emits this event. */
export function startSurvivalScorePersistence(): void {
  if (listening) return;
  listening = true;
  onlineModeEvents.on("survival-completed", run => { void recordSurvivalRun(run); });
}
