// the whole thing in a simulated room, with the game on: pretend people, real (simulated) people, a pair walking in together.
// node test-flow.js   (about two minutes)
const { createController } = require('./controller.js');
const { createSim, walker } = require('./sim.js');

let failed = 0;
function ok(cond, name, extra) { console.log((cond ? 'ok   ' : 'FAIL ') + name + (extra !== undefined ? '   ' + extra : '')); if (!cond) failed++; }
const pct = (a, p) => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(p * b.length))] : NaN; };

const DT = 1000 / 30;
function room(simOpts, ctrlOpts) {
  const sim = createSim(simOpts), ctrl = createController(ctrlOpts);
  let t = 0, k = 0;
  const run = {
    sim, ctrl, get t() { return t; },
    advance(until, cb) {
      while (t < until) {
        k++; t += DT + Math.sin(k * 1.7) * 3;
        ctrl.floorInfo({ w: 1920, h: 1080 }, t);
        ctrl.onFrame(sim.frame(t), t);
        sim.setScene(ctrl.S.scene, t);
        if (cb) cb(t);
      }
    },
    calibrate() { while (ctrl.S.phase !== 'tracking' && t < 90000) run.advance(t + 500); return ctrl.S.phase === 'tracking'; },
  };
  return run;
}
const kinds = (shapes) => { const k = {}; shapes.forEach((s) => (k[s.k] = (k[s.k] || 0) + 1)); return k; };
const SIM = { angle: Math.PI, CW: 640, CH: 360, scale: 0.55, distort: 0.02, bloom: 2, noise: 3.5 };

// --- 1. pretend people only: the camera must not mistake our arrows, lines, text, frame and circles for people ------------------------------

{
  const r = room(SIM, { game: { rng: () => 0 } });
  if (!r.calibrate()) { ok(false, 'calibrated'); process.exit(1); }
  const S = r.ctrl.S;
  r.advance(r.t + 1500);
  ok(S.scene.shapes.length === 0, 'empty floor: nothing projected');
  r.ctrl.setFakes(1);
  r.advance(r.t + 2500);
  ok(S.scene.shapes.length === 0 && S.gameInfo.state === 'idle', 'one (pretend) person: nothing projected');
  r.ctrl.setFakes(2);
  const t0 = r.t;
  const seen = { gather: null, arrows: null, question: null, done: null };
  let ghosts = 0, ghostBlobs = 0, maxFg = 0, textAlpha = 0, frames = 0, firstArrow = null;
  r.advance(t0 + 30000, (t) => {
    const st = S.gameInfo.state, k = kinds(S.scene.shapes);
    if (st === 'gather' && seen.gather === null) seen.gather = t - t0;
    if (k.arrow && seen.arrows === null) { seen.arrows = t - t0; firstArrow = S.scene.shapes.filter((s) => s.k === 'arrow'); }
    if (st === 'question' && seen.question === null) seen.question = t - t0;
    if (st === 'done' && seen.done === null) seen.done = t - t0;
    frames++;
    if (r.ctrl.tracker.tracks.length) ghosts++;
    if ((S.comps || []).length) ghostBlobs++;
    maxFg = Math.max(maxFg, S.fgFrac);
    const tx = S.scene.shapes.find((s) => s.k === 'text');
    if (tx) textAlpha = Math.max(textAlpha, tx.a);
  });
  ok(seen.gather !== null && seen.gather < 1500, 'two pretend people: the game starts (circles and the frame)', seen.gather + ' ms');
  ok(seen.arrows !== null && firstArrow.length === 2, '   ...they start too close, so both get an arrow', firstArrow && firstArrow.length + ' arrows');
  ok(seen.question !== null && seen.question > seen.arrows && seen.question < 12000, '   ...they walk away along the arrows, then the question appears', Math.round(seen.question) + ' ms');
  ok(textAlpha > 0.99, '   ...it fades in fully');
  ok(seen.done !== null && seen.done - seen.question > 8000 && seen.done - seen.question < 14000, '   ...about 10 s later it is gone, and everything with it', Math.round(seen.done - seen.question) + ' ms');
  ok(ghosts === 0 && ghostBlobs <= 2, '   ...the camera never took our own light (arrows, lines, text, frame, circles) for a person', ghosts + ' frames with a person, ' + ghostBlobs + ' with a blob');
  ok(maxFg < 0.05, '   ...and never thought the floor changed', 'worst ' + (100 * maxFg).toFixed(1) + '%');
  r.advance(r.t + 1500);
  ok(S.scene.shapes.length === 0, '   ...and nothing is shown afterwards, though the pretend people are still there');
}

// --- 2. a real (simulated) person and a pretend one ------------------------------------------------------------------------------------------

