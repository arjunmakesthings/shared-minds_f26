// tests for the whole thing, against a simulated room (sim.js): node test.js   (takes about a minute)
const G = require('./geom.js');
const V = require('./vision.js');
const { createController } = require('./controller.js');
const { createSim, walker } = require('./sim.js');

let failed = 0;
function ok(cond, name, extra) {
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (extra !== undefined ? '   ' + extra : ''));
  if (!cond) failed++;
}
const pct = (a, p) => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(p * b.length))] : NaN; };
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return Math.abs(d); };

// --- maths -------------------------------------------------------------------------------------------------

{
  const H0 = [0.9, 0.2, 14, -0.3, 1.1, -7, 1e-4, -2e-4, 1];
  const src = [], dst = [];
  for (let i = 0; i < 24; i++) { const p = [30 + (i % 6) * 50, 20 + Math.floor(i / 6) * 40]; src.push(p); dst.push(G.apply(H0, p[0], p[1])); }
  const H = G.fitHomography(src, dst);
  let worst = 0;
  for (let i = 0; i < 24; i++) { const p = G.apply(H, src[i][0], src[i][1]); worst = Math.max(worst, Math.hypot(p[0] - dst[i][0], p[1] - dst[i][1])); }
  ok(H && worst < 1e-6, 'homography: exact data is recovered', worst.toExponential(1));

  const noisy = dst.map((p, i) => (i % 5 === 2 ? [p[0] + 60, p[1] - 45] : [p[0] + Math.sin(i) * 0.3, p[1] + Math.cos(i) * 0.3]));   // 5 wrong, the rest a little noisy
  const R = G.fitHomographyRobust(src, noisy, { thresh: 3 });
  let w2 = 0;
  for (const [x, y] of [[40, 30], [250, 30], [40, 140], [250, 140]]) { const a = G.apply(R.H, x, y), b = G.apply(H0, x, y); w2 = Math.max(w2, Math.hypot(a[0] - b[0], a[1] - b[1])); }
  ok(R && R.inliers.length === 19 && w2 < 1, 'homography: wrong dots are thrown out', R && R.inliers.length + ' agree, worst ' + w2.toFixed(2) + ' px');
  ok(G.fitHomographyRobust(src.slice(0, 5), dst.slice(0, 5), {}) === null, 'homography: too few dots = no answer');
}

{
  const W = 60, H = 40, m = new Uint8Array(W * H), st = new Uint8Array(W * H), labels = new Int32Array(W * H);
  for (let y = 10; y < 25; y++) for (let x = 10; x < 30; x++) { m[y * W + x] = 1; st[y * W + x] = 1; }
  m[5 * W + 50] = 1; m[30 * W + 5] = m[30 * W + 6] = 1;   // specks
  const opened = V.open(m, W, H, 1);
  ok(opened[5 * W + 50] === 0 && opened[30 * W + 5] === 0 && opened[15 * W + 20] === 1, 'morphology: opening removes specks, keeps bodies');
  const split = new Uint8Array(W * H);
  for (let y = 10; y < 25; y++) for (let x = 10; x < 40; x++) if (x < 22 || x > 25) split[y * W + x] = 1;   // a body with a 4 px gap
  const closed = V.close(split, W, H, 2);
  ok(V.components(split, split, W, H, 20, 1, labels).length === 2 && V.components(closed, split, W, H, 20, 1, labels).length === 1, 'morphology: closing joins the two halves of one body');
  ok(V.components(m, st, W, H, 20, 1, labels).length === 1, 'blobs: small ones are ignored');
}

// --- the simulated room ---------------------------------------------------------------------------------------

