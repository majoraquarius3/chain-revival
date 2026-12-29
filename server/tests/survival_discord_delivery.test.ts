import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import type WebSocket from "ws";
import type { SurvivalCompleted } from "../src/online_mode_events";

const id = "588988a0-10c7-4ea6-8a5d-faa18d42737b";
const signingKey = "local-fixture-jwt-secret";
const fixtureWebhook = "https://discord.com/api/webhooks/123/local-fixture-webhook-token";

function login() {
  const encode = (obj: object) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const payload = encode({ alg: "HS256" }) + "." + encode({ sub: id, exp: Math.floor(Date.now() / 1000) + 120 });
  return payload + "." + createHmac("sha256", signingKey).update(payload).digest("base64url");
}

async function until(predicate: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await delay(10);
  }
  assert.fail("Timed out waiting for delivery");
}

test("authenticated Survival completion -> Discord, with safe retries and no guest or duplicate posts", async t => {
  const env = {
    SUPABASE_URL: "https://fixture.invalid", SUPABASE_SERVICE_ROLE_KEY: "local-db-key",
    SUPABASE_JWT_SECRET: signingKey, DISCORD_SURVIVAL_WEBHOOK_URL: "",
    DISCORD_MULTIPLAYER_WEBHOOK_URL: "", ALLOW_GUEST_PLAY: "1", ALLOW_DEV_GUESTS: "1",
    MAX_ONLINE_SOLO_SESSIONS: "8",
  };
  const prior = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  let profileReads = 0;
  const posts: string[] = [];
  const logs: string[] = [];
  let mode: "rate-limit" | "unavailable" | "server-error" = "rate-limit";
  const capture = (...args: unknown[]) => { logs.push(args.map(String).join(" ")); };
  t.mock.method(console, "warn", capture);
  t.mock.method(console, "info", capture);
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin === "https://fixture.invalid") {
      if (url.pathname === "/auth/v1/.well-known/jwks.json") return Response.json({ keys: [] });
      if (url.pathname === "/rest/v1/player_profiles") {
        assert.equal(url.searchParams.get("id"), `eq.${id}`);
        if (url.searchParams.get("select") !== "display_name") {
          return Response.json([{ is_banned: false, ban_reason: null, is_admin: false, is_moderator: false }]);
        }
        profileReads++;
        return profileReads === 1 ? new Response(null, { status: 503 })
          : Response.json([{ display_name: "Alpha@everyone" }]);
      }
    }
    assert.equal(url.href, fixtureWebhook, "No real external requests are permitted in this test");
    assert.equal(init?.method, "POST");
    assert.deepEqual(JSON.parse(String(init?.body)).allowed_mentions, { parse: [] });
    posts.push(String(JSON.parse(String(init?.body)).content));
    if (mode === "unavailable") throw new Error(`secret URL ${fixtureWebhook}`);
    if (mode === "server-error") return new Response(null, { status: 503 });
    return posts.length === 1
      ? new Response(null, { status: 429, headers: { "Retry-After": "0.01" } })
      : new Response(null, { status: 204 });
  });

  const { startSurvivalAnnouncements } = await import("../src/discord_survival");
  const { discordWebhook, queueDiscord } = await import("../src/discord_feeds");
  const { SoloSession } = await import("../src/solo_session");
  const { onlineModeEvents } = await import("../src/online_mode_events");
  const { guestSessions } = await import("../src/guest_sessions");
  startSurvivalAnnouncements();
  assert.match(logs.at(-1)!, /not configured/);
  process.env.DISCORD_SURVIVAL_WEBHOOK_URL = "https://wrong.example/secret";
  startSurvivalAnnouncements();
  assert.match(logs.at(-1)!, /not a valid Discord webhook URL/);
  process.env.DISCORD_SURVIVAL_WEBHOOK_URL = fixtureWebhook;
  startSurvivalAnnouncements();
  startSurvivalAnnouncements();
  assert.equal(onlineModeEvents.listenerCount("survival-completed"), 1);
  assert.match(logs.at(-1)!, /Enabled/);

  const events: SurvivalCompleted[] = [];
  onlineModeEvents.on("survival-completed", run => events.push(run));
  t.after(() => onlineModeEvents.removeAllListeners("survival-completed"));
  const play = async (name: string, hello: object, retreat = true) => {
    const messages: Record<string, unknown>[] = [];
    const ws = { readyState: 1, OPEN: 1, send(text: string) { messages.push(JSON.parse(text)); }, close() {} } as unknown as WebSocket;
    const session = new SoloSession(ws, name);
    try {
      await session.start({ soloMode: "survival", survivalDifficulty: "a_town", ...hello });
      assert.ok(messages.some(m => m.type === "match_ready"));
      session.handle({ type: "client_ready" });
      if (retreat) {
        session.handle({ type: "survival_retreat" });
        session.handle({ type: "survival_retreat" });
        assert.equal(messages.filter(m => m.type === "match_ended").length, 1);
      }
      return messages.find(m => m.type === "match_ended");
    } finally {
      session.dispose();
    }
  };

  await play("abandoned", { authToken: login() }, false);
  assert.equal(events.length, 0);
  await play("guest", { guestToken: guestSessions.issue("local-fixture")!.token });
  await play("dev-guest", { devGuestId: "dev-guest-fixture" });
  assert.deepEqual(events.map(run => run.userId), [null, null]);
  assert.equal(profileReads, 0);
  assert.equal(posts.length, 0);

  const ended = await play("authenticated", { authToken: login() });
  const run = events.at(-1)!;
  assert.equal(run.userId, id);
  assert.equal(run.score, ended?.survivalScore);
  assert.equal(run.wave, ended?.survivalWave);
  assert.equal(run.wave, 1);
  await until(() => logs.some(log => log.includes("Delivered") && log.includes(run.runId)));
  const expected = `🏅 Survival completed: **Alphaeveryone** · Score **${run.score.toLocaleString("en-US")}** · Wave **1**`;
  assert.deepEqual(posts, [expected, expected], "429 is definitively rejected, then successful retry");
  assert.equal(profileReads, 2);
  onlineModeEvents.emit("survival-completed", run); // Repeat of same authoritative ID.
  await until(() => profileReads === 3);
  await delay(50);
  assert.equal(posts.length, 2, "Completed ID is not resent");

  mode = "unavailable";
  queueDiscord(discordWebhook(fixtureWebhook), "survival:uncertain-post", "test");
  await until(() => logs.some(log => log.includes("uncertain POST")));
  queueDiscord(discordWebhook(fixtureWebhook), "survival:uncertain-post", "test");
  mode = "server-error";
  queueDiscord(discordWebhook(fixtureWebhook), "survival:server-error", "test");
  await until(() => logs.some(log => log.includes("HTTP %d") && log.includes("503")));
  await delay(150);
  assert.equal(posts.length, 4, "Neither uncertain POST nor 5xx is retried");
  assert.ok(logs.every(log => !log.includes("local-fixture-webhook-token") && !log.includes(id)));
});