{
  const r = room(SIM, { game: { rng: () => 0 } });
  r.calibrate();
  const S = r.ctrl.S, tr = r.ctrl.tracker;
  r.advance(r.t + 1500);
  const t0 = r.t + 300;
  const p = r.sim.addPerson(walker([{ x: -50, y: 90, t: 0 }, { x: 160, y: 90, t: 3 }, { x: 160, y: 90, t: 80 }], t0, { parts: true, scale: 1.4 }));
  r.advance(t0 + 5500);
  const alone = S.scene.shapes.length === 0 && S.gameInfo.state === 'idle';
  ok(alone, 'a person on their own: nothing is projected (and nothing else to track)', 'game ' + S.gameInfo.state);
  r.ctrl.setFakes(1);
  const seen = { gather: null, question: null, done: null };
  let bad = 0, frames = 0, extra = 0, ids = new Set(), err = [], tt0 = r.t;
  r.advance(r.t + 30000, (t) => {
    const st = S.gameInfo.state, conf = tr.tracks.filter((x) => x.confirmed);
    if (st === 'gather' && seen.gather === null) seen.gather = t - tt0;
    if (st === 'question' && seen.question === null) seen.question = t - tt0;
    if (st === 'done' && seen.done === null) seen.done = t - tt0;
    frames++;
    if (conf.length !== 1) bad++;
    conf.forEach((c) => ids.add(c.id));
    if ((S.comps || []).filter((k) => k.area >= 250).length > 1) extra++;   // (a person-sized second blob; an arm tip under a neighbour's circle is not one)
    if (conf[0]) err.push(Math.hypot(conf[0].x - 160, conf[0].y - 90));
  });
  ok(seen.gather !== null && seen.question !== null && seen.done !== null, 'a person and a pretend person: arrows, then the question, then it is gone', JSON.stringify(seen));
  ok(bad <= 3 && ids.size === 1, '   ...the real person is tracked all the way (no blinking, one id)', bad + ' bad frames of ' + frames + ', ' + ids.size + ' id');
  ok(extra <= 3, '   ...while the line, text, arrows and circles are lit right next to them: no ghost blobs', extra + ' frames');
  ok(pct(err, 0.5) < 10 && pct(err, 0.95) < 25, '   ...and they stay where they are in the tracker', 'median ' + pct(err, 0.5).toFixed(1) + ', 95% ' + pct(err, 0.95).toFixed(1) + ' px');
}

// --- 3. a pair walks in together, shoulder to shoulder ----------------------------------------------------------------------------------------

{
  const r = room(SIM, { game: { rng: () => 0 } });
  r.calibrate();
  const S = r.ctrl.S, tr = r.ctrl.tracker;
  r.advance(r.t + 1500);
  // first somebody alone, so that it learns how big one person is
  const a0 = r.t + 300;
  r.sim.addPerson(walker([{ x: -50, y: 90, t: 0 }, { x: 150, y: 90, t: 2.5 }, { x: 150, y: 90, t: 6 }, { x: 400, y: 90, t: 9 }], a0, { parts: true, scale: 1.4 }));
  r.advance(a0 + 13000);
  ok(S.refArea > 500, 'it learns how big one person is from somebody who walked in alone', Math.round(S.refArea) + ' px');
  ok(S.gameInfo.state === 'idle' && tr.tracks.length === 0, '   ...and they left: all is quiet');
  // the pair: arms touching
  const b0 = r.t + 300;
  r.sim.addPerson(walker([{ x: -50, y: 55, t: 0 }, { x: 130, y: 55, t: 2.5 }, { x: 130, y: 55, t: 5 }, { x: 70, y: 40, t: 8 }, { x: 70, y: 40, t: 60 }], b0, { parts: true, scale: 1.4 }));
  r.sim.addPerson(walker([{ x: -50, y: 125, t: 0 }, { x: 130, y: 125, t: 2.5 }, { x: 130, y: 125, t: 5 }, { x: 250, y: 140, t: 8 }, { x: 250, y: 140, t: 60 }], b0, { parts: true, scale: 1.4, color: [90, 50, 50] }));
  let two = null, blobAreas = [], state = {};
  r.advance(b0 + 5200, (t) => {
    const conf = tr.tracks.filter((x) => x.confirmed);
    if (conf.length === 2 && two === null) two = t - b0;
    if (t - b0 > 4000 && S.comps) blobAreas.push(S.comps.length);
    if (S.gameInfo.state !== state.last) { state.last = S.gameInfo.state; state[S.gameInfo.state] = t - b0; }
  });
  const conf = tr.tracks.filter((x) => x.confirmed);
  ok(conf.length === 2, 'two people close together (one blob): told apart', conf.length + ' people found');
  ok(two !== null && two < 4500, '   ...within a moment of both being in view', Math.round(two) + ' ms');
  ok(S.gameInfo.state === 'gather' || S.gameInfo.state === 'question', '   ...so the game starts', S.gameInfo.state);
  // now they walk apart (scripted): the game must carry through to the question
  r.advance(b0 + 22000, (t) => { if (S.gameInfo.state !== state.last) { state.last = S.gameInfo.state; state[S.gameInfo.state] = t - b0; } });
  ok(state.question !== undefined, '   ...they move apart and the question appears', JSON.stringify(state));
  const q = r.ctrl.S.scene.shapes;
  void q;
  const ids = new Set(tr.tracks.filter((x) => x.confirmed).map((x) => x.id));
  ok(ids.size === 2, '   ...with the same two people all along', Array.from(ids).join(','));
}

