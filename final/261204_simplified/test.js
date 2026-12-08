// the maths: node test.js   (flow.js, artists.js, questions.js; no browser)
const FL = require('./flow.js'), FP = require('./lib.js'), ARTISTS = require('./artists.js'), QUESTIONS = require('./questions.js');
let failed = 0;
const check = (name, ok, extra = '') => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '   ' + extra : '')); if (!ok) failed++; };
const seeded = (s) => () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);

// the floor the camera sees: ~4.4 x 2.3 body widths. body width 100.
const BW = 100, rect = { x0: 25, y0: 25, x1: 440 - 25, y1: 230 - 25 };
const o = { dist: 1.7 * BW, w: 1.1 * BW, h: 0.2 * BW, clear: 0.55 * BW, minScale: 0.7 };
const inside = (b) => FP.boxCorners(b).every(([x, y]) => x >= rect.x0 - 1e-6 && x <= rect.x1 + 1e-6 && y >= rect.y0 - 1e-6 && y <= rect.y1 + 1e-6);

// --- layout in front ---
let p = FL.layoutFan(100, 115, 0, o, rect);   // standing at the left end, facing right along the long axis
check('facing along the long axis with room: three options in front, not turned (letters shrink a little and the fan narrows to fit a 2.3 wide floor)', p && p.rot === 0 && p.scale >= 0.7, p && 'spread ' + Math.round(p.spread * 180 / Math.PI) + 'deg dist ' + Math.round(p.dist));
check('...the middle one is straight ahead of them', p && Math.abs(p.boxes[1].y - 115) < 1 && p.boxes[1].x > 100 + 0.9 * BW);
check('...text is upright to them: box angle = front + 90 deg', p && p.boxes.every((b) => Math.abs(b.ang - Math.PI / 2) < 1e-9));
check('...all three inside the floor, none within clear of them, none touching', p && p.boxes.every(inside) && p.boxes.every((b) => FP.boxCorners(b).every(([x, y]) => Math.hypot(x - 100, y - 115) >= o.clear)) && !FP.boxesOverlap(p.boxes[0], p.boxes[1]) && !FP.boxesOverlap(p.boxes[1], p.boxes[2]) && !FP.boxesOverlap(p.boxes[0], p.boxes[2]));
p = FL.layoutFan(380, 115, 0, o, rect);   // facing the right wall, no room ahead
check('facing a wall: the fan turns or shrinks to fit, but every option is inside the floor', !p || (p.boxes.every(inside)), p ? 'rot ' + Math.round(p.rot * 180 / Math.PI) + 'deg scale ' + p.scale : 'no room (jam)');
p = FL.layoutFan(220, 115, -Math.PI / 2, o, rect);   // facing up the short axis (2.3 body widths across)
check('facing along the short axis: still fits (maybe shrunk / turned) or declares no room, never overflows', !p || p.boxes.every(inside), p ? 'scale ' + p.scale + ' rot ' + Math.round(p.rot * 180 / Math.PI) : 'jam');
let fits = 0, bad = 0, total = 0, rotSum = 0;
const rr = seeded(5);
for (let k = 0; k < 400; k++) {
  const x = rect.x0 + rr() * (rect.x1 - rect.x0), y = rect.y0 + rr() * (rect.y1 - rect.y0), f = rr() * 2 * Math.PI;
  const q = FL.layoutFan(x, y, f, o, rect);
  total++;
  if (q) { fits++; rotSum += Math.abs(q.rot); if (!q.boxes.every(inside) || q.boxes.some((b) => FP.boxCorners(b).some(([cx, cy]) => Math.hypot(cx - x, cy - y) < o.clear - 1e-6))) bad++; }
}
check('400 random positions and facings: every layout found is valid', bad === 0, fits + ' of ' + total + ' fit, mean turn ' + Math.round(rotSum / Math.max(1, fits) * 180 / Math.PI) + 'deg');

// --- half the space ---
check('rayExit: from the left edge going right in a 390 wide floor = 390', Math.abs(FL.rayExit(25, 100, 0, rect) - 390) < 1e-6);
check('rayExit: diagonal stops at the nearer wall', Math.abs(FL.rayExit(100, 205, -Math.PI / 4, rect) - 180 * Math.SQRT2) < 1e-6);
check('rayExit: outside the floor = 0', FL.rayExit(-5, 100, 0, rect) === 0);
const ah = FL.aheadInside(400, 100, 0, 200, rect);
check('aheadInside pulls the banner back inside the floor', ah[0] === rect.x1 && ah[1] === 100);

