// the browser-side test: node smoke.js
// loads sketch.js in a fake browser (stubbed canvas, camera, storage) and drives the options logic with fake people, and the
// real analyse() with a fake scene. it runs everything the browser runs each frame, including the debug drawing and one whole
// loop step, because a variable shadowed in drawDebug once threw on every frame and silently killed the animation loop.
const vm = require('vm'), fs = require('fs');
const dir = process.argv[2] || __dirname;   // the folder with lib.js and sketch.js
const noop = () => {};
const reports = [];
const ctxStub = new Proxy({}, { get: (t, k) => (k === 'measureText' ? (s) => ({ width: String(s).length * 7 }) : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : k === 'createImageData' ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : noop), set: () => true });
const canvasStub = () => ({ width: 100, height: 100, getContext: () => ctxStub, toDataURL: () => '', toBlob: (cb) => cb({ size: 1 }) });
const sandbox = {
  console, Math, Float32Array, Float64Array, Uint8Array, Uint16Array, Int32Array, Uint8ClampedArray, Array, Object, JSON, Promise, Set, Map, Number, String, parseFloat, performance: { now: () => 0 },
  setTimeout, setInterval: noop, requestAnimationFrame: noop,
  fetch: (u, o) => { if (u === '/log' && o) { try { reports.push(JSON.parse(o.body)); } catch (e) { /* ignore */ } } return Promise.resolve(); },
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  navigator: { mediaDevices: { getUserMedia: () => new Promise(noop), enumerateDevices: () => Promise.resolve([]) } },
  document: { getElementById: canvasStub, createElement: canvasStub, documentElement: {} },
  window: { innerWidth: 1920, innerHeight: 992, addEventListener: noop, open: () => null },
};
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(dir + '/lib.js', 'utf8'), sandbox); sandbox.FP = sandbox.window.FP;
vm.runInContext(fs.readFileSync(dir + '/sketch.js', 'utf8'), sandbox);
const run = (code) => vm.runInContext(code, sandbox);
let failed = 0;
const check = (name, ok, extra = '') => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '   ' + extra : '')); if (!ok) failed++; };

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
const PX = 10, PY = 992 / 108;   // projector px per camera px

// a fake tracked person. x, y in camera px; facing in radians (null = never moved); speed in camera px / s while walking
const person = (x, y, facing, moving = false, speed = 0, id = 1) => run(`
  pt.tracks = [{ id: ${id}, x: ${x}, y: ${y}, vx: ${moving && facing !== null ? Math.cos(facing) * speed : 0}, vy: ${moving && facing !== null ? Math.sin(facing) * speed : 0}, confirmed: true,
    dir: ${facing === null ? 'null' : `{ x: ${Math.cos(facing)}, y: ${Math.sin(facing)} }`}, facing: ${facing === null ? 'null' : facing}, elong: 2, unstable: false, moving: ${moving}, motion: 0, speedBW: 0, netBW: 0, straight: 1, mass: 1000, hits: 9 }];
`);
const S = () => JSON.parse(run('JSON.stringify(people.get(1) ? { state: people.get(1).state, round: people.get(1).round, boxes: people.get(1).boxes.length, prompt: !!people.get(1).prompt, aim: people.get(1).aimIdx } : null)'));
const boxesOf = () => JSON.parse(run('JSON.stringify(people.get(1).boxes.map((b) => ({ name: b.name, text: b.text, x: b.x, y: b.y, w: b.w, h: b.h, ang: b.ang, fs: b.fs, aim: b.aim, progress: b.progress })))'));
const last = (type) => reports.filter((r) => r.type === type).slice(-1)[0];
const tick = (t) => run(`updatePeople(${t})`);

