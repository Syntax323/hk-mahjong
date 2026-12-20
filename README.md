# Hong Kong Mahjong

Hong Kong Mahjong with AI opponents, an online/LAN multiplayer server, and builds for web, Windows, macOS and Linux.
Scoring and rules follow the Victoria Mahjong Club **HKMJ Cheat Sheet 1.3 (Modern)** and **Beginner's Guide 1.1**.

## Quick start

Requires Node.js 20+ (22 recommended).

```bash
npm install
npm run desktop        # run the desktop app (Electron)
npm start              # build the web client and start the multiplayer server
                       # → open http://localhost:8787 in a browser
```

## What's in it

| Folder | What it is |
|---|---|
| `shared/` | Rules engine used everywhere: tiles, wall, turn/claim state machine, fan scoring, payments, AI, match controller |
| `client/` | Browser UI (plain JS + SVG tiles, no framework). Bundled by esbuild into `dist/web` |
| `server/` | Node WebSocket server (`ws`). Serves the web client and runs game rooms |
| `desktop/` | Electron wrapper. Includes a **Host server here** button for LAN games |
| `test/` | Scoring unit tests, AI-vs-AI simulation, multiplayer integration test |
| `scripts/` | Web build, release build, tile importers |
| `build/` | App icon used by the desktop builds |
| `ci/release.yml` | GitHub Actions release workflow: move it to `.github/workflows/` (see Building and releasing) |

## Playing

- **Players:** 4 (standard), 3 or 2, for offline games and multiplayer tables. Short-handed tables are this game's own variants; the club sheets only cover 4 players:
  - **3 players:** Characters 2–8 are removed (1 and 9 stay, so Thirteen Orphans still works), there is no Seung (chow), and seats are East/South/West.
  - **2 players:** Dots 2–8 are removed as well, and there is no Seung. Bamboo is the only full suit, so flushes come up often.
  - Fan scoring and the payment table are unchanged. A self-pick is paid by everyone else at the table, and the dealer rotates through the seats in use.
  - Multiplayer tables don't need AI: 2 or 3 people can play on a 2- or 3-seat table. The host picks the seat count in the lobby or room. A table can't shrink below the number of people already seated.
- **Play vs AI** runs entirely in the browser/app, no server needed. Choose minimum fan (0–13), game length, AI strength and speed.
- **Multiplayer**: connect to a server, create a table (gets a 4-letter code) or join one. The host can:
  - add AI players to any seat, or fill all empty seats with AI when starting,
  - let AI play for anyone who disconnects (they get their seat back when they reconnect),
  - set minimum fan, game length, AI strength and a turn timer.
- Controls (Settings → Discarding):
  - **Click twice** (default): click a tile to select it, click it again to discard.
  - **Drag**: drag a tile onto the table to discard. Clicking selects a tile, and clicking it again deselects it.
  - In both modes Enter discards the selected tile, arrow keys move the selection, and Esc passes on a claim. With Auto arrange off you can drag tiles within your hand to reorder them.
- Every tile shows its number (1–9) or letter (E S W N for winds, R G W for dragons) in the corner. Turn this off in Settings. The winds in the center panel and on the name plates show their letter too.
- Flowers and seasons lie in front of their owner, between the hand and the center.
- Table layout: every player's hand sits along their own edge of the table, and discards and melds face the player they belong to. Every tile is drawn flat; its edge shows on the side you'd see from your seat. Your own hand is drawn 20% larger.
- Your options (Pong, Kong, Seung, Win, Pass, Self-pick, Kong on your turn) appear on the table in front of your hand. Discarding is done on the tiles themselves. Calls by any player ("Pong", "Kong", "Win! 5 fan") show briefly in front of that player.
- Hover any face-up tile to highlight every revealed copy of it (your hand, discards, melds).
- When someone wins, their hand is revealed first, everyone else's about 2.5 s later, and the result dialog about 5 s after the win. A draw shows all hands, then the result.
- Action panel options (also in Settings, saved between games):
  - **Auto arrange**: keep your hand sorted. Turn it off to arrange tiles yourself by dragging (a "Sort hand" button appears).
  - **Auto win**: declare a win automatically whenever one is allowed.
  - **Auto discard**: throw the tile you just drew when there is no win or kong to make.
  - **Skip calls**: pass automatically on Pong/Kong/Seung offers. Win offers still show unless Auto win is on.
- **Settings** (menu bar or main menu): table colour, tile back colour, tile face colour, hand sorting order (e.g. Bamboo, then Dots, then Characters, Winds, Dragons), the gameplay options above, corner labels, hints and sound.
- Sound: tile clacks, Pong/Seung/Kong/win calls, flowers, the hand reveal, payouts, and a shuffle and dice roll at the start of each hand. Settings has separate switches for sound effects and spoken calls, plus a volume slider. Sources and the file mapping are in `client/sounds/README.txt`. The pack came without a licence file, so check its terms before publishing it.
- Hints: a green dot marks discards that leave you ready, and when you are ready the side panel lists your waits with the fan each would score.

## Rules as implemented

