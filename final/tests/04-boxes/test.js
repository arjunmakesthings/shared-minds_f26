// checks lib.js without a camera or a browser: node test.js
// people are simulated the way they look to the camera: a body-sized ellipse where only ~55% of the pixels
// show evidence at all (a gray shirt is nearly the floor's colour), different pixels every frame.

const FP = require('./lib.js');
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '   ' + extra : ''));
  if (!ok) failed++;
};
let seed = 11;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const W = 192, H = 108;

class Sim {
  constructor(cfg) { this.tr = new FP.PeopleTracker(W, H, cfg); this.e = new Float32Array(W * H); this.mv = new Uint8Array(W * H); this.now = 0; }
  // people: [{x, y, moving}], extra: function(e, mv) for anything else in the picture
  frame(people, extra) {
    const { e, mv } = this;
    e.fill(0); mv.fill(0);
    for (const p of people) {
      const rx = 16, ry = 22;
      for (let y = Math.max(0, Math.floor(p.y - ry)); y < Math.min(H, Math.ceil(p.y + ry)); y++) {
        for (let x = Math.max(0, Math.floor(p.x - rx)); x < Math.min(W, Math.ceil(p.x + rx)); x++) {
          const dx = (x + 0.5 - p.x) / rx, dy = (y + 0.5 - p.y) / ry, q = dx * dx + dy * dy;
          if (q > 1) continue;
          if (rnd() < 0.55) e[y * W + x] = 0.5 + 0.5 * rnd();
          if (p.moving && q > 0.5 && rnd() < 0.7) mv[y * W + x] = 1;
        }
      }
    }
    if (extra) extra(e, mv);
    this.now += 1000 / 30;
    this.tr.update(e, mv, this.now);
  }
  get confirmed() { return this.tr.tracks.filter((t) => t.confirmed); }
}
const deg = (d) => (d ? Math.atan2(d.y, d.x) * 180 / Math.PI : null);

// a slow walker (0.5 body widths / s): right, then standing, then up
{
  const s = new Sim();
  let x = 40, y = 60, afterRight, still = [], afterUp, maxTracks = 0;
  const step = (vx, vy, moving) => { x += vx / 30; y += vy / 30; s.frame([{ x, y, moving }]); maxTracks = Math.max(maxTracks, s.tr.tracks.length); };
  for (let k = 0; k < 150; k++) step(15, 0, true);
  afterRight = deg(s.confirmed[0] && s.confirmed[0].dir);
  for (let k = 0; k < 90; k++) { step(0, 0, false); still.push(deg(s.confirmed[0] && s.confirmed[0].dir)); }
  for (let k = 0; k < 120; k++) step(0, -15, true);
  afterUp = deg(s.confirmed[0] && s.confirmed[0].dir);
  check('a fragmented slow walker is exactly one person, always', maxTracks === 1 && s.confirmed.length === 1, 'max ' + maxTracks + ' tracks');
  check('heading follows a slow walk to the right', afterRight !== null && Math.abs(afterRight) < 15, 'heading ' + afterRight);
  check('heading holds while standing still', still.every((d) => d !== null && Math.abs(d) < 20), 'range ' + Math.min(...still).toFixed(0) + '..' + Math.max(...still).toFixed(0));
  check('heading follows a slow walk up', afterUp !== null && Math.abs(afterUp + 90) < 20, 'heading ' + (afterUp && afterUp.toFixed(0)));
  check('one enter, no leave', s.tr.events.filter((e) => e.type === 'enter').length === 1 && !s.tr.events.some((e) => e.type === 'leave'));
}

// the person is a window on the centre of mass: the position does not wobble with which pixels showed up
{
  const s = new Sim();
  const xs = [];
  for (let k = 0; k < 120; k++) { s.frame([{ x: 90, y: 50, moving: k < 40 }]); if (k > 60) xs.push(s.tr.tracks[0].x); }
  const sd = Math.sqrt(xs.reduce((a, v) => a + (v - xs.reduce((p, q) => p + q, 0) / xs.length) ** 2, 0) / xs.length);
  check('a standing person\'s position is steady (px std)', s.tr.tracks.length === 1 && sd < 0.8, 'std ' + sd.toFixed(2) + ' px');
}

