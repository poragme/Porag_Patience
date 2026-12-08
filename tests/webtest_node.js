"use strict";
/* Node harness: run the HTML5 game's real logic with DOM/canvas stubbed out. */
const fs = require("fs");
const path = require("path");
const webDir = path.join(__dirname, "..", "web");

// ---- stubs
const gradientStub = { addColorStop() { } };
const ctxStub = new Proxy({}, {
  get(t, prop) {
    if (prop === "createLinearGradient") return () => gradientStub;
    if (typeof prop === "string") return (...a) => undefined;
    return undefined;
  },
  set() { return true; }
});
const canvasStub = {
  getContext: () => ctxStub,
  addEventListener() { },
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
  width: 1280, height: 720,
};
global.document = { getElementById: () => canvasStub };
global.window = global;
global.localStorage = { _d: {}, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = v; } };
global.requestAnimationFrame = () => { };
global.addEventListener = () => { };
global.performance = { now: () => 0 };

// ---- load game code (script semantics so top-level bindings are shared)
const vm = require("vm");
vm.runInThisContext(fs.readFileSync(path.join(webDir, "levels.js"), "utf8"), { filename: "levels.js" });
vm.runInThisContext(fs.readFileSync(path.join(webDir, "game.js"), "utf8"), { filename: "game.js" });

// ---- run the same checks as the pygame selftest
const out = [];
function check(name, cond) { out.push((cond ? "PASS" : "FAIL") + " - " + name); }
function step(n) { for (let i = 0; i < n; i++) update(1 / 60); }
let fails = 0;
try {
  for (let i = 1; i <= 15; i++) { startLevel(i); check("level " + i + " loads", !!G.level.door); }
  startLevel(1);
  const x0 = P.x; G.keys.right = true; step(30); G.keys.right = false;
  check("player runs right", P.x > x0 + 40);
  let jumped = false; const yb = P.y;
  for (let i = 0; i < 40; i++) { G.keys.jump = i < 6; step(1); if (P.y < yb - 30) jumped = true; }
  G.keys.jump = false;
  check("player jumps", jumped);
  startLevel(1);
  const d0 = G.deathsTotal; P.x = 14 * 40 + 6; P.y = 14 * 40; step(3);
  check("spike death increments counter", G.deathsTotal === d0 + 1);
  check("respawn at spawn", Math.abs(P.x - G.level.spawn[0]) < 2);
  startLevel(10);
  const cp = G.level.checkpoints[0]; P.x = cp[0] + 4; P.y = cp[1]; step(3);
  check("checkpoint activates", G.level.checkpoints[0][2] === true);
  check("respawn moved to checkpoint", G.level.respawn[0] === cp[0] + 6);
  startLevel(8);
  P.x = G.level.door[0]; P.y = G.level.door[1]; step(3);
  check("locked door blocks without key", G.state === "play");
  P.x = G.level.keyPos[0]; P.y = G.level.keyPos[1]; step(3);
  check("key pickup registers", G.level.keyTaken === true);
  P.x = G.level.door[0]; P.y = G.level.door[1]; step(3);
  check("door completes level with key", G.state === "complete");
  startLevel(1);
  P.x = G.level.door[0]; P.y = G.level.door[1]; step(3);
  check("door completes level 1", G.state === "complete");
  startLevel(15);
  P.x = G.level.keyPos[0]; P.y = G.level.keyPos[1]; step(2);
  P.x = G.level.door[0]; P.y = G.level.door[1]; step(3);
  check("level 15 completion shows win screen", G.state === "win");
  startLevel(4);
  const entry = [...G.level.dyn.entries()].find(([k, v]) => v.kind === "~");
  const tk = entry[0].split(",").map(Number);
  P.x = tk[0] * 40 + 6; P.y = tk[1] * 40 - 38; step(50);
  check("crumble tile falls", G.level.dyn.get(entry[0]).state === "gone");
  // draw one frame of every state through the stub renderer (exercises draw code paths)
  G.state = "title"; draw(1.0);
  G.state = "levels"; draw(1.0);
  G.state = "howto"; draw(1.0);
  startLevel(5); draw(1.0);
  G.state = "pause"; draw(1.0);
  G.state = "win"; draw(1.0);
  check("renderer draws all screens without errors", true);
} catch (e) {
  out.push("FAIL - exception: " + e.message + "\n" + e.stack);
}
for (const line of out) {
  console.log(line);
  if (line.startsWith("FAIL")) fails++;
}
console.log(fails ? `\n${fails} FAILURES` : "\nALL WEB TESTS PASSED");
process.exit(fails ? 1 : 0);
