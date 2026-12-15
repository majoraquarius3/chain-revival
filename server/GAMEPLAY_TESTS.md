# Gameplay checks

Run these against a disposable test server with the same code and maps. Do not run
the harness against production. It creates development guests and sends gameplay commands.

```sh
cd server
npm ci
ALLOW_DEV_GUESTS=1 GAMEPLAY_TEST_METRICS=1 BIND_HOST=127.0.0.1 npm run dev
```

From another terminal in `server/`:

```sh
npm run test:smoke                     # human 1v1, online Survival, online bot 1v1
npm run test:smoke -- human_1v1         # human baseline only
npm run test:smoke -- survival          # online Survival only
npm run test:smoke -- bot_1v1           # online bot 1v1 only
```

The smoke client uses the actual WebSocket protocol. It loads into the match,
waits for the simulation heartbeat, sends a move, observes an authoritative
movement tick, halts the soldier with the DOWN order and checks that the
server accepts Fire At Will. The check does not imply a shot was fired or
that a Windows/Godot build was played. Smoke tests use a fresh server process
per run to avoid changing or inheriting someone else's lobby.

Optional `SERVER_URL=ws://127.0.0.1:3001` changes the port. Only a
loopback URL is accepted; if using a tunnel, forward only an authorized
private staging server and do not provide production credentials.

## Concurrent match load

Use a fresh disposable server for each run. Start with a human baseline, then
add private games in a second run to compare. The script waits until all
clients have chosen sides and loaded; it then measures after deployment.

```sh
npm run test:load
SURVIVAL_MATCHES=2 BOT_MATCHES=1 DURATION_SEC=30 npm run test:load
HUMAN_TEAM_SIZE=5 SURVIVAL_MATCHES=2 DURATION_SEC=30 npm run test:load
```

`HUMAN_TEAM_SIZE=0` skips humans; `MAP_ID` selects the human map and must
support the requested team size. Choose `COMMAND_INTERVAL_MS` in 200–2000 ms.
The default is 350 ms. Counts reflect replies that the server marked
successful, not the number sent. Timeout/disconnect or missing heartbeats
invalidate the run. The heartbeat-lateness metric includes websocket and
load-generator scheduling. Compare it with server `[SimClock]` catch-up logs
before attributing delay to the server, and monitor CPU and memory independently.
When `GAMEPLAY_TEST_METRICS=1` and dev guests are enabled, each match also
reports server-only late pumps (wake at least one whole tick late), catch-up
ticks, and simulated time discarded due to the catch-up cap. The counters
are measured between the first and last observed heartbeats of the run.

The current public game server has one human match per process, so
`HUMAN_MATCHES=2` (or higher) fails explicitly instead of simulating multiple
public lobbies in one match. One–two–four human 5v5 sessions on a single
process is not a supported test until public match isolation exists.
The script never connects directly to a public server; a private Fly test
requires an explicitly authorized staging instance, no production credentials,
and a loopback tunnel.
