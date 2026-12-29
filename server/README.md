# Chain Revival — Local Multiplayer Server

Authoritative Node.js + TypeScript WebSocket server for LOCAL_MULTIPLAYER.

The server owns the match `GameState` and resolves `MoveCommand` through a
ported ActionResolver movement slice. Godot clients present results only.

## Requirements

- Node.js 18+

## Run locally

```bash
cd server
npm install
npm run dev
```

The server listens on `ws://localhost:3000` and creates one match (`local-mp-1`)
on Farm Fight (`ff_farm`).

## Two-window test

1. Start the server (`cd server && npm run dev`).
2. Launch two Godot editor instances of this project (or two exported builds).
3. In each window: **Multiplayer** → connect → pick **USA** or **GERMANY**.
4. Each side can only be taken once. Both windows receive the same snapshot.
5. USA issues Run To; both windows animate that soldier. Same for Germany.
6. USA cannot move German soldiers (server rejects). Vice versa.

## Scripts

| Script | Description |
|--------|-------------|
| `npm run dev` | Run with `tsx` (development) |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run compiled output (`node dist/index.js`) |

## Messages

| Direction | `type` | Role |
|-----------|--------|------|
| C→S | `hello` | Handshake; server replies `welcome` + `clientId` + `matchId` |
| C→S | `request_side` | `USA` / `GERMANY`; exclusive ownership |
| S→C | `side_assigned` / `side_denied` | Server-owned side |
| S→C | `match_snapshot` | Initial authoritative state (map id + soldiers) |
| C→S | `move_command` | Intent only (`requestId`, soldier, destination, mode, scope) |
| S→C | `move_result` | Broadcast ActionResult paths |
| S→C | `movement_tick` | Authoritative tile steps / completions |

Single-player / Offline Quick Start never talks to this server.

### Optional Discord match feed

Set `DISCORD_MULTIPLAYER_WEBHOOK_URL` as a server secret to enable the
`#multiplayer-matches` feed. Never place webhook URLs in Godot build config or
the repository. The server polls registered public lobbies and emits new lobby
announcements, match starts, and results. Training and regimental rooms,
private solo sessions, development guests, and unrecognized lobby references
are excluded. `PUBLIC_GAME_SERVER_URL` overrides the exact public game-server
URL used to select eligible lobby rows; set this explicitly on staging.
With no webhook configured, posting is disabled.

For the separate `#survival-scores` channel, set
`DISCORD_SURVIVAL_WEBHOOK_URL` as another server secret. The feed accepts
only completed authoritative online Survival runs with an authenticated
player and a resolvable public profile. Offline, abandoned, and development
guest runs are not posted. Each completed run is announced, not just a
personal best. Use **Retreat** for a deliberate finish instead of closing the
match or browser.

For Fly production, the exact webhook variable must exist in the app's own
Secrets (not just GitHub Actions). Deploying the image does not create this
secret. On startup, look for `[Discord Survival] Enabled` in the app's logs;
if the feed is disabled, logs distinguish missing and invalid configuration.
For a signed-in completed run, `[Discord feed] Delivered survival:` confirms
Discord accepted the message, and skipped/rejected/unavailable logs identify
failed attempts without showing any webhook token. The server retries the
public display-name lookup and explicit HTTP 429 rate limits, but will not
retry an ambiguous POST that might have been accepted. This is not a durable
outbox or historical backfill; a server restart can lose pending announcements.

The same public lobby projection is used by `GET /api/live-games` and
`GET /api/live-games/<lobby UUID>`. Both routes run on the website's own
game server and never return account IDs, private rooms, or credentials.
The game still performs its existing authenticated join RPC, which rechecks
that the lobby is waiting and has a seat.

The multiplayer posts' **Join Lobby** link uses `PUBLIC_WEBSITE_ORIGIN`
(default: `https://chain-revival.com`). Open lobbies link directly to their
join landing page; match starts and results link to Live Games because the
multiplayer server does not admit new players once the match is underway.
