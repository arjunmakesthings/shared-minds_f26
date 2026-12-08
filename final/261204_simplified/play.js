// 261204 simplified: the installation. sketch.js (test 04's engine) finds people and tells us where they are; this file decides what to light.
//
// every tracked person gets a white ring on the floor: "you are being tracked".
//
// one person   stop -> options -> picked -> look -> shoot -> reveal -> done
//   stop     a banner of STOP, across the space, just ahead of them (perpendicular to the way they walk). gone once they stand still.
//            if they pass half the space (measured along their walk, from where we first saw them) still moving, it moves closer and flashes.
//   options  three artists in front of them (text upright to them). face one = preview (outline thickens), walk toward it or stand on it = chosen.
//   picked   the chosen one grows out and floods white.
//   look     "LOOK UP". a face detector watches the camera (cropped round them); a face for half a second = photo, saved on disk.
//   reveal   one photo of someone else who chose the same artist fills the floor: "you should talk to this person".
//            while it is up the camera is blind (the whole floor is lit), so the tracker is frozen.
//   done     only the ring. when they leave (nobody for a few seconds) everything resets.
// many people  a line from each ring to the middle of the space, carrying a hot-take question, upright to the person it comes from.
//
// every pixel we light is registered (lit() for things that move, addShape() for things that stay) so the camera ignores it.
// keys (as well as sketch.js's): space = take the photo now   m = force single / many / auto mode   q = next question

const MODE_HOLD_MS = 700;         // a count of people must hold this long to change the mode
const LEAVE_RESET_MS = 2500;      // nobody for this long: reset
const RING_R = 1.05;              // ring radius, body widths (a person with arms out is ~0.85)
const RING_LW = 0.035;            // ring line width, body widths
const STOP_LEAD = 1.5, STOP_LEAD_LATE = 0.9;   // how far ahead of them the banner sits, body widths
const STOP_LETTER = 0.3, STOP_BAND = 0.55, STOP_LEN = 9;   // letter height, band thickness, band length (body widths)
const OPT_DIST = 1.7;             // options this far in front (body widths), pulled in if the room is small
const PICK_MS = 1500;             // growing, flood, ripples
const PICK_GROW = 1.9;            // the chosen option grows to this size
const LOOK_TIMEOUT_MS = 15000;    // no face by now: carry on without a photo
const FACE_HOLD_MS = 500;         // a face this long, then the photo
const FACE_SCORE = 0.6;
const FACE_EVERY_MS = 130;
const FALLBACK_SNAP_MS = 3500;    // no face detector (offline?): photo this long after LOOK UP
const DET = 384;                  // face detector input, px
const REVEAL_MS = 15000;
const DONE_MAX_MS = 90000;        // someone who just stays: start again after this
const QUESTION_MS = 25000;
const LINE_GROW_MS = 600;
const Q_FONT = 0.17, Q_WIDTH = 2.6;   // question letter height and block width, body widths
const MEDIAPIPE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

const ease3 = (u) => 1 - (1 - u) ** 3;
const realBody = () => pt.cfg.bodyW * projPerCam;          // shoulder width in projector px
const bodyPx = () => realBody() * sizeScale;
const wrapA = FL.wrapA;
const unit = (a) => [Math.cos(a), Math.sin(a)];
const textW = (g, s) => g.measureText(s).width;

// the whole installation's state
const G = {
  mode: 'idle', want: 'idle', wantSince: 0, force: null,          // idle | single | multi
  stage: null, stageAt: 0, focus: null, tok: 0,
  counts: null, files: null, chosen: null, recent: [],
  jam: false, jamAt: 0, banner: null, bannerA: 0, bannerTarget: 0, late: false,
  look: null, face: { since: null, lastSeen: 0, last: null, rot0: 0 },
  reveal: null, revealShape: null, unfreezeAt: 0,
  q: '', qIdx: -1, qAt: 0,
};

// --- registering what we light -------------------------------------------------------------

function addShape(s, now) { s.t_on = now; s.t_off = null; shapes.push(s); return s; }

const litLast = new Map();
// something that moves: one entry per ~33 ms per key. the camera ignores it where it was `latency` ago (see buildExclusion)
function lit(key, shape, now) {
  const last = litLast.get(key);
  if (last !== undefined && now - last < 33) return;
  litLast.set(key, now);
  arrowHist.push({ t: now, shape });
}

// the floor the camera can see, pulled in a little: options anywhere else could not be walked to
function visibleRect() {
  const f = floorPx(), m = EDGE_MARGIN * realBody();
  return { x0: f.x0 + m, y0: f.y0 + m, x1: f.x1 - m, y1: f.y1 - m };
}
const centreOf = (r) => [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2];

// the way a person's body faces, in floor space: their walk, or standing still the shoulder line (the tracker works it out)
function floorFacing(t) {
  if (t.facing === null || t.facing === undefined || t.unstable) return null;
  const [fx, fy] = toFloor(t.x, t.y), [hx, hy] = toFloor(t.x + Math.cos(t.facing) * 4, t.y + Math.sin(t.facing) * 4);
  return Math.atan2(hy - fy, hx - fx);
}

// --- artists on the floor ------------------------------------------------------------------

