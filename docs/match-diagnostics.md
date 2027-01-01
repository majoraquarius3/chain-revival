# Private match diagnostics: Phase 1 (local only)

## Existing replay audit

* `ReplayRecorder` captures a map/soldier list at construction and an allowlist of broadcast action results, combat shots and match-end messages. It does **not** capture movement ticks, later spawns, true positions/stances every 500 ms or AI decision inputs; a replay can therefore diverge from what actually happened. The website `ReplayViewer` steps through the event stream, not an authoritative state timeline.
* `index.ts` saves the legacy JSON replay only for a completed match with authenticated players on both sides. It returns before `saveReplay` for missing accounts. `SoloSession` emits Survival scoring independently; it does not call `saveReplay`; guest rooms likewise do not write replay data. The original SQL gives public SELECT access to the legacy replay table, so do not put private diagnostics there.
* The existing deterministic RNG has seed and call count, but those alone plus periodic snapshots are not a full deterministic replay. Exact accepted **human** input, initial configuration, spawn/equipment changes and implementation/map version would be necessary to reconstruct every tick. The scripted client is useful for local repro, not a recorder. No existing replay rows were visible to the public website reader during this review; local measurement below is not production storage usage.

## Local recording

Disabled by default. No SQL, API, Fly config, public replay schema, viewer or production behavior is changed. An isolated server with no Supabase credentials, no Fly environment and not NODE_ENV=production can be explicitly started with `ALLOW_DEV_GUESTS=1` and `MATCH_DIAGNOSTICS_DIR` set to an **existing private subdirectory under the operating-system temp directory**, outside the website. Example on Linux/macOS:

```sh
cd server
export MATCH_DIAGNOSTICS_DIR="$(mktemp -d)"
export ALLOW_DEV_GUESTS=1
# No Supabase or Discord secrets should be configured on this disposable server.
npm run dev
```

The configured directory is resolved before write to reject symlinks outside OS temp. Each captured run writes a private UUID folder (0700 on Unix) containing `trace.jsonl.gz` (0600, no overwrite); no public API or upload. The recording starts on the first simulation tick, not the waiting lobby, then samples every 500 simulation ms including deployment, records actual AI think decisions, and finalizes once on completed/forfeited/abandoned match. Solo Survival and 1v1 AI, guest multiplayer and ordinary local multiplayer use the same lifecycle. Dev-guest multiplayer through the ordinary multiplayer entry point is labelled multiplayer; training/regimental account policy isn't differentiated in this local-only phase (no authenticated account backend). Offline Godot games are outside the server; no recording. Empty lobbies and a pre-tick disconnect create no file. A process crash or forced exit before asynchronous finalization loses the current trace.

Limits: 8 MiB of uncompressed JSON lines per trace, including a reserved final marker, four traces active or awaiting writes, and 16 admitted traces per server process. An over-limit match keeps the beginning; footer marks `truncated` and `truncatedAt`; also counts later skipped periodic snapshots, but does not claim a count of omitted AI decisions. Admission failures produce a warning. Remove test traces after review. String assembly is deferred with setImmediate and compression uses async zlib. The simulation continues on write failure. The private data is not stored in Supabase and must not be served out of a static/public directory.

## Schema 1 (JSON Lines, game simulation milliseconds)

* Header: run UUID, mode, map, difficulty if known, optional sanitized configured build label, tick frequency, RNG seed and call count.
* Snapshot: simulation clock `t`, RNG count, scenario time remaining; soldiers are tuples ordered `[team,id,x,y,facingX,facingY,stance,dead,moving,moveMode,stress,stunned,ammo,fireControl,targetTeam,targetSoldier,orderDestinationX,orderDestinationY,receivedSuppressionThisTick]`. Booleans are 0/1; destination null when no path. Values are observed simulator state; a transient flag may be absent even if the soldier was fired on since the previous sample.
* AI decisions: numeric commander/team, concrete plan, previous/post state, objective ID and cell, current target key (in-game team:soldier), actual visible refs and reaction refs as team/id pairs. Scoped Survival uses its actual `survivalAssault` boolean instead of the normal reaction list. Squad tuples are soldier ID, stress, moving, suppression flag at the think. Cover searches report near and toward cells, radius, claim/prefer-behind flags, returned cell (-999/-999 if none), eligible adjacent-cover count before claim filtering, claimed-reject count, directional-reject count, number scored, budget-reached flag. These are actual search counters, not inferred reasons for why a subsequent move was chosen. Orders are observed submitted commands: type, soldier ID, destination x/y, scope, mode or stance, target soldier, accepted boolean. Candidate selection, order submission and acceptance are separate observations; an unsubmitted candidate is not a claim about which post-search condition rejected it. No chat, usernames, user IDs, IPs, auth tokens, client/request IDs, or raw network messages.
* Footer: final simulation time, completion class, numeric end cause when known, truncation state/cutoff and skipped snapshot count.