// leftovers and noise never start a person
{
  const s = new Sim();
  for (let k = 0; k < 120; k++) s.frame([], (e) => {
    for (let i = 0; i < 12; i++) e[Math.floor(rnd() * W * H)] = 0.7;
  });
  check('noise specks start nobody', s.tr.tracks.length === 0);
  const s2 = new Sim();
  for (let k = 0; k < 120; k++) s2.frame([{ x: 100, y: 50, moving: false }]);   // body-sized evidence, but nothing moves
  check('something big that never moves starts nobody', s2.tr.tracks.length === 0);
  const s3 = new Sim();
  for (let k = 0; k < 120; k++) s3.frame([], (e, mv) => { for (let i = 0; i < 20; i++) mv[Math.floor(rnd() * W * H)] = 1; });
  check('motion noise alone starts nobody', s3.tr.tracks.length === 0);
}

// someone who was moving, then stops, is kept (evidence stays), and a leftover next to them is not a new person
{
  const s = new Sim();
  for (let k = 0; k < 40; k++) s.frame([{ x: 60 + k * 0.5, y: 50, moving: true }]);
  for (let k = 0; k < 120; k++) s.frame([{ x: 80, y: 50, moving: false }], (e) => { for (let y = 40; y < 50; y++) for (let x = 112; x < 122; x++) e[y * W + x] = 0.8; });   // a bag 30 px away
  check('a bag beside a standing person is not a second person', s.confirmed.length === 1, s.tr.tracks.length + ' tracks');
}

// two people
{
  const s = new Sim();
  for (let k = 0; k < 90; k++) s.frame([{ x: 40 + k * 0.5, y: 40, moving: true }, { x: 150 - k * 0.5, y: 70, moving: true }]);
  check('two people far apart are two', s.confirmed.length === 2, s.confirmed.length + ' people');
  const ids = s.confirmed.map((t) => t.id).sort();
  for (let k = 0; k < 60; k++) s.frame([{ x: 85 + k * 0.5, y: 40, moving: true }, { x: 105 - k * 0.5, y: 70, moving: true }]);   // they pass at 30 px
  check('...and keep their ids when they pass', s.confirmed.length === 2 && s.confirmed.map((t) => t.id).sort().join() === ids.join());
}

// losing the person for a moment is fine, for a long time is leaving
{
  const s = new Sim();
  for (let k = 0; k < 60; k++) s.frame([{ x: 90, y: 50, moving: k < 30 }]);
  for (let k = 0; k < 15; k++) s.frame([]);   // 0.5 s of nothing (e.g. they are hard to see)
  check('a half second without evidence is survived', s.confirmed.length === 1);
  for (let k = 0; k < 60; k++) s.frame([]);
  check('...two seconds is leaving', s.tr.tracks.length === 0 && s.tr.events.some((e) => e.type === 'leave'));
}

// bouncing: the evidence jumps around by ~12 px every frame. that must be flagged, and must not produce a heading
{
  const s = new Sim();
  for (let k = 0; k < 150; k++) s.frame([{ x: 90 + (rnd() - 0.5) * 30, y: 50 + (rnd() - 0.5) * 30, moving: true }]);
  const flagged = s.tr.tracks.some((t) => t.unstable) || s.tr.tracks.length === 0;
  const headed = s.tr.tracks.some((t) => t.dir);
  check('a bouncing track is flagged unstable (or never confirmed)', flagged, s.tr.tracks.map((t) => 'bounce ' + t.bounceMs.toFixed(0) + 'ms straight ' + t.straight.toFixed(2)).join('; '));
  check('...and gets no heading', !headed);
}

// slow walking must NOT be mistaken for bouncing, even slower than 0.3 body widths / s
{
  const s = new Sim();
  let x = 50;
  for (let k = 0; k < 240; k++) { x += 8 / 30; s.frame([{ x, y: 50, moving: true }]); }   // 8 px/s = 0.27 bw/s
  const t = s.confirmed[0];
  check('very slow walking (0.27 body widths / s) is not flagged as bouncing', t && !t.unstable, t ? 'straight ' + t.straight.toFixed(2) + ' net ' + t.netBW.toFixed(2) + ' bw' : 'no track');
  check('...and gets the right heading', t && t.dir && Math.abs(deg(t.dir)) < 20, t && t.dir ? 'heading ' + deg(t.dir).toFixed(0) : 'no heading');
}

