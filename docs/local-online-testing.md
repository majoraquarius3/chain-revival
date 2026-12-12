# Test the online solo modes from Godot

1. Pull the same branch for the Godot project and Node server.
2. From the repository's `server` directory, install dependencies with
   `npm ci` if needed. In PowerShell, set `$env:BIND_HOST = '127.0.0.1'`,
   then run `npm run dev`. The default port is 3000.
3. Run the project in the Godot editor and choose **Survival - Online** or **1v1 vs AI - Online**. The editor uses
   `ws://127.0.0.1:3000` for these modes. Installed builds default to Fly.
   Human Multiplayer still follows the lobby you choose.
4. In Survival, choose Normal (60 seconds), Hard (30 seconds), or A-town
   (15 seconds). New fireteams deploy on that cadence even when earlier
   squads are still fighting or were all wiped out. Watch the HUD for the
   countdown and use Retreat to verify the debrief. Restart Node after
   pulling server changes and rebuild the browser client from the same revision.

For a different host or port, use `--server=ws://127.0.0.1:YOUR_PORT` or
put the WebSocket URL on its own line in a local, git-ignored
`dev_server.txt` next to `project.godot`. The command-line value takes
precedence. Remove a stale override to restore the default.

To play without database writes, set `$env:ALLOW_DEV_GUESTS = '1'` in the
Node PowerShell window before starting it, omit the Supabase and Discord
credentials, and put `on` in `dev_guest.txt` next to `project.godot`.
Remove that file to return to signed-in testing. A signed-in score test needs
the local server configured for the same Supabase project as the client;
after migration `037_survival_runs.sql`, completed signed-in Survival runs
write real scores to that database. No deploy is required.

## Guest play beta

Keep production off unless you choose to enable it. To try locally, set
`$env:ALLOW_GUEST_PLAY = '1'` in the PowerShell window that runs Node, then
restart the server. This does not require Supabase credentials or a migration.
While signed out, choose **Survival**, **1v1 vs AI**, or **Multiplayer** and
then select **Play as Guest**. Signed-in Multiplayer opens the numbered Game
Rooms directly, without invite codes. To test guest multiplayer, run a second
signed-out copy against the same server: one player selects **Host**, the other
selects **Join** and enters the invite code.

Guest multiplayer is invite-only, one-on-one on Farm Fight, and does not show
up in Live Games or affect either player's account stats, prestige, or
leaderboard. Guest play does not post to Discord or include in-match chat.
A brief multiplayer disconnect keeps your seat for 30 seconds. Closing and
reopening the game starts a new guest identity; there is no saved rejoin.
Guest identities and guest rooms are in memory, so use a single server
instance for this beta (a restart clears both). Do not enable the separate
developer guest flag for public guest play.

## Compare against the previous offline modes

The standard player menu shows the server-backed modes and Tutorial. The old
offline Single Player, Survival and quick-start code stays in the project for
developer comparisons. To reveal the legacy buttons, use the Godot editor build
with the user argument `--legacy-offline` (for example,
`godot --path . -- --legacy-offline`). Developer quick starts still follow the
developer menu's visibility rules. The regular Windows and Web exports ignore
this switch.