let metricsCache = null;
// one letter size for every label, set by the longest; every option is the same size
function labelMetrics() {
  const body = bodyPx(), key = body.toFixed(1);
  if (metricsCache && metricsCache.key === key) return metricsCache;
  const all = ARTISTS.map((a) => a.name.toUpperCase());
  let fs = LETTER * body;
  const widest = () => {
    ctx.font = '600 ' + fs + 'px ' + FONT;
    ctx.letterSpacing = (fs * 0.08) + 'px';
    return Math.max(...all.map((t) => ctx.measureText(t).width));
  };
  let maxW = widest();
  const limit = BOX_MAXW * body - 2 * PAD_X * body;
  if (maxW > limit) { fs *= limit / maxW; maxW = widest(); }
  ctx.letterSpacing = '0px';
  metricsCache = { key, fs, w: maxW + 2 * PAD_X * body, h: fs + 2 * PAD_Y * body };
  return metricsCache;
}

function showBoxes(P, plan, artists, now) {
  const real = realBody(), m = labelMetrics();
  P.boxes = plan.boxes.map((b, i) => {
    const box = { ...b, artist: artists[i], text: artists[i].name.toUpperCase(), lw: LINE * real, picked: false, progress: 0, inSince: null, shownAt: now, flash: null, aim: 0, fs: m.fs * plan.scale };
    ctx.font = '600 ' + box.fs + 'px ' + FONT;
    ctx.letterSpacing = (box.fs * 0.08) + 'px';
    box.tw = ctx.measureText(box.text).width;
    ctx.letterSpacing = '0px';
    // the band the camera ignores is wide enough for the thickened outline and the sweeping bar as well
    box.ring = addShape({ kind: 'ring', cx: b.x, cy: b.y, ang: b.ang, w: b.w, h: b.h, band: box.lw * 2.6, m: EX_BOX_MARGIN * real }, now);
    box.label = addShape({ kind: 'solid', cx: b.x, cy: b.y, ang: b.ang, w: box.tw, h: box.fs * 1.2, m: EX_BOX_MARGIN * real }, now);
    return box;
  });
  report('boxes', { id: P.id, artists: artists.map((a) => a.name), scale: +plan.scale.toFixed(2), rotDeg: Math.round(plan.rot * 180 / Math.PI), person: [Math.round(P.pos[0]), Math.round(P.pos[1])] });
}

function removeBoxes(P, now) {
  for (const b of P.boxes) { b.ring.t_off = now; b.label.t_off = now; if (b.flash) b.flash.t_off = now; }
  P.boxes = [];
}

// chosen: the others go, this one grows, floods, ripples and says SELECTED. the camera ignores the whole area it can grow into.
function pickBox(P, i, now, how, detail) {
  const real = realBody(), b = P.boxes[i], e = 0.4 * real;
  P.boxes.forEach((o, k) => { if (k !== i) { o.ring.t_off = now; o.label.t_off = now; } });
  b.ring.t_off = now;
  b.label.t_off = now;
  b.flash = addShape({ kind: 'solid', cx: b.x, cy: b.y, ang: b.ang, w: b.w * PICK_GROW + 2 * e, h: b.h * PICK_GROW + 2 * e, m: EX_BOX_MARGIN * real }, now);
  b.picked = true;
  P.boxes = [b];
  G.chosen = b.artist;
  P.pickedAt = now;
  setStage('picked', now);
  report('select', { id: P.id, artist: b.artist.name, how, ...detail });
}

// with the options up: which one are they facing (a preview), walking toward (chosen), or standing on (chosen)?
function chooseBox(P, t, now, dt, real) {
  P.nearest = Infinity;
  let commit = -1, commitDiff = Infinity, commitFrac = 0;
  if (t.moving && P.walkAng !== null && P.standAt) {
    P.boxes.forEach((b, i) => {
      const bx = b.x - P.standAt[0], by = b.y - P.standAt[1], bd = Math.hypot(bx, by) || 1;
      const diff = Math.abs(wrapA(P.walkAng - Math.atan2(by, bx)));
      if (diff > COMMIT_ANGLE) return;
      const moved = ((P.pos[0] - P.standAt[0]) * bx + (P.pos[1] - P.standAt[1]) * by) / bd;
      if (moved > 0 && diff < commitDiff) { commit = i; commitDiff = diff; commitFrac = moved / (COMMIT_BW * real); }
    });
  }
  let near = -1, nd = Infinity;
  P.boxes.forEach((b, i) => {
    const d = FP.boxDistance(b, P.pos[0], P.pos[1]);
    P.nearest = Math.min(P.nearest, d);
    if (d <= SELECT_REACH * real * (b.inSince !== null ? 1.3 : 1) && d < nd) { nd = d; near = i; }
  });
  let aim = -1;
  if (!t.moving && P.heading !== null) {
    let best = AIM_ANGLE;
    P.boxes.forEach((b, i) => {
      const diff = Math.abs(wrapA(P.heading - Math.atan2(b.y - P.pos[1], b.x - P.pos[0])));
      if (diff < best) { best = diff; aim = i; }
    });
  } else if (commit >= 0) aim = commit;
  P.aimIdx = aim;

  let done = -1, how = '';
  P.boxes.forEach((b, i) => {
    let p = 0;
    if (i === commit) p = Math.min(1, commitFrac);
    if (i === near) {
      if (b.inSince === null) b.inSince = now;
      p = Math.max(p, Math.min(1, (now - b.inSince) / SELECT_MS));
    } else b.inSince = null;
    b.progress = p >= b.progress ? p : Math.max(p, b.progress - dt * 2.5);   // fills as they commit, unwinds if they turn away
    b.aim += ((i === aim ? 1 : 0) - b.aim) * 0.25;
    if (b.progress >= 1 && done < 0) { done = i; how = i === commit && commitFrac >= 1 ? 'walked toward' : 'stood on'; }
  });
  if (done >= 0) pickBox(P, done, now, how, how === 'walked toward' ? { offDeg: Math.round(commitDiff * 180 / Math.PI), movedBW: +(commitFrac * COMMIT_BW).toFixed(2) } : { reachBW: +(nd / real).toFixed(2) });
}

