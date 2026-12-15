import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { allowSocketRequest, serveBrowserGame } from "../src/browser_game";

function request(url: string, host: string, origin?: string): IncomingMessage {
  return { url, headers: { host, origin } } as IncomingMessage;
}

test("browser match endpoint is opt-in and same-origin; native root is unchanged", () => {
  assert.equal(allowSocketRequest(request("/", "game.example"), false), true);
  assert.equal(allowSocketRequest(request("/game/ws", "game.example", "https://game.example"), false), false);
  assert.equal(allowSocketRequest(request("/game/ws", "game.example", "https://game.example"), true), true);
  assert.equal(allowSocketRequest(request("/game/ws", "localhost:5173", "http://localhost:5173"), true), true);
  assert.equal(allowSocketRequest(request("/game/ws", "game.example", "http://game.example"), true), false);
  assert.equal(allowSocketRequest(request("/game/ws", "game.example", "https://other.example"), true), false);
});

test("game routes serve optional bundle, usable cache headers, and matching MIME", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cr-web-test-"));
  let enabled = false;
  const server = createServer(async (req, res) => {
    if (!await serveBrowserGame(req, res, directory, enabled)) res.writeHead(200).end("website");
  });
  try {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const get = (route: string, options?: RequestInit) => fetch(endpoint + route, options);
    assert.deepEqual(await (await get("/api/browser-game")).json(), { ready: false });
    assert.equal((await get("/game/")).status, 404);
    enabled = true;
    assert.deepEqual(await (await get("/api/browser-game")).json(), { ready: false });
    for (const file of ["index.html", "index.js", "index.wasm", "index.pck"]) {
      await writeFile(join(directory, file), file);
    }
    await writeFile(join(directory, "index.wasm.gz"), gzipSync("index.wasm"));
    assert.deepEqual(await (await get("/api/browser-game")).json(), { ready: true });
    assert.equal(await (await get("/game/")).text(), "index.html");
    assert.equal((await get("/game/index.audio.worklet.js")).status, 404);
    const compressed = await get("/game/index.wasm");
    assert.equal(compressed.headers.get("content-type"), "application/wasm");
    assert.equal(compressed.headers.get("content-encoding"), "gzip");
    assert.equal(compressed.headers.get("vary"), "Accept-Encoding");
    assert.equal(await compressed.text(), "index.wasm");
    const conditional = await get("/game/index.wasm", {
      headers: { "If-None-Match": compressed.headers.get("etag")!, "Accept-Encoding": "gzip" },
    });
    assert.equal(conditional.status, 304);
    const raw = await get("/game/index.wasm", { headers: { "Accept-Encoding": "identity" } });
    assert.equal(raw.headers.get("content-encoding"), null);
    assert.equal(await raw.text(), "index.wasm");
    assert.equal((await get("/game/index.pck", { method: "HEAD" })).headers.get("content-length"), "9");
    assert.equal(await (await get("/play")).text(), "website");
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
