# Windows in-app update release check

Before announcing a release, verify the previous supported **packaged Windows
build** can update without replacing its files by hand. A GitHub Release alone
does not advertise a build to installed games: check that the publishing job's
site-settings step succeeds and the selected update feed points to the intended
tag and ZIP. Don't change production settings just to reproduce an old failure.

1. On a disposable Windows account or VM, extract the previous exported ZIP to
   a writable folder outside any project checkout. Leave the EXE and PCK together.
2. Launch it and record the starting version. Confirm **Update Available** lists
   the expected version, then click **Update Now**.
3. Verify the download completes, the old process closes, and the game restarts
   with the target version on its main menu. Close and launch the same EXE again:
   it should not offer the same update twice.
4. Repeat from a path with spaces. In a disposable copy, test failure recovery
   and verify the prior game still launches if replacement fails.

If no offer is displayed, inspect
`%APPDATA%\Godot\app_userdata\Chain Revival\updates\updater.log`.
It distinguishes a skipped check, a feed error, a rejected asset, an equal
version, and a detected upgrade. If downloading succeeds but restart fails,
inspect `update.log` in the same directory for the file-swap/relaunch result.
For the first Beta, use `v0.22.13` → `v0.22.14-beta`. Advance the
patch number: `0.22.13-beta` would compare older than the already-published
`0.22.13`. Record the old and new version and relevant log lines. The historical
`v0.22.12-alpha` → `v0.22.13` hop is useful if a test feed still advertises
that exact target; `0.22.13` compares newer regardless of the omitted suffix.

The Godot gameplay foundation suite tests version ordering and script creation
on all platforms. It executes the actual file-swap success/rollback tests only
on Windows. Those checks do not replace the packaged in-app test above.