// --- stages --------------------------------------------------------------------------------

function setStage(s, now) {
  G.stage = s;
  G.stageAt = now;
  report('stage', { stage: s, focus: G.focus });
}

async function refreshPhotos() {
  try {
    const j = await (await fetch('/api/photos')).json();
    G.files = j;
    G.counts = Object.fromEntries(Object.entries(j).map(([k, v]) => [k, v.length]));
  } catch (err) { /* no server: no photos */ }
}

// drop everything the flow had on the floor
function clearFlow(now) {
  G.tok++;
  for (const P of people.values()) { if (P.boxes.length) removeBoxes(P, now); P.pickedAt = null; }
  if (G.look) { G.look.shape.t_off = now; G.look = null; }
  if (G.revealShape) { G.revealShape.t_off = now; G.revealShape = null; }
  if (G.reveal) { G.reveal = null; G.unfreezeAt = now + latency + MOTION_LAG_MS + EX_PAD_MS + 300; }
  G.stage = null; G.jam = false; G.banner = null; G.bannerA = 0; G.late = false; G.chosen = null;
  G.face = { since: null, lastSeen: 0, last: null, rot0: G.face.rot0 };
}

function startFlow(P, now) {
  clearFlow(now);
  G.focus = P.id;
  P.entry = null;
  setStage('stop', now);
  refreshPhotos();
}

function switchMode(m, live, now) {
  report('mode', { from: G.mode, to: m, people: live.length });
  clearFlow(now);
  G.mode = m;
  G.focus = null;
  if (m === 'single') startFlow(live[0], now);
  if (m === 'multi') { nextQuestion(now); for (const P of live) P.lineAt = now; }
}

function nextQuestion(now) {
  G.qIdx = FL.nextIndex(QUESTIONS.length, G.qIdx);
  G.q = QUESTIONS[G.qIdx];
  G.qAt = now;
  for (const P of people.values()) P.lineAt = now;   // throw the lines again
  report('question', { q: G.q });
}

function enterOptions(P, now, real, rect) {
  const artists = FL.pickArtists(ARTISTS, G.counts);
  const m = labelMetrics();
  const front = P.dir !== null ? P.dir : Math.atan2(centreOf(rect)[1] - P.pos[1], centreOf(rect)[0] - P.pos[0]);
  const plan = FL.layoutFan(P.pos[0], P.pos[1], front, { dist: OPT_DIST * bodyPx(), w: m.w, h: m.h, clear: BOX_CLEAR * real, minScale: 0.7 }, rect);
  setStage('options', now);
  if (plan) { G.jam = false; showBoxes(P, plan, artists, now); } else { G.jam = true; G.jamAt = now; report('jam', { id: P.id, pos: [Math.round(P.pos[0]), Math.round(P.pos[1])] }); }
}

function enterLook(P, now, real, rect) {
  removeBoxes(P, now);
  const front = P.dir !== null ? P.dir : 0, ang = front + Math.PI / 2;
  const [x, y] = FL.aheadInside(P.pos[0], P.pos[1], front, 1.6 * real, rect);
  const fs = 0.3 * real;
  const shape = addShape({ kind: 'solid', cx: x, cy: y, ang, w: 3.2 * real, h: 1.4 * fs, m: EX_BOX_MARGIN * real }, now);
  G.look = { x, y, ang, fs, shape };
  G.face = { since: null, lastSeen: 0, last: null, rot0: G.face.rot0 };
  setStage('look', now);
}

// --- face: detect, then take the photo ------------------------------------------------------

let faceDet = null, faceStatus = 'loading';
const fc = document.createElement('canvas');
fc.width = fc.height = DET;
const fctx = fc.getContext('2d', { willReadFrequently: true });
let lastDet = 0;

async function initFace() {
  try {
    const vision = await import(MEDIAPIPE + '/vision_bundle.mjs');
    const files = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE + '/wasm');
    faceDet = await vision.FaceDetector.createFromOptions(files, { baseOptions: { modelAssetPath: FACE_MODEL }, runningMode: 'IMAGE', minDetectionConfidence: 0.5 });
    faceStatus = 'ready';
  } catch (err) {
    faceStatus = 'failed: ' + err.message + ' (the photo will be taken on a timer)';
  }
  report('face', { status: faceStatus });
}

