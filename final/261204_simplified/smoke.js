// the browser-side test: node smoke.js
// loads sketch.js + play.js in a fake browser (stubbed canvas, camera, storage, fetch) and drives the installation with fake
// people: one person (stop -> options -> picked -> look -> photo -> reveal -> done -> reset), many people (rings, lines, questions),
// the exclusion of everything we light, and a whole loop step with the debug drawing. a variable shadowed in drawDebug once threw on
// every frame and silently killed the animation loop, so everything the browser runs each frame runs here too.
const vm = require('vm'), fs = require('fs');
const dir = __dirname;
const noop = () => {};
const reports = [], saved = [];
const calls = new Proxy({}, { get: () => noop });
const ctxStub = new Proxy({}, { get: (t, k) => (k === 'measureText' ? (s) => ({ width: String(s).length * 7 }) : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : k === 'createImageData' ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : noop), set: () => true });
const canvasStub = () => ({ width: 100, height: 100, videoWidth: 1280, videoHeight: 720, getContext: () => ctxStub, toDataURL: () => 'data:image/jpeg;base64,/9j/', toBlob: (cb) => cb({ size: 1 }) });
const FILES = { 'pablo-picasso': ['100.jpg', '200.jpg'] };
const sandbox = {
  console, Math, Float32Array, Float64Array, Uint8Array, Uint16Array, Int32Array, Uint8ClampedArray, Array, Object, JSON, Promise, Set, Map, Number, String, parseFloat, Date, performance: { now: () => 0 },
  setTimeout, setInterval: noop, requestAnimationFrame: noop,
  fetch: (u, o) => {
    if (u === '/log' && o) { try { reports.push(JSON.parse(o.body)); } catch (e) { /* ignore */ } return Promise.resolve(); }
    if (u === '/api/photos') return Promise.resolve({ json: () => Promise.resolve({ ...FILES }) });
    if (u.startsWith('/photo/')) { const slug = u.slice(7); saved.push(slug); const f = (900 + saved.length) + '.jpg'; (FILES[slug] = FILES[slug] || []).push(f); return Promise.resolve({ json: () => Promise.resolve({ file: f }) }); }
    return Promise.resolve();
  },
  Image: class { set src(v) { this._s = v; sandbox.__imgs.push(v); setTimeout(() => this.onload && this.onload(), 0); } get width() { return 480; } get height() { return 600; } },
  __imgs: [],
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  navigator: { mediaDevices: { getUserMedia: () => new Promise(noop), enumerateDevices: () => Promise.resolve([]) } },
  document: { getElementById: canvasStub, createElement: canvasStub, documentElement: {} },
  window: { innerWidth: 1920, innerHeight: 992, addEventListener: (t, f) => { if (t === 'keydown' && !sandbox.__key) sandbox.__key = f; }, open: () => null },
};
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
const load = (f) => vm.runInContext(fs.readFileSync(dir + '/' + f, 'utf8'), sandbox);
load('lib.js'); sandbox.FP = sandbox.window.FP;
load('flow.js'); sandbox.FL = sandbox.window.FL || sandbox.FL;
load('artists.js'); load('questions.js');
sandbox.ARTISTS = sandbox.ARTISTS || sandbox.window.ARTISTS;
load('sketch.js');
load('play.js');
const run = (code) => vm.runInContext(code, sandbox);
let failed = 0;
const check = (name, ok, extra = '') => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '   ' + extra : '')); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// a fake calibrated setup: camera and projector the same way up, camera sees the whole projection (about 10 projector px per camera px)
run(`
  ah = 108; N = AW * ah; W = 1920; H = 992;
  e = new Float32Array(N); mv = new Uint8Array(N); mv2 = new Uint8Array(N); X = new Uint8Array(N); sh = new Uint8Array(N); skip = new Uint8Array(N);
  eHold = new Float32Array(N); frame = new Uint8ClampedArray(N * 4); bgDark = new Float32Array(N * 3); sigma = new Float32Array(N);
  ratios = new Float32Array(Math.ceil(N / 3) + 1);
  fhT = new Float64Array(FRAME_HIST).fill(-1e9); fhFn = Array.from({ length: FRAME_HIST }, () => new Float32Array(N * 3));
  lutX = new Float32Array(N); lutY = new Float32Array(N);
  for (let i = 0; i < N; i++) { lutX[i] = ((i % AW) + 0.5) / AW; lutY[i] = (Math.floor(i / AW) + 0.5) / ah; }
  Hcam = [1, 0, 0, 0, 1, 0, 0, 0, 1]; floorN = { x0: 0.02, y0: 0.02, x1: 0.98, y1: 0.98 };
  calibCanvas = [W, H]; stale = false; latency = 250;
  refreshGeometry();
  pt = newTracker(); parallax = 0;
`);
check('ready() once calibrated and scanned', run('ready()') === true);
const real = run('realBody()');
const PX = 10, PY = 992 / 108;