- 144 tiles, flowers/seasons replaced from the back of the wall, dealer starts with 14.
- Chow (Seung) only from the player on your left. Pong/Kong from anyone. Concealed and promoted Kongs on your turn.
- Claim priority: Win > Pong/Kong > Chow. If two players can win on the same discard, the one next in turn order wins.
- Robbing the Kong applies to promoted Kongs (adding to a Pong), as on the cheat sheet.
- Seven Flowers / Eight Flowers can be declared as an instant win once you hold 7 / 8 bonus tiles.
- The minimum fan is checked for every win. The Win button only appears when the hand meets it; a self-pick that falls short is shown as "(below min)".
- Fan items stack; indented items on the sheet replace their parent (Kong Replacement replaces Self-Pick, Full Flush replaces Mixed Flush, Small/Big Three Dragons replace the per-dragon fan, and so on). Mixed Terminals, All Terminals and All Honours include the All Triplets fan.
- All Concealed Triplets: on a discard win the winning tile must complete the pair. A self-picked winning tile can complete a triplet.
- Payment table (New Style, discarder pays all). Self-pick: everyone pays. Discard: the discarder pays 2×. The dealer pays 2× and receives 2×. 13+ fan pays the limit (384).
- Dealer stays after a dealer win or a draw; otherwise the deal passes right. A round ends when the deal returns to the first dealer. Game length is 1, 2 or 4 rounds.

## Building and releasing

```bash
npm run build:web      # → dist/web  (static site: host anywhere, or let the server serve it)
npm run dist           # desktop app for the OS you're on → release/
npm run dist:win       # Windows installer + portable .exe
npm run dist:mac       # .dmg + .zip (must run on a Mac)
npm run dist:linux     # AppImage + .deb
npm run release        # tests + desktop app for this OS + web/server zip, all in release/
```

**All platforms at once (GitHub):** first move the workflow file into place. It ships as `ci/release.yml` because remote tools can't write into `.github` on your PC:

```bash
mkdir -p .github/workflows && git mv ci/release.yml .github/workflows/release.yml   # or move it in Explorer
```

That workflow builds Windows (installer + portable), macOS (dmg + zip), Linux (AppImage + deb) and a web-client/server zip on GitHub's machines. To publish:

```bash
git tag v1.0.0
git push origin v1.0.0
```

The workflow tests the code, builds everything and attaches the files to a GitHub Release for that tag. You can also start it from the Actions tab ("Run workflow"). That builds everything without publishing; the files appear as workflow artifacts. To publish a new version, bump `"version"` in package.json first.

The `homepage`/`repository` fields in package.json point to `github.com/Syntax323/hk-mahjong`. Change them if your repository has a different name. Linux .deb packages require a homepage.

Builds are unsigned, so Windows SmartScreen and macOS Gatekeeper will warn on first launch. On Windows choose "More info → Run anyway". On macOS right-click the app and choose Open.

The app icon is `build/icon.png` (1024×1024). electron-builder converts it for each platform.

## Running the server

```bash
npm run server                 # port 8787, also serves dist/web if it has been built
PORT=9000 npm run server       # custom port
node server/index.js --no-static
```

Players connect with `host:port` (e.g. `192.168.1.20:8787`). For play over the internet, forward the TCP port on your router or run it on a VPS. Behind HTTPS, use a reverse proxy (nginx/Caddy) to `/ws` and connect with `wss://your.domain`.
There's a health check at `/health`.

## Tile art

Tile faces for the suits, winds and Red/Green Dragons are from [WarL0ckNet/tile-art](https://github.com/WarL0ckNet/tile-art) (GPL-3.0), based on tiles by Martin Persson. That set is riichi-style, so White Dragon (blue frame, Hong Kong style) and the flower/season faces are drawn by `scripts/import-tiles.mjs`. The tile back is drawn in CSS: flat colour, fine vertical grooves and a lighter rim, after a real tile.

Because the art is GPL-3.0, if you distribute builds of this game, the GPL applies to the art: ship `client/tiles/LICENSE-tile-art.txt`, which the build already does, and make the source available.

To re-import the art: `git clone https://github.com/WarL0ckNet/tile-art` and then `npm run import:tiles -- path/to/tile-art`.

### Using other flower/season faces (e.g. from Wikimedia Commons)

1. Download the 8 SVGs you want, for example from [Category:SVG Planar illustrations of Mahjong tiles](https://commons.wikimedia.org/wiki/Category:SVG_Planar_illustrations_of_Mahjong_tiles), into one folder.
2. Name them `plum`, `orchid`, `chrysanthemum`, `bamboo`, `spring`, `summer`, `autumn`, `winter` (or `flower-1`…`flower-4`, `season-1`…`season-4`). Names that merely contain those words also work.
3. Run `npm run import:bonus -- path/to/folder "Author, licence, source URL"`.

Each image is scaled to fit the tile. The credit line is added to `client/tiles/README.txt`. Commons files are usually CC BY-SA or public domain, so check each file's page and keep the credit.

## Tests

```bash
npm test
node test/sim.test.js 3 200 hard,normal,easy,normal   # minFan, hands, AI level per seat
```