// look for a face in a square of the camera round the person. a face seen from above can be turned any way, and the detector
// only copes with small tilts, so try the crop turned 0, 90, 180, 270 degrees (the last one that worked first).
function detectFace(t, now) {
  if (!faceDet || !video.videoWidth || now - lastDet < FACE_EVERY_MS) return;
  lastDet = now;
  const sc = video.videoWidth / AW, cx = t.x * sc, cy = t.y * sc, S = Math.min(3 * BODY_W * AW * sc, video.videoWidth, video.videoHeight);
  const order = [G.face.rot0, 0, 1, 2, 3].filter((v, i, a) => a.indexOf(v) === i);
  for (const q of order) {
    const r0 = q * Math.PI / 2;
    fctx.setTransform(1, 0, 0, 1, 0, 0);
    fctx.fillStyle = '#000';
    fctx.fillRect(0, 0, DET, DET);
    fctx.translate(DET / 2, DET / 2);
    fctx.rotate(r0);
    fctx.drawImage(video, cx - S / 2, cy - S / 2, S, S, -DET / 2, -DET / 2, DET, DET);
    fctx.setTransform(1, 0, 0, 1, 0, 0);
    const res = faceDet.detect(fc);
    const d = (res.detections || []).filter((x) => x.categories[0].score >= FACE_SCORE).sort((a, b) => b.categories[0].score - a.categories[0].score)[0];
    if (!d) continue;
    const bb = d.boundingBox, kp = d.keypoints;
    const dx = bb.originX + bb.width / 2 - DET / 2, dy = bb.originY + bb.height / 2 - DET / 2;   // in the turned crop, from its centre
    const ux = dx * Math.cos(-r0) - dy * Math.sin(-r0), uy = dx * Math.sin(-r0) + dy * Math.cos(-r0);   // ...in the crop as it was
    const rho = FL.uprightRotation(kp, 1, 1);
    G.face.last = { t: now, x: cx + ux * S / DET, y: cy + uy * S / DET, w: bb.width * S / DET, rot: r0 + rho };
    G.face.rot0 = q;
    G.face.lastSeen = now;
    if (G.face.since === null) G.face.since = now;
    return;
  }
  if (now - G.face.lastSeen > 350) G.face.since = null;
}

// the photo: upright (the face turned so eyes are above the mouth), 480 x 600, the face in the middle
function makePhoto(t, now) {
  const out = document.createElement('canvas');
  out.width = 480; out.height = 600;
  const g = out.getContext('2d'), f = G.face.last, sc = video.videoWidth / AW;
  let x, y, w, rot;
  if (f && now - f.t < 1500) { x = f.x; y = f.y; w = f.w; rot = f.rot; } else { x = t.x * sc; y = t.y * sc; w = 0.55 * BODY_W * AW * sc; rot = 0; }   // no face seen: the head, as it was
  const s = 480 / (w * 2.4);
  g.fillStyle = '#000';
  g.fillRect(0, 0, 480, 600);
  g.translate(240, 300);
  g.rotate(rot);
  g.scale(s, s);
  g.drawImage(video, -x, -y);
  return out;
}

const loadImg = (src) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });

async function shoot(P, now, nophoto) {
  const tok = G.tok, art = G.chosen, slug = FL.slug(art.name);
  if (G.look) { G.look.shape.t_off = now; G.look = null; }
  setStage('shoot', now);
  let own = null, ownCv = null;
  if (!nophoto && P.t) {
    ownCv = makePhoto(P.t, now);
    try {
      const r = await fetch('/photo/' + slug, { method: 'POST', body: ownCv.toDataURL('image/jpeg', 0.85) });
      own = (await r.json()).file;
    } catch (err) { report('error', { message: 'photo not saved: ' + err.message }); }
  }
  if (tok !== G.tok) return;
  await refreshPhotos();
  if (tok !== G.tok) return;
  const pick = FL.pickPhoto((G.files && G.files[slug]) || [], own, G.recent);
  let img = null, first = false;
  if (pick) { img = await loadImg('/photos/' + slug + '/' + pick); G.recent.push(pick); if (G.recent.length > 30) G.recent.shift(); }
  if (!img) { first = true; img = ownCv; }   // nobody else yet (or it did not load): show them themselves
  if (tok !== G.tok) return;
  report('photo', { artist: art.name, saved: own, shown: pick, first });
  startReveal(P, img, first, performance.now());
}

function startReveal(P, img, first, now) {
  const real = realBody(), rect = visibleRect(), front = P.dir !== null ? P.dir : 0;
  const [x, y] = FL.aheadInside(P.pos[0], P.pos[1], front, 1.3 * real, rect);
  G.reveal = { img, first, name: G.chosen.name.toUpperCase(), ang: front + Math.PI / 2, x, y, at: now };
  G.revealShape = addShape({ kind: 'solid', cx: W / 2, cy: H / 2, ang: 0, w: 3 * W, h: 3 * H, m: 0 }, now);
  freeze = true;
  G.unfreezeAt = 0;
  setStage('reveal', now);
}

function endReveal(now) {
  if (G.revealShape) { G.revealShape.t_off = now; G.revealShape = null; }
  G.reveal = null;
  G.unfreezeAt = now + latency + MOTION_LAG_MS + EX_PAD_MS + 300;   // the camera still sees the photo for a moment
  setStage('done', now);
}

// the tracker was blind for a while: the people did not go anywhere. (a person who left meanwhile is noticed in a moment.)
function thaw(now) {
  freeze = false;
  G.unfreezeAt = 0;
  for (const t of pt.tracks) { t.lastSeen = now; t.hist = [{ t: now, x: t.x, y: t.y }]; t.vx = t.vy = 0; t.moving = false; t.motion = 0; }
  pt.lastT = now;
  for (const P of people.values()) { P.stillSince = now; P.standAt = [P.pos[0], P.pos[1]]; }
}

// --- people ----------------------------------------------------------------------------------