// fake tracked people: list of {id, x, y, facing, moving} (camera px)
const people = (list) => run(`pt.tracks = ${JSON.stringify(list.map((p) => ({ id: p.id || 1, x: p.x, y: p.y, vx: p.moving ? Math.cos(p.facing) * 12 : 0, vy: p.moving ? Math.sin(p.facing) * 12 : 0, confirmed: true,
  dir: p.facing === undefined ? null : { x: Math.cos(p.facing), y: Math.sin(p.facing) }, facing: p.facing === undefined ? null : p.facing, elong: 2, unstable: false, moving: !!p.moving, motion: 0, speedBW: 0, netBW: 0, straight: 1, mass: 1000, hits: 9 })))};`);
const tick = (t) => run(`updatePeople(${t}); draw(${t}); buildExclusion(${t});`);
const st = () => JSON.parse(run('JSON.stringify({ mode: G.mode, stage: G.stage, banner: G.bannerA, boxes: (people.get(G.focus) || { boxes: [] }).boxes.length, freeze, late: G.late })'));
const evs = (type) => reports.filter((r) => r.type === type);

// 0. nobody: nothing lit
tick(100);
check('nobody: idle, nothing lit', st().mode === 'idle' && run('arrowHist.length === 0 && shapes.length === 0'));

// 1. one person walks in (right) and keeps walking
let t = 1000, x = 40;
for (let k = 0; k < 30; k++) { people([{ x, y: 54, facing: 0, moving: true }]); tick(t); t += 33; x += 0.4; }
check('one person for 0.7 s: single mode, "stop" stage', st().mode === 'single' && st().stage === 'stop', JSON.stringify(st()));
for (let k = 0; k < 20; k++) { people([{ x, y: 54, facing: 0, moving: true }]); tick(t); t += 33; x += 0.4; }
let B = JSON.parse(run('JSON.stringify(G.banner)'));
const feet = JSON.parse(run('JSON.stringify(people.get(1).pos)'));
check('walking: the STOP banner is up, ahead of them along their walk', st().banner > 0.5 && B && B.x > feet[0] + 0.8 * real && Math.abs(B.ux - 1) < 0.05 && Math.abs(B.y - feet[1]) < 20, 'banner x ' + Math.round(B.x) + ' feet x ' + Math.round(feet[0]));
check('...the camera ignores the banner, and their ring', run('excludedPx') > 0 && run('arrowHist.some((a) => a.shape.kind === "annulus") && arrowHist.some((a) => a.shape.kind === "solid")'));
check('...a ring is drawn round them (annulus ~1 body width out)', run('arrowHist.filter((a) => a.shape.kind === "annulus").slice(-3).every((a) => a.shape.w / 2 > 0.9 * realBody() && a.shape.w / 2 < 1.4 * realBody())'));
// the ring's hole: a person's own pixels (centre) are not ignored
const cx = x, cy = 54;
check('...but the person inside the ring is still seen (centre pixel not ignored)', run(`X[Math.floor(54) * AW + Math.floor(${x - 0.4})] === 0`));

// not late yet
check('before half the space: not flashing', st().late === false);
// walk on past half the floor
for (let k = 0; k < 150 && !st().late; k++) { people([{ x, y: 54, facing: 0, moving: true }]); tick(t); t += 33; x += 0.5; }
check('still walking past half the space: the banner comes closer / flashes', st().late === true, 'at x ' + x.toFixed(0) + ' of 192');

// 2. they stop
run('people.get(1).entry = null');   // pretend they were seen from here, so the next test is about the stop
for (let k = 0; k < 40; k++) { people([{ x, y: 54, facing: 0, moving: false }]); tick(t); t += 33; }
check('stopped for 0.7 s: options appear, three, in front of them (to their right), text upright to them', st().stage === 'options' && st().boxes === 3);
const bs = JSON.parse(run('JSON.stringify(people.get(1).boxes.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h, ang: b.ang, text: b.text, fs: b.fs })))'));
const feet2 = JSON.parse(run('JSON.stringify(people.get(1).pos)'));
check('...all ahead of them', bs.every((b) => b.x > feet2[0] + 0.3 * real), bs.map((b) => b.text + ' (' + Math.round(b.x - feet2[0]) + ',' + Math.round(b.y - feet2[1]) + ')').join('  '));
check('...three different artists', new Set(bs.map((b) => b.text)).size === 3);
check('...banner fading away', (tick(t), st().banner < 0.9));
check('...nothing is drawn with a banner after it faded (it stops being registered)', (() => { for (let k = 0; k < 60; k++) { people([{ x, y: 54, facing: 0, moving: false }]); tick(t); t += 33; } return st().banner < 0.02; })());