// the feedback loop seen in the real log: a standing person whose centre of mass swings 8 px back and forth
// every second (because pixels under our own arrow come and go). nothing moves in the picture. must not get
// a heading, must not be "moving", and a heading they already had must not flip
{
  const s = new Sim();
  for (let k = 0; k < 90; k++) s.frame([{ x: 50 + k * 0.5, y: 50, moving: true }]);   // walks right first
  const before = deg(s.confirmed[0].dir);
  let flips = 0, last = before;
  for (let k = 0; k < 240; k++) {
    const swing = 8 * Math.sign(Math.sin(k / 30 * Math.PI));   // +-8 px, a new side every second
    s.frame([{ x: 95 + swing, y: 50, moving: false }]);
    const d = s.confirmed[0] && deg(s.confirmed[0].dir);
    if (d !== null && Math.abs(((d - last + 540) % 360) - 180) > 90) flips++;
    if (d !== null) last = d;
  }
  const t = s.confirmed[0];
  check('a standing person whose centre of mass swings does not change heading', t && Math.abs(deg(t.dir) - before) < 15 && flips === 0, 'before ' + before.toFixed(0) + ', after ' + (t && deg(t.dir).toFixed(0)) + ', flips ' + flips);
  check('...and is not "moving"', t && !t.moving);
}
{
  const s = new Sim();
  for (let k = 0; k < 240; k++) s.frame([{ x: 95 + 8 * Math.sign(Math.sin(k / 30 * Math.PI)), y: 50, moving: false }]);
  check('a swinging evidence blob with no movement in the picture starts nobody', s.tr.tracks.length === 0);
}

// facing while standing still: a body turning on the spot, seen from above. the shoulders are the long axis of its shape.
// a walker's facing is their walk; then they stop and turn, and the estimate has to follow without ever flipping 180 degrees.
{
  const ell = (e, mv, x, y, facing, turning) => {   // shoulders 17 px each side, chest depth 10 px, 45% of pixels missing, different ones each frame
    const ca = Math.cos(facing + Math.PI / 2), sa = Math.sin(facing + Math.PI / 2);
    for (let yy = Math.floor(y - 20); yy < y + 20; yy++) {
      for (let xx = Math.floor(x - 20); xx < x + 20; xx++) {
        const dx = xx + 0.5 - x, dy = yy + 0.5 - y, u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
        if ((u / 17) ** 2 + (v / 10) ** 2 > 1) continue;
        if (rnd() < 0.55) e[yy * W + xx] = 0.5 + 0.5 * rnd();
        if (turning && rnd() < 0.25) mv[yy * W + xx] = 1;
      }
    }
  };
  const run = (turnTo, frames) => {
    const tr = new FP.PeopleTracker(W, H, {}), e = new Float32Array(W * H), mv = new Uint8Array(W * H);
    let now = 0, facing = 0, worstJump = 0, last = null;
    const step = (x, f, moving, turning) => { e.fill(0); mv.fill(0); ell(e, mv, x, 60, f, turning || moving); if (moving) for (let i = 0; i < 80; i++) mv[Math.floor(rnd() * W * H)] = 1; now += 1000 / 30; tr.update(e, mv, now); };
    for (let k = 0; k < 120; k++) step(40 + k * 0.6, 0, true, false);    // walks right: facing 0
    for (let k = 0; k < 40; k++) step(112, 0, false, false);             // stops
    const start = tr.tracks[0].facing;
    for (let k = 0; k < frames; k++) {                                      // turns on the spot
      facing = turnTo * (k + 1) / frames;
      step(112, facing, false, true);
      const f = tr.tracks[0].facing;
      if (last !== null) worstJump = Math.max(worstJump, Math.abs(Math.atan2(Math.sin(f - last), Math.cos(f - last))));
      last = f;
    }
    for (let k = 0; k < 25; k++) step(112, facing, false, false);
    return { tr, start, end: tr.tracks[0].facing, worstJump, still: !tr.tracks[0].moving };
  };
  const wrapD = (a) => Math.atan2(Math.sin(a), Math.cos(a)) * 180 / Math.PI;
  const r90 = run(Math.PI / 2, 60);
  check('walking right then stopping: facing is the walk (0 degrees)', Math.abs(wrapD(r90.start)) < 12, wrapD(r90.start).toFixed(0) + ' degrees');
  check('turning 90 degrees on the spot: the estimate follows', Math.abs(wrapD(r90.end - Math.PI / 2)) < 25 && r90.still, 'ended ' + wrapD(r90.end).toFixed(0) + ' (true 90)');
  check('...smoothly, never a jump', r90.worstJump < 0.5, 'biggest step ' + (r90.worstJump * 180 / Math.PI).toFixed(0) + ' degrees per frame');
  const r180 = run(Math.PI, 90);
  check('turning right round 180 degrees: follows to the back, no flip', Math.abs(wrapD(r180.end - Math.PI)) < 30, 'ended ' + wrapD(r180.end).toFixed(0) + ' (true 180)');
  const rl = run(-Math.PI / 2, 60);
  check('turning the other way (-90): follows', Math.abs(wrapD(rl.end + Math.PI / 2)) < 25, 'ended ' + wrapD(rl.end).toFixed(0) + ' (true -90)');
  const rs = run(0.0001, 40);
  check('standing without turning: the facing stays put', Math.abs(wrapD(rs.end)) < 15, 'drift ' + wrapD(rs.end).toFixed(1) + ' degrees');
}