function personFor(t, now) {
  let P = people.get(t.id);
  if (!P) {
    P = { id: t.id, state: 'ring', round: 0, boxes: [], prompt: null, pointer: null, pos: [0, 0], heading: null, walkAng: null, standAt: null, stillSince: null, lastT: now, nearest: Infinity, aimIdx: -1,
      dir: null, entry: null, since: now, rp: null, lineAt: null, movedAt: -1e9, t, pickedAt: null };
    people.set(t.id, P);
  }
  return P;
}

function updateP(P, t, now, real) {
  P.t = t;
  P.pos = toFloor(t.x, t.y);   // perspective-corrected: where their feet are
  P.heading = floorFacing(t);
  P.walkAng = null;
  const sp = Math.hypot(t.vx, t.vy);
  if (t.moving && sp > 0.5) {   // the way they are walking right now
    const [hx, hy] = toFloor(t.x + t.vx / sp * 4, t.y + t.vy / sp * 4);
    P.walkAng = Math.atan2(hy - P.pos[1], hx - P.pos[0]);
    P.dir = P.dir === null ? P.walkAng : Math.atan2(Math.sin(P.dir) * 0.7 + Math.sin(P.walkAng) * 0.3, Math.cos(P.dir) * 0.7 + Math.cos(P.walkAng) * 0.3);
  }
  if (t.moving) { P.stillSince = null; P.movedAt = now; } else { if (P.stillSince === null) P.stillSince = now; P.standAt = [P.pos[0], P.pos[1]]; }
  // the ring sits on their feet, a little ahead while they walk (the camera sees them a little late)
  const lead = clamp(latency / 1000, 0, 0.4);
  let [fx, fy] = P.pos;
  if (t.moving) {
    const [ax, ay] = toFloor(t.x + t.vx * lead, t.y + t.vy * lead), l = Math.hypot(ax - fx, ay - fy), k = l > 0.4 * real ? 0.4 * real / l : 1;
    fx += (ax - fx) * k; fy += (ay - fy) * k;
  }
  if (!P.rp) P.rp = { x: fx, y: fy };
  P.rp.x += (fx - P.rp.x) * 0.5;
  P.rp.y += (fy - P.rp.y) * 0.5;
}

function updatePeople(now) {
  if (freeze) {   // a photo fills the floor: the camera is blind, nobody can be followed
    if (G.stage === 'reveal' && now - G.reveal.at >= REVEAL_MS) endReveal(now);
    if (!G.reveal && G.unfreezeAt && now >= G.unfreezeAt) thaw(now);
    return;
  }
  const real = realBody(), rect = visibleRect(), live = [], alive = new Set();
  for (const t of pt.tracks) {
    if (!t.confirmed) continue;
    alive.add(t.id);
    const P = personFor(t, now), dt = Math.min(0.2, (now - P.lastT) / 1000);
    P.lastT = now;
    P.dt = dt;
    updateP(P, t, now, real);
    if (!t.unstable) live.push(P);
  }
  for (const [id, P] of people) {
    if (alive.has(id)) continue;
    if (P.boxes.length) removeBoxes(P, now);
    people.delete(id);
  }
  for (const P of people.values()) { P.state = G.mode === 'single' && P.id === G.focus ? G.stage || 'ring' : G.mode; }

  if (persp || unhealthy) {   // calibrating, or tracking is in doubt: show nothing
    if (G.mode !== 'idle') { clearFlow(now); G.mode = 'idle'; G.want = 'idle'; G.focus = null; }
    return;
  }

  // mode: one person, many, or nobody. a change has to hold for a moment (a person at the edge flickers in and out)
  const want = G.force || (live.length === 0 ? 'idle' : live.length === 1 ? 'single' : 'multi');
  if (want !== G.want) { G.want = want; G.wantSince = now; }
  if (want !== G.mode && now - G.wantSince >= (want === 'idle' ? LEAVE_RESET_MS : MODE_HOLD_MS)) switchMode(want, live, now);

  if (G.mode === 'multi') {
    for (const P of live) if (P.lineAt === null) P.lineAt = now;
    if (now - G.qAt > QUESTION_MS) nextQuestion(now);
  }
  if (G.mode === 'single') singleStep(live, now, real, rect);
}

