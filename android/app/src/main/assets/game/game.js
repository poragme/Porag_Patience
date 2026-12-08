"use strict";
/* Porag Patience — HTML5 edition. Same levels & physics as the Linux build. */
const TILE = 40, VIEW_W = 1280, VIEW_H = 720;
const GRAVITY = 2100, MOVE_SPEED = 265, JUMP_VEL = -790, SPRING_VEL = -1200;
const MAX_FALL = 980, COYOTE_TIME = 0.09, JUMP_BUFFER = 0.12;

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

/* ---- full-screen view: the canvas IS the window; the 1280x720 world is
   letterboxed into it with one transform that drawing AND input share.
   (v1.0 sized the canvas by CSS instead, which broke on real phones.) ---- */
const VIEW = { scale: 1, ox: 0, oy: 0 };
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const iw = Math.max(320, Math.round(window.innerWidth || 1280));
  const ih = Math.max(240, Math.round(window.innerHeight || 720));
  canvas.width = Math.round(iw * dpr);
  canvas.height = Math.round(ih * dpr);
  VIEW.scale = Math.min(canvas.width / VIEW_W, canvas.height / VIEW_H);
  VIEW.ox = (canvas.width - VIEW_W * VIEW.scale) / 2;
  VIEW.oy = (canvas.height - VIEW_H * VIEW.scale) / 2;
}
window.addEventListener("resize", resize);
resize();
window.addEventListener("error", function (e) {
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#e24040"; ctx.fillRect(0, 0, canvas.width, 46);
    ctx.fillStyle = "#ffffff"; ctx.font = "bold 20px sans-serif";
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText("Error: " + (e.message || "unknown"), 10, 12);
  } catch (_) { }
});

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const overlap = (a, b) => a[0] < b[0] + b[2] && a[0] + a[2] > b[0] && a[1] < b[1] + b[3] && a[1] + a[3] > b[1];