// --- artists ---
const slugs = ARTISTS.map((a) => FL.slug(a.name));
check('artists: unique slugs, both kinds, letters and dashes only', new Set(slugs).size === ARTISTS.length && slugs.every((s) => /^[a-z0-9-]+$/.test(s)) && ARTISTS.some((a) => a.kind === 'painter') && ARTISTS.some((a) => a.kind === 'musician'), ARTISTS.length + ' artists');
let allSame = 0, dup = 0, missingPhoto = 0;
const counts = { 'pablo-picasso': 2, 'miles-davis': 1 };
for (let k = 0; k < 500; k++) {
  const t = FL.pickArtists(ARTISTS, k % 2 ? counts : null, seeded(k + 1));
  if (t.length !== 3 || new Set(t).size !== 3) dup++;
  if (t.every((a) => a.kind === t[0].kind)) allSame++;
  if (k % 2 && !t.some((a) => counts[FL.slug(a.name)])) missingPhoto++;
}
check('pickArtists: always three different ones', dup === 0);
check('...never three of the same kind', allSame === 0);
check('...with photos stored, at least one option has someone to meet', missingPhoto === 0);

// --- photos ---
check('pickPhoto: never the one just taken', FL.pickPhoto(['a.jpg', 'b.jpg'], 'a.jpg', []) === 'b.jpg');
check('pickPhoto: nobody else yet = null', FL.pickPhoto(['a.jpg'], 'a.jpg', []) === null && FL.pickPhoto([], null, []) === null);
check('pickPhoto: prefers one not shown lately', FL.pickPhoto(['a.jpg', 'b.jpg', 'c.jpg'], 'a.jpg', ['b.jpg']) === 'c.jpg');
check('pickPhoto: but shows a recent one rather than nothing', FL.pickPhoto(['a.jpg', 'b.jpg'], 'a.jpg', ['b.jpg']) === 'b.jpg');

// --- a face turned upright: eyes above the mouth after rotating by the result ---
const rot = (pt, a) => [pt[0] * Math.cos(a) - pt[1] * Math.sin(a), pt[0] * Math.sin(a) + pt[1] * Math.cos(a)];
let okRot = true;
for (let deg = -180; deg < 180; deg += 15) {
  const a = deg * Math.PI / 180;
  const eyeR = rot([-0.1, -0.1], a), eyeL = rot([0.1, -0.1], a), mouth = rot([0, 0.15], a);   // an upright face, then turned by a
  const kp = [{ x: 0.5 + eyeR[0], y: 0.5 + eyeR[1] }, { x: 0.5 + eyeL[0], y: 0.5 + eyeL[1] }, { x: 0.5, y: 0.5 }, { x: 0.5 + mouth[0], y: 0.5 + mouth[1] }];
  const r = FL.uprightRotation(kp, 1, 1), m2 = rot(mouth, r), e2 = rot([(eyeR[0] + eyeL[0]) / 2, (eyeR[1] + eyeL[1]) / 2], r);
  if (!(Math.abs(m2[0] - e2[0]) < 1e-9 && m2[1] > e2[1])) okRot = false;
}
check('uprightRotation: a face turned any way ends with the mouth straight below the eyes', okRot);

// --- cover ---
let cover = true;
for (let deg = 0; deg < 360; deg += 20) {
  const a = deg * Math.PI / 180, s = FL.coverScale(1920, 992, 480, 600, a), c = Math.cos(a), sn = Math.sin(a);
  for (const [x, y] of [[960, 496], [-960, 496], [960, -496], [-960, -496]]) {
    const u = x * c + y * sn, v = -x * sn + y * c;
    if (Math.abs(u) > 480 * s / 2 + 1e-6 || Math.abs(v) > 600 * s / 2 + 1e-6) cover = false;
  }
}
check('coverScale: the photo, turned any way, covers every corner of the floor', cover);

// --- text ---
const lines = FL.wrap('should people be allowed to skip the line if they are in a hurry?', 260, (s) => s.length * 10);
check('wrap: no line wider than allowed (unless one word is)', lines.every((l) => l.length * 10 <= 260) && lines.join(' ') === 'should people be allowed to skip the line if they are in a hurry?', lines.length + ' lines');
check('questions: all "should ...?", unique', QUESTIONS.every((q) => /^should .*\?$/.test(q)) && new Set(QUESTIONS).size === QUESTIONS.length, QUESTIONS.length + ' questions');
let rep = 0, last = -1, r2 = seeded(9);
for (let k = 0; k < 500; k++) { const i = FL.nextIndex(QUESTIONS.length, last, r2); if (i === last) rep++; last = i; }
check('nextIndex: never the same question twice in a row', rep === 0);

console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
process.exit(failed ? 1 : 0);