function singleStep(live, now, real, rect) {
  let P = people.get(G.focus);
  if (!P || !live.includes(P)) {
    if (live.length !== 1) return;   // nobody (waiting to reset) or a crowd (about to switch)
    P = live[0];                      // the same person under a new id: carry on where we were
    G.focus = P.id;
  }
  const t = P.t, still = P.stillSince !== null && now - P.stillSince >= STILL_MS;

  switch (G.stage) {
    case 'stop': {
      if (t.moving && P.entry === null) P.entry = [P.pos[0], P.pos[1]];
      // half the space: from where we first saw them moving, along their walk, to the far edge
      G.late = false;
      if (P.entry && P.dir !== null) {
        const span = FL.rayExit(P.entry[0], P.entry[1], P.dir, rect), [dx, dy] = unit(P.dir);
        G.late = span > 0 && (P.pos[0] - P.entry[0]) * dx + (P.pos[1] - P.entry[1]) * dy > span / 2;
      }
      if (still) { enterOptions(P, now, real, rect); break; }
      const showBanner = now - P.movedAt < 1200;
      const front = P.dir !== null ? P.dir : Math.atan2(centreOf(rect)[1] - P.pos[1], centreOf(rect)[0] - P.pos[0]);
      const [bx, by] = FL.aheadInside(P.pos[0], P.pos[1], front, (G.late ? STOP_LEAD_LATE : STOP_LEAD) * real, rect);
      const target = { x: bx, y: by, ux: Math.cos(front), uy: Math.sin(front) };
      if (!G.banner) G.banner = { ...target };
      else {
        const k = 0.2;
        G.banner.x += (target.x - G.banner.x) * k; G.banner.y += (target.y - G.banner.y) * k;
        const ux = G.banner.ux + (target.ux - G.banner.ux) * k, uy = G.banner.uy + (target.uy - G.banner.uy) * k, l = Math.hypot(ux, uy) || 1;
        G.banner.ux = ux / l; G.banner.uy = uy / l;
      }
      G.bannerTarget = showBanner ? 1 : 0;
      break;
    }
    case 'options': {
      G.bannerTarget = 0;
      if (G.jam) {   // no room round them: an arrow to the middle; try again once they have moved and stopped
        if (t.moving) { P.entry = null; setStage('stop', now); G.jam = false; break; }
        if (now - G.jamAt > 700) { G.jamAt = now; enterOptions(P, now, real, rect); }
        break;
      }
      if (P.boxes.length) chooseBox(P, t, now, P.dt || 0.03, real);
      break;
    }
    case 'picked':
      if (now - P.pickedAt >= PICK_MS) enterLook(P, now, real, rect);
      break;
    case 'look': {
      detectFace(t, now);
      const el = now - G.stageAt;
      if (G.face.since !== null && now - G.face.since >= FACE_HOLD_MS) shoot(P, now, false);
      else if (!faceDet && faceStatus !== 'loading' && el > FALLBACK_SNAP_MS) shoot(P, now, false);
      else if (el > LOOK_TIMEOUT_MS) shoot(P, now, true);
      break;
    }
    case 'done':
      if (now - G.stageAt > DONE_MAX_MS) startFlow(P, now);
      break;
    default: break;   // shoot: waiting for the photo to be saved
  }
  G.bannerA += ((G.stage === 'stop' ? G.bannerTarget : 0) - G.bannerA) * 0.2;
}

// start over: everything cleared, so a test can be run again
function resetTest() {
  const now = performance.now();
  clearFlow(now);
  people.clear();
  pt = newTracker();
  eHold.fill(0);
  arrowHist = [];
  enters = [];
  freeze = false;
  Object.assign(G, { mode: 'idle', want: 'idle', focus: null, stage: null });
  toast = 'reset: walk in again';
  report('reset', {});
}

// --- drawing ---------------------------------------------------------------------------------

function drawText(g, text, x, y, ang, fs, opt = {}) {
  g.save();
  g.translate(x, y);
  g.rotate(ang);
  g.font = '600 ' + fs + 'px ' + FONT;
  g.letterSpacing = (fs * (opt.spacing === undefined ? 0.08 : opt.spacing)) + 'px';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (opt.outline) { g.lineJoin = 'round'; g.lineWidth = fs * 0.2; g.strokeStyle = '#000'; g.strokeText(text, 0, 0); }
  g.fillStyle = '#fff';
  g.fillText(text, 0, 0);
  g.restore();
}

function drawArrow(g, a) {   // the "no room: go to the middle" arrow, hollow
  const L = a.len;
  g.save();
  g.translate(a.x, a.y);
  g.rotate(Math.atan2(a.dy, a.dx));
  g.strokeStyle = '#fff';
  g.lineWidth = Math.max(4, L * 0.07);
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(-0.5 * L, -0.09 * L); g.lineTo(0.1 * L, -0.09 * L); g.lineTo(0.1 * L, -0.28 * L); g.lineTo(0.5 * L, 0);
  g.lineTo(0.1 * L, 0.28 * L); g.lineTo(0.1 * L, 0.09 * L); g.lineTo(-0.5 * L, 0.09 * L);
  g.closePath();
  g.stroke();
  g.restore();
}

// an option: a thin rectangle with its label, turned so it reads upright to the person. it fades in; the one you face thickens
// its outline; a bar sweeps round it as you commit; chosen, it grows out, floods white, ripples and says SELECTED.
function drawBox(g, b, now, P) {
  const real = realBody(), perim = 2 * (b.w + b.h);
  const a = clamp((now - b.shownAt) / 450, 0, 1), ease = ease3(a), sc = 0.7 + 0.3 * ease;
  g.save();
  g.translate(b.x, b.y);
  g.rotate(b.ang);
  g.lineJoin = 'miter';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '600 ' + b.fs + 'px ' + FONT;
  g.letterSpacing = (b.fs * 0.08) + 'px';
  g.fillStyle = '#fff';
  g.strokeStyle = '#fff';
  if (b.picked) {
    const u = clamp((now - P.pickedAt) / PICK_MS, 0, 1), gro = 1 + (PICK_GROW - 1) * ease3(Math.min(1, u / 0.35));
    g.save();
    g.scale(gro, gro);
    g.globalAlpha = 1 - 0.65 * clamp((u - 0.2) * 2, 0, 1);   // floods white, then settles
    g.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
    g.fillStyle = '#000';
    g.fillText(b.text, 0, 0);
    g.strokeStyle = '#fff';
    g.lineWidth = b.lw;
    for (let k = 0; k < 2; k++) {   // two ripples spreading outward
      const v = clamp(u * 1.8 - k * 0.4, 0, 1);
      if (v <= 0 || v >= 1) continue;
      const grow = v * 0.25 * real / gro;
      g.globalAlpha = 1 - v;
      g.strokeRect(-b.w / 2 - grow, -b.h / 2 - grow, b.w + 2 * grow, b.h + 2 * grow);
    }
    g.restore();
    g.globalAlpha = clamp(u * 4, 0, 1) * (1 - 0.5 * u);
    g.fillStyle = '#fff';
    g.fillText('SELECTED', 0, -b.h * gro / 2 - 0.13 * real);
  } else {
    g.scale(sc, sc);
    g.globalAlpha = ease;
    g.lineWidth = b.lw * (1 + 1.4 * b.aim);   // facing it: the outline thickens
    g.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
    if (b.progress > 0) {   // the sweep, clockwise from the top-left
      g.lineWidth = b.lw * 2.2;
      g.setLineDash([b.progress * perim, perim]);
      g.beginPath();
      g.rect(-b.w / 2, -b.h / 2, b.w, b.h);
      g.stroke();
      g.setLineDash([]);
    }
    g.fillText(b.text, 0, 0);
  }
  g.letterSpacing = '0px';
  g.restore();
}