// options at the compass points, and what happens near walls
{
  const bw = 390, o = { dist: 1.6 * bw, w: 0.8 * bw, h: 0.22 * bw, clear: 0.55 * bw }, rect = { x0: 100, y0: 100, x1: 1800, y1: 950 };
  const inRect = (bs) => bs.every((b) => FP.boxCorners(b).every(([x, y]) => x >= rect.x0 - 1e-6 && x <= rect.x1 + 1e-6 && y >= rect.y0 - 1e-6 && y <= rect.y1 + 1e-6));
  const mid = FP.layoutCardinal(900, 800, o, rect);
  check('in the open: top, left and right of the person, all upright', mid && mid.names.join() === 'top,left,right' && mid.boxes[0].y < 800 && mid.boxes[1].x < 900 && mid.boxes[2].x > 900 && mid.boxes.every((b) => b.ang === 0), mid && 'scale ' + mid.scale.toFixed(2));
  check('...inside the floor, clear of the person', mid && inRect(mid.boxes) && mid.boxes.every((b) => FP.boxCorners(b).every(([x, y]) => Math.hypot(x - 900, y - 800) >= 0.55 * bw - 1e-6)));
  check('...and apart from each other', mid && !FP.boxesOverlap(mid.boxes[0], mid.boxes[1], 0.2 * bw) && !FP.boxesOverlap(mid.boxes[0], mid.boxes[2], 0.2 * bw) && !FP.boxesOverlap(mid.boxes[1], mid.boxes[2], 0.2 * bw));
  const topWall = FP.layoutCardinal(900, 300, o, rect);
  check('near the top wall: "top" is swapped for "bottom"', topWall && topWall.names.join() === 'bottom,left,right' && inRect(topWall.boxes), topWall && topWall.names.join() + ' scale ' + topWall.scale.toFixed(2));
  const leftWall = FP.layoutCardinal(300, 525, o, rect);
  check('near the left wall: "left" is swapped away', leftWall && !leftWall.names.includes('left') && leftWall.names.includes('right') && inRect(leftWall.boxes), leftWall && leftWall.names.join());
  const rightWall = FP.layoutCardinal(1600, 525, o, rect);
  check('near the right wall: "right" is swapped away', rightWall && !rightWall.names.includes('right') && inRect(rightWall.boxes), rightWall && rightWall.names.join());
  check('jammed in a corner: nothing fits, so the caller must say "go to the middle"', FP.layoutCardinal(150, 150, o, rect) === null);
  check('hard against a side wall: also nothing fits (the wide top and bottom boxes need room too)', FP.layoutCardinal(130, 525, o, rect) === null);
  const bx = { x: 500, y: 500, ang: Math.PI / 2, w: 300, h: 200 };   // turned 90 degrees: 300 wide runs along screen y, 200 along x
  check('distance to a box: 0 inside, to the edge outside, to the corner diagonally', FP.boxDistance(bx, 500, 500) === 0 && Math.abs(FP.boxDistance(bx, 640, 500) - 40) < 1e-9 && Math.abs(FP.boxDistance(bx, 500, 700) - 50) < 1e-9 && Math.abs(FP.boxDistance(bx, 640, 700) - Math.hypot(40, 50)) < 1e-9);
  const squeezed = FP.layoutCardinal(900, 560, o, rect);
  check('in the middle of a small floor: boxes squeeze toward the person rather than fail', squeezed && inRect(squeezed.boxes), squeezed && squeezed.names.join() + ' scale ' + squeezed.scale.toFixed(2));
}

