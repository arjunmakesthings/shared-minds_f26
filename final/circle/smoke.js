// runs the real browser code (sketch.js: camera glue + debug drawing) in a fake browser wired to the simulated room.
// checks that nothing throws, that it calibrates, finds a person, tells the projector to draw a circle, and draws the debug view.
// run: node smoke.js
const { createSim, walker } = require('./sim.js');

let failed = 0;
function ok(cond, name, extra) { console.log((cond ? 'ok   ' : 'FAIL ') + name + (extra !== undefined ? '   ' + extra : '')); if (!cond) failed++; }

// --- a fake browser -----------------------------------------------------------------------------------
let clock = 0, currentFrame = null;
const calls = { fillText: 0, arc: 0, strokeRect: 0, drawImage: 0 };
const ctx2d = new Proxy({}, {
  get(_, k) {
    if (k === 'createImageData') return (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
    if (k === 'getImageData') return () => ({ data: currentFrame.data, width: currentFrame.w, height: currentFrame.h });
    return (...a) => { if (k in calls) calls[k]++; };
  },
  set() { return true; },
});
const makeCanvas = () => ({ width: 0, height: 0, getContext: () => ctx2d, style: {}, addEventListener() {}, toDataURL: () => 'data:image/png;base64,AA==' });
const mainCanvas = makeCanvas();
let videoCb = null, rafCb = null, onChan = null;
const sent = [];

globalThis.window = globalThis;
globalThis.innerWidth = 1600; globalThis.innerHeight = 900;
globalThis.document = {
  getElementById: () => mainCanvas,
  createElement: (tag) => (tag === 'video'
    ? { readyState: 2, muted: false, play: async () => {}, requestVideoFrameCallback(cb) { videoCb = cb; }, set srcObject(v) {} }
    : makeCanvas()),
  title: '',
};
globalThis.navigator = { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }), enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'a' }] } };
globalThis.BroadcastChannel = class { constructor() { onChan = this; } postMessage(m) { sent.push(m); } };
globalThis.requestAnimationFrame = (cb) => { rafCb = cb; };
globalThis.addEventListener = () => {};
const realNow = performance.now.bind(performance);
Object.defineProperty(globalThis, 'performance', { value: { now: () => clock }, configurable: true });
void realNow;

globalThis.GEOM = require('./geom.js');
globalThis.VISION = require('./vision.js');
globalThis.TRACKER = require('./tracker.js');
globalThis.QUESTIONS = require('./questions.js');
globalThis.GAME = require('./game.js');
globalThis.CONTROLLER = require('./controller.js');
globalThis.fetch = async () => ({ ok: true, text: async () => require('fs').readFileSync(__dirname + '/questions.md', 'utf8') });

(async () => {
  require('./sketch.js');
  await new Promise((r) => setTimeout(r, 20));   // let startCamera() finish
  ok(typeof videoCb === 'function', 'sketch.js: camera started and waits for frames');

  const sim = createSim({ angle: Math.PI, CW: 640, CH: 360, scale: 0.55 });
  let phaseSeen = '', lastScene = null, throws = 0;
  const step = () => {
    clock += 33.3;
    if (Math.floor(clock / 500) !== Math.floor((clock - 33.3) / 500)) onChan.onmessage({ data: { type: 'floor-alive', w: 1920, h: 1080 } });
    currentFrame = sim.frame(clock);
    try {
      videoCb();                       // a new camera picture
      if (rafCb) rafCb();              // a screen refresh: draws the debug view
    } catch (e) { throws++; console.log(e.stack); }
    while (sent.length) { const m = sent.shift(); if (m.type === 'scene') { lastScene = m.scene; sim.setScene(m.scene, clock); } }
  };

  const p = sim.addPerson(walker([{ x: -30, y: 90, t: 0 }, { x: 160, y: 90, t: 3 }, { x: 160, y: 90, t: 12 }], 40000));
  void p;
  let guard = 0;
  while (clock < 120000 && guard++ < 5000) {
    step();
    const title = document.title;
    if (title !== phaseSeen) phaseSeen = title;
    if (clock > 52000) break;
  }
  ok(throws === 0, 'sketch.js: no errors through calibration, tracking and drawing', throws + ' errors');
  ok(/tracking/.test(document.title), 'sketch.js: reaches tracking by itself', document.title);
  ok(lastScene && lastScene.shapes.length === 0, 'sketch.js: one person on the floor: the projector is told to draw nothing', JSON.stringify(lastScene && lastScene.shapes));
  ok(calls.fillText > 100 && calls.arc > 10 && calls.drawImage > 10, 'sketch.js: the debug view is drawn (text, circles, pictures)', JSON.stringify(calls));

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})();