// white ring round a person, and its exclusion
function drawRing(g, P, now, real) {
  if (!P.rp) return;
  const a = ease3(clamp((now - P.since) / 400, 0, 1)), R = RING_R * real * (0.75 + 0.25 * a), lw = RING_LW * real;
  g.save();
  g.globalAlpha = a;
  g.strokeStyle = '#fff';
  g.lineWidth = lw;
  g.beginPath();
  g.arc(P.rp.x, P.rp.y, R, 0, Math.PI * 2);
  g.stroke();
  g.restore();
  const band = lw * 1.5;
  lit('ring' + P.id, { kind: 'annulus', cx: P.rp.x, cy: P.rp.y, ang: 0, w: 2 * (R + band), h: 2 * (R - band), band: 0, m: EX_MARGIN * real }, now);
}

function drawBanner(g, now, real) {
  const B = G.banner;
  if (!B || G.bannerA < 0.02) return;
  const ang = Math.atan2(B.uy, B.ux) + Math.PI / 2, fs = STOP_LETTER * real;
  const blink = G.late ? (Math.floor(now / 160) % 2 ? 1 : 0.25) : 0.75 + 0.25 * Math.sin(now / 220);
  g.save();
  g.translate(B.x, B.y);
  g.rotate(ang);
  g.globalAlpha = G.bannerA * blink;
  g.font = '700 ' + fs + 'px ' + FONT;
  g.letterSpacing = (fs * 0.12) + 'px';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#fff';
  const step = textW(g, 'STOP') + fs * 1.1, n = Math.ceil(STOP_LEN * real / step / 2);
  for (let k = -n; k <= n; k++) g.fillText('STOP', k * step, 0);
  g.letterSpacing = '0px';
  g.restore();
  lit('banner', { kind: 'solid', cx: B.x, cy: B.y, ang, w: STOP_LEN * real, h: STOP_BAND * real, band: 0, m: EX_MARGIN * real }, now);
}

// many people: from each ring a line runs to the middle of the space, and the question is written on it, upright to that person
function drawLines(g, live, now, real, rect) {
  const [cx, cy] = centreOf(rect), fs = Q_FONT * real;
  g.save();
  g.font = '600 ' + fs + 'px ' + FONT;
  g.letterSpacing = (fs * 0.06) + 'px';
  const lines = FL.wrap(G.q.toUpperCase(), Q_WIDTH * real, (s) => textW(g, s));
  g.restore();
  let any = false;
  for (const P of live) {
    if (!P.rp || P.lineAt === null) continue;
    const dx = cx - P.rp.x, dy = cy - P.rp.y, dist = Math.hypot(dx, dy), ux = dx / dist, uy = dy / dist, a0 = Math.atan2(uy, ux);
    const L = dist - RING_R * real;
    if (L < 0.3 * real) continue;
    any = true;
    const gro = ease3(clamp((now - P.lineAt) / LINE_GROW_MS, 0, 1)), sx = P.rp.x + ux * RING_R * real, sy = P.rp.y + uy * RING_R * real;
    g.save();
    g.strokeStyle = '#fff';
    g.lineWidth = RING_LW * real;
    g.beginPath();
    g.moveTo(sx, sy);
    g.lineTo(sx + ux * L * gro, sy + uy * L * gro);
    g.stroke();
    g.restore();
    lit('line' + P.id, { kind: 'solid', cx: sx + ux * L * gro / 2, cy: sy + uy * L * gro / 2, ang: a0, w: L * gro, h: RING_LW * real, band: 0, m: EX_MARGIN * real }, now);
    if (gro >= 1) {   // the question, beside the line: its up is the way the line goes, so the person it leaves reads it upright
      const td = clamp(0.55 * dist, RING_R * real + 0.9 * real, Math.max(dist, RING_R * real + 0.9 * real)), tx = P.rp.x + ux * td, ty = P.rp.y + uy * td, ang = a0 + Math.PI / 2;
      const fade = ease3(clamp((now - P.lineAt - LINE_GROW_MS) / 400, 0, 1));
      g.save();
      g.globalAlpha = fade;
      lines.forEach((ln, i) => {
        const off = (i - (lines.length - 1) / 2) * fs * 1.35;   // lines stack downward in the text's own frame
        drawText(g, ln, tx - Math.sin(ang) * off, ty + Math.cos(ang) * off, ang, fs, { spacing: 0.06, outline: true });   // down, in the text's own frame, is (-sin, cos)
      });
      g.restore();
    }
  }
  if (any) {
    g.save();
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(cx, cy, 0.09 * real, 0, Math.PI * 2);
    g.fill();
    g.restore();
    lit('hub', { kind: 'solid', cx, cy, ang: 0, w: 0.3 * real, h: 0.3 * real, band: 0, m: EX_MARGIN * real }, now);
  }
}