// shadows and patches of light are the floor's own colour, scaled; people are not
{
  const floor = [170, 120, 70];   // orange wood
  const scaled = (k, noise = 0) => floor.map((v) => v * k + noise * (rnd() - 0.5));
  const lc = (f) => FP.lightingChange(f[0], f[1], f[2], floor[0], floor[1], floor[2]);
  let soft = 0, deep = 0, sun = 0;
  for (let k = 0; k < 200; k++) { if (lc(scaled(0.75, 6))) soft++; if (lc(scaled(0.55, 6))) deep++; if (lc(scaled(1.25, 6))) sun++; }
  check('a soft shadow (75% of the floor) is recognised as lighting', soft > 190, soft + '/200');
  check('a darker shadow (55%) too', deep > 180, deep + '/200');
  check('a patch of sunlight (125%) too', sun > 190, sun + '/200');
  check('the floor itself (no change) is not a "shadow"', !lc(floor));
  check('a gray shirt is NOT a shadow', !lc([130, 130, 130]) && !lc([100, 100, 100]));
  check('blue jeans are NOT a shadow', !lc([60, 80, 120]));
  check('a white top is NOT a shadow', !lc([230, 230, 230]));
  check('black trousers are NOT a shadow', !lc([20, 20, 20]) && !lc([35, 30, 28]));
  check('a red top is NOT a shadow', !lc([180, 40, 40]));
}

// perspective: a simulated pinhole camera straight above the floor. camera 3 m up, centre of mass at 1.3 m.
{
  const Hc = 3.0, h = 1.3, f = 800, k = h / Hc;
  const image = (X, Y, z) => [f * X / (Hc - z), f * Y / (Hc - z)];                 // a point at height z, floor position (X, Y) metres
  const toFloorPlane = (u, v) => [u * Hc / f, v * Hc / f];                          // what the homography does: assume z = 0
  let worst = 0, worstNo = 0;
  for (const [X, Y] of [[1.2, 0.4], [-1.0, 0.7], [0.3, -0.8], [1.5, 1.0], [0.05, 0.05]]) {
    const [u, v] = image(X, Y, h), [mx, my] = toFloorPlane(u, v);                   // where the camera thinks the person is
    const [ux, uy] = FP.unproject(mx, my, 0, 0, k);
    worst = Math.max(worst, Math.hypot(ux - X, uy - Y));
    worstNo = Math.max(worstNo, Math.hypot(mx - X, my - Y));
  }
  check('perspective: unproject recovers the true floor position', worst < 1e-9, 'error ' + worst.toExponential(1) + ' m, uncorrected up to ' + worstNo.toFixed(2) + ' m');
  const [u, v] = image(1.2, 0.4, h), [mx, my] = toFloorPlane(u, v);
  check('perspective: k measured from one standing point', Math.abs(FP.solveK(mx, my, 1.2, 0.4, 0, 0) - k) < 1e-9, 'k ' + FP.solveK(mx, my, 1.2, 0.4, 0, 0).toFixed(4) + ' (true ' + k.toFixed(4) + ')');
  const [u2, v2] = image(-1.0, -0.5, h), [mx2, my2] = toFloorPlane(u2, v2);
  check('perspective: the same k from the opposite side', Math.abs(FP.solveK(mx2, my2, -1.0, -0.5, 0, 0) - k) < 1e-9);
  // to the right of the camera the correction must move the point left (toward the nadir), and more the further out
  const near = FP.unproject(0.5, 0, 0, 0, k)[0] - 0.5, far = FP.unproject(2.0, 0, 0, 0, k)[0] - 2.0;
  check('perspective: pulled toward the camera, more when further out', near < 0 && far < near && Math.abs(far / near - 4) < 1e-9);
}

// maths helpers
{
  const mask = new Uint8Array(W * H), labels = new Int32Array(W * H), queue = new Int32Array(W * H);
  for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) mask[y * W + x] = 1;   // a disc-like blob
  mask[50 * W + 50] = 1;                                                              // a speck
  const comps = FP.components(mask, W, H, labels, queue, 15);
  check('components finds the blob, drops the speck', comps.length === 1 && comps[0].area === 100 && Math.abs(comps[0].x - 15) < 1e-9);
}
{
  const a = FP.mulH([1, 0, 0.1, 0, 1, 0.2, 0, 0, 1], [2, 0, 0, 0, 2, 0, 0, 0, 1]);
  const [u, v] = FP.applyH(a, 1, 1);
  check('homography product', Math.abs(u - 2.1) < 1e-9 && Math.abs(v - 2.2) < 1e-9);
  const src = new Float32Array(W * H), dst = new Float32Array(W * H), tmp = new Float32Array(W * H);
  src[50 * W + 50] = 25;
  FP.boxBlur(src, dst, tmp, W, H, 2);
  check('box blur spreads one pixel over a 5x5 window', Math.abs(dst[50 * W + 50] - 1) < 1e-6 && Math.abs(dst[52 * W + 52] - 1) < 1e-6 && dst[53 * W + 50] === 0);
}

console.log(failed ? '\n' + failed + ' failed' : '\nall passed');
process.exit(failed ? 1 : 0);
