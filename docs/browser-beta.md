# Chain Revival desktop browser beta

One Godot project exports both **Web Desktop** and **Windows Desktop**. Both
use the existing authoritative Node server and player accounts. The browser
opens the game at `/game/`; the normal website entry is `/play`. The client
uses the origin that served the game, with HTTPS/WSS outside localhost. Don't
serve the game bundle from a separate host. Touch controls are available in the same browser export.

## Automatic local Web builds on Windows

Install the matching Godot Web export templates once. In PowerShell, from the
repository root, start the watcher and leave the window open:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\dev-web.ps1
```

It finds your Godot editor or asks you to pick the EXE once. It builds into
`build/web-local` when you pull or edit Godot files, maps, or assets. When it
says **Web build ready**, hard-refresh the local game tab (Ctrl+Shift+R). A
server-only or website-only change does not rebuild the Web bundle. Use
`-Once` for a single build or `-GodotPath` to explicitly select an editor.

In your existing local Node server PowerShell tab, set
`$env:WEB_GAME_DIR = 'C:\GitHub\chain-revival\build\web-local'` before restarting
Node (adjust the checkout path if needed). Keep `WEB_GAME_ENABLED=1` and your
usual local settings. The watcher does not start or deploy a server. You only
need to restart Node to change its settings or pick up server changes, not
after a successful Web rebuild.

## Try locally without the watcher

1. Use the same Godot version as the Windows workflow (4.7.2). Install its export
   templates in Godot, then export **Web Desktop** to `build/web/index.html`.
   On Linux/macOS, `sh tools/export_web_beta.sh` also compresses the bundle.
2. Build the website from `website/` with `npm ci` and `npm run build`.
3. In the PowerShell window for Node, set `$env:WEB_GAME_ENABLED = '1'`
   and `$env:ALLOW_GUEST_PLAY = '1'`. Restart Node as in
   [local online testing](local-online-testing.md).
4. Open `http://127.0.0.1:3000/play` in a desktop browser and select
   **Launch Game**. Select Survival, 1v1 vs AI, or Multiplayer, then select
   **Play as Guest** in the sign-in prompt. Open a second tab for an invite-only
   Farm Fight match. Signed-in Multiplayer opens Game Rooms directly.
   Survival reuses the original difficulty picker (Normal: 60s, Hard: 30s,
   A-town: 15s). Watch the countdown and confirm a second four-soldier squad
   deploys even if the first squad was cleared. Retreat should show the debrief.
   Pull/rebuild the client and restart Node together to test recurring waves.
   The Vite dev server also proxies the bundle and socket to local Node.
5. For account play, configure Node's usual Supabase credentials and sign in
   **inside the game**. The website and game sign-in screens use the same
   account but separate browser sessions. No database migration is needed
   for Web; normal signed-in score persistence still needs the existing
   Survival migration. Never run score-writing tests against production.

## Build and release

**Build Browser Beta** in GitHub Actions produces an artifact, not a release
or deploy. For a planned Fly deployment, optionally unpack its files into
`website/public/game/` before building the app image. The existing website
build copies the bundle into `/website/dist/game`. Enable `WEB_GAME_ENABLED`
on the server only when the bundle is present and ready. Guest access is an
independent `ALLOW_GUEST_PLAY` toggle; this beta's guest sessions and rooms
require a single server process. Keep both build exports on the same release
revision. Windows build and updater workflows are unchanged.

## Phone and tablet controls

Use the **same** Web Desktop export and `/play` page. A touchscreen-first
browser gets larger controls; you don't have to build or install another app.
On phones, rotate to landscape. A drag pans, and two fingers pinch to zoom.
Select **All** or a soldier, tap **Run**, **Crawl**, **Fire at**, **Face** or
**Grenade**, then tap the map. The outlined tile and coordinates are a preview:
tap **Apply** to send the order, or **Cancel** to back out. Stance and fire mode
still change immediately. The **Menu** button gives access to loadouts, team
commands and the classic toolbar/chat.

### Phone playtest

Run this against a local or private HTTPS beta, not the production match database.
Do a complete pass on an iPhone in Safari and an Android phone in Chrome:
1. Start in portrait, rotate, and check that the canvas and buttons clear the
   notch and browser bars. Try a guest solo match without typing anything.
2. Arm a squad move and drag across the map, then pinch: neither sends a move.
   Tap a tile to preview, then apply; repeat with a single soldier and cancel.
3. Host and join guest multiplayer across two devices, using the invite field
   and the phone keyboard. Switch away briefly and verify the original seat
   resumes when the guest reconnect window permits it.
4. Check sign-in, sound after the first tap, and the desktop keyboard/mouse
   path after mobile changes. Emulation is not a substitute for this pass.

Gesture and toolbar regression tests:
`godot --headless --path . --script scripts/tests/touch_gestures_smoke.gd`.