function drawReveal(g, now) {
  const R = G.reveal, real = realBody(), fade = ease3(clamp((now - R.at) / 700, 0, 1));
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  if (R.img) {
    const iw = R.img.width, ih = R.img.height, s = FL.coverScale(W, H, iw, ih, R.ang);
    g.save();
    g.globalAlpha = fade;
    g.translate(W / 2, H / 2);
    g.rotate(R.ang);
    g.scale(s, s);
    g.drawImage(R.img, -iw / 2, -ih / 2);
    g.restore();
  }
  g.save();
  g.globalAlpha = clamp((now - R.at - 500) / 500, 0, 1);
  const fs = 0.3 * real;
  drawText(g, 'YOU SHOULD TALK', R.x, R.y, R.ang, fs, { outline: true });
  // the next line sits "below" the first, in the text's own frame
  const d = fs * 1.3, dx = -Math.sin(R.ang) * d, dy = Math.cos(R.ang) * d;
  drawText(g, 'TO THIS PERSON', R.x + dx, R.y + dy, R.ang, fs, { outline: true });
  const small = R.first ? 'YOU ARE THE FIRST TO CHOOSE ' + R.name : 'THEY ALSO CHOSE ' + R.name;
  drawText(g, small, R.x + dx * 2.1, R.y + dy * 2.1, R.ang, fs * 0.5, { outline: true });
  g.restore();
}

function draw(now) {
  if (pattern) { pattern(ctx); return; }
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  if (!ready() && !busy) {
    ctx.fillStyle = '#fff';
    ctx.font = '16px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(toast, 16, 16);
    ctx.fillText('c: calibrate (clear the floor first)   b: scan the empty floor   d: debug window   f: fullscreen', 16, 40);
    return;
  }
  if (!ready()) return;
  const real = realBody();
  if (persp) {   // two crosses to stand on
    const T = persp.targets[persp.step];
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = LINE * real;
    ctx.beginPath();
    ctx.moveTo(T.x - 0.45 * real, T.y); ctx.lineTo(T.x + 0.45 * real, T.y);
    ctx.moveTo(T.x, T.y - 0.45 * real); ctx.lineTo(T.x, T.y + 0.45 * real);
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = 0.1 * real + 'px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('stand here, feet together', T.x, T.y + 0.62 * real);
    return;
  }
  if (unhealthy) return;
  if (G.stage === 'reveal' && G.reveal) { drawReveal(ctx, now); return; }
  if (freeze) return;   // the camera is still seeing the photo fade: show nothing

  const live = [...people.values()].filter((P) => P.t && !P.t.unstable);
  for (const P of live) drawRing(ctx, P, now, real);

  if (G.mode === 'multi') drawLines(ctx, live, now, real, visibleRect());
  if (G.mode === 'single') {
    drawBanner(ctx, now, real);
    const P = people.get(G.focus);
    if (P) {
      for (const b of P.boxes) drawBox(ctx, b, now, P);
      if (G.jam && G.stage === 'options') {   // no room: toward the middle
        const [cx, cy] = centreOf(visibleRect()), ang = Math.atan2(cy - P.pos[1], cx - P.pos[0]), a = { x: P.pos[0] + Math.cos(ang) * 1.9 * real, y: P.pos[1] + Math.sin(ang) * 1.9 * real, dx: Math.cos(ang), dy: Math.sin(ang), len: ARROW_LEN * bodyPx() };
        ctx.globalAlpha = 0.65 + 0.35 * Math.sin(now / 260);
        drawArrow(ctx, a);
        ctx.globalAlpha = 1;
        lit('jam', { kind: 'solid', cx: a.x, cy: a.y, ang: 0, w: 1.4 * a.len, h: 1.4 * a.len, band: 0, m: EX_MARGIN * real }, now);
      }
    }
    if (G.look && G.stage === 'look') {
      const L = G.look, pulse = 0.65 + 0.35 * Math.sin(now / 250);
      ctx.save();
      ctx.globalAlpha = pulse;
      drawText(ctx, 'LOOK UP', L.x, L.y, L.ang, L.fs, { spacing: 0.15 });
      ctx.restore();
    }
  }
}

// --- keys, start --------------------------------------------------------------------------

window.addEventListener('keydown', (ev) => {
  const now = performance.now();
  if (ev.key === ' ') {   // the photo, now
    const P = people.get(G.focus);
    if (G.mode === 'single' && G.stage === 'look' && P) { ev.preventDefault(); shoot(P, now, false); }
  }
  if (ev.key === 'm') {
    G.force = G.force === null ? 'single' : G.force === 'single' ? 'multi' : null;
    toast = 'mode: ' + (G.force || 'auto (by how many people there are)');
  }
  if (ev.key === 'q' && G.mode === 'multi') nextQuestion(now);
});

refreshPhotos();
initFace();