// 1. options only once the person has stopped
person(96, 54, 0, true, 12);
tick(1000);
check('walking: no options', S().state === 'wait' && S().boxes === 0);
person(96, 54, 0, false);
tick(1500);
check('just stopped: not yet', S().boxes === 0);
tick(2300);
let bs = boxesOf();
check('still for 0.7 s: three options appear', S().state === 'boxes' && bs.length === 3, bs.map((b) => b.name).join());
const feet = JSON.parse(run('JSON.stringify(people.get(1).pos)'));
check('...at the compass points: top above, left to the left, right to the right', bs[0].name === 'top' && bs[0].y < feet[1] - 100 && Math.abs(bs[0].x - feet[0]) < 1 && bs[1].name === 'left' && bs[1].x < feet[0] - 200 && Math.abs(bs[1].y - feet[1]) < 1 && bs[2].name === 'right' && bs[2].x > feet[0] + 200, bs.map((b) => b.name + ' (' + Math.round(b.x) + ',' + Math.round(b.y) + ')').join('  '));
check('...plain rectangles, upright', bs.every((b) => b.ang === 0 && b.w > b.h));
check('...all the same size, and the same letter size', bs.every((b) => b.w === bs[0].w && b.h === bs[0].h && b.fs === bs[0].fs), 'letters ' + bs[0].fs.toFixed(1) + ' px');
check('...thin: height well under a body width', bs[0].h < 0.35 * real, (bs[0].h / real).toFixed(2) + ' body widths');
check('...six shapes for the camera to ignore (outline + label each)', run('shapes.length') === 6);
person(96, 54, 0, true, 12);
tick(2600);
check('starting to walk again does not take the options away', S().state === 'boxes' && S().boxes === 3);

// 2. drawing and exclusion
run('draw(2700); buildExclusion(2700); renderAligned()');
const lostOnBox = run(`(() => { let lost = 0; for (let y = 0; y < ah; y++) for (let x = 0; x < AW; x++) if (X[y * AW + x] && Math.hypot(x + 0.5 - ${bs[2].x / PX}, y + 0.5 - ${bs[2].y / PY}) < 28) lost++; return lost; })()`);
check('a person standing on an option loses little of what the camera sees of them', lostOnBox / (Math.PI * 28 * 28) < 0.3, (100 * lostOnBox / (Math.PI * 28 * 28)).toFixed(0) + '% of their footprint ignored');

// 3. the pointer is always there
run('draw(2750); buildExclusion(3000)');
let ptr = JSON.parse(run('JSON.stringify(people.get(1).pointer)'));
check('the pointer is there with the options up, ahead of the feet along the facing (right)', ptr && ptr.dx > 0.99 && ptr.x > feet[0] + 0.3 * real && Math.abs(ptr.y - feet[1]) < 5);
check('...drawn, and the camera ignores the pixels under it', run('arrowHist.length') > 0 && run('excludedPx') > 0);

// 4. turning on the spot: the pointer follows the facing, and the option faced previews
run('people.clear(); shapes = []; arrowHist = []');
person(96, 54, 0, false); tick(5000); tick(5800);
const faceLeft = Math.PI;
person(96, 54, faceLeft, false);
for (let k = 0; k < 14; k++) tick(5900 + k * 33);
bs = boxesOf();
ptr = JSON.parse(run('JSON.stringify(people.get(1).pointer)'));
check('turning to face left: the pointer points left', ptr && ptr.dx < -0.99, 'direction ' + ptr.dx.toFixed(2));
check('...the left option is previewed (outline thickens), the others are not', bs[1].aim > 0.9 && bs[0].aim < 0.05 && bs[2].aim < 0.05 && S().aim === 1, 'aim ' + bs.map((b) => b.aim.toFixed(2)).join(' / '));
person(96, 54, -Math.PI / 2, false);
for (let k = 0; k < 20; k++) tick(6400 + k * 33);
bs = boxesOf();
check('turning to face up: the top option is previewed instead', bs[0].aim > 0.9 && bs[1].aim < 0.1, 'aim ' + bs.map((b) => b.aim.toFixed(2)).join(' / '));
person(96, 54, Math.PI / 2, false);   // facing down: no option there
for (let k = 0; k < 20; k++) tick(7200 + k * 33);
check('facing down (no option there): nothing is previewed', boxesOf().every((b) => b.aim < 0.05) && S().aim === -1);
check('previewing alone chooses nothing', S().state === 'boxes' && boxesOf().every((b) => b.progress === 0));