/* ---------------- sound (WebAudio bleeps) ---------------- */
let AC = null;
function beep(freqA, freqB, dur, type, vol) {
  try {
    if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
    const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
    o.type = type || "square";
    o.frequency.setValueAtTime(freqA, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(30, freqB), t + dur);
    g.gain.setValueAtTime(vol || 0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(AC.destination);
    o.start(t); o.stop(t + dur);
  } catch (e) { /* no audio */ }
}
function jingle(notes, step, dur) {
  notes.forEach((f, i) => setTimeout(() => beep(f, f, dur, "square", 0.1), i * step * 1000));
}
const SFX = {
  jump: () => beep(300, 700, 0.14, "square", 0.1),
  spring: () => beep(200, 1100, 0.18, "square", 0.1),
  death: () => beep(420, 70, 0.32, "sawtooth", 0.12),
  checkpoint: () => jingle([659, 880], 0.09, 0.1),
  key: () => jingle([1175, 1568], 0.08, 0.1),
  pop: () => beep(160, 640, 0.09, "square", 0.09),
  thud: () => beep(130, 55, 0.14, "sawtooth", 0.11),
  win: () => jingle([523, 659, 784, 1047], 0.12, 0.14),
  click: () => beep(700, 700, 0.05, "square", 0.07),
};

/* ---------------- save ---------------- */
let save = { unlocked: 1, best_deaths: null };
try {
  const s = JSON.parse(localStorage.getItem("porag-patience-save"));
  if (s) save = s;
} catch (e) { }
function writeSave() {
  try { localStorage.setItem("porag-patience-save", JSON.stringify(save)); } catch (e) { }
}

/* ---------------- level ---------------- */
class Level {
  constructor(data, index) {
    this.index = index; this.name = data.name;
    this.w = data.width; this.h = data.height; this.rows = data.rows;
    this.solids = new Set(); this.spikes = []; this.springs = new Set();
    this.dyn = new Map(); this.saws = []; this.enemies = []; this.movers = [];
    this.hiddenSpikes = []; this.fallers = []; this.trolls = new Map();
    this.checkpoints = []; this.keyPos = null; this.keyTaken = false;
    this.door = null; this.spawn = [80, 80];
    const key = (x, y) => x + "," + y;
    const sawSpeed = 95 + index * 6;
    for (let ty = 0; ty < this.h; ty++) {
      const row = this.rows[ty];
      let tx = 0;
      while (tx < this.w) {
        const ch = row[tx];
        if (ch === "#") this.solids.add(key(tx, ty));
        else if (ch === "^") this.spikes.push([tx, ty]);
        else if (ch === "B") this.springs.add(key(tx, ty));
        else if (ch === "~" || ch === "F") this.dyn.set(key(tx, ty), { x: tx, y: ty, kind: ch, state: "idle", timer: 0 });
        else if (ch === "*") {
          let lo = tx; while (lo > 0 && (lo - tx) > -6 && !this.solids.has(key(lo - 1, ty))) lo--;
          let hi = tx; while (hi < this.w - 1 && (hi - tx) < 6 && !this.solids.has(key(hi + 1, ty))) hi++;
          this.saws.push({ cx: tx * TILE + 20, cy: ty * TILE + 20, x: tx * TILE + 20, minx: lo * TILE + 20, maxx: hi * TILE + 20, dir: 1, speed: sawSpeed, r: 17 });
        } else if (ch === "E") this.enemies.push({ x: tx * TILE + 5, y: ty * TILE + 10, dir: 1, speed: 62, w: 30, h: 30 });
        else if (ch === "=") {
          let n = 0; while (tx + n < this.w && row[tx + n] === "=") n++;
          let lo = tx; while (lo > 0 && (tx - lo) < 5 && !this.solids.has(key(lo - 1, ty))) lo--;
          const hiEnd = tx + n - 1; let hi = hiEnd;
          while (hi < this.w - 1 && (hi - hiEnd) < 5 && !this.solids.has(key(hi + 1, ty))) hi++;
          let minx = lo * TILE, maxx = hi * TILE + TILE - n * TILE;
          if (maxx < minx) maxx = minx;
          this.movers.push({ x: tx * TILE, y: ty * TILE + 10, w: n * TILE, minx, maxx, dir: 1, speed: 72, dx: 0 });
          tx += n; continue;
        } else if (ch === "H") this.hiddenSpikes.push({ tx, ty, state: "hidden", timer: 0 });
        else if (ch === "V") this.fallers.push({ x: tx * TILE, y: ty * TILE, ox: tx * TILE, oy: ty * TILE, vy: 0, state: "hang" });
        else if (ch === "I") this.trolls.set(key(tx, ty), { tx, ty, revealed: false });
        else if (ch === "K") this.keyPos = [tx * TILE + 8, ty * TILE + 8];
        else if (ch === "C") this.checkpoints.push([tx * TILE, ty * TILE, false]);
        else if (ch === "D") this.door = [tx * TILE, ty * TILE];
        else if (ch === "P") this.spawn = [tx * TILE + 6, ty * TILE + 2];
        tx++;
      }
    }
    this.locked = this.keyPos !== null;
    this.respawn = this.spawn;
  }
  get pixelW() { return this.w * TILE; }
  get pixelH() { return this.h * TILE; }
  tileSolid(tx, ty) {
    const k = tx + "," + ty;
    if (this.solids.has(k) || this.springs.has(k)) return true;
    const t = this.trolls.get(k);
    if (t && t.revealed) return true;
    const d = this.dyn.get(k);
    return !!(d && d.state !== "gone");
  }
  resetDynamics() {
    this.dyn.forEach(d => { d.state = "idle"; d.timer = 0; });
    for (const hs of this.hiddenSpikes) { hs.state = "hidden"; hs.timer = 0; }
    for (const f of this.fallers) { f.x = f.ox; f.y = f.oy; f.vy = 0; f.state = "hang"; }
    this.trolls.forEach(t => { t.revealed = false; });
  }
}

/* ---------------- game state ---------------- */
const G = {
  state: "title", level: null, levelNum: 1,
  deathsLevel: 0, deathsTotal: 0, timeLevel: 0, timeTotal: 0,
  camX: 0, deathFlash: 0, buttons: [],
  keys: {}, jumpHeld: false,
};
const P = { x: 0, y: 0, vx: 0, vy: 0, w: 28, h: 38, onGround: false, coyote: 0, buffer: 0, facing: 1, anim: 0, groundMover: null, support: [] };

function startLevel(num) {
  G.levelNum = num;
  G.level = new Level(LEVELS_DATA.levels[num - 1], num);
  respawnPlayer(true);
  G.deathsLevel = 0; G.timeLevel = 0; G.camX = 0;
  G.state = "play";
}
function respawnPlayer(atSpawn) {
  const src = atSpawn ? G.level.spawn : G.level.respawn;
  P.x = src[0]; P.y = src[1]; P.vx = 0; P.vy = 0; P.onGround = false; P.buffer = 0; P.coyote = 0;
}
function die() {
  SFX.death();
  G.deathsLevel++; G.deathsTotal++;
  G.level.resetDynamics();
  respawnPlayer(false);
  G.deathFlash = 0.25;
}
function completeLevel() {
  SFX.win();
  if (G.levelNum >= LEVELS_DATA.levels.length) {
    G.state = "win";
    if (save.best_deaths === null || G.deathsTotal < save.best_deaths) save.best_deaths = G.deathsTotal;
  } else G.state = "complete";
  if (G.levelNum + 1 > save.unlocked) save.unlocked = Math.min(LEVELS_DATA.levels.length, G.levelNum + 1);
  writeSave();
}

/* ---------------- physics ---------------- */
function solidRectsNear(r) {
  const lv = G.level, out = [];
  const x0 = Math.floor((r[0] - TILE) / TILE), x1 = Math.floor((r[0] + r[2] + TILE) / TILE);
  const y0 = Math.floor((r[1] - TILE) / TILE), y1 = Math.floor((r[1] + r[3] + TILE) / TILE);
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++)
    if (lv.tileSolid(tx, ty)) out.push([tx * TILE, ty * TILE, TILE, TILE]);
  for (const m of lv.movers) out.push([m.x, m.y, m.w, 20]);
  return out;
}
function updatePlayer(dt) {
  const lv = G.level;
  const left = G.keys.left, right = G.keys.right;
  if (left && !right) { P.vx = -MOVE_SPEED; P.facing = -1; }
  else if (right && !left) { P.vx = MOVE_SPEED; P.facing = 1; }
  else P.vx = 0;
  if (P.buffer > 0) P.buffer -= dt;
  if (P.coyote > 0) P.coyote -= dt;
  if (G.keys.jump) {
    if (!G.jumpHeld) P.buffer = JUMP_BUFFER;
    G.jumpHeld = true;
  } else {
    G.jumpHeld = false;
    if (P.vy < -300) P.vy = -300;
  }
  if (P.groundMover) P.x += P.groundMover.dx;
  P.vy = Math.min(P.vy + GRAVITY * dt, MAX_FALL);
  // X axis
  P.x += P.vx * dt;
  let pr = [P.x, P.y, P.w, P.h];
  for (const r of solidRectsNear(pr)) {
    if (overlap(pr, r)) {
      if (P.vx > 0) P.x = r[0] - P.w - 0.01;
      else if (P.vx < 0) P.x = r[0] + r[2] + 0.01;
      pr = [P.x, P.y, P.w, P.h];
    }
  }
  P.x = clamp(P.x, 0, lv.pixelW - P.w);
  // Y axis
  P.onGround = false; P.groundMover = null; P.support = [];
  P.y += P.vy * dt;
  pr = [P.x, P.y, P.w, P.h];
  for (const r of solidRectsNear(pr)) {
    if (overlap(pr, r)) {
      if (P.vy > 0) { P.y = r[1] - P.h - 0.01; P.vy = 0; P.onGround = true; }
      else if (P.vy < 0) { P.y = r[1] + r[3] + 0.01; P.vy = 0; }
      pr = [P.x, P.y, P.w, P.h];
    }
  }
  if (P.onGround) {
    P.coyote = COYOTE_TIME;
    const feet = [P.x + 2, P.y + P.h, P.w - 4, 4];
    for (const m of lv.movers) if (overlap(feet, [m.x, m.y, m.w, 20])) P.groundMover = m;
    const tx0 = Math.floor((P.x + 3) / TILE), tx1 = Math.floor((P.x + P.w - 3) / TILE);
    const ty = Math.floor((P.y + P.h + 2) / TILE);
    for (let tx = tx0; tx <= tx1; tx++) if (lv.tileSolid(tx, ty)) P.support.push([tx, ty]);
    for (const [tx, ty] of P.support) {
      if (lv.springs.has(tx + "," + ty)) { P.vy = SPRING_VEL; P.onGround = false; SFX.spring(); break; }
    }
  }
  if (P.buffer > 0 && (P.onGround || P.coyote > 0)) {
    P.vy = JUMP_VEL; P.onGround = false; P.coyote = 0; P.buffer = 0; SFX.jump();
  }
  if (P.onGround && Math.abs(P.vx) > 0) P.anim += dt * 9;
  else if (P.onGround) P.anim = 0;
  for (const [tx, ty] of P.support) {
    const d = lv.dyn.get(tx + "," + ty);
    if (d && d.state === "idle") { d.state = "shaking"; d.timer = 0; }
  }
}
function updateEnemy(e, dt) {
  const lv = G.level;
  const nx = e.x + e.dir * e.speed * dt;
  const aheadX = nx + (e.dir > 0 ? e.w : 0);
  const footTx = Math.floor(aheadX / TILE), footTy = Math.floor((e.y + e.h + 6) / TILE);
  const bodyTx = Math.floor((aheadX - (e.dir < 0 ? 1 : 0)) / TILE), bodyTy = Math.floor((e.y + e.h / 2) / TILE);
  if (lv.tileSolid(bodyTx, bodyTy) || !lv.tileSolid(footTx, footTy)) e.dir *= -1;
  else e.x = nx;
}
function updateWorld(dt) {
  const lv = G.level;
  for (const s of lv.saws) {
    s.x += s.dir * s.speed * dt;
    if (s.x > s.maxx) { s.x = s.maxx; s.dir = -1; }
    else if (s.x < s.minx) { s.x = s.minx; s.dir = 1; }
  }
  for (const m of lv.movers) {
    const old = m.x;
    m.x += m.dir * m.speed * dt;
    if (m.x > m.maxx) { m.x = m.maxx; m.dir = -1; }
    else if (m.x < m.minx) { m.x = m.minx; m.dir = 1; }
    m.dx = m.x - old;
  }
  for (const e of lv.enemies) updateEnemy(e, dt);
  lv.dyn.forEach(d => {
    if (d.state === "shaking") {
      d.timer += dt;
      if (d.timer >= (d.kind === "~" ? 0.5 : 0.22)) { d.state = "gone"; d.timer = 0; }
    } else if (d.state === "gone") {
      d.timer += dt;
      if (d.timer >= 2.6) { d.state = "idle"; d.timer = 0; }
    }
  });
  /* ---- hidden traps ---- */
  const pcx = P.x + P.w / 2, pcy = P.y + P.h / 2;
  for (const hs of lv.hiddenSpikes) {
    if (hs.state === "hidden") {
      if (Math.abs(pcx - (hs.tx * TILE + 20)) < 60 && P.y + P.h > hs.ty * TILE - 46 && P.y < hs.ty * TILE + TILE) {
        hs.state = "rising"; hs.timer = 0; SFX.pop();
      }
    } else if (hs.state === "rising") {
      hs.timer += dt;
      if (hs.timer >= 0.1) hs.state = "up";
    }
  }
  for (const f of lv.fallers) {
    if (f.state === "hang") {
      if (pcx > f.x - 4 && pcx < f.x + TILE + 4 && P.y > f.y) f.state = "fall";
    } else if (f.state === "fall") {
      f.vy = Math.min(f.vy + 2500 * dt, 900);
      f.y += f.vy * dt;
      const belowTx = Math.floor((f.x + TILE / 2) / TILE), belowTy = Math.floor((f.y + TILE) / TILE);
      if (lv.tileSolid(belowTx, belowTy)) {
        f.y = belowTy * TILE - TILE; f.state = "landed"; SFX.thud();
      }
    }
  }
  for (const t of lv.trolls.values()) {
    if (!t.revealed && Math.abs(pcx - (t.tx * TILE + 20)) < 88 && Math.abs(pcy - (t.ty * TILE + 20)) < 88) {
      t.revealed = true; SFX.pop();
    }
  }
  const pr = [P.x, P.y, P.w, P.h];
  for (const [tx, ty] of lv.spikes) {
    if (overlap(pr, [tx * TILE + 5, ty * TILE + 18, TILE - 10, TILE - 18])) return die();
  }
  for (const hs of lv.hiddenSpikes) {
    if (hs.state === "up" && overlap(pr, [hs.tx * TILE + 5, hs.ty * TILE + 18, TILE - 10, TILE - 18])) return die();
  }
  for (const f of lv.fallers) {
    if (f.state !== "hang" && overlap(pr, [f.x + 3, f.y + 2, TILE - 6, TILE - 2])) return die();
  }
  const prs = [P.x + 3, P.y + 3, P.w - 6, P.h - 6];
  for (const s of lv.saws) if (overlap(prs, [s.x - s.r + 4, s.cy - s.r + 4, (s.r - 4) * 2, (s.r - 4) * 2])) return die();
  for (const e of lv.enemies) if (overlap(prs, [e.x + 3, e.y + 4, e.w - 6, e.h - 4])) return die();
  if (P.y > lv.pixelH + 60) return die();
  if (lv.keyPos && !lv.keyTaken && overlap(pr, [lv.keyPos[0], lv.keyPos[1], 24, 24])) {
    lv.keyTaken = true; SFX.key();
  }
  for (const cp of lv.checkpoints) {
    if (!cp[2] && overlap(pr, [cp[0] + 6, cp[1], TILE - 12, TILE])) {
      cp[2] = true; lv.respawn = [cp[0] + 6, cp[1] + 2]; SFX.checkpoint();
    }
  }
  if (lv.door) {
    const unlocked = !lv.locked || lv.keyTaken;
    if (unlocked && overlap(pr, [lv.door[0] + 4, lv.door[1] - TILE + 6, TILE - 8, TILE * 2 - 6])) completeLevel();
  }
}
function update(dt) {
  if (G.state !== "play") return;
  G.timeLevel += dt; G.timeTotal += dt;
  if (G.deathFlash > 0) G.deathFlash -= dt;
  updatePlayer(dt);
  if (G.state === "play") updateWorld(dt);
  const target = P.x + P.w / 2 - VIEW_W / 2;
  G.camX += (target - G.camX) * Math.min(1, dt * 8);
  G.camX = clamp(G.camX, 0, Math.max(0, G.level.pixelW - VIEW_W));
}