## Benchmark

The reproducible fixed-tick command is `cd server && node --import tsx src/match_diagnostics_benchmark.ts`. Each run directly exercises `LocalMatch.advanceRealtime(50)`, not a sleep-based 30-minute wall-clock test. Farm Fight, eight soldiers, stationary human side and AI defense, native deterministic game rules, natural scenario end after 36,000 ticks and 1,800,000 simulated milliseconds. The harness alternates recorder off/on/on/off, captures the existing public replay after end, checks exact SHA-256 equality of public replay and final authoritative snapshot across all four trials, and measures elapsed wall time, p99 fixed-tick time and serialized/gzipped output. Compression timing is measured separately after simulation, not part of tick time. A single map/roster and low-contact fixture is not a worst-case Survival wave, network, actual Fly host, player-facing FPS or load test. 

Observed (Jan 1, 2027, isolated shared cloud CPU; no DB calls, no network, four trials; the optional build metadata field was added after this measurement):

| Measure | Recorder off | Recorder on |
| --- | ---: | ---: |
| Wall time (two trials) | 17.34 s / 14.35 s | 15.96 s / 15.00 s |
| p99 tick time | 5.24 ms / 4.16 ms | 4.77 ms / 4.29 ms |
| Existing replay JSON | 46,285 bytes | 46,285 bytes |
| Existing replay gzip | 4,292 bytes | 4,292 bytes |
| Private trace raw | — | 5,660,259 bytes |
| Private trace gzip | — | 78,488–78,490 bytes (about 77 KiB) |
| Private trace events | — | 12,603, no truncation |
| Benchmark gzip timing (after ticks) | — | 36.6–128.2 ms |

The timings overlap in a shared environment: no measurable simulation slowdown in this fixture, **not** evidence of a speedup or an assurance of negligible overhead under heavy waves. An additional 120-second Normal Survival contact fixture (`node --import tsx src/match_diagnostics_benchmark.ts --survival` from server) advanced a squad toward the map center, allowed genuine combat and second/third wave timing, and retreated at 2,400 ticks. It produced an identical public replay and final state with/without tracing, and 450,732 bytes raw / 19,625 bytes gzip private (1,144 records, not truncated); legacy JSON was 163,761 bytes / 11,876 gzip. Wall/p99 was 1.42 s / 9.26 ms off and 0.54 s / 3.78 ms on; the single pair is warm-up/shared-CPU sensitive, not an estimate of speedup or heavy multi-wave capacity. A separate real local WebSocket test drove the existing scripted client's movement/stance/fire-control smoke for all three online modes (three expected private gzip traces, no guest IDs), and a fresh Normal Survival session through the actual server socket followed by Retreat produced its completed trace with 12 AI think events. The fixed-tick trace preserves the exact public replay and final state digest across the four trials.

## Phase 2, not installed or activated

Before enabling in production, decide hosting, privacy notice, retention and admin-only access. If the current Supabase plan is free, Cloudflare R2 Standard is a plausible low-cost separate private object store; if already paying for Supabase Pro, a private existing bucket may be simpler. Evaluate actual usage and pricing at rollout, not this fixture alone. A suggested lifecycle is 60-day automatic expiry, with deliberately flagged investigations retained until resolution. Keep the existing public summaries separate. Use private match metadata and authorization checks, not a public replay lookup or guessable signed links; don't store account data, credentials, IPs, chat, or raw network payloads. Evaluate chunked and periodically flushed traces for crash recovery, quotas/concurrency under a real peak encounter, storage failure/retry, explicit loss counters, richer deterministic reproducibility, private viewer timeline/seek and clip exports before broad collection.
