import { discordText, discordWebhook, queueDiscord } from "./discord_feeds";
import { setTimeout as delay } from "node:timers/promises";
import { onlineModeEvents } from "./online_mode_events";
import { getPublicDisplayName } from "./supabase_client";

type CompletedRun = { runId: string; userId: string | null; score: number; wave: number };

let listening = false;

export function formatSurvivalScore(run: CompletedRun, displayName: string): string | null {
  if (!run.userId || !/^[a-z0-9-]{1,80}$/i.test(run.runId)
    || !Number.isSafeInteger(run.score) || run.score < 0
    || !Number.isSafeInteger(run.wave) || run.wave < 1) return null;
  const player = discordText(displayName);
  if (!player) return null;
  return `🏅 Survival completed: **${player}** · Score **${run.score.toLocaleString("en-US")}** · Wave **${run.wave}**`;
}

export function startSurvivalAnnouncements(): void {
  if (listening) return;
  const configured = process.env.DISCORD_SURVIVAL_WEBHOOK_URL;
  const webhook = discordWebhook(configured);
  if (!webhook) {
    console.warn("[Discord Survival] Disabled: DISCORD_SURVIVAL_WEBHOOK_URL is %s.",
      configured ? "not a valid Discord webhook URL" : "not configured");
    return;
  }
  listening = true;
  console.info("[Discord Survival] Enabled for completed authenticated Survival runs.");
  onlineModeEvents.on("survival-completed", (run: CompletedRun) => {
    if (!run.userId || !formatSurvivalScore(run, "Player")) return;
    // No work on the simulation loop: use the authoritative completion event,
    // then resolve the display name and queue delivery asynchronously.
    const userId = run.userId;
    void (async () => {
      // Retrying a read is safe even if the previous request timed out.
      // Never disclose account identifiers or fall back to unverified names.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) await delay(attempt * 250);
        const name = await getPublicDisplayName(userId);
        const text = name && formatSurvivalScore(run, name);
        if (text) {
          queueDiscord(webhook, `survival:${run.runId}`, text);
          return;
        }
      }
      console.warn("[Discord Survival] Skipped run %s: public player name unavailable.", run.runId);
    })();
  });
}
