#!/usr/bin/env python3
"""
Porag Patience — a patience-test platformer by Porag Apps.
Help the kid cross spikes, saws, crumbling floors and worse... and reach the door.
Free and open source (MIT). Runs on Python 3 + pygame.
"""
import json
import math
import os
import sys
import time

import pygame

# ---------------------------------------------------------------- constants
TILE = 40
VIEW_W, VIEW_H = 1280, 720
FPS = 60

GRAVITY = 2100.0
MOVE_SPEED = 265.0
JUMP_VEL = -790.0
SPRING_VEL = -1200.0
MAX_FALL = 980.0
COYOTE_TIME = 0.09
JUMP_BUFFER = 0.12

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ASSET_DIR = os.path.join(BASE_DIR, "assets")
LEVELS_PATH = os.path.join(BASE_DIR, "levels.json")

SAVE_DIR = os.environ.get(
    "PORAG_PATIENCE_SAVE_DIR",
    os.path.join(os.path.expanduser("~"), ".local", "share", "porag-patience"),
)
SAVE_PATH = os.path.join(SAVE_DIR, "save.json")

# colours
C_SKY_TOP = (16, 20, 42)
C_SKY_BOT = (38, 52, 96)
C_GROUND = (96, 72, 48)
C_GROUND_TOP = (74, 160, 84)
C_GROUND_DARK = (74, 55, 36)
C_CRUMBLE = (178, 148, 96)
C_FAKE = (104, 80, 54)
C_SPIKE = (216, 222, 232)
C_DOOR = (146, 92, 40)
C_DOOR_GLOW = (255, 205, 80)
C_TEXT = (238, 242, 250)
C_DIM = (160, 170, 195)
C_ACCENT = (255, 205, 80)
C_RED = (232, 72, 72)
C_GREEN = (64, 200, 105)
C_PANEL = (22, 27, 48)
C_BUTTON = (44, 56, 96)
C_BUTTON_HOVER = (64, 82, 138)


def clamp(v, a, b):
    return a if v < a else b if v > b else v


def rects_overlap(a, b):
    return a[0] < b[0] + b[2] and a[0] + a[2] > b[0] and a[1] < b[1] + b[3] and a[1] + a[3] > b[1]


# ---------------------------------------------------------------- save data
def load_save():
    try:
        with open(SAVE_PATH) as f:
            d = json.load(f)
        return {"unlocked": int(d.get("unlocked", 1)), "best_deaths": d.get("best_deaths")}
    except Exception:
        return {"unlocked": 1, "best_deaths": None}


def write_save(data):
    try:
        os.makedirs(SAVE_DIR, exist_ok=True)
        with open(SAVE_PATH, "w") as f:
            json.dump(data, f)
    except Exception:
        pass


# ---------------------------------------------------------------- sounds
class Sounds:
    def __init__(self):
        self.s = {}
        try:
            pygame.mixer.init(22050, -16, 1, 256)
        except Exception:
            return
        snd_dir = os.path.join(ASSET_DIR, "sounds")
        for name in ("jump", "spring", "death", "checkpoint", "key", "win", "click", "unlock"):
            p = os.path.join(snd_dir, name + ".wav")
            if os.path.exists(p):
                try:
                    self.s[name] = pygame.mixer.Sound(p)
                except Exception:
                    pass

    def play(self, name):
        snd = self.s.get(name)
        if snd:
            try:
                snd.play()
            except Exception:
                pass


# ---------------------------------------------------------------- level
class DynTile:
    """A crumbling or fake tile with state."""
    __slots__ = ("x", "y", "kind", "state", "timer")

    def __init__(self, x, y, kind):
        self.x, self.y, self.kind = x, y, kind
        self.state = "idle"   # idle -> shaking -> gone -> idle
        self.timer = 0.0

    @property
    def solid(self):
        return self.state != "gone"

    def rect(self):
        return (self.x * TILE, self.y * TILE, TILE, TILE)


class Saw:
    __slots__ = ("cx", "cy", "minx", "maxx", "x", "dir", "speed", "r")

    def __init__(self, cx, cy, minx, maxx, speed):
        self.cx, self.cy = cx, cy
        self.minx, self.maxx = minx, maxx
        self.x = float(cx)
        self.dir = 1
        self.speed = speed
        self.r = 17

    def update(self, dt):
        self.x += self.dir * self.speed * dt
        if self.x > self.maxx:
            self.x = self.maxx
            self.dir = -1
        elif self.x < self.minx:
            self.x = self.minx
            self.dir = 1

    def rect(self):
        return (self.x - self.r + 4, self.cy - self.r + 4, (self.r - 4) * 2, (self.r - 4) * 2)


class Enemy:
    __slots__ = ("x", "y", "dir", "speed", "w", "h")

    def __init__(self, x, y):
        self.x, self.y = float(x), float(y)
        self.dir = 1
        self.speed = 62.0
        self.w, self.h = 30, 30

    def rect(self):
        return (self.x + 3, self.y + 4, self.w - 6, self.h - 4)


class Mover:
    """A moving platform made of n tiles."""
    __slots__ = ("x", "y", "w", "minx", "maxx", "dir", "speed", "dx")

    def __init__(self, x, y, w_tiles, minx, maxx):
        self.x, self.y = float(x), float(y)
        self.w = w_tiles * TILE
        self.minx, self.maxx = float(minx), float(maxx)
        self.dir = 1
        self.speed = 72.0
        self.dx = 0.0

    def update(self, dt):
        old = self.x
        self.x += self.dir * self.speed * dt
        if self.x > self.maxx:
            self.x = self.maxx
            self.dir = -1
        elif self.x < self.minx:
            self.x = self.minx
            self.dir = 1
        self.dx = self.x - old

    def rect(self):
        return (self.x, self.y, self.w, 20)


