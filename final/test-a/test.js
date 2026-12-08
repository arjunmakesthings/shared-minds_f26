// checks the tracking maths in track.js with made-up pictures. run: node test.js
const T = require('./track.js');

const W = 320, H = 180;
let failed = 0;
function ok(cond, name, extra) {
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (extra !== undefined ? '   ' + extra : ''));
  if (!cond) failed++;
}

function disk(cx, cy, r, mask) {
  mask = mask || new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r) mask[y * W + x] = 1;
  return mask;
}

// a person is a disk of radius 7 px; one camera frame every 33 ms
function walk(tr, from, to, frames, t0, extraMask) {
  let t = t0;
  for (let i = 0; i <= frames; i++) {
    const x = from[0] + ((to[0] - from[0]) * i) / frames, y = from[1] + ((to[1] - from[1]) * i) / frames;
    let m = disk(x, y, 7);
    if (extraMask) m = extraMask(m);
    const cleaned = T.clean(m, W, H);
    tr.update(T.largestBlob(cleaned, W, H, 120), t);
    t += 33;
  }
  return t;
}

// blob
{
  const m = disk(100, 60, 7);
  const b = T.largestBlob(T.clean(m, W, H), W, H, 120);
  ok(b && Math.abs(b.cx - 100) < 0.6 && Math.abs(b.cy - 60) < 0.6, 'largestBlob: finds the centre of a person', b && b.cx.toFixed(1) + ',' + b.cy.toFixed(1));
  ok(T.largestBlob(new Uint8Array(W * H), W, H, 120) === null, 'largestBlob: empty picture = nobody');
  const two = disk(250, 140, 4, disk(100, 60, 7));
  const b2 = T.largestBlob(T.clean(two, W, H), W, H, 20);
  ok(b2 && Math.abs(b2.cx - 100) < 1, 'largestBlob: with two blobs, the bigger one');
  const speck = new Uint8Array(W * H);
  speck[50 * W + 50] = 1; speck[90 * W + 90] = 1; speck[90 * W + 91] = 1;
  ok(T.largestBlob(T.clean(speck, W, H), W, H, 1) === null, 'clean: single-pixel noise is removed');
}

// direction
for (const [name, from, to, want] of [
  ['walking right', [60, 90], [200, 90], [1, 0]],
  ['walking left', [250, 90], [110, 90], [-1, 0]],
  ['walking up the picture', [160, 150], [160, 30], [0, -1]],
  ['walking down the picture', [160, 30], [160, 150], [0, 1]],
  ['walking diagonally', [60, 40], [180, 140], [0.77, 0.64]],
]) {
  const tr = T.createTracker();
  walk(tr, from, to, 60, 0);
  const s = tr.state;
  const dot = s.heading ? s.heading.x * want[0] + s.heading.y * want[1] : -1;
  ok(s.moving && dot > 0.98, 'direction: ' + name, s.heading ? '(' + s.heading.x.toFixed(2) + ',' + s.heading.y.toFixed(2) + ')' : 'none');
}

// standing still: no direction at first, then the direction is held
{
  const tr = T.createTracker();
  walk(tr, [160, 90], [160, 90], 40, 0);
  ok(!tr.state.moving && tr.state.heading === null, 'still from the start: no direction assumed');
  const t = walk(tr, [160, 90], [260, 90], 40, 2000);
  ok(tr.state.heading && tr.state.heading.x > 0.98, 'then walks right: direction found');
  walk(tr, [260, 90], [260, 90], 60, t);
  ok(!tr.state.moving && tr.state.heading && tr.state.heading.x > 0.98, 'stops: not moving, direction held');
}

// turning round
{
  const tr = T.createTracker();
  let t = walk(tr, [60, 90], [220, 90], 60, 0);
  t = walk(tr, [220, 90], [60, 90], 80, t);
  ok(tr.state.heading && tr.state.heading.x < -0.9, 'turns round: direction follows', tr.state.heading && tr.state.heading.x.toFixed(2));
}

// body radius
{
  const tr = T.createTracker();
  walk(tr, [160, 90], [160, 90], 30, 0);
  ok(Math.abs(tr.state.r0 - 7) < 1, 'body radius from the blob area', tr.state.r0.toFixed(2));
}

// the person leaves
{
  const tr = T.createTracker();
  const t = walk(tr, [60, 90], [200, 90], 60, 0);
  tr.update(null, t + 300);
  ok(tr.state.pos !== null, 'blob gone for 0.3 s: still remembered');
  tr.update(null, t + 1500);
  ok(tr.state.pos === null && tr.state.heading === null, 'blob gone for over 1 s: person gone, direction forgotten');
}