// --- 4. ghosts: patches of floor that look different after the scan (boards after the camera's exposure drifted, a bag left behind) ----------------

{
  const r = room(SIM, { game: { rng: () => 0 } });
  r.calibrate();
  const S = r.ctrl.S, tr = r.ctrl.tracker;
  r.advance(r.t + 1500);
  const t0 = r.t;
  r.sim.addPatch({ x0: 200, y0: 100, x1: 262, y1: 142, delta: [-18, -14, -10], from: t0 });    // faint, like boards: 42 levels
  r.sim.addPatch({ x0: 50, y0: 35, x1: 92, y1: 78, delta: [-90, -85, -70], from: t0 });       // strong, like a bag: 245 levels
  let faintTracked = 0, strongTracked = 0, shown = 0;
  r.advance(t0 + 12000, () => {
    for (const x of tr.tracks.filter((q) => q.confirmed)) { if (x.x > 190) faintTracked++; if (x.x < 100) strongTracked++; }
    if (S.scene.shapes.length) shown++;
  });
  ok(faintTracked === 0, 'ghosts: a faint patch of floor (like boards after an exposure change) is never taken for a person', faintTracked + ' frames');
  ok(strongTracked > 0, '   ...a strong one (a bag) is, at first: it looks like a person', strongTracked + ' frames');
  r.advance(t0 + 30000);
  ok(tr.tracks.length === 0, '   ...but it never moves at all, so after "still seconds" it is forgotten', tr.tracks.length + ' tracks left');
  ok(S.gameInfo.state === 'idle' && S.scene.shapes.length === 0 && shown === 0, '   ...and nothing was ever projected for it', 'game ' + S.gameInfo.state + ', ' + shown + ' frames with shapes');
  // and a real person walking in afterwards is still found, even across the places that were forgotten
  const p = r.sim.addPerson(walker([{ x: -40, y: 60, t: 0 }, { x: 160, y: 60, t: 3 }, { x: 160, y: 60, t: 8 }], r.t + 300, { parts: true, scale: 1.4 }));
  let first = null;
  const tt = r.t + 300;
  r.advance(tt + 6000, (t) => { if (first === null && tr.tracks.some((q) => q.confirmed)) first = t - tt; });
  void p;
  ok(first !== null && first < 3000, '   ...and a real person walking in afterwards is found as before', first === null ? 'never' : Math.round(first) + ' ms');
}

// --- 5. the game never stays blank because of a ghost ----------------------------------------------------------------------------------------

{
  const r = room(SIM, { game: { rng: () => 0 } });
  r.calibrate();
  const S = r.ctrl.S, tr = r.ctrl.tracker;
  r.advance(r.t + 1500);
  r.sim.addPatch({ x0: 230, y0: 90, x1: 280, y1: 140, delta: [-95, -90, -80], from: r.t });   // a "person" that never leaves
  r.advance(r.t + 4000);
  r.ctrl.setFakes(1);   // one pretend person + the ghost = two "people": a round starts
  let sawQuestion = false, sawDone = false, sawIdleAgain = false;
  r.advance(r.t + 70000, () => {
    const st = S.gameInfo.state;
    if (st === 'question') sawQuestion = true;
    if (st === 'done' && sawQuestion) sawDone = true;
    if (st === 'idle' && sawDone) sawIdleAgain = true;
    if (sawDone && !S.fakes.length === false && st === 'done') r.ctrl.setFakes(0);   // the pretend person leaves after the question
  });
  ok(sawQuestion && sawDone, 'a ghost counted as a second person: the round still runs and ends', 'question ' + sawQuestion + ', done ' + sawDone);
  ok(sawIdleAgain, '   ...and the game is ready for the next round: it does not stay blank because of the ghost', S.gameInfo.state + ', tracks ' + tr.tracks.length);
}

console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
process.exit(failed ? 1 : 0);