class Level:
    def __init__(self, data, index):
        self.index = index
        self.name = data["name"]
        self.w = data["width"]
        self.h = data["height"]
        self.rows = data["rows"]
        self.solids = set()          # (tx, ty) of '#'
        self.spikes = []             # (tx, ty)
        self.springs = set()
        self.dyn = {}                # (tx,ty) -> DynTile ('~' or 'F')
        self.hidden_spikes = []      # dicts: tx, ty, state, timer
        self.fallers = []            # dicts: x, y, ox, oy, vy, state
        self.trolls = {}             # (tx,ty) -> revealed (bool)
        self.saws = []
        self.enemies = []
        self.movers = []
        self.checkpoints = []        # (tx, ty, active)
        self.key_pos = None
        self.key_taken = False
        self.door = None             # (tx, ty)
        self.spawn = (80, 80)
        saw_speed = 95 + index * 6
        for ty, row in enumerate(self.rows):
            tx = 0
            while tx < self.w:
                ch = row[tx]
                if ch == "#":
                    self.solids.add((tx, ty))
                elif ch == "^":
                    self.spikes.append((tx, ty))
                elif ch == "B":
                    self.springs.add((tx, ty))
                elif ch in ("~", "F"):
                    self.dyn[(tx, ty)] = DynTile(tx, ty, ch)
                elif ch == "*":
                    lo = tx
                    while lo > 0 and (lo - tx) > -6 and (lo - 1, ty) not in self.solids:
                        lo -= 1
                    hi = tx
                    while hi < self.w - 1 and (hi - tx) < 6 and (hi + 1, ty) not in self.solids:
                        hi += 1
                    self.saws.append(Saw(tx * TILE + TILE // 2, ty * TILE + TILE // 2,
                                         lo * TILE + TILE // 2, hi * TILE + TILE // 2, saw_speed))
                elif ch == "E":
                    self.enemies.append(Enemy(tx * TILE + 5, ty * TILE + 10))
                elif ch == "=":
                    n = 0
                    while tx + n < self.w and row[tx + n] == "=":
                        n += 1
                    lo = tx
                    while lo > 0 and (tx - lo) < 5 and (lo - 1, ty) not in self.solids:
                        lo -= 1
                    hi_end = tx + n - 1
                    hi = hi_end
                    while hi < self.w - 1 and (hi - hi_end) < 5 and (hi + 1, ty) not in self.solids:
                        hi += 1
                    minx = lo * TILE
                    maxx = hi * TILE + TILE - n * TILE
                    if maxx < minx:
                        maxx = minx
                    self.movers.append(Mover(tx * TILE, ty * TILE + 10, n, minx, maxx))
                    tx += n
                    continue
                elif ch == "H":
                    self.hidden_spikes.append({"tx": tx, "ty": ty, "state": "hidden", "timer": 0.0})
                elif ch == "V":
                    self.fallers.append({"x": tx * TILE, "y": ty * TILE, "ox": tx * TILE, "oy": ty * TILE,
                                         "vy": 0.0, "state": "hang"})
                elif ch == "I":
                    self.trolls[(tx, ty)] = False
                elif ch == "K":
                    self.key_pos = (tx * TILE + 8, ty * TILE + 8)
                elif ch == "C":
                    self.checkpoints.append([tx * TILE, ty * TILE, False])
                elif ch == "D":
                    self.door = (tx * TILE, ty * TILE)
                elif ch == "P":
                    self.spawn = (tx * TILE + 6, ty * TILE + 2)
                tx += 1
        self.locked = self.key_pos is not None
        self.respawn = self.spawn

    @property
    def pixel_w(self):
        return self.w * TILE

    @property
    def pixel_h(self):
        return self.h * TILE

    def tile_solid(self, tx, ty):
        if (tx, ty) in self.solids or (tx, ty) in self.springs:
            return True
        if self.trolls.get((tx, ty)):
            return True
        d = self.dyn.get((tx, ty))
        return bool(d and d.solid)

    def reset_dynamics(self):
        for d in self.dyn.values():
            d.state = "idle"
            d.timer = 0.0
        for hs in self.hidden_spikes:
            hs["state"] = "hidden"
            hs["timer"] = 0.0
        for f in self.fallers:
            f["x"], f["y"], f["vy"], f["state"] = f["ox"], f["oy"], 0.0, "hang"
        for k in self.trolls:
            self.trolls[k] = False


# ---------------------------------------------------------------- player
class Player:
    W, H = 28, 38

    def __init__(self, x, y):
        self.x, self.y = float(x), float(y)
        self.vx = 0.0
        self.vy = 0.0
        self.on_ground = False
        self.coyote = 0.0
        self.buffer = 0.0
        self.facing = 1
        self.anim = 0.0
        self.ground_mover = None
        self.support_tiles = []

    def rect(self):
        return (self.x, self.y, self.W, self.H)


# ---------------------------------------------------------------- game
class Game:
    def __init__(self, screen):
        self.screen = screen
        self.clock = pygame.time.Clock()
        self.sounds = Sounds()
        with open(LEVELS_PATH) as f:
            self.levels_data = json.load(f)["levels"]
        self.save = load_save()
        self.state = "title"       # title, levels, howto, play, pause, complete, win
        self.level = None
        self.level_num = 1
        self.player = None
        self.cam_x = 0.0
        self.deaths_level = 0
        self.deaths_total = 0
        self.time_level = 0.0
        self.time_total = 0.0
        self.death_flash = 0.0
        self.fullscreen = False
        self.buttons = []          # (rect, action, label)
        self.quit_requested = False
        self.font_big = pygame.font.Font(None, 92)
        self.font_med = pygame.font.Font(None, 44)
        self.font_small = pygame.font.Font(None, 30)
        self.font_tiny = pygame.font.Font(None, 24)

    # ---------------- level flow
    def start_level(self, num):
        self.level_num = num
        self.level = Level(self.levels_data[num - 1], num)
        self.player = Player(*self.level.spawn)
        self.deaths_level = 0
        self.time_level = 0.0
        self.cam_x = 0.0
        self.state = "play"

    def respawn(self):
        lv = self.level
        self.player = Player(*lv.respawn)
        lv.reset_dynamics()
        self.death_flash = 0.25

    def die(self):
        self.sounds.play("death")
        self.deaths_level += 1
        self.deaths_total += 1
        self.respawn()

    def complete_level(self):
        self.sounds.play("win")
        if self.level_num >= len(self.levels_data):
            self.state = "win"
            best = self.save.get("best_deaths")
            if best is None or self.deaths_total < best:
                self.save["best_deaths"] = self.deaths_total
        else:
            self.state = "complete"
        if self.level_num + 1 > self.save["unlocked"]:
            self.save["unlocked"] = min(len(self.levels_data), self.level_num + 1)
        write_save(self.save)

    # ---------------- physics
    def _solid_rects_near(self, rect):
        """Yield solid AABBs (tiles + movers) overlapping the query rect (expanded)."""
        x0 = int((rect[0] - TILE) // TILE)
        x1 = int((rect[0] + rect[2] + TILE) // TILE)
        y0 = int((rect[1] - TILE) // TILE)
        y1 = int((rect[1] + rect[3] + TILE) // TILE)
        for ty in range(y0, y1 + 1):
            for tx in range(x0, x1 + 1):
                if self.level.tile_solid(tx, ty):
                    yield (tx * TILE, ty * TILE, TILE, TILE)
        for m in self.level.movers:
            yield m.rect()

    def update_player(self, dt, keys):
        p, lv = self.player, self.level
        left = keys[pygame.K_LEFT] or keys[pygame.K_a]
        right = keys[pygame.K_RIGHT] or keys[pygame.K_d]

        if left and not right:
            p.vx = -MOVE_SPEED
            p.facing = -1
        elif right and not left:
            p.vx = MOVE_SPEED
            p.facing = 1
        else:
            p.vx = 0.0

        if p.buffer > 0:
            p.buffer -= dt
        if p.coyote > 0:
            p.coyote -= dt

        # jumping (buffer + coyote set in handle_event via keydown, and polled here)
        if (keys[pygame.K_SPACE] or keys[pygame.K_w] or keys[pygame.K_UP]):
            if not getattr(self, "_jump_held", False):
                p.buffer = JUMP_BUFFER
            self._jump_held = True
        else:
            self._jump_held = False
            if p.vy < -300:  # variable jump height
                p.vy = -300

        # carry by moving platform
        if p.ground_mover is not None:
            p.x += p.ground_mover.dx

        p.vy = min(p.vy + GRAVITY * dt, MAX_FALL)

        # ---- X axis
        p.x += p.vx * dt
        pr = p.rect()
        for r in self._solid_rects_near(pr):
            if rects_overlap(pr, r):
                if p.vx > 0:
                    p.x = r[0] - p.W - 0.01
                elif p.vx < 0:
                    p.x = r[0] + r[2] + 0.01
                pr = p.rect()
        p.x = clamp(p.x, 0, lv.pixel_w - p.W)

        # ---- Y axis
        was_ground = p.on_ground
        p.on_ground = False
        p.ground_mover = None
        p.support_tiles = []
        p.y += p.vy * dt
        pr = p.rect()
        for r in self._solid_rects_near(pr):
            if rects_overlap(pr, r):
                if p.vy > 0:
                    p.y = r[1] - p.H - 0.01
                    p.vy = 0
                    p.on_ground = True
                elif p.vy < 0:
                    p.y = r[1] + r[3] + 0.01
                    p.vy = 0
                pr = p.rect()
        if p.on_ground:
            p.coyote = COYOTE_TIME
            # which tiles/movers support us?
            feet = (p.x + 2, p.y + p.H, p.W - 4, 4)
            for m in lv.movers:
                if rects_overlap(feet, m.rect()):
                    p.ground_mover = m
            tx0 = int((p.x + 3) // TILE)
            tx1 = int((p.x + p.W - 3) // TILE)
            ty = int((p.y + p.H + 2) // TILE)
            for tx in range(tx0, tx1 + 1):
                if lv.tile_solid(tx, ty):
                    p.support_tiles.append((tx, ty))
            # spring check
            for (tx, ty) in p.support_tiles:
                if (tx, ty) in lv.springs:
                    p.vy = SPRING_VEL
                    p.on_ground = False
                    self.sounds.play("spring")
                    break

        # ---- do the jump
        if p.buffer > 0 and (p.on_ground or p.coyote > 0):
            p.vy = JUMP_VEL
            p.on_ground = False
            p.coyote = 0
            p.buffer = 0
            self.sounds.play("jump")

        if p.on_ground and abs(p.vx) > 0:
            p.anim += dt * 9
        elif p.on_ground:
            p.anim = 0

        # ---- dynamic tiles stood upon
        for (tx, ty) in p.support_tiles:
            d = lv.dyn.get((tx, ty))
            if d and d.state == "idle":
                d.state = "shaking"
                d.timer = 0.0

    def update_world(self, dt):
        lv = self.level
        for s in lv.saws:
            s.update(dt)
        for m in lv.movers:
            m.update(dt)
        for e in lv.enemies:
            self._update_enemy(e, dt)
        for d in lv.dyn.values():
            if d.state == "shaking":
                d.timer += dt
                limit = 0.5 if d.kind == "~" else 0.22
                if d.timer >= limit:
                    d.state = "gone"
                    d.timer = 0.0
            elif d.state == "gone":
                d.timer += dt
                if d.timer >= 2.6:
                    d.state = "idle"
                    d.timer = 0.0
        p = self.player
        pr = p.rect()
        # ---- hidden traps ----
        pcx, pcy = p.x + p.W / 2, p.y + p.H / 2
        for hs in lv.hidden_spikes:
            if hs["state"] == "hidden":
                if (abs(pcx - (hs["tx"] * TILE + 20)) < 60
                        and p.y + p.H > hs["ty"] * TILE - 46 and p.y < hs["ty"] * TILE + TILE):
                    hs["state"] = "rising"
                    hs["timer"] = 0.0
                    self.sounds.play("spring")
            elif hs["state"] == "rising":
                hs["timer"] += dt
                if hs["timer"] >= 0.1:
                    hs["state"] = "up"
        for f in lv.fallers:
            if f["state"] == "hang":
                if f["x"] - 4 < pcx < f["x"] + TILE + 4 and p.y > f["y"]:
                    f["state"] = "fall"
            elif f["state"] == "fall":
                f["vy"] = min(f["vy"] + 2500 * dt, 900)
                f["y"] += f["vy"] * dt
                below_tx = int((f["x"] + TILE / 2) // TILE)
                below_ty = int((f["y"] + TILE) // TILE)
                if lv.tile_solid(below_tx, below_ty):
                    f["y"] = below_ty * TILE - TILE
                    f["state"] = "landed"
                    self.sounds.play("click")
        for (tx, ty), revealed in list(lv.trolls.items()):
            if not revealed and abs(pcx - (tx * TILE + 20)) < 88 and abs(pcy - (ty * TILE + 20)) < 88:
                lv.trolls[(tx, ty)] = True
                self.sounds.play("spring")
        # spikes (forgiving hitbox: middle band of the tile)
        for (tx, ty) in lv.spikes:
            sr = (tx * TILE + 5, ty * TILE + 18, TILE - 10, TILE - 18)
            if rects_overlap(pr, sr):
                return self.die()
        for hs in lv.hidden_spikes:
            if hs["state"] == "up":
                sr = (hs["tx"] * TILE + 5, hs["ty"] * TILE + 18, TILE - 10, TILE - 18)
                if rects_overlap(pr, sr):
                    return self.die()
        for f in lv.fallers:
            if f["state"] != "hang":
                if rects_overlap(pr, (f["x"] + 3, f["y"] + 2, TILE - 6, TILE - 2)):
                    return self.die()
        for s in lv.saws:
            if rects_overlap((pr[0] + 3, pr[1] + 3, pr[2] - 6, pr[3] - 6), s.rect()):
                return self.die()
        for e in lv.enemies:
            if rects_overlap((pr[0] + 3, pr[1] + 3, pr[2] - 6, pr[3] - 6), e.rect()):
                return self.die()
        if p.y > lv.pixel_h + 60:
            return self.die()
        # key
        if lv.key_pos and not lv.key_taken:
            kr = (lv.key_pos[0], lv.key_pos[1], 24, 24)
            if rects_overlap(pr, kr):
                lv.key_taken = True
                self.sounds.play("key")
        # checkpoints
        for cp in lv.checkpoints:
            if not cp[2]:
                cr = (cp[0] + 6, cp[1], TILE - 12, TILE)
                if rects_overlap(pr, cr):
                    cp[2] = True
                    lv.respawn = (cp[0] + 6, cp[1] + 2)
                    self.sounds.play("checkpoint")
        # door
        if lv.door:
            unlocked = (not lv.locked) or lv.key_taken
            dr = (lv.door[0] + 4, lv.door[1] - TILE + 6, TILE - 8, TILE * 2 - 6)
            if unlocked and rects_overlap(pr, dr):
                if lv.locked and lv.key_taken:
                    self.sounds.play("unlock")
                self.complete_level()

    def _update_enemy(self, e, dt):
        lv = self.level
        nx = e.x + e.dir * e.speed * dt
        ahead_x = nx + (e.w if e.dir > 0 else 0)
        foot_tx = int(ahead_x // TILE)
        foot_ty = int((e.y + e.h + 6) // TILE)
        body_tx = int((ahead_x - (1 if e.dir < 0 else 0)) // TILE)
        body_ty = int((e.y + e.h / 2) // TILE)
        wall = lv.tile_solid(body_tx, body_ty)
        edge = not lv.tile_solid(foot_tx, foot_ty)
        if wall or edge:
            e.dir *= -1
        else:
            e.x = nx

    # ---------------- main update
    def update(self, dt, keys):
        if self.state != "play":
            return
        self.time_level += dt
        self.time_total += dt
        if self.death_flash > 0:
            self.death_flash -= dt
        self.update_player(dt, keys)
        if self.state == "play":  # update_player may have completed the level via spring etc.
            self.update_world(dt)
        # camera
        target = self.player.x + self.player.W / 2 - VIEW_W / 2
        self.cam_x += (target - self.cam_x) * min(1.0, dt * 8)
        self.cam_x = clamp(self.cam_x, 0, max(0, self.level.pixel_w - VIEW_W))

    # ---------------- drawing helpers
    def draw_text(self, text, font, color, x, y, center=False, right=False):
        surf = font.render(text, True, color)
        r = surf.get_rect()
        if center:
            r.centerx = x
        elif right:
            r.right = x
        else:
            r.left = x
        r.top = y
        self.screen.blit(surf, r)
        return r

    def button(self, rect, label, action, font=None, primary=False):
        font = font or self.font_med
        mx, my = pygame.mouse.get_pos()
        hover = rect.collidepoint(mx, my)
        color = (11, 122, 85) if primary else (C_BUTTON_HOVER if hover else C_BUTTON)
        pygame.draw.rect(self.screen, color, rect, border_radius=12)
        pygame.draw.rect(self.screen, (120, 140, 200), rect, 2, border_radius=12)
        surf = font.render(label, True, C_TEXT)
        self.screen.blit(surf, surf.get_rect(center=rect.center))
        self.buttons.append((rect, action))
        return rect

    # ---------------- world drawing
    def draw_kid(self, x, y, facing, anim, airborne):
        s = self.screen
        # legs (animated)
        leg_swing = math.sin(anim) * 7 if not airborne else 4
        leg_col = (38, 52, 96)
        pygame.draw.rect(s, leg_col, (x + 4, y + 26, 8, 10 + (leg_swing if facing > 0 else -leg_swing) * 0.4))
        pygame.draw.rect(s, leg_col, (x + 16, y + 26, 8, 10 - (leg_swing if facing > 0 else -leg_swing) * 0.4))
        # shoes
        pygame.draw.rect(s, (30, 30, 34), (x + 2, y + 35, 11, 4))
        pygame.draw.rect(s, (30, 30, 34), (x + 15, y + 35, 11, 4))
        # body (red shirt)
        pygame.draw.rect(s, (226, 64, 64), (x + 3, y + 12, 22, 16), border_radius=4)
        # arms
        arm_y = y + 14 + (2 if airborne else int(math.sin(anim) * 2))
        pygame.draw.rect(s, (226, 64, 64), (x - 1, arm_y, 5, 12), border_radius=2)
        pygame.draw.rect(s, (226, 64, 64), (x + 24, arm_y, 5, 12), border_radius=2)
        # head
        pygame.draw.circle(s, (244, 194, 148), (int(x + 14), int(y + 6)), 8)
        # cap
        pygame.draw.arc(s, (32, 120, 200), (x + 5, y - 3, 18, 12), 0, math.pi, 5)
        brim_x = x + 20 if facing > 0 else x - 2
        pygame.draw.rect(s, (32, 120, 200), (brim_x, y + 2, 10, 3))
        # eye
        pygame.draw.circle(s, (30, 30, 34), (int(x + 14 + 4 * facing), int(y + 6)), 1)

    def draw_world(self):
        s = self.screen
        lv = self.level
        # sky gradient
        for i in range(0, VIEW_H, 8):
            t = i / VIEW_H
            col = tuple(int(C_SKY_TOP[c] + (C_SKY_BOT[c] - C_SKY_TOP[c]) * t) for c in range(3))
            pygame.draw.rect(s, col, (0, i, VIEW_W, 8))
        # parallax hills
        off = int(self.cam_x * 0.35)
        for hx in range(-1, 6):
            cx = hx * 340 - (off % 340)
            pygame.draw.ellipse(s, (26, 38, 74), (cx, 470, 420, 260))
        cam = int(self.cam_x)
        tx0 = max(0, cam // TILE - 1)
        tx1 = min(lv.w - 1, (cam + VIEW_W) // TILE + 1)
        # door (behind tiles)
        if lv.door:
            dx, dy = lv.door[0] - cam, lv.door[1] - TILE
            glow = 120 + int(50 * math.sin(time.time() * 3))
            pygame.draw.rect(s, (70, 52, 30), (dx - 6, dy - 6, TILE + 12, TILE * 2 + 6), border_radius=8)
            pygame.draw.rect(s, C_DOOR, (dx, dy, TILE, TILE * 2), border_radius=6)
            pygame.draw.rect(s, C_DOOR_GLOW, (dx, dy, TILE, TILE * 2), 3, border_radius=6)
            pygame.draw.circle(s, C_DOOR_GLOW, (dx + TILE - 10, dy + TILE), 4)
            if lv.locked and not lv.key_taken:
                pygame.draw.circle(s, (200, 200, 210), (dx + TILE // 2, dy + TILE - 8), 7)
                pygame.draw.rect(s, (200, 200, 210), (dx + TILE // 2 - 3, dy + TILE - 16, 6, 9))
            elif lv.locked and lv.key_taken:
                pygame.draw.circle(s, C_GREEN, (dx + TILE // 2, dy + TILE - 8), 5)
        # tiles
        for ty in range(0, lv.h):
            for tx in range(tx0, tx1 + 1):
                x, y = tx * TILE - cam, ty * TILE
                if (tx, ty) in lv.solids:
                    pygame.draw.rect(s, C_GROUND, (x, y, TILE, TILE))
                    pygame.draw.rect(s, C_GROUND_DARK, (x, y + TILE - 8, TILE, 8))
                    if not lv.tile_solid(tx, ty - 1):
                        pygame.draw.rect(s, C_GROUND_TOP, (x, y, TILE, 9))
                d = lv.dyn.get((tx, ty))
                if d and d.solid:
                    shake = 0
                    if d.state == "shaking":
                        shake = int(math.sin(time.time() * 60) * 2)
                    col = C_CRUMBLE if d.kind == "~" else C_FAKE
                    pygame.draw.rect(s, col, (x + shake, y, TILE, TILE))
                    pygame.draw.line(s, (60, 45, 30), (x + 6 + shake, y + 8), (x + 20 + shake, y + 22), 2)
                    pygame.draw.line(s, (60, 45, 30), (x + 22 + shake, y + 6), (x + 32 + shake, y + 20), 2)
                    if d.kind == "~":
                        pygame.draw.rect(s, C_GROUND_TOP, (x + shake, y, TILE, 6))
                if (tx, ty) in lv.springs:
                    pygame.draw.rect(s, (90, 96, 110), (x + 4, y + TILE - 12, TILE - 8, 12))
                    pygame.draw.rect(s, (240, 180, 40), (x + 2, y + TILE - 18, TILE - 4, 7), border_radius=3)
                if lv.trolls.get((tx, ty)):
                    pygame.draw.rect(s, (138, 111, 77), (x, y, TILE, TILE))
                    pygame.draw.rect(s, (165, 133, 92), (x, y, TILE, 9))
                    mark = self.font_small.render("!", True, (255, 215, 94))
                    s.blit(mark, (x + TILE // 2 - mark.get_width() // 2, y + 8))
        # spikes
        for (tx, ty) in lv.spikes:
            x, y = tx * TILE - cam, ty * TILE
            for i in range(3):
                px = x + i * 13
                pygame.draw.polygon(s, C_SPIKE, [(px, y + TILE), (px + 6, y + 12), (px + 13, y + TILE)])
        # hidden spikes (pop up when the player steps close)
        for hs in lv.hidden_spikes:
            if hs["state"] == "hidden":
                continue
            x, y = hs["tx"] * TILE - cam, hs["ty"] * TILE
            hh = 28 if hs["state"] == "up" else max(2, int(28 * hs["timer"] / 0.1))
            for i in range(3):
                px = x + i * 13
                pygame.draw.polygon(s, C_SPIKE, [(px, y + TILE), (px + 6, y + TILE - hh), (px + 13, y + TILE)])
        # movers
        for m in lv.movers:
            r = m.rect()
            pygame.draw.rect(s, (70, 160, 200), (r[0] - cam, r[1], r[2], r[3]), border_radius=6)
            pygame.draw.rect(s, (30, 90, 130), (r[0] - cam, r[1], r[2], 5), border_radius=3)
        # falling spike blocks
        for f in lv.fallers:
            x, y = int(f["x"] - cam), int(f["y"])
            pygame.draw.rect(s, (86, 94, 108), (x, y, TILE, TILE - 10))
            pygame.draw.rect(s, (60, 66, 78), (x, y, TILE, 6))
            for i in range(3):
                px = x + 2 + i * 12
                pygame.draw.polygon(s, C_SPIKE, [(px, y + TILE - 12), (px + 6, y + TILE), (px + 12, y + TILE - 12)])
        # key
        if lv.key_pos and not lv.key_taken:
            kx, ky = lv.key_pos[0] - cam, lv.key_pos[1] + int(math.sin(time.time() * 3) * 3)
            pygame.draw.circle(s, (255, 215, 0), (kx + 8, ky + 8), 8, 3)
            pygame.draw.line(s, (255, 215, 0), (kx + 14, ky + 14), (kx + 24, ky + 24), 4)
            pygame.draw.line(s, (255, 215, 0), (kx + 20, ky + 20), (kx + 25, ky + 16), 3)
        # checkpoints
        for cp in lv.checkpoints:
            x, y = cp[0] - cam, cp[1]
            pygame.draw.rect(s, (120, 120, 130), (x + TILE // 2 - 2, y - 6, 4, TILE + 6))
            col = C_GREEN if cp[2] else (200, 200, 210)
            pygame.draw.polygon(s, col, [(x + TILE // 2 + 2, y - 6), (x + TILE // 2 + 24, y + 2), (x + TILE // 2 + 2, y + 10)])
        # saws
        for saw in lv.saws:
            cx, cy = int(saw.x - cam), int(saw.cy)
            pts = []
            teeth = 10
            rot = time.time() * 6
            for i in range(teeth * 2):
                ang = rot + i * math.pi / teeth
                rad = saw.r if i % 2 == 0 else saw.r - 6
                pts.append((cx + math.cos(ang) * rad, cy + math.sin(ang) * rad))
            pygame.draw.polygon(s, (198, 204, 216), pts)
            pygame.draw.circle(s, (120, 128, 140), (cx, cy), 5)
        # enemies
        for e in lv.enemies:
            x, y = int(e.x - cam), int(e.y)
            pygame.draw.rect(s, (168, 58, 178), (x, y + 6, e.w, e.h - 6), border_radius=9)
            for i in range(3):  # spikes on top
                px = x + 3 + i * 9
                pygame.draw.polygon(s, C_SPIKE, [(px, y + 8), (px + 4, y - 2), (px + 9, y + 8)])
            ex = x + (18 if e.dir > 0 else 8)
            pygame.draw.circle(s, (255, 255, 255), (ex, y + 16), 4)
            pygame.draw.circle(s, (20, 20, 26), (ex + e.dir, y + 16), 2)
        # player
        p = self.player
        self.draw_kid(p.x - cam, p.y, p.facing, p.anim, not p.on_ground)
        if self.death_flash > 0:
            flash = pygame.Surface((VIEW_W, VIEW_H), pygame.SRCALPHA)
            flash.fill((232, 72, 72, int(140 * self.death_flash / 0.25)))
            s.blit(flash, (0, 0))

    def draw_hud(self):
        s = self.screen
        bar = pygame.Surface((VIEW_W, 54), pygame.SRCALPHA)
        bar.fill((10, 13, 28, 170))
        s.blit(bar, (0, 0))
        self.draw_text(f"Level {self.level_num}: {self.level.name}", self.font_small, C_TEXT, 16, 13)
        self.draw_text(f"Deaths: {self.deaths_total}", self.font_small, C_ACCENT, VIEW_W // 2, 13, center=True)
        t = int(self.time_total)
        self.draw_text(f"Time: {t // 60}:{t % 60:02d}", self.font_small, C_TEXT, VIEW_W - 16, 13, right=True)
        if self.level.locked and not self.level.key_taken:
            self.draw_text("Find the key!", self.font_tiny, (255, 215, 0), VIEW_W - 16, 60, right=True)
        elif self.level.locked and self.level.key_taken:
            self.draw_text("Door unlocked!", self.font_tiny, C_GREEN, VIEW_W - 16, 60, right=True)

    # ---------------- screens
    def draw_title(self):
        s = self.screen
        for i in range(0, VIEW_H, 8):
            t = i / VIEW_H
            col = tuple(int(C_SKY_TOP[c] + (C_SKY_BOT[c] - C_SKY_TOP[c]) * t) for c in range(3))
            pygame.draw.rect(s, col, (0, i, VIEW_W, 8))
        pygame.draw.rect(s, C_GROUND, (0, VIEW_H - 90, VIEW_W, 90))
        pygame.draw.rect(s, C_GROUND_TOP, (0, VIEW_H - 90, VIEW_W, 10))
        # door art
        dx, dy = 950, VIEW_H - 90 - 190
        pygame.draw.rect(s, C_DOOR, (dx, dy, 92, 190), border_radius=8)
        pygame.draw.rect(s, C_DOOR_GLOW, (dx, dy, 92, 190), 4, border_radius=8)
        pygame.draw.circle(s, C_DOOR_GLOW, (dx + 70, dy + 100), 7)
        kid_surf = pygame.Surface((40, 44), pygame.SRCALPHA)
        real = self.screen
        self.screen = kid_surf
        self.draw_kid(5, 3, 1, time.time() * 6, False)
        self.screen = real
        big_kid = pygame.transform.scale(kid_surf, (120, 132))
        s.blit(big_kid, (800, VIEW_H - 90 - 132))
        self.draw_text("PORAG PATIENCE", self.font_big, C_ACCENT, VIEW_W // 2, 110, center=True)
        self.draw_text("One kid. Many obstacles. One door.", self.font_med, C_TEXT, VIEW_W // 2, 205, center=True)
        self.draw_text("A patience test by Porag Apps — every death makes you better.", self.font_small, C_DIM, VIEW_W // 2, 258, center=True)
        cx = VIEW_W // 2 - 130
        self.button(pygame.Rect(cx, 330, 260, 56), "PLAY", "play", primary=True)
        self.button(pygame.Rect(cx, 402, 260, 56), "LEVELS", "levels")
        self.button(pygame.Rect(cx, 474, 260, 56), "HOW TO PLAY", "howto")
        self.button(pygame.Rect(cx, 546, 260, 56), "QUIT", "quit")
        best = self.save.get("best_deaths")
        if best is not None:
            self.draw_text(f"Best full run: {best} deaths", self.font_small, C_DIM, VIEW_W // 2, 640, center=True)

    def draw_levels(self):
        s = self.screen
        s.fill(C_PANEL)
        self.draw_text("SELECT LEVEL", self.font_big, C_ACCENT, VIEW_W // 2, 50, center=True)
        unlocked = self.save["unlocked"]
        for i in range(15):
            col, row = i % 5, i // 5
            rect = pygame.Rect(190 + col * 185, 190 + row * 140, 150, 110)
            num = i + 1
            if num <= unlocked:
                self.button(rect, "", f"level:{num}")
                self.draw_text(str(num), self.font_big, C_TEXT, rect.centerx, rect.top + 12, center=True)
                self.draw_text(self.levels_data[i]["name"], self.font_tiny, C_DIM, rect.centerx, rect.bottom - 30, center=True)
            else:
                pygame.draw.rect(s, (30, 34, 56), rect, border_radius=12)
                pygame.draw.rect(s, (70, 78, 105), rect, 2, border_radius=12)
                self.draw_text(str(num), self.font_big, (90, 98, 125), rect.centerx, rect.top + 12, center=True)
                self.draw_text("LOCKED", self.font_tiny, (90, 98, 125), rect.centerx, rect.bottom - 30, center=True)
        self.button(pygame.Rect(30, 30, 130, 46), "BACK", "title", font=self.font_small)

    def draw_howto(self):
        s = self.screen
        s.fill(C_PANEL)
        self.draw_text("HOW TO PLAY", self.font_big, C_ACCENT, VIEW_W // 2, 46, center=True)
        lines = [
            ("Goal", "Guide the kid to the glowing door at the end of each level."),
            ("Move", "Arrow Keys or A / D"),
            ("Jump", "SPACE, W or Up — tap for a hop, hold for a higher jump."),
            ("Restart", "R — respawn at the last checkpoint.   Pause: ESC or P.   Fullscreen: F11."),
            ("", ""),
            ("Beware", "Spikes, spinning saws and patrolling spike-bugs are deadly."),
            ("Tricky floors", "Pale tiles crumble — and some floors are fake. Keep moving!"),
            ("Springs", "Yellow pads launch you high into the air."),
            ("Hidden traps", "Some spikes hide until you step close — and worse. Go slow!"),
            ("Keys", "Some doors are locked. Grab the golden key first."),
            ("Flags", "Touch a flag to set a checkpoint. Dying is free — patience wins."),
        ]
        y = 170
        for head, body in lines:
            if head:
                self.draw_text(head + ":", self.font_med, C_ACCENT, 240, y)
            self.draw_text(body, self.font_small, C_TEXT, 470, y + 6)
            y += 46
        self.button(pygame.Rect(30, 30, 130, 46), "BACK", "title", font=self.font_small)

    def draw_pause(self):
        overlay = pygame.Surface((VIEW_W, VIEW_H), pygame.SRCALPHA)
        overlay.fill((6, 8, 18, 190))
        self.screen.blit(overlay, (0, 0))
        self.draw_text("PAUSED", self.font_big, C_TEXT, VIEW_W // 2, 180, center=True)
        cx = VIEW_W // 2 - 130
        self.button(pygame.Rect(cx, 320, 260, 56), "RESUME", "resume", primary=True)
        self.button(pygame.Rect(cx, 392, 260, 56), "RESTART LEVEL", "restart")
        self.button(pygame.Rect(cx, 464, 260, 56), "QUIT TO TITLE", "title")

    def draw_complete(self):
        overlay = pygame.Surface((VIEW_W, VIEW_H), pygame.SRCALPHA)
        overlay.fill((6, 8, 18, 190))
        self.screen.blit(overlay, (0, 0))
        self.draw_text("LEVEL COMPLETE!", self.font_big, C_GREEN, VIEW_W // 2, 170, center=True)
        t = int(self.time_level)
        self.draw_text(f"Deaths this level: {self.deaths_level}    Time: {t // 60}:{t % 60:02d}",
                       self.font_med, C_TEXT, VIEW_W // 2, 290, center=True)
        cx = VIEW_W // 2 - 130
        self.button(pygame.Rect(cx, 380, 260, 56), "NEXT LEVEL", "next", primary=True)
        self.button(pygame.Rect(cx, 452, 260, 56), "REPLAY", "restart")
        self.button(pygame.Rect(cx, 524, 260, 56), "TITLE", "title")

    def draw_win(self):
        s = self.screen
        s.fill(C_PANEL)
        self.draw_text("YOU REACHED THE FINAL DOOR!", self.font_big, C_ACCENT, VIEW_W // 2, 150, center=True)
        t = int(self.time_total)
        self.draw_text(f"Total deaths: {self.deaths_total}    Total time: {t // 60}:{t % 60:02d}",
                       self.font_med, C_TEXT, VIEW_W // 2, 280, center=True)
        d = self.deaths_total
        rank = "PATIENCE MASTER" if d <= 25 else "STEADY CLIMBER" if d <= 60 else "DETERMINED" if d <= 120 else "NEVER GIVES UP!"
        self.draw_text("Rank: " + rank, self.font_big, C_GREEN, VIEW_W // 2, 340, center=True)
        cx = VIEW_W // 2 - 130
        self.button(pygame.Rect(cx, 470, 260, 56), "PLAY AGAIN", "play", primary=True)
        self.button(pygame.Rect(cx, 542, 260, 56), "TITLE", "title")

    def draw(self):
        self.buttons = []
        if self.state == "title":
            self.draw_title()
        elif self.state == "levels":
            self.draw_levels()
        elif self.state == "howto":
            self.draw_howto()
        elif self.state in ("play", "pause", "complete"):
            self.draw_world()
            self.draw_hud()
            if self.state == "pause":
                self.draw_pause()
            elif self.state == "complete":
                self.draw_complete()
        elif self.state == "win":
            self.draw_win()
        pygame.display.flip()

    # ---------------- input / actions
    def do_action(self, action):
        self.sounds.play("click")
        if action == "play":
            self.deaths_total = 0
            self.time_total = 0.0
            self.start_level(1)
        elif action == "levels":
            self.state = "levels"
        elif action == "howto":
            self.state = "howto"
        elif action == "title":
            self.state = "title"
        elif action == "quit":
            self.quit_requested = True
        elif action == "resume":
            self.state = "play"
        elif action == "restart":
            keep_total = self.deaths_total
            self.start_level(self.level_num)
            self.deaths_total = keep_total
        elif action == "next":
            self.start_level(self.level_num + 1)
        elif action.startswith("level:"):
            num = int(action.split(":")[1])
            self.deaths_total = 0
            self.time_total = 0.0
            self.start_level(num)

    def run(self):
        while not self.quit_requested:
            dt = min(self.clock.tick(FPS) / 1000.0, 1 / 30)
            keys = pygame.key.get_pressed()
            for event in pygame.event.get():
                if event.type == pygame.QUIT:
                    self.quit_requested = True
                elif event.type == pygame.MOUSEBUTTONDOWN and event.button == 1:
                    for rect, action in self.buttons:
                        if rect.collidepoint(event.pos):
                            self.do_action(action)
                            break
                elif event.type == pygame.KEYDOWN:
                    if event.key == pygame.K_F11:
                        self.fullscreen = not self.fullscreen
                        flags = pygame.FULLSCREEN if self.fullscreen else 0
                        self.screen = pygame.display.set_mode((VIEW_W, VIEW_H), flags)
                    if self.state == "play":
                        if event.key in (pygame.K_ESCAPE, pygame.K_p):
                            self.state = "pause"
                        elif event.key == pygame.K_r:
                            self.die()
                    elif self.state == "pause":
                        if event.key in (pygame.K_ESCAPE, pygame.K_p):
                            self.state = "play"
                    elif self.state == "title" and event.key == pygame.K_RETURN:
                        self.do_action("play")
            if self.state == "play":
                self.update(dt, keys)
            self.draw()
        pygame.quit()


def main():
    pygame.init()
    pygame.display.set_caption("Porag Patience")
    screen = pygame.display.set_mode((VIEW_W, VIEW_H))
    try:
        icon_path = os.path.join(ASSET_DIR, "icon.png")
        if os.path.exists(icon_path):
            pygame.display.set_icon(pygame.image.load(icon_path))
    except Exception:
        pass
    Game(screen).run()


if __name__ == "__main__":
    main()
