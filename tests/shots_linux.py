#!/usr/bin/env python3
"""Capture Linux screenshots: title, mid-level action, near-door moment."""
import os, sys
os.environ["PORAG_PATIENCE_SAVE_DIR"] = "/tmp/porag-patience-shot-save"
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src"))
import pygame
pygame.init()
import porag_patience as pp

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "screenshots", "linux")
os.makedirs(OUT, exist_ok=True)
screen = pygame.display.set_mode((pp.VIEW_W, pp.VIEW_H))
pygame.display.set_caption("Porag Patience")
game = pp.Game(screen)

class Keys(dict):
    def __getitem__(self, k):
        return self.get(k, False)

def frames(n, keys=None):
    for _ in range(n):
        if game.state == "play":
            game.update(1 / 60, keys or Keys())
        game.draw()

# 1) title
game.state = "title"
frames(3)
pygame.image.save(screen, os.path.join(OUT, "01-title.png"))

# 2) mid-level action: level 5 (saws), run right for a moment
game.start_level(5)
frames(50, Keys({pygame.K_RIGHT: True}))
frames(8, Keys({pygame.K_RIGHT: True, pygame.K_SPACE: True}))
pygame.image.save(screen, os.path.join(OUT, "02-gameplay-saws.png"))

# 3) near the door: level 1, walk the kid close to the door
game.start_level(1)
lv = game.level
game.player.x = lv.door[0] - 130
game.player.y = lv.door[1]
game.cam_x = max(0, lv.pixel_w - pp.VIEW_W)
frames(4, Keys({pygame.K_RIGHT: True}))
pygame.image.save(screen, os.path.join(OUT, "03-near-door.png"))

# 4) level select
game.state = "levels"
game.save["unlocked"] = 6
frames(2)
pygame.image.save(screen, os.path.join(OUT, "04-level-select.png"))
print("saved shots to", OUT)