const DT = 1000 / 30;
function room(simOpts, ctrlOpts) {
  // (tests only: a circle round a single person too, which is how the tracking and the feedback are checked)
  const sim = createSim(simOpts), ctrl = createController(Object.assign({ game: { alwaysCircle: true, rng: () => 0 } }, ctrlOpts));
  let t = 0, k = 0;
  const run = {
    sim, ctrl, get t() { return t; },
    advance(until, cb) {
      while (t < until) {
        k++;
        t += DT + Math.sin(k * 1.7) * 3;   // camera frames are never exactly on time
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

const R_TRUE = Math.sqrt(16 * 10);   // body radius of the simulated person

// --- 1. calibration, whatever way the camera is turned ----------------------------------------------------------------------

for (const [name, opts, minCover] of [
  ['camera upside down', { angle: Math.PI }, 0.95],
  ['camera turned 90 degrees and mirrored, seeing only part of the floor', { angle: Math.PI / 2, flip: true }, 0.45],
  ['camera turned 30 degrees, other delay', { angle: 0.5, latencyMs: 280 }, 0.6],
]) {
  const r = room(opts);
  const done = r.calibrate();
  const S = r.ctrl.S;
  ok(done, name + ': calibrates by itself', S.phase + ' ' + S.msg);
  if (!done) continue;
  let worst = 0;
  for (const [x, y] of [[40, 30], [280, 30], [40, 150], [280, 150], [160, 90]]) {
    const a = G.apply(r.sim.Hfc, x, y), b = G.apply(S.hfc, x, y);
    if (a[0] > 0 && a[0] < 480 && a[1] > 0 && a[1] < 270) worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1]));
  }
  ok(worst < 1.5, '   ...the projector is located within 1.5 camera pixels', worst.toFixed(2) + ' px');
  ok(Math.abs(S.lag - (opts.latencyMs || 150)) < 70, '   ...the projector-to-camera delay is measured', Math.round(S.lag) + ' ms (true ' + (opts.latencyMs || 150) + ')');
  ok(S.coverage >= minCover, '   ...it knows how much of the floor the camera sees', Math.round(100 * S.coverage) + '%');
}

// --- 2. one person walks in, stands, turns, leaves ------------------------------------------------------------------------------

function singleWalker(simOpts, ctrlOpts, path, inView, label) {
  const r = room(simOpts, ctrlOpts);
  if (!r.calibrate()) { ok(false, label + ': calibrated'); return null; }
  const S = r.ctrl.S, tr = r.ctrl.tracker;
  r.advance(r.t + 3000);
  const calm = tr.tracks.length === 0 && S.scene.shapes.length === 0;
  const t0 = r.t + 500, p = r.sim.addPerson(walker(path, t0));
  const end = t0 + path[path.length - 1].t * 1000 + 4000;
  const M = { firstConfirm: null, enter: null, inViewFrames: 0, flicker: 0, ids: new Set(), err: [], r0: [], ring: [], ringErr: [], headErr: [], headN: 0, stillOk: 0, stillN: 0, maxFg: 0, extra: 0, gone: null, ringsAfterLeave: 0, maxTracks: 0, maxRing: 0 };
  let leftAt = null;
  r.advance(end, (t) => {
    const tru = p.at(t), conf = tr.tracks.filter((x) => x.confirmed);
    M.maxFg = Math.max(M.maxFg, S.fgFrac);
    M.maxTracks = Math.max(M.maxTracks, conf.length);
    if (tru && M.enter === null && tru.x >= 10) M.enter = t;
    if (conf.length && M.firstConfirm === null) M.firstConfirm = t;
    for (const sh of S.scene.shapes) if (sh.k === 'ring') M.maxRing = Math.max(M.maxRing, sh.r / R_TRUE);
    if (tru && inView(tru) && M.firstConfirm !== null) {
      M.inViewFrames++;
      if (conf.length !== 1) M.flicker++;
     // (the ring is drawn from the next frame on)
      conf.forEach((c) => M.ids.add(c.id));
      if ((S.comps || []).length > 1) M.extra++;   // a second blob = something that is not the person (our own light?)
      const c = conf[0];
      if (c) {
        M.err.push(Math.hypot(c.x - tru.x, c.y - tru.y));
        M.r0.push(c.r0 / R_TRUE);
        const sh = S.scene.shapes[0], ahead = p.at(t + S.lag);
        if (sh && t - M.firstConfirm > 1000) {
          M.ring.push(sh.r / R_TRUE);
          if (ahead) M.ringErr.push(Math.hypot(sh.x - ahead.x, sh.y - ahead.y));
        }
        if (tru.moving && t - t0 > 0 && t / 1000 - t0 / 1000 - tru.segStart > 0.9) {
          M.headN++;
          if (c.heading !== null && c.moving && angDiff(c.heading, Math.atan2(tru.vy, tru.vx)) < (30 * Math.PI) / 180) M.headErr.push(1);
        }
        if (!tru.moving && t / 1000 - t0 / 1000 - tru.segStart > 1.6) {
          M.stillN++;
          if (!c.moving && c.heading !== null) M.stillOk++;
        }
      }
    }
    if (!tru && M.enter !== null && leftAt === null && t > t0 + 1000) leftAt = t;
    if (leftAt !== null) {
      if (M.gone === null && tr.tracks.length === 0 && S.scene.shapes.length === 0) M.gone = t - leftAt;
    }
  });
  const detect = M.firstConfirm - M.enter;
  ok(calm, label + ': empty room: nobody tracked, nothing drawn');
  ok(detect < 1300, '   ...a person walking in is found quickly', Math.round(detect) + ' ms after entering');
  ok(M.inViewFrames > 100 && M.flicker <= 1, '   ...exactly one person, every frame (no blinking)', M.flicker + ' bad frames of ' + M.inViewFrames);
  ok(M.ids.size === 1, '   ...the same id all the way', M.ids.size + ' id(s)');
  ok(M.extra <= 4, '   ...our own circle is never mistaken for a second person', M.extra + ' frames with a second blob');
  ok(pct(M.err, 0.5) < 3 && pct(M.err, 0.95) < 7, '   ...position error small', 'median ' + pct(M.err, 0.5).toFixed(1) + ' px, 95% ' + pct(M.err, 0.95).toFixed(1) + ' px');
  ok(pct(M.r0, 0.5) > 0.75 && pct(M.r0, 0.5) < 1.3, '   ...body size estimated', 'x' + pct(M.r0, 0.5).toFixed(2) + ' of true');
  ok(pct(M.ring, 0.02) > 0.95 && pct(M.ring, 0.98) < 2.4 && M.maxRing < 3, '   ...circle size steady (no feedback runaway)', 'x' + pct(M.ring, 0.02).toFixed(2) + ' .. x' + pct(M.ring, 0.98).toFixed(2) + ' body radius');
  ok(pct(M.ringErr, 0.9) < 14, '   ...circle is centred on the person when it appears on the floor', '90% within ' + pct(M.ringErr, 0.9).toFixed(1) + ' px');
  ok(M.headN > 40 && M.headErr.length / M.headN > 0.9, '   ...direction right while walking (within 30 degrees)', Math.round(100 * M.headErr.length / M.headN) + '% of ' + M.headN + ' frames');
  ok(M.stillN > 20 && M.stillOk / M.stillN > 0.95, '   ...standing still: not moving, direction kept', Math.round(100 * M.stillOk / M.stillN) + '% of ' + M.stillN + ' frames');
  ok(M.maxFg < 0.2, '   ...no false "everything changed"', 'worst ' + (100 * M.maxFg).toFixed(1) + '%');
  ok(M.gone !== null && M.gone < 2600, '   ...person leaves: circle removed', M.gone === null ? 'never' : Math.round(M.gone) + ' ms after');
  return { r, M };
}

const PATH = [{ x: -30, y: 90, t: 0 }, { x: 150, y: 90, t: 2.8 }, { x: 150, y: 90, t: 9 }, { x: 245, y: 45, t: 10.8 }, { x: 245, y: 140, t: 12.5 }, { x: 360, y: 140, t: 14.5 }];
const inFloor = (q) => q.x > 25 && q.x < 295 && q.y > 25 && q.y < 155;
singleWalker({ angle: Math.PI }, {}, PATH, inFloor, 'camera upside down');
singleWalker({ angle: Math.PI / 2, flip: true }, {}, [{ x: 160, y: -30, t: 0 }, { x: 160, y: 80, t: 2 }, { x: 160, y: 80, t: 8 }, { x: 215, y: 150, t: 9.6 }, { x: 215, y: 260, t: 11.6 }], (q) => q.x > 100 && q.x < 220 && q.y > 25 && q.y < 155, 'camera turned 90 degrees, seeing part of the floor');

// --- 2b. a realistic person (head, shoulders, two arms with gaps, shadow), wide lens, glowing light, noisy camera -----------------------------
// (an early version took each arm for a separate person, gave each its own circle, and the circles fed back: "multiple people, goes crazy")

for (const [name, simOpts] of [
  ['realistic person, 2.4x bigger', { angle: Math.PI, CW: 640, CH: 360, scale: 0.55 }],
  ['...with lens distortion, glowing light, noisy camera', { angle: Math.PI, CW: 640, CH: 360, scale: 0.55, distort: 0.03, bloom: 3, noise: 4 }],
]) {
  const r = room(simOpts);
  if (!r.calibrate()) { ok(false, name + ': calibrated'); continue; }
  const S = r.ctrl.S, tr = r.ctrl.tracker;
  r.advance(r.t + 2000);
  const t0 = r.t + 300;
  const p = r.sim.addPerson(walker([{ x: -50, y: 90, t: 0 }, { x: 150, y: 90, t: 2.5 }, { x: 150, y: 90, t: 7 }, { x: 220, y: 70, t: 8.5 }, { x: 400, y: 70, t: 11 }], t0, { parts: true, scale: 2.4 }));
  let frames = 0, multi = 0, extra = 0, born = new Set(), err = [], rmin = 1e9, rmax = 0, head = [], headN = 0, stand = [];
  r.advance(t0 + 14000, (t) => {
    const tru = p.at(t), conf = tr.tracks.filter((x) => x.confirmed);
    tr.tracks.forEach((x) => born.add(x.id));
    for (const sh of S.scene.shapes) { rmin = Math.min(rmin, sh.r); rmax = Math.max(rmax, sh.r); }
    if (tru && !tru.moving && t - t0 > 4500 && t - t0 < 7000 && S.scene.shapes[0]) stand.push(S.scene.shapes[0].r);   // standing still: arms hang at +-61 px
    if (tru && tru.x > 60 && tru.x < 260) {
      frames++;
      if (conf.length !== 1) multi++;
      if ((S.comps || []).length > 1) extra++;
      if (conf[0]) {
        err.push(Math.hypot(conf[0].x - tru.x, conf[0].y - tru.y));
        if (tru.moving && t / 1000 - t0 / 1000 - tru.segStart > 0.9) { headN++; if (conf[0].moving && angDiff(conf[0].heading, Math.atan2(tru.vy, tru.vx)) < 0.55) head.push(1); }
      }
    }
  });
  ok(frames > 100 && multi <= 2, name + ': one person, not several (arms, head, shadow are not people)', multi + ' bad frames of ' + frames + ', ' + born.size + ' tracks ever created');
  ok(extra <= 3, '   ...no ghost blobs from our own circle', extra + ' frames');
  ok(pct(err, 0.5) < 8 && pct(err, 0.95) < 20, '   ...position', 'median ' + pct(err, 0.5).toFixed(1) + ', 95% ' + pct(err, 0.95).toFixed(1) + ' px');
  ok(rmin > 20 && rmax < 100, '   ...circle clears the body, stays bounded', 'radius ' + rmin.toFixed(0) + ' .. ' + rmax.toFixed(0) + ' px (body radius ~30)');
  ok(stand.length > 30 && pct(stand, 0.02) >= 42 && pct(stand, 0.98) <= 72, '   ...circle sits just round the body (arms reach 61 px; the default circle size is 85% of clear)', 'radius ' + pct(stand, 0.02).toFixed(0) + ' .. ' + pct(stand, 0.98).toFixed(0) + ' px');
  ok(headN > 20 && head.length / headN > 0.85, '   ...direction right', Math.round(100 * head.length / headN) + '% of ' + headN);
}

// --- 3. the feedback: without ignoring our own light it goes wrong (so the test above means something) ----------------------------------

{
  const r = room({ angle: Math.PI }, { noIgnore: true });
  r.calibrate();
  const tr = r.ctrl.tracker, p = r.sim.addPerson(walker([{ x: 150, y: 90, t: 0 }, { x: 150, y: 90, t: 8 }], r.t + 500));
  let extra = 0, frames = 0;
  r.advance(r.t + 9000, (t) => {
    if (p.at(t) && tr.tracks.some((x) => x.confirmed)) { frames++; if ((r.ctrl.S.comps || []).length > 1) extra++; }
  });
  ok(extra > 0.3 * frames, 'control: with our own light NOT ignored, the camera mistakes it for a second person', extra + ' of ' + frames + ' frames show a second blob');
}

// --- 4. lighting swings (auto exposure) ----------------------------------------------------------------------------------------------

{
  const r = room({ angle: Math.PI });
  r.calibrate();
  const S = r.ctrl.S, tr = r.ctrl.tracker;
  const tStart = r.t;
  r.sim.setExposure((t) => { const u = (t - tStart) / 1000; return u > 1.5 && u < 4.5 ? 1.3 : u > 12 && u < 15 ? 0.75 : 1; });
  let falseTracks = 0;
  r.advance(tStart + 7000, () => { falseTracks += tr.tracks.filter((x) => x.confirmed).length; });   // empty room, lights swing
  ok(falseTracks === 0, 'lighting: the whole room 30% brighter: nobody appears', falseTracks + ' false frames');
  r.sim.addPerson(walker([{ x: 120, y: 80, t: 0 }, { x: 120, y: 80, t: 20 }], r.t + 500));
  let frames = 0, lost = 0, ids = new Set(), started = null;
  r.advance(r.t + 20500, (t) => {
    const conf = tr.tracks.filter((x) => x.confirmed);
    if (conf.length && started === null) started = t;
    if (started !== null && t > started) { frames++; if (conf.length !== 1) lost++; conf.forEach((c) => ids.add(c.id)); }
  });
  ok(lost <= 1 && ids.size === 1, '   ...a person standing still through a 30% brightening and a 25% darkening is kept', lost + ' bad frames of ' + frames + ', ' + ids.size + ' id');
  ok(S.phase === 'tracking', '   ...and it did not need to rescan', S.phase);
}

// --- 5. two people ------------------------------------------------------------------------------------------------------------------------------------

{
  const r = room({ angle: Math.PI });
  r.calibrate();
  const tr = r.ctrl.tracker, S = r.ctrl.S;
  r.advance(r.t + 1500);
  const t0 = r.t + 300;
  const a = r.sim.addPerson(walker([{ x: -30, y: 45, t: 0 }, { x: 350, y: 45, t: 6 }], t0));
  const b = r.sim.addPerson(walker([{ x: 350, y: 135, t: 0 }, { x: -30, y: 135, t: 6 }], t0, { color: [90, 40, 40] }));
  const idsA = new Set(), idsB = new Set();
  let both = 0, frames = 0, rings2 = 0;
  r.advance(t0 + 8500, (t) => {
    const ta = a.at(t), tb = b.at(t);
    if (!ta || !tb || ta.x < 40 || ta.x > 280 || tb.x < 40 || tb.x > 280) return;
    frames++;
    const conf = tr.tracks.filter((x) => x.confirmed);
    if (conf.length === 2) both++;
    if (S.scene.shapes.filter((s) => s.k === 'ring').length === 2) rings2++;
    for (const c of conf) (Math.hypot(c.x - ta.x, c.y - ta.y) < Math.hypot(c.x - tb.x, c.y - tb.y) ? idsA : idsB).add(c.id);
  });
  ok(frames > 80 && both / frames > 0.95, 'two people: both are tracked', Math.round(100 * both / frames) + '% of ' + frames + ' frames');
  ok(rings2 / frames > 0.95, '   ...each gets a circle', Math.round(100 * rings2 / frames) + '%');
  ok(idsA.size === 1 && idsB.size === 1, '   ...no swapped identities', idsA.size + ' + ' + idsB.size + ' ids');
}

// --- 6. the projector window changes size (fullscreen): it calibrates again by itself ----------------------------------------------------------

{
  const r = room({ angle: Math.PI });
  r.calibrate();
  const S = r.ctrl.S;
  let sawRecal = false;
  const w = { w: 1920, h: 1080 };
  const orig = r.ctrl.floorInfo;
  r.ctrl.floorInfo = (i, t) => orig(Object.assign({}, w), t);
  w.w = 1280; w.h = 800;
  r.advance(r.t + 4000, () => { if (S.phase === 'settling' || S.phase === 'delay' || S.phase === 'locating') sawRecal = true; });
  ok(sawRecal, 'fullscreen: a changed projector window starts a new calibration');
  ok(Math.abs(S.FH / S.FW - 800 / 1280) < 0.01, '   ...with the new aspect ratio', S.FW + 'x' + S.FH);
}

// --- 7. physics: nobody moves faster than a human -----------------------------------------------------------------------------------------------

{
  const TR = require('./tracker.js');
  const tr = TR.createTracker({});
  const blob = (x, y) => ({ id: 1, area: 700, cx: x, cy: y, rp: 20, rmax: 24, x0: x - 15, x1: x + 15, y0: y - 15, y1: y + 15 });   // r0 = 15
  let t = 0;
  for (let i = 0; i < 20; i++, t += 33) tr.update([blob(100 + i * 0.5, 80)], t);   // walking: ~0.5 radii/s
  const id = tr.tracks[0].id;
  ok(tr.tracks.length === 1 && tr.tracks[0].confirmed, 'physics: a person walking is followed');
  tr.update([blob(140, 80)], t); t += 33;    // 30 px in 33 ms = 60 radii/s: not a human
  ok(tr.tracks.some((k) => k.id === id && Math.abs(k.x - 100) < 20), '   ...a blob 60 radii/s away is not the same person (the track does not jump)', tr.tracks.map((k) => k.id + '@' + Math.round(k.x)).join(' '));
  ok(tr.jumps >= 1, '   ...and it is counted as an impossible jump', tr.jumps);
  const tr2 = TR.createTracker({});
  t = 0;
  for (let i = 0; i < 40; i++, t += 33) tr2.update([blob(60 + i * 3, 80)], t);   // 90 px/s = 6 radii/s: a brisk walk
  ok(tr2.tracks.length === 1 && tr2.tracks[0].id === 1, '   ...but a brisk walk (6 radii/s) keeps the same person', tr2.tracks.length + ' tracks');
}

console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
process.exit(failed ? 1 : 0);
