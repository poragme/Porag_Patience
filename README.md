# Porag Patience

**One kid. Many obstacles. One door.**

A patience-test platformer by **Porag Apps**. Guide the kid across spikes,
spinning saws, patrolling spike-bugs, crumbling platforms, fake floors,
moving platforms and locked doors — through **15 levels** of rising
difficulty. Every death is free; your death counter is your patience score.

Free and open source (MIT). No ads, no in-app purchases, no permissions.

## Screenshots

![Title screen](screenshots/linux/01-title.png)
![Saw Alley gameplay](screenshots/linux/02-gameplay-saws.png)
![Near the door](screenshots/linux/03-near-door.png)
![Level select](screenshots/linux/04-level-select.png)

## Downloads

Grab the latest **.deb** (Linux) or **.apk** (Android) from the
[Releases page](https://github.com/poragme/Porag_Patience/releases).

### Linux

```sh
sudo apt install ./porag-patience_1.0.0_all.deb
porag-patience
```

Requires `python3` and `python3-pygame` (installed automatically by apt).

Run from source instead:

```sh
pip install pygame
python3 src/porag_patience.py
```

### Android

Install `PoragPatience.apk` on any Android 7.0+ phone. Fully offline,
no permissions. Landscape touch controls appear automatically.

## Controls

| Action | Keyboard (Linux) | Touch (Android) |
| --- | --- | --- |
| Move | Arrow Keys or A / D | ◀ ▶ buttons |
| Jump | SPACE, W or Up (tap = hop, hold = higher) | ▲ button |
| Respawn | R | — |
| Pause | ESC or P | ❚❚ button |
| Fullscreen | F11 | — |

## Features

- 15 hand-designed levels, identical on Linux and Android (one shared `levels.json`)
- Good-feeling platforming: coyote time, jump buffering, variable jump height
- Obstacles: spikes, patrol saws, spike-bug enemies, crumbling platforms,
  fake floors, moving platforms, spring pads, key-and-locked-door levels
- Checkpoint flags with instant respawn
- Death counter + timer HUD, level select with unlocks, end-of-game patience rank
- Tiny generated sound effects (jump, death, checkpoint, win jingles)

## Project layout

- `src/porag_patience.py` — the Linux game (Python 3 + pygame)
- `web/` — the HTML5 edition (Canvas + vanilla JS) used by the Android app
- `levels/levels.json` — shared level data for both editions
- `android/` — the Android WebView shell (`com.porag.patience`)
- `tests/` — headless self-tests for both editions
- `tools/` — level builder, asset generator, APK build script

## License

MIT — see [LICENSE](LICENSE). © 2026 Porag Apps.
