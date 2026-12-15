import { discordText, discordWebhook, queueDiscord } from "./discord_feeds";
import { onlineModeEvents } from "./online_mode_events";
import { getPublicDisplayName } from "./supabase_client";

type CompletedRun = { runId: string; userId: string | null; score: number; wave: number };
const webhook = discordWebhook(process.env.DISCORD_SURVIVAL_WEBHOOK_URL);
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
  if (!webhook || listening) return;
  listening = true;
  onlineModeEvents.on("survival-completed", (run: CompletedRun) => {
    if (!run.userId || !formatSurvivalScore(run, "Player")) return;
    // No work on the simulation loop: use the authoritative completion event,
    // then resolve the display name and queue delivery asynchronously.
    void getPublicDisplayName(run.userId).then(name => {
      const text = name && formatSurvivalScore(run, name);
      if (text) queueDiscord(webhook, `survival:${run.runId}`, text);
    });
  });
}