// 5. walking toward an option chooses it
run('people.clear(); shapes = []; arrowHist = []');
reports.length = 0;
person(96, 54, 0, false); tick(9000); tick(9800);
bs = boxesOf();
const right = bs[2], standX = 960, standY = 496;
const walk = (angle, steps, t0, per = 40) => {   // walks from where they stood at `angle`, `per` projector px per step
  const out = [];
  for (let k = 1; k <= steps; k++) {
    const x = (standX + Math.cos(angle) * per * k) / PX, y = (standY + Math.sin(angle) * per * k) / PY;
    person(x, y, angle, true, 12);
    tick(t0 + k * 100);
    out.push(S().state === 'boxes' ? Math.max(...boxesOf().map((b) => b.progress)) : 1);
  }
  return out;
};
let prog = walk(0.1, 2, 10000);   // 80 px toward the right option, slightly off: not far enough yet
check('walking toward the right option: the bar starts filling', prog[1] > 0.3 && prog[1] < 1 && S().state === 'boxes', prog.map((p) => p.toFixed(2)).join(' '));
const rbar = boxesOf()[2].progress;
check('...on that option only', boxesOf()[0].progress === 0 && boxesOf()[1].progress === 0 && rbar > 0);
prog = walk(0.1, 5, 10000);
check('...about 0.4 body widths on, it is chosen', S().state === 'picked', JSON.stringify(S()));
const sel = last('select');
check('...the log says which, and how', sel && sel.name === 'right' && sel.how === 'walked toward' && sel.offDeg <= 30, JSON.stringify(sel));
check('...only the chosen option is left, to flash', S().boxes === 1 && boxesOf()[0].name === 'right');

// 5b. walking the wrong way, or too crooked, chooses nothing
run('people.clear(); shapes = []; arrowHist = []');
person(96, 54, 0, false); tick(12000); tick(12800);
prog = walk(Math.PI / 2, 8, 13000);   // straight down: no option there
check('walking down (no option that way): nothing happens', S().state === 'boxes' && Math.max(...prog) === 0, prog.join(' '));
run('people.clear(); shapes = []'); person(96, 54, 0, false); tick(15000); tick(15800);
prog = walk(0.7, 8, 16000);   // 40 degrees off the right option, 50 off the bottom... top is at -90: nothing within 30
check('walking 40 degrees off the right option: not close enough to count', S().state === 'boxes' && Math.max(...prog) === 0, prog.join(' '));
run('people.clear(); shapes = []'); person(96, 54, 0, false); tick(18000); tick(18800);
prog = walk(-0.45, 6, 19000);   // 26 degrees up from the right option
check('walking 26 degrees off the right option: still counts', S().state === 'picked' && last('select').name === 'right', JSON.stringify(S()));

// 5c. walking away and back unwinds the bar
run('people.clear(); shapes = []'); person(96, 54, 0, false); tick(22000); tick(22800);
walk(0, 2, 23000);
const mid = boxesOf()[2].progress;
person(96, 54, Math.PI, true, 12); tick(23400); tick(23500); tick(23600);
check('turning round and walking away: the bar unwinds', boxesOf()[2].progress < mid && S().state === 'boxes', mid.toFixed(2) + ' -> ' + boxesOf()[2].progress.toFixed(2));

// 6. standing right on an option also chooses it (nearest within reach)
reports.length = 0; run('people.clear(); shapes = []'); person(96, 54, 0, false); tick(25000); tick(25800);
bs = boxesOf();
const onLeft = [(bs[1].x + 30) / PX, bs[1].y / PY];
person(onLeft[0], onLeft[1], Math.PI, false);
tick(26000); tick(26300);
check('standing on the left option: the bar fills while they stand', Math.abs(boxesOf()[1].progress - 0.43) < 0.1 && S().state === 'boxes', boxesOf()[1].progress.toFixed(2));
tick(26800);
check('...chosen after 0.7 s', S().state === 'picked' && last('select').name === 'left' && last('select').how === 'stood on', JSON.stringify(last('select')));

// 7. the flash, the next round, same letter size
run('draw(27000); buildExclusion(27000)');
const flashPx = run(`(() => { let n = 0; for (let y = 0; y < ah; y++) for (let x = 0; x < AW; x++) if (X[y * AW + x] && Math.hypot(x + 0.5 - ${onLeft[0]}, y + 0.5 - ${onLeft[1]}) < 14) n++; return n; })()`);
check('the camera ignores the whole flash area (box, ripples and caption) while it plays', flashPx > 150, flashPx + ' px');
tick(27500);
check('the flash plays for a moment', S().state === 'picked');
const fs0 = bs[0].fs;
tick(28500);
check('then three new options from where they stand (still), round 1', S().state === 'boxes' && S().round === 1 && S().boxes === 3, JSON.stringify(S()));
check('...with new words, and the same letter size', boxesOf()[0].text !== bs[0].text && boxesOf().every((b) => b.fs === fs0), 'letters ' + boxesOf()[0].fs.toFixed(1) + ' px (was ' + fs0.toFixed(1) + ')');