// what we draw
{
  const tr = T.createTracker();
  walk(tr, [60, 90], [200, 90], 60, 0);
  const s = tr.state, sc = T.scene(s);
  ok(sc.R > 1.5 * s.r0, 'scene: the ring is clear of the body', sc.R.toFixed(1) + ' vs r0 ' + s.r0.toFixed(1));
  ok(sc.banner && sc.banner.x > s.pos.x + sc.R, 'scene: STOP is ahead of the ring (walking right)');
  ok(Math.abs(sc.banner.y - s.pos.y) < 1.5, 'scene: ...and straight ahead');
  ok(Math.abs(sc.banner.angle - Math.PI / 2) < 0.05, 'scene: walking right: text turned a quarter turn, top of letters pointing right', sc.banner.angle.toFixed(2));

  const up = T.createTracker();
  walk(up, [160, 150], [160, 40], 60, 0);
  const su = T.scene(up.state);
  ok(su.banner.y < up.state.pos.y - su.R && Math.abs(su.banner.angle) < 0.05, 'scene: walking up the picture: text not turned at all, reads normally', su.banner.angle.toFixed(2));

  const still = T.createTracker();
  walk(still, [160, 90], [160, 90], 30, 0);
  const ss = T.scene(still.state);
  ok(ss && ss.banner === null, 'scene: no direction known yet = ring only');
  ok(T.scene(T.createTracker().state) === null, 'scene: nobody = nothing drawn');

  // the camera must ignore our light: no part of the ring or the word may be mistaken for the body, and the body must not be ignored
  const m = T.litMask(sc, W, H);
  let bodyIgnored = 0, ringIgnored = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const d = Math.hypot(x + 0.5 - s.pos.x, y + 0.5 - s.pos.y);
    if (d <= 1.3 * s.r0 && m[y * W + x]) bodyIgnored++;
    if (Math.abs(d - sc.R) < 0.2 * s.r0 && !m[y * W + x]) ringIgnored++;
  }
  ok(bodyIgnored === 0, 'lit mask: never covers the body');
  ok(ringIgnored === 0, 'lit mask: covers the whole ring line');
}

// feedback: our own light must not drag the tracker. the person stands still, we draw the ring and word, the camera sees them as bright pixels
{
  const tr = T.createTracker();
  const person = [200, 90];
  let t = walk(tr, [60, 90], person, 60, 0);   // walk right, then stand
  const drawn = [];   // the scenes drawn in the last few frames (the camera is a few frames behind)
  let drift = 0;
  for (let f = 0; f < 120; f++) {
    const sc = T.scene(tr.state);
    drawn.push(sc ? T.litMask(sc, W, H) : new Uint8Array(W * H));
    if (drawn.length > 6) drawn.shift();
    // camera sees: the person + our light (every pixel we lit, as far as the lit mask says, bright)
    const seen = disk(person[0], person[1], 7);
    const ring = new Uint8Array(W * H);
    if (sc) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (T.lit({ ...sc, band: sc.line / 2 }, x + 0.5, y + 0.5)) ring[y * W + x] = 1;   // the visible ring, thinner than the ignored band
      const b = sc.banner;
      if (b) {
        const ca = Math.cos(b.angle), sa = Math.sin(b.angle), dx = x + 0.5 - b.x, dy = y + 0.5 - b.y;
        if (Math.abs(dx * ca + dy * sa) <= b.size * 1.1 && Math.abs(-dx * sa + dy * ca) <= b.size * 0.4) ring[y * W + x] = 1;   // the word
      }
    }
    const raw = seen.map((v, i) => v || ring[i]);
    const ignored = new Uint8Array(W * H);
    for (const m of drawn) for (let i = 0; i < ignored.length; i++) if (m[i]) ignored[i] = 1;
    const fg = T.clean(raw.map((v, i) => (v && !ignored[i] ? 1 : 0)), W, H);
    t += 33;
    tr.update(T.largestBlob(fg, W, H, 120), t);
    drift = Math.hypot(tr.state.pos.x - person[0], tr.state.pos.y - person[1]);
  }
  ok(drift < 1.5, 'feedback: standing still while we draw ring + word, the tracker stays on the person', 'off by ' + drift.toFixed(2) + ' px');
}

console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
process.exit(failed ? 1 : 0);
