import assert from "node:assert/strict";
import { test } from "node:test";

test("only the opted-in Fly app can bulk-close shared lobbies", async t => {
  const keys = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "LOBBY_CLEANUP_FLY_APP", "FLY_APP_NAME"] as const;
  const original = keys.map(key => process.env[key]);
  t.after(() => {
    keys.forEach((key, index) => {
      const value = original[index];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });

  process.env.SUPABASE_URL = "https://example.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "local-test-only";
  delete process.env.LOBBY_CLEANUP_FLY_APP;
  delete process.env.FLY_APP_NAME;

  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  const { finishAllLobbies } = await import("../src/supabase_client");
  await finishAllLobbies();

  process.env.LOBBY_CLEANUP_FLY_APP = "production";
  await finishAllLobbies();
  process.env.FLY_APP_NAME = "staging";
  await finishAllLobbies();
  assert.equal(fetchMock.mock.callCount(), 0);

  process.env.FLY_APP_NAME = "production";
  await finishAllLobbies();
  assert.equal(fetchMock.mock.callCount(), 1);
  const [url, options] = fetchMock.mock.calls[0].arguments as unknown as [string, RequestInit];
  assert.equal(url, "https://example.invalid/rest/v1/lobbies?status=eq.in_progress");
  assert.equal(options.method, "PATCH");
  assert.deepEqual(JSON.parse(String(options.body)), { status: "finished" });
});
