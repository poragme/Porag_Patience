#!/usr/bin/env python3
"""Headless self-test for Porag Patience (Linux/pygame build)."""
import os, sys
os.environ.setdefault("SDL_VIDEODRIVER", "dummy")
os.environ.setdefault("SDL_AUDIODRIVER", "dummy")
os.environ["PORAG_PATIENCE_SAVE_DIR"] = "/tmp/porag-patience-test-save"

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src"))
import pygame
pygame.init()
import porag_patience as pp

screen = pygame.display.set_mode((pp.VIEW_W, pp.VIEW_H))
game = pp.Game(screen)

class Keys(dict):
    def __getitem__(self, k):
        return self.get(k, False)

def step(n, keys=None, dt=1 / 60):
    keys = keys or Keys()
    for _ in range(n):
        if game.state == "play":
            game.update(dt, keys)

fails = []
def check(name, cond):
    print(("PASS" if cond else "FAIL"), "-", name)
    if not cond:
        fails.append(name)

# all levels load
for i in range(1, 16):
    game.start_level(i)
    check(f"level {i} loads with spawn+door", game.level.spawn and game.level.door)

# --- Level 1: movement + jump
game.start_level(1)
p = game.player
x0 = p.x
step(30, Keys({pygame.K_RIGHT: True}))
check("player runs right", game.player.x > x0 + 40)
y_before = game.player.y
jumped = False
for i in range(40):
    step(1, Keys({pygame.K_SPACE: True}) if i < 6 else Keys())
    if game.player.y < y_before - 30:
        jumped = True
check("player jumps", jumped)

# --- death on spikes (level 1 spikes at tile 14,14)
game.start_level(1)
d0 = game.deaths_total
game.player.x, game.player.y = 14 * 40 + 6, 14 * 40
step(3)
check("spike death increments counter", game.deaths_total == d0 + 1)
check("respawn back at spawn", abs(game.player.x - game.level.spawn[0]) < 2)

# --- checkpoint (level 10, flag tile at row 14)
game.start_level(10)
lv = game.level
cp = lv.checkpoints[0]
game.player.x, game.player.y = cp[0] + 4, cp[1]
step(3)
check("checkpoint activates", lv.checkpoints[0][2] is True)
check("respawn moved to checkpoint", lv.respawn[0] == cp[0] + 6)
# die after checkpoint -> respawn at checkpoint, not spawn
game.player.x, game.player.y = 7 * 40 + 6, 14 * 40  # spikes at row 14 in L10 (^^ at x7-8)
step(3)
check("death after checkpoint respawns at flag", abs(game.player.x - (cp[0] + 6)) < 2)

# --- locked door (level 8): door without key does nothing, with key completes
game.start_level(8)
lv = game.level
game.player.x, game.player.y = lv.door[0], lv.door[1]
step(3)
check("locked door blocks without key", game.state == "play")
game.player.x, game.player.y = lv.key_pos[0], lv.key_pos[1]
step(3)
check("key pickup registers", lv.key_taken is True)
game.player.x, game.player.y = lv.door[0], lv.door[1]
step(3)
check("door completes level with key", game.state == "complete")

# --- plain door (level 1)
game.start_level(1)
lv = game.level
game.player.x, game.player.y = lv.door[0], lv.door[1]
step(3)
check("door completes level 1", game.state == "complete")
check("unlock persisted", game.save["unlocked"] >= 2)

# --- final level win flow
game.start_level(15)
lv = game.level
game.player.x, game.player.y = lv.key_pos[0], lv.key_pos[1]
step(2)
game.player.x, game.player.y = lv.door[0], lv.door[1]
step(3)
check("level 15 completion shows win screen", game.state == "win")

# --- crumble tile drops (level 4)
game.start_level(4)
lv = game.level
tile = next(iter([k for k, v in lv.dyn.items() if v.kind == "~"]))
game.player.x, game.player.y = tile[0] * 40 + 6, tile[1] * 40 - 38
step(50)
check("crumble tile falls after standing", lv.dyn[tile].state == "gone")

print()
if fails:
    print("FAILURES:", fails)
    sys.exit(1)
print("ALL TESTS PASSED")
