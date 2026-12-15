# Windows lobby join links

After deploying the public Live Games API and publishing a Windows build that
includes this feature, open the game and choose **Settings → Join Links →
Enable Windows Join Links**. This is optional and writes only the current user's
`chainrevival:` association. It targets the current EXE, so enable it again
after moving the extracted game folder. **Disable Windows Join Links** removes
the association.

Discord and the site should share `https://chain-revival.com/join/<lobby UUID>`.
That page offers **Open Chain Revival**, which invokes
`chainrevival://join/<lobby UUID>`. A browser may ask before opening the game.
Use **Join Linked Lobby** on the title screen and sign in if asked. The game
checks the lobby's current public listing before using the normal authenticated
join. The URL cannot select a server or bypass sign-in. Full, private, stale,
and started lobbies are not offered for joining.

If the game is already running or your browser cannot open the link, copy the
room number from the website. Open **Multiplayer** in the existing game and
select **Join Room** for that number. If the listed room is gone or is no
longer joinable, pick another one from **Live Games**. Nothing should interrupt
a match that is already open.

## Windows acceptance checks

- Install/extract the feature build to a folder with spaces and enable links.
- Use the deployed join page in a browser while the game is closed; check both
  a signed-in account and a launch that has to sign in first.
- Fill or start the lobby between opening the page and confirming in-game.
  Verify the linked join does not take a seat in a closed room.
- Click the link with the game already running; verify the existing match is
  untouched and the numbered-room fallback is available.
- Disable the association, and verify the website still shows the fallback.
- Do not use private or production matches for developer smoke tests.