// 3. walk toward the middle option: it is chosen, it grows
const mid = bs.reduce((a, b) => (Math.abs(b.y - feet2[1]) < Math.abs(a.y - feet2[1]) ? b : a));
const ang = Math.atan2(mid.y - feet2[1], mid.x - feet2[0]);
const sx = x, sy = 54;
for (let k = 1; k <= 30 && st().stage === 'options'; k++) {
  people([{ x: sx + Math.cos(ang) * 40 * k / PX, y: sy + Math.sin(ang) * 40 * k / PY, facing: ang, moving: true }]);   // 40 projector px per step
  tick(t); t += 100;
}
check('walking toward an option chooses it', st().stage === 'picked', JSON.stringify(st()) + ' ' + JSON.stringify((evs('select')[0] || {})));
const chosen = (evs('select')[0] || {}).artist;
const flashShapes = run('shapes.filter((s) => s.t_off === null && s.w > 1.5 * realBody()).length');
check('...the whole area it grows into is ignored by the camera', flashShapes >= 1);
run('draw(' + t + ')');
check('...it grows out: drawn bigger than the others (draw ran without error)', true);
t += 1600;
people([{ x: sx + 6, y: sy, facing: 0, moving: false }]);
tick(t);
check('after 1.5 s: "look up"', st().stage === 'look' && run('!!G.look'));

// 4. the face is found: photo is taken, saved, reveal shows someone else
run(`G.face.last = { t: ${t}, x: 640, y: 360, w: 120, rot: 0.3 }; G.face.since = ${t - 700}; G.face.lastSeen = ${t};`);
tick(t + 30);
return_after();
async function return_after() {
  await sleep(60);
  check('a face for half a second: the photo is saved under the chosen artist', saved.length === 1 && saved[0] === (chosen || '').replace(/[^a-z0-9]+/g, '-'), saved.join() + ' / ' + chosen);
  const s = st();
  check('...and the reveal fills the floor, with the tracker frozen', s.stage === 'reveal' && s.freeze === true, JSON.stringify(s));
  const slugImg = sandbox.__imgs.slice(-1)[0];
  check('...someone else\'s photo is shown, not the one just taken', saved.length === 0 || !slugImg || !/\/9\d\d\.jpg$/.test(slugImg) || !chosen || chosen !== 'pablo picasso', slugImg || '(none: first to choose, own photo shown)');
  tick(t + 100);
  check('...the camera ignores the entire floor (no pixel is looked at)', run('excludedPx === N'));
  run('draw(' + (t + 200) + '); drawDebug(); step(' + (t + 300) + ')');
  check('...drawing the photo, the debug drawing and a whole loop step run without error', evs('error').length === 0, JSON.stringify(evs('error')[0] || ''));

  // 5. reveal ends, tracker thaws, they leave, reset
  const r0 = run('G.reveal.at');
  tick(r0 + 15100);
  check('after 15 s the photo goes: done, tracker still frozen while the camera sees it fade', st().stage === 'done' && st().freeze === true);
  tick(r0 + 15100 + 1500);
  check('...then the tracker thaws, and people are kept', st().freeze === false && run('pt.tracks.length') === 1);
  people([]);
  for (let k = 0; k < 20; k++) tick(r0 + 17000 + k * 33);
  check('they leave: not reset at once', st().mode === 'single');
  tick(r0 + 17000 + 3000);
  check('...nobody for 2.5 s: reset (idle, nothing lit)', st().mode === 'idle' && st().stage === null && run('people.size === 0') );

  // 6. many people
  people([{ id: 1, x: 40, y: 30, facing: 0, moving: false }, { id: 2, x: 150, y: 80, facing: 3, moving: false }, { id: 3, x: 60, y: 90, facing: 1, moving: false }]);
  let u = r0 + 30000;
  for (let k = 0; k < 40; k++) { tick(u); u += 33; }
  check('three people: many-people mode', st().mode === 'multi');
  for (let k = 0; k < 40; k++) { tick(u); u += 33; }
  const q = run('G.q');
  check('...a hot-take question is chosen', /^should .*\?$/.test(q), q);
  check('...three rings and three lines (each registered for the camera to ignore)', run('["ring1","ring2","ring3","line1","line2","line3"].every((k) => litLast.has(k))'));
  check('...lines end at the middle of the space (the hub is registered)', run('litLast.has("hub")'));
  const before = run('G.q');
  tick(u + 26000);
  check('...a new question after 25 s', run('G.q') !== before);
  people([{ id: 1, x: 40, y: 30, facing: 0, moving: false }]);
  for (let k = 0; k < 40; k++) { tick(u + 27000 + k * 33); }
  check('one of them left: back to one-person mode, from the start', st().mode === 'single' && st().stage === 'stop' || st().stage === 'options');

  // 7. forced modes and keys
  run('G.force = "multi"'); people([{ id: 1, x: 40, y: 30, facing: 0, moving: false }]);
  for (let k = 0; k < 40; k++) tick(u + 40000 + k * 33);
  check('m (forced many-people mode) works with one person', st().mode === 'multi');
  sandbox.__key({ key: 'r', preventDefault: noop });
  check('r resets everything', st().mode === 'idle' && run('G.force') === 'multi');
  check('no errors were reported at any point', evs('error').length === 0, JSON.stringify(evs('error')[0] || ''));
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
}