// 8. edges: an option with no room swaps to the opposite side
run('people.clear(); shapes = []');
person(96, 22, 0, false); tick(30000); tick(30800);   // 200 px from the top of the floor
check('near the top wall: "top" swaps to "bottom"', S().state === 'boxes' && boxesOf().map((b) => b.name).join() === 'bottom,left,right', boxesOf().map((b) => b.name).join());
run('people.clear(); shapes = []');
person(40, 54, 0, false); tick(32000); tick(32800);   // 400 px from the left wall
check('near the left wall: "left" swaps away', S().state === 'boxes' && !boxesOf().map((b) => b.name).includes('left'), boxesOf().map((b) => b.name).join());
run('people.clear(); shapes = []');
person(190, 106, 0, false); tick(34000); tick(34800);
const pr = JSON.parse(run('JSON.stringify(people.get(1).prompt)'));
check('jammed in a corner: no options, an arrow toward the middle (up and left)', S().state === 'turn' && S().boxes === 0 && pr.dx < 0 && pr.dy < 0, 'direction ' + pr.dx.toFixed(2) + ', ' + pr.dy.toFixed(2));
person(120, 80, Math.PI, true, 12); tick(35000);
check('...walking toward the middle keeps the arrow honest', S().state === 'turn');
person(96, 54, Math.PI, false); tick(35100); tick(35900);
check('...and once they stop with room, the options appear', S().state === 'boxes' && S().boxes === 3);

// 9. perspective: the pointer sits ahead of the corrected feet
run('people.clear(); shapes = []; parallax = 0.3');
person(170, 54, 0, false); tick(37000);
const f2 = JSON.parse(run('JSON.stringify(people.get(1).pos)')), raw = JSON.parse(run('JSON.stringify(camToProj(170, 54))'));
ptr = JSON.parse(run('JSON.stringify(people.get(1).pointer)'));
check('perspective: the feet are pulled toward the camera centre', f2[0] < raw[0] - 100, 'camera put them at x=' + Math.round(raw[0]) + ', feet at x=' + Math.round(f2[0]));
check('...and the pointer sits just ahead of the feet', ptr && Math.hypot(ptr.x - f2[0], ptr.y - f2[1]) > 0.4 * real && Math.hypot(ptr.x - f2[0], ptr.y - f2[1]) < 1.0 * real);
run('parallax = 0');
person(180, 54, null, false); tick(37100);
ptr = JSON.parse(run('JSON.stringify(people.get(1).pointer)'));
check('no facing yet: the pointer still shows, toward the middle of the floor', ptr && ptr.dx < -0.9);
run('pt.tracks[0].unstable = true; updatePeople(37200)');
check('a bouncing (unstable) track: no pointer', run('people.get(1).pointer') === null);
run('pt.tracks[0].unstable = false; unhealthy = "too many people"; updatePeople(37300)');
check('tracking in doubt overall: no pointers', run('people.get(1).pointer') === null);
run('unhealthy = ""; people.clear(); shapes = []');

// 10. leaving removes everything; r resets
person(96, 54, 0, false); tick(39000); tick(39800);
run('pt.tracks = []; updatePeople(39900)');
check('person leaves: options removed', run('people.size') === 0 && run('shapes.every((s) => s.t_off !== null)'));
person(96, 54, 0, false); tick(41000); tick(41800);
run('people.get(1).round = 3');
run('resetTest()');
check('r: options, rounds and the tracker are all cleared', run('people.size') === 0 && run('pt.tracks.length') === 0 && run('shapes.every((s) => s.t_off !== null)'));
person(96, 54, 0, false); tick(43000); tick(43800);
check('...a fresh test starts from round 0', S() && S().round === 0 && S().boxes === 3);
run('resetTest()');