/* ---------------- drawing ---------------- */
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function text(str, font, color, x, y, align) {
  ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align || "left"; ctx.textBaseline = "top";
  ctx.fillText(str, x, y);
}
const F_BIG = "bold 92px sans-serif", F_MED = "bold 44px sans-serif", F_SMALL = "bold 30px sans-serif", F_TINY = "bold 24px sans-serif";

function drawKid(x, y, facing, anim, airborne, scale) {
  const s = scale || 1;
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  const swing = airborne ? 4 : Math.sin(anim) * 7;
  ctx.fillStyle = "#26345f";
  ctx.fillRect(4, 26, 8, 10 + (facing > 0 ? swing : -swing) * 0.4);
  ctx.fillRect(16, 26, 8, 10 - (facing > 0 ? swing : -swing) * 0.4);
  ctx.fillStyle = "#1e1e22";
  ctx.fillRect(2, 35, 11, 4); ctx.fillRect(15, 35, 11, 4);
  ctx.fillStyle = "#e24040";
  rr(3, 12, 22, 16, 4); ctx.fill();
  const armY = 14 + (airborne ? 2 : Math.round(Math.sin(anim) * 2));
  ctx.fillRect(-1, armY, 5, 12); ctx.fillRect(24, armY, 5, 12);
  ctx.fillStyle = "#f4c294";
  ctx.beginPath(); ctx.arc(14, 6, 8, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#2078c8"; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(14, 3, 9, Math.PI, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = "#2078c8";
  ctx.fillRect(facing > 0 ? 20 : -2, 2, 10, 3);
  ctx.fillStyle = "#1e1e22";
  ctx.beginPath(); ctx.arc(14 + 4 * facing, 6, 1.6, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
function drawWorld(now) {
  const lv = G.level, cam = Math.round(G.camX);
  const grad = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  grad.addColorStop(0, "#10142a"); grad.addColorStop(1, "#26345f");
  ctx.fillStyle = grad; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.fillStyle = "#1a264a";
  const off = Math.floor(G.camX * 0.35);
  for (let hx = -1; hx < 6; hx++) {
    const cx = hx * 340 - (off % 340);
    ctx.beginPath(); ctx.ellipse(cx + 210, 600, 210, 130, 0, Math.PI, Math.PI * 2); ctx.fill();
  }
  const tx0 = Math.max(0, Math.floor(cam / TILE) - 1), tx1 = Math.min(lv.w - 1, Math.floor((cam + VIEW_W) / TILE) + 1);
  if (lv.door) {
    const dx = lv.door[0] - cam, dy = lv.door[1] - TILE;
    ctx.fillStyle = "#46341e"; rr(dx - 6, dy - 6, TILE + 12, TILE * 2 + 6, 8); ctx.fill();
    ctx.fillStyle = "#925c28"; rr(dx, dy, TILE, TILE * 2, 6); ctx.fill();
    ctx.strokeStyle = "#ffcd50"; ctx.lineWidth = 3; rr(dx, dy, TILE, TILE * 2, 6); ctx.stroke();
    ctx.fillStyle = "#ffcd50";
    ctx.beginPath(); ctx.arc(dx + TILE - 10, dy + TILE, 4, 0, Math.PI * 2); ctx.fill();
    if (lv.locked && !lv.keyTaken) {
      ctx.fillStyle = "#c8c8d2";
      ctx.beginPath(); ctx.arc(dx + TILE / 2, dy + TILE - 8, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillRect(dx + TILE / 2 - 3, dy + TILE - 16, 6, 9);
    } else if (lv.locked) {
      ctx.fillStyle = "#40c869";
      ctx.beginPath(); ctx.arc(dx + TILE / 2, dy + TILE - 8, 5, 0, Math.PI * 2); ctx.fill();
    }
  }
  for (let ty = 0; ty < lv.h; ty++) for (let tx = tx0; tx <= tx1; tx++) {
    const x = tx * TILE - cam, y = ty * TILE, k = tx + "," + ty;
    if (lv.solids.has(k)) {
      ctx.fillStyle = "#604830"; ctx.fillRect(x, y, TILE, TILE);
      ctx.fillStyle = "#4a3724"; ctx.fillRect(x, y + TILE - 8, TILE, 8);
      if (!lv.tileSolid(tx, ty - 1)) { ctx.fillStyle = "#4aa054"; ctx.fillRect(x, y, TILE, 9); }
    }
    const d = lv.dyn.get(k);
    if (d && d.state !== "gone") {
      const shake = d.state === "shaking" ? Math.round(Math.sin(now * 60) * 2) : 0;
      ctx.fillStyle = d.kind === "~" ? "#b29460" : "#685036";
      ctx.fillRect(x + shake, y, TILE, TILE);
      ctx.strokeStyle = "#3c2d1e"; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + 6 + shake, y + 8); ctx.lineTo(x + 20 + shake, y + 22);
      ctx.moveTo(x + 22 + shake, y + 6); ctx.lineTo(x + 32 + shake, y + 20);
      ctx.stroke();
      if (d.kind === "~") { ctx.fillStyle = "#4aa054"; ctx.fillRect(x + shake, y, TILE, 6); }
    }
    if (lv.springs.has(k)) {
      ctx.fillStyle = "#5a606e"; ctx.fillRect(x + 4, y + TILE - 12, TILE - 8, 12);
      ctx.fillStyle = "#f0b428"; rr(x + 2, y + TILE - 18, TILE - 4, 7, 3); ctx.fill();
    }
    const tr = lv.trolls.get(k);
    if (tr && tr.revealed) {
      ctx.fillStyle = "#8a6f4d"; ctx.fillRect(x, y, TILE, TILE);
      ctx.fillStyle = "#a5855c"; ctx.fillRect(x, y, TILE, 9);
      ctx.fillStyle = "#ffd75e"; ctx.font = "bold 26px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "top";
      ctx.fillText("!", x + TILE / 2, y + 10);
    }
  }
  ctx.fillStyle = "#d8dee8";
  for (const [tx, ty] of lv.spikes) {
    const x = tx * TILE - cam, y = ty * TILE;
    for (let i = 0; i < 3; i++) {
      const px = x + i * 13;
      ctx.beginPath();
      ctx.moveTo(px, y + TILE); ctx.lineTo(px + 6, y + 12); ctx.lineTo(px + 13, y + TILE);
      ctx.closePath(); ctx.fill();
    }
  }
  ctx.fillStyle = "#d8dee8";
  for (const hs of lv.hiddenSpikes) {
    if (hs.state === "hidden") continue;
    const x = hs.tx * TILE - cam, y = hs.ty * TILE;
    const hh = hs.state === "up" ? 28 : Math.max(2, 28 * hs.timer / 0.1);
    for (let i = 0; i < 3; i++) {
      const px = x + i * 13;
      ctx.beginPath();
      ctx.moveTo(px, y + TILE); ctx.lineTo(px + 6, y + TILE - hh); ctx.lineTo(px + 13, y + TILE);
      ctx.closePath(); ctx.fill();
    }
  }
  for (const m of lv.movers) {
    ctx.fillStyle = "#46a0c8"; rr(m.x - cam, m.y, m.w, 20, 6); ctx.fill();
    ctx.fillStyle = "#1e5a82"; rr(m.x - cam, m.y, m.w, 5, 3); ctx.fill();
  }
  for (const f of lv.fallers) {
    const x = Math.round(f.x - cam), y = Math.round(f.y);
    ctx.fillStyle = "#565e6c"; ctx.fillRect(x, y, TILE, TILE - 10);
    ctx.fillStyle = "#3c424e"; ctx.fillRect(x, y, TILE, 6);
    ctx.fillStyle = "#d8dee8";
    for (let i = 0; i < 3; i++) {
      const px = x + 2 + i * 12;
      ctx.beginPath();
      ctx.moveTo(px, y + TILE - 12); ctx.lineTo(px + 6, y + TILE); ctx.lineTo(px + 12, y + TILE - 12);
      ctx.closePath(); ctx.fill();
    }
  }
  if (lv.keyPos && !lv.keyTaken) {
    const kx = lv.keyPos[0] - cam, ky = lv.keyPos[1] + Math.round(Math.sin(now * 3) * 3);
    ctx.strokeStyle = "#ffd700"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(kx + 8, ky + 8, 8, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(kx + 14, ky + 14); ctx.lineTo(kx + 24, ky + 24);
    ctx.moveTo(kx + 20, ky + 20); ctx.lineTo(kx + 25, ky + 16); ctx.stroke();
  }
  for (const cp of lv.checkpoints) {
    const x = cp[0] - cam, y = cp[1];
    ctx.fillStyle = "#787882"; ctx.fillRect(x + TILE / 2 - 2, y - 6, 4, TILE + 6);
    ctx.fillStyle = cp[2] ? "#40c869" : "#c8c8d2";
    ctx.beginPath();
    ctx.moveTo(x + TILE / 2 + 2, y - 6); ctx.lineTo(x + TILE / 2 + 24, y + 2); ctx.lineTo(x + TILE / 2 + 2, y + 10);
    ctx.closePath(); ctx.fill();
  }
  for (const saw of lv.saws) {
    const cx = Math.round(saw.x - cam), cy = Math.round(saw.cy), rot = now * 6;
    ctx.fillStyle = "#c6ccd8";
    ctx.beginPath();
    for (let i = 0; i < 20; i++) {
      const ang = rot + i * Math.PI / 10, rad = i % 2 === 0 ? saw.r : saw.r - 6;
      const px = cx + Math.cos(ang) * rad, py = cy + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#78808c";
    ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2); ctx.fill();
  }
  for (const e of lv.enemies) {
    const x = Math.round(e.x - cam), y = Math.round(e.y);
    ctx.fillStyle = "#a83ab2"; rr(x, y + 6, e.w, e.h - 6, 9); ctx.fill();
    ctx.fillStyle = "#d8dee8";
    for (let i = 0; i < 3; i++) {
      const px = x + 3 + i * 9;
      ctx.beginPath();
      ctx.moveTo(px, y + 8); ctx.lineTo(px + 4, y - 2); ctx.lineTo(px + 9, y + 8);
      ctx.closePath(); ctx.fill();
    }
    const ex = x + (e.dir > 0 ? 18 : 8);
    ctx.fillStyle = "#fff";
    ctx.beginPath(); ctx.arc(ex, y + 16, 4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#14141a";
    ctx.beginPath(); ctx.arc(ex + e.dir, y + 16, 2, 0, Math.PI * 2); ctx.fill();
  }
  drawKid(P.x - cam, P.y, P.facing, P.anim, !P.onGround, 1);
  if (G.deathFlash > 0) {
    ctx.fillStyle = `rgba(232,72,72,${0.55 * G.deathFlash / 0.25})`;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }
}
function fmtTime(t) { t = Math.floor(t); return Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0"); }
function drawHUD() {
  ctx.fillStyle = "rgba(10,13,28,0.66)";
  ctx.fillRect(0, 0, VIEW_W, 54);
  text(`Level ${G.levelNum}: ${G.level.name}`, F_SMALL, "#eef2fa", 16, 13);
  text(`Deaths: ${G.deathsTotal}`, F_SMALL, "#ffcd50", VIEW_W / 2, 13, "center");
  text(`Time: ${fmtTime(G.timeTotal)}`, F_SMALL, "#eef2fa", VIEW_W - 16, 13, "right");
  if (G.level.locked && !G.level.keyTaken) text("Find the key!", F_TINY, "#ffd700", VIEW_W - 16, 60, "right");
  else if (G.level.locked) text("Door unlocked!", F_TINY, "#40c869", VIEW_W - 16, 60, "right");
}
function button(x, y, w, h, label, action, primary, font) {
  const hover = mouse.x >= x && mouse.x <= x + w && mouse.y >= y && mouse.y <= y + h;
  ctx.fillStyle = primary ? "#0b7a55" : hover ? "#40528a" : "#2c3860";
  rr(x, y, w, h, 12); ctx.fill();
  ctx.strokeStyle = "#788cc8"; ctx.lineWidth = 2; rr(x, y, w, h, 12); ctx.stroke();
  text(label, font || F_MED, "#eef2fa", x + w / 2, y + h / 2 - (font ? 15 : 22), "center");
  G.buttons.push([x, y, w, h, action]);
}
function skyBG() {
  const grad = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  grad.addColorStop(0, "#10142a"); grad.addColorStop(1, "#26345f");
  ctx.fillStyle = grad; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
}
function drawTitle(now) {
  skyBG();
  ctx.fillStyle = "#604830"; ctx.fillRect(0, VIEW_H - 90, VIEW_W, 90);
  ctx.fillStyle = "#4aa054"; ctx.fillRect(0, VIEW_H - 90, VIEW_W, 10);
  const dx = 950, dy = VIEW_H - 90 - 190;
  ctx.fillStyle = "#925c28"; rr(dx, dy, 92, 190, 8); ctx.fill();
  ctx.strokeStyle = "#ffcd50"; ctx.lineWidth = 4; rr(dx, dy, 92, 190, 8); ctx.stroke();
  ctx.fillStyle = "#ffcd50";
  ctx.beginPath(); ctx.arc(dx + 70, dy + 100, 7, 0, Math.PI * 2); ctx.fill();
  drawKid(790, VIEW_H - 90 - 132, 1, now * 6, false, 3.1);
  text("PORAG PATIENCE", F_BIG, "#ffcd50", VIEW_W / 2, 110, "center");
  text("One kid. Many obstacles. One door.", F_MED, "#eef2fa", VIEW_W / 2, 205, "center");
  text("A patience test by Porag Apps — every death makes you better.", F_SMALL, "#a0aac3", VIEW_W / 2, 258, "center");
  const cx = VIEW_W / 2 - 130;
  button(cx, 330, 260, 56, "PLAY", "play", true);
  button(cx, 402, 260, 56, "LEVELS", "levels");
  button(cx, 474, 260, 56, "HOW TO PLAY", "howto");
  button(cx, 546, 260, 56, "QUIT", "quit");
  if (save.best_deaths !== null)
    text(`Best full run: ${save.best_deaths} deaths`, F_SMALL, "#a0aac3", VIEW_W / 2, 640, "center");
}
function drawLevels() {
  ctx.fillStyle = "#161b30"; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  text("SELECT LEVEL", F_BIG, "#ffcd50", VIEW_W / 2, 50, "center");
  for (let i = 0; i < 15; i++) {
    const col = i % 5, row = Math.floor(i / 5);
    const x = 190 + col * 185, y = 190 + row * 140, num = i + 1;
    if (num <= save.unlocked) {
      button(x, y, 150, 110, "", "level:" + num, false);
      text(String(num), F_BIG, "#eef2fa", x + 75, y + 8, "center");
      text(LEVELS_DATA.levels[i].name, F_TINY, "#a0aac3", x + 75, y + 82, "center");
    } else {
      ctx.fillStyle = "#1e2238"; rr(x, y, 150, 110, 12); ctx.fill();
      ctx.strokeStyle = "#464e69"; ctx.lineWidth = 2; rr(x, y, 150, 110, 12); ctx.stroke();
      text(String(num), F_BIG, "#5a6280", x + 75, y + 8, "center");
      text("LOCKED", F_TINY, "#5a6280", x + 75, y + 82, "center");
    }
  }
  button(30, 30, 130, 46, "BACK", "title", false, F_SMALL);
}
function drawHowto() {
  ctx.fillStyle = "#161b30"; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  text("HOW TO PLAY", F_BIG, "#ffcd50", VIEW_W / 2, 46, "center");
  const lines = [
    ["Goal", "Guide the kid to the glowing door at the end of each level."],
    ["Move", "Arrow Keys / A, D — or the on-screen buttons on touch screens."],
    ["Jump", "SPACE, W or Up — tap for a hop, hold for a higher jump."],
    ["Restart", "R — respawn at the last checkpoint.   Pause: ESC or P."],
    ["", ""],
    ["Beware", "Spikes, spinning saws and patrolling spike-bugs are deadly."],
    ["Tricky floors", "Pale tiles crumble — and some floors are fake. Keep moving!"],
    ["Springs", "Yellow pads launch you high into the air."],
    ["Hidden traps", "Some spikes hide until you step close — and worse. Go slow!"],
    ["Keys", "Some doors are locked. Grab the golden key first."],
    ["Flags", "Touch a flag to set a checkpoint. Dying is free — patience wins."],
  ];
  let y = 170;
  for (const [head, body] of lines) {
    if (head) text(head + ":", F_MED, "#ffcd50", 200, y);
    text(body, F_SMALL, "#eef2fa", 440, y + 8);
    y += 46;
  }
  button(30, 30, 130, 46, "BACK", "title", false, F_SMALL);
}
function overlay() {
  ctx.fillStyle = "rgba(6,8,18,0.75)";
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
}
function drawPause() {
  overlay();
  text("PAUSED", F_BIG, "#eef2fa", VIEW_W / 2, 180, "center");
  const cx = VIEW_W / 2 - 130;
  button(cx, 320, 260, 56, "RESUME", "resume", true);
  button(cx, 392, 260, 56, "RESTART LEVEL", "restart");
  button(cx, 464, 260, 56, "QUIT TO TITLE", "title");
}
function drawComplete() {
  overlay();
  text("LEVEL COMPLETE!", F_BIG, "#40c869", VIEW_W / 2, 170, "center");
  text(`Deaths this level: ${G.deathsLevel}    Time: ${fmtTime(G.timeLevel)}`, F_MED, "#eef2fa", VIEW_W / 2, 290, "center");
  const cx = VIEW_W / 2 - 130;
  button(cx, 380, 260, 56, "NEXT LEVEL", "next", true);
  button(cx, 452, 260, 56, "REPLAY", "restart");
  button(cx, 524, 260, 56, "TITLE", "title");
}
function drawWin() {
  ctx.fillStyle = "#161b30"; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  text("YOU REACHED THE FINAL DOOR!", F_BIG, "#ffcd50", VIEW_W / 2, 150, "center");
  text(`Total deaths: ${G.deathsTotal}    Total time: ${fmtTime(G.timeTotal)}`, F_MED, "#eef2fa", VIEW_W / 2, 280, "center");
  const d = G.deathsTotal;
  const rank = d <= 25 ? "PATIENCE MASTER" : d <= 60 ? "STEADY CLIMBER" : d <= 120 ? "DETERMINED" : "NEVER GIVES UP!";
  text("Rank: " + rank, F_BIG, "#40c869", VIEW_W / 2, 340, "center");
  const cx = VIEW_W / 2 - 130;
  button(cx, 470, 260, 56, "PLAY AGAIN", "play", true);
  button(cx, 542, 260, 56, "TITLE", "title");
}
function draw(now) {
  G.buttons = [];
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#0a0d1c"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(VIEW.ox, VIEW.oy); ctx.scale(VIEW.scale, VIEW.scale);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, VIEW_W, VIEW_H); ctx.clip();
  if (G.state === "title") drawTitle(now);
  else if (G.state === "levels") drawLevels();
  else if (G.state === "howto") drawHowto();
  else if (G.state === "play" || G.state === "pause" || G.state === "complete") {
    drawWorld(now); drawHUD();
    if (G.state === "pause") drawPause();
    else if (G.state === "complete") drawComplete();
  } else if (G.state === "win") drawWin();
  ctx.restore();
}

/* ---------------- actions & input ---------------- */
function doAction(action) {
  SFX.click();
  if (action === "play") { G.deathsTotal = 0; G.timeTotal = 0; startLevel(1); }
  else if (action === "levels") G.state = "levels";
  else if (action === "howto") G.state = "howto";
  else if (action === "title") G.state = "title";
  else if (action === "quit") { G.state = "title"; }
  else if (action === "resume") G.state = "play";
  else if (action === "restart") { const keep = G.deathsTotal; startLevel(G.levelNum); G.deathsTotal = keep; }
  else if (action === "next") startLevel(G.levelNum + 1);
  else if (action.startsWith("level:")) { G.deathsTotal = 0; G.timeTotal = 0; startLevel(parseInt(action.split(":")[1], 10)); }
}
const mouse = { x: -1, y: -1 };
function clientToGame(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  const px = (clientX - r.left) * canvas.width / r.width;
  const py = (clientY - r.top) * canvas.height / r.height;
  return [(px - VIEW.ox) / VIEW.scale, (py - VIEW.oy) / VIEW.scale];
}
function canvasPos(evt) { return clientToGame(evt.clientX, evt.clientY); }
canvas.addEventListener("mousemove", e => { const [x, y] = canvasPos(e); mouse.x = x; mouse.y = y; });
canvas.addEventListener("mousedown", e => {
  const [x, y] = canvasPos(e);
  for (const [bx, by, bw, bh, action] of G.buttons)
    if (x >= bx && x <= bx + bw && y >= by && y <= by + bh) { doAction(action); break; }
});
const KEYMAP = {
  ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right",
  Space: "jump", KeyW: "jump", ArrowUp: "jump",
};
window.addEventListener("keydown", e => {
  if (KEYMAP[e.code]) { G.keys[KEYMAP[e.code]] = true; e.preventDefault(); }
  if (e.code === "KeyR" && G.state === "play") die();
  if ((e.code === "Escape" || e.code === "KeyP")) {
    if (G.state === "play") G.state = "pause";
    else if (G.state === "pause") G.state = "play";
  }
  if (e.code === "Enter" && G.state === "title") doAction("play");
});
window.addEventListener("keyup", e => { if (KEYMAP[e.code]) G.keys[KEYMAP[e.code]] = false; });

/* touch buttons (called from index.html) */
window.PoragTouch = {
  set(name, on) { G.keys[name] = !!on; },
  pause() {
    if (G.state === "play") G.state = "pause";
    else if (G.state === "pause") G.state = "play";
  },
  tap(x, y) { // menu taps on touch screens, in canvas coords
    for (const [bx, by, bw, bh, action] of G.buttons)
      if (x >= bx && x <= bx + bw && y >= by && y <= by + bh) { doAction(action); return; }
  },
  toCanvas(clientX, clientY) { return clientToGame(clientX, clientY); }
};

/* ---------------- main loop ---------------- */
let lastT = performance.now();
function frame(nowMs) {
  const now = nowMs / 1000;
  let dt = Math.min((nowMs - lastT) / 1000, 1 / 30);
  lastT = nowMs;
  update(dt);
  draw(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
