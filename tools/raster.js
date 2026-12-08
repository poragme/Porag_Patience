// Minimal software Canvas2D rasterizer + harness to PAINT the real game code.
const fs = require('fs'), zlib = require('zlib'), vm = require('vm');
const W = Number(process.env.RASTER_W || 1280), H = Number(process.env.RASTER_H || 720);
const buf = new Uint8Array(W * H * 4);
function parseColor(c) {
  if (typeof c !== 'string') return [0,0,0,255];
  if (c.startsWith('rgba')) { const p = c.match(/[\d.]+/g).map(Number); return [p[0],p[1],p[2],Math.round(p[3]*255)]; }
  if (c.startsWith('rgb')) { const p = c.match(/[\d.]+/g).map(Number); return [p[0],p[1],p[2],255]; }
  if (c.startsWith('#')) { const h = c.slice(1); const n = parseInt(h.length===3? h.split('').map(x=>x+x).join('') : h, 16); return [(n>>16)&255,(n>>8)&255,n&255,255]; }
  return [200,200,200,255];
}
let CLIP = null;
function plot(x, y, col) {
  x|=0; y|=0; if (x<0||y<0||x>=W||y>=H) return;
  if (CLIP && (x<CLIP[0]||x>=CLIP[2]||y<CLIP[1]||y>=CLIP[3])) return;
  const i = (y*W+x)*4, a = col[3]/255;
  buf[i]   = buf[i]*(1-a)   + col[0]*a;
  buf[i+1] = buf[i+1]*(1-a) + col[1]*a;
  buf[i+2] = buf[i+2]*(1-a) + col[2]*a;
  buf[i+3] = 255;
}
class Ctx {
  constructor(){ this.fillStyle='#000'; this.strokeStyle='#000'; this.lineWidth=1; this.font=''; this.textAlign='left'; this.path=[]; this.stack=[]; this.tx=0; this.ty=0; this.sx=1; this.sy=1; }
  setTransform(){ this.tx=0; this.ty=0; this.sx=1; this.sy=1; }
  save(){ this.stack.push([this.tx,this.ty,this.sx,this.sy,this.fillStyle,CLIP]); }
  restore(){ const s=this.stack.pop(); if(s){[this.tx,this.ty,this.sx,this.sy,this.fillStyle,CLIP]=s;} }
  translate(x,y){ this.tx+=x*this.sx; this.ty+=y*this.sy; }
  scale(x,y){ this.sx*=x; this.sy*=y; }
  X(x){ return x*this.sx+this.tx; } Y(y){ return y*this.sy+this.ty; }
  createLinearGradient(){ const cols=[]; return { addColorStop:(o,c)=>cols.push(c), _cols:cols }; }
  fillRect(x,y,w,h){
    let col = parseColor(typeof this.fillStyle==='string'? this.fillStyle : (this.fillStyle._cols? this.fillStyle._cols[this.fillStyle._cols.length-1] : '#888'));
    const x0=Math.round(this.X(x)), x1=Math.round(this.X(x+w)), y0=Math.round(this.Y(y)), y1=Math.round(this.Y(y+h));
    for(let yy=y0; yy<y1; yy++) for(let xx=x0; xx<x1; xx++) plot(xx,yy,col);
  }
  beginPath(){ this.path=[]; }
  rect(x,y,w,h){ const x0=this.X(x), y0=this.Y(y), x1=this.X(x+w), y1=this.Y(y+h); this._rect=[Math.min(x0,x1),Math.min(y0,y1),Math.max(x0,x1),Math.max(y0,y1)]; this.path.push(['M',x0,y0],['L',x1,y0],['L',x1,y1],['L',x0,y1],['Z']); }
  clip(){ if (this._rect) CLIP = this._rect; }
  moveTo(x,y){ this.path.push(['M',this.X(x),this.Y(y)]); }
  lineTo(x,y){ this.path.push(['L',this.X(x),this.Y(y)]); }
  arcTo(x1,y1,x2,y2){ this.path.push(['L',this.X(x2),this.Y(y2)]); }
  arc(x,y,r,a0,a1){ const cx=this.X(x), cy=this.Y(y), rr=r*this.sx; this.path.push(['C',cx,cy,rr]); }
  ellipse(x,y,rx,ry){ const cx=this.X(x), cy=this.Y(y); this.path.push(['E',cx,cy,rx*this.sx,ry*this.sy]); }
  closePath(){ this.path.push(['Z']); }
  fill(){
    let col = parseColor(typeof this.fillStyle==='string'? this.fillStyle : '#888');
    for (const p of this.path) {
      if (p[0]==='C'){ const [,cx,cy,r]=p; for(let yy=cy-r;yy<cy+r;yy++)for(let xx=cx-r;xx<cx+r;xx++){ const dx=xx-cx,dy=yy-cy; if(dx*dx+dy*dy<=r*r) plot(xx,yy,col);} }
      else if (p[0]==='E'){ const [,cx,cy,rx,ry]=p; for(let yy=cy-ry;yy<cy+ry;yy++)for(let xx=cx-rx;xx<cx+rx;xx++){ const dx=(xx-cx)/rx,dy=(yy-cy)/ry; if(dx*dx+dy*dy<=1) plot(xx,yy,col);} }
    }
    // polygon fill (even-odd scanline) for M/L/Z sequences
    const pts=[]; let poly=[];
    const flush=()=>{ if(poly.length>2){ fillPoly(poly,col); } poly=[]; };
    for (const p of this.path){ if(p[0]==='M'){ flush(); poly.push([p[1],p[2]]); } else if(p[0]==='L'){ poly.push([p[1],p[2]]); } else if(p[0]==='Z'){ flush(); } }
    flush();
  }
  stroke(){ /* decorative in this game; skip */ }
  fillText(str,x,y){
    // draw a light box where the text would be, sized by font px
    const m = /(\d+)px/.exec(this.font); const fs2 = m? Number(m[1]) : 20;
    let w = str.length * fs2 * 0.55; let x0 = this.X(x), y0 = this.Y(y);
    if (this.textAlign==='center') x0 -= w/2; if (this.textAlign==='right') x0 -= w;
    const col = parseColor(typeof this.fillStyle==='string'? this.fillStyle : '#fff'); col[3]=110;
    for(let yy=y0; yy<y0+fs2*0.8; yy++) for(let xx=x0; xx<x0+w; xx++) plot(xx,yy,col);
  }
}
function fillPoly(poly, col){
  let minY=1e9,maxY=-1e9; for(const p of poly){ minY=Math.min(minY,p[1]); maxY=Math.max(maxY,p[1]); }
  for(let y=Math.floor(minY); y<=maxY; y++){
    const xs=[];
    for(let i=0;i<poly.length;i++){ const a=poly[i], b=poly[(i+1)%poly.length];
      if((a[1]<=y&&b[1]>y)||(b[1]<=y&&a[1]>y)) xs.push(a[0]+(y-a[1])/(b[1]-a[1])*(b[0]-a[0])); }
    xs.sort((p,q)=>p-q);
    for(let i=0;i+1<xs.length;i+=2) for(let x=Math.floor(xs[i]); x<=xs[i+1]; x++) plot(x,y,col);
  }
}
// ---- PNG encoder ----
const crcTable=[]; for(let n=0;n<256;n++){ let c=n; for(let k=0;k<8;k++) c = c&1? 0xEDB88320^(c>>>1) : c>>>1; crcTable[n]=c>>>0; }
function crc32(b){ let c=0xFFFFFFFF; for(const x of b) c = crcTable[(c^x)&255]^(c>>>8); return (c^0xFFFFFFFF)>>>0; }
function chunk(type, data){ const len=Buffer.alloc(4); len.writeUInt32BE(data.length); const td=Buffer.concat([Buffer.from(type),data]); const crc=Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len,td,crc]); }
function savePNG(path){
  const ihdr=Buffer.alloc(13); ihdr.writeUInt32BE(W,0); ihdr.writeUInt32BE(H,4); ihdr[8]=8; ihdr[9]=6;
  const raw=Buffer.alloc((W*4+1)*H);
  for(let y=0;y<H;y++){ raw[y*(W*4+1)]=0; Buffer.from(buf.buffer, y*W*4, W*4).copy(raw, y*(W*4+1)+1); }
  const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR',ihdr), chunk('IDAT', zlib.deflateSync(raw,{level:6})), chunk('IEND',Buffer.alloc(0))]);
  fs.writeFileSync(path, png);
}
// ---- DOM stubs ----
const ctx = new Ctx();
const canvasEl = { width:W, height:H, getContext:()=>ctx, addEventListener:()=>{}, getBoundingClientRect:()=>({left:0,top:0,width:W,height:H}) };
let rafCb = null;
const sandbox = {
  console, setTimeout, clearTimeout,
  innerWidth: W, innerHeight: H, devicePixelRatio: 1,
  performance: { now: ()=>simNow },
  requestAnimationFrame: (cb)=>{ rafCb = cb; },
  localStorage: { _d:{}, getItem(k){ return this._d[k]||null; }, setItem(k,v){ this._d[k]=v; } },
  document: { getElementById:(id)=> id==='game'? canvasEl : { addEventListener:()=>{}, style:{} } },
  addEventListener: ()=>{},
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
let simNow = 0;
vm.createContext(sandbox);
if (process.env.SEED_SAVE) sandbox.localStorage.setItem('porag-patience-save', JSON.stringify({ unlocked: 15, best_deaths: null }));
vm.runInContext(fs.readFileSync(process.argv[2],'utf8'), sandbox, {filename:'levels.js'});
vm.runInContext(fs.readFileSync(process.argv[3],'utf8'), sandbox, {filename:'game.js'});
function stepFrames(n){ for(let i=0;i<n;i++){ simNow += 16.7; const cb = rafCb; rafCb = null; if(!cb) throw new Error('rAF chain broken at frame '+i+' (game loop died)'); cb(simNow); } }
const mode = process.argv[4] || 'title';
if (mode === 'title') { stepFrames(5); savePNG(process.argv[5]); }
else if (mode === 'play') {
  stepFrames(5);
  const _tp = sandbox.PoragTouch.toCanvas(Number(process.env.TAP_X || 640), Number(process.env.TAP_Y || 358));
  sandbox.PoragTouch.tap(_tp[0], _tp[1]); // PLAY button via the real client->game conversion
  stepFrames(10); savePNG(process.argv[5].replace('.png','-spawn.png'));
  sandbox.PoragTouch.set('right', true);
  stepFrames(150); savePNG(process.argv[5].replace('.png','-moved.png'));
  sandbox.PoragTouch.set('jump', true); stepFrames(20); sandbox.PoragTouch.set('jump', false);
  stepFrames(60); savePNG(process.argv[5].replace('.png','-jumped.png'));
}
else if (mode === 'trap') {
  stepFrames(5);
  let tp = sandbox.PoragTouch.toCanvas(800, 430); sandbox.PoragTouch.tap(tp[0], tp[1]); // LEVELS
  stepFrames(5);
  tp = sandbox.PoragTouch.toCanvas(610, 245); sandbox.PoragTouch.tap(tp[0], tp[1]); // level 2 tile
  stepFrames(10);
  sandbox.PoragTouch.set('right', true);
  stepFrames(80); savePNG(process.argv[5].replace('.png','-before.png'));
  stepFrames(10); savePNG(process.argv[5].replace('.png','-after.png'));
}
else if (mode === 'trapseq') {
  stepFrames(5);
  let tp = sandbox.PoragTouch.toCanvas(800, 430); sandbox.PoragTouch.tap(tp[0], tp[1]);
  stepFrames(5);
  tp = sandbox.PoragTouch.toCanvas(610, 245); sandbox.PoragTouch.tap(tp[0], tp[1]);
  stepFrames(10);
  sandbox.PoragTouch.set('right', true);
  for (let i = 0; i < 14; i++) {
    stepFrames(16);
    sandbox.PoragTouch.set('jump', true); stepFrames(3); sandbox.PoragTouch.set('jump', false);
    stepFrames(9);
    savePNG(process.argv[5].replace('.png', '-' + String(i).padStart(2, '0') + '.png'));
  }
}
else if (mode === 'trapseq2') {
  stepFrames(5);
  let tp = sandbox.PoragTouch.toCanvas(800, 430); sandbox.PoragTouch.tap(tp[0], tp[1]);
  stepFrames(5);
  tp = sandbox.PoragTouch.toCanvas(610, 245); sandbox.PoragTouch.tap(tp[0], tp[1]);
  stepFrames(10);
  sandbox.PoragTouch.set('right', true);
  for (let i = 0; i < 30; i++) {
    stepFrames(7);
    if (i % 5 === 2) { sandbox.PoragTouch.set('jump', true); }
    if (i % 5 === 3) { sandbox.PoragTouch.set('jump', false); }
    savePNG(process.argv[5].replace('.png', '-' + String(i).padStart(2, '0') + '.png'));
  }
}
console.log('harness done:', mode);