// 11. perspective measurement
run('people.clear(); shapes = []; parallax = 0.1');
run('startPerspective()');
const T = JSON.parse(run('JSON.stringify(persp.targets[0])')), nad = JSON.parse(run('JSON.stringify(nadir)')), kTrue = 0.4;
const onCross = (m) => run(`pt.tracks = [{ id: 1, x: ${m[0] / PX}, y: ${m[1] / PY}, vx: 0, vy: 0, confirmed: true, dir: null, facing: null, elong: 1, unstable: false, moving: false, motion: 0, speedBW: 0, netBW: 0, straight: 1, mass: 1000, hits: 9 }]`);
onCross([nad[0] + (T.x - nad[0]) / (1 - kTrue), nad[1] + (T.y - nad[1]) / (1 - kTrue)]);
run('updatePeople(100); updatePerspective(100)'); run('updatePerspective(2200)');
const T2 = JSON.parse(run('JSON.stringify(persp.targets[1])'));
onCross([nad[0] + (T2.x - nad[0]) / (1 - kTrue), nad[1] + (T2.y - nad[1]) / (1 - kTrue)]);
run('updatePerspective(3000)'); run('updatePerspective(5100)');
check('p: two crosses measured, k applied', run('persp') === null && Math.abs(run('parallax') - kTrue) < 0.02, 'k ' + run('parallax').toFixed(3));

// 12. the real analyse() on a fake scene: a gray-shirted person walks beside an attached shadow
run('pt = newTracker(); people.clear(); shapes = []; parallax = 0; grabFrame = function () {}; eHold.fill(0); fhT.fill(-1e9); skip.fill(0); X.fill(0)');
run(`for (let i = 0; i < N; i++) { bgDark[i * 3] = 170; bgDark[i * 3 + 1] = 120; bgDark[i * 3 + 2] = 70; sigma[i] = 3; }`);
const scene = (cxp, withShadow) => run(`(() => {
  for (let i = 0; i < N; i++) { frame[i * 4] = 170; frame[i * 4 + 1] = 120; frame[i * 4 + 2] = 70; frame[i * 4 + 3] = 255; }
  if (${withShadow}) for (let y = 40; y < 72; y++) for (let x = ${cxp} + 14; x < ${cxp} + 40; x++) { const i = y * AW + x; frame[i * 4] = 119; frame[i * 4 + 1] = 84; frame[i * 4 + 2] = 49; }
  for (let y = 0; y < ah; y++) for (let x = 0; x < AW; x++) if (((x + 0.5 - ${cxp}) / 16) ** 2 + ((y + 0.5 - 54) / 22) ** 2 <= 1) { const i = y * AW + x; frame[i * 4] = 128; frame[i * 4 + 1] = 128; frame[i * 4 + 2] = 128; }
})()`);
let now = 50000, cxp = 60;
for (let k = 0; k < 40; k++) { cxp += 1; scene(cxp, true); now += 33; run(`analyse(${now})`); }
const trk = JSON.parse(run('JSON.stringify(pt.tracks.filter((t) => t.confirmed).map((t) => ({ x: t.x, y: t.y })))'));
check('a gray-shirted person walking beside an attached shadow: one person, tracked on them', trk.length === 1 && Math.abs(trk[0].x - cxp) < 4, JSON.stringify(trk.map((t) => [Math.round(t.x), Math.round(t.y)])) + ' person at ' + cxp);
check('...the shadow was thrown out', run('shadowPx') > 500);

// 13. the popup debug window draws, and a whole loop step runs, without error
sandbox.__dbg = { win: { closed: false, innerWidth: 1000, innerHeight: 620, close: noop }, canvas: { width: 1000, height: 620 }, g: ctxStub };
run('dbg = __dbg');
person(96, 54, 0, false); run('people.clear(); shapes = []'); tick(60000); tick(60800);
let threw = null;
try { run('drawDebug()'); } catch (err) { threw = err; }
check('the debug window draws with options up', !threw, threw ? threw.message : '');
threw = null;
try { run('newFrame = false; step(61000); step(61100)'); } catch (err) { threw = err; }
check('a whole loop step (draw, debug, report) runs without error', !threw, threw ? threw.message : '');

console.log(failed ? '\n' + failed + ' failed' : '\nall passed');
process.exit(failed ? 1 : 0);
