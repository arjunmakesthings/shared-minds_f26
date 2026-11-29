// test 04: three options on the floor at the compass points (top, left, right); turn to face one and walk to it.
// a ceiling camera and a projector, set up fresh each time. same calibration and tracking as test 03 (see there), plus:
//  - perspective: the camera is flat above the floor, so a person (tracked at body height) looks further from the
//    point under the camera than their feet are. true = nadir + (mapped - nadir) * (1 - k), k = height / camera
//    height. press p and stand on two crosses: k is measured, not guessed.
//  - pointer: every tracked person always has a small white arrow just in front of their feet (perspective-corrected).
//    it is how they know they are being tracked; it vanishes if tracking is in doubt.
//  - facing: walking, the pointer follows the walk. standing still, it follows the body: the shoulder line seen from above
//    (see _orient in lib.js), so as you turn on the spot the arrow turns with you.
//  - options: when you stop, three plain rectangles appear at the compass points around you. near a wall one swaps to the
//    opposite side; no room at all and an arrow sends you toward the middle. every label has the same letter size.
//  - preview: the option you are facing thickens its outline.
//  - choose: walk toward an option (your movement within 30 degrees of it, about 0.4 shoulder widths covered) and it is
//    chosen; standing right on it also works. a bar sweeps round it, then it floods, ripples and says SELECTED.
//  - shadows: a shadow or a patch of light is the floor's own colour, darker or brighter. it is thrown out (lightingChange).
//
// keys: c calibrate (clear the floor)   b re-scan the empty floor (also re-checks the map after fullscreen)
//       p measure perspective (stand on the two crosses)   r reset (options, rounds, tracking)   - = size   [ ] perspective by hand
//       d debug window   f fullscreen   v next camera   s snapshots
// run with `node server.js`. the debug window is a popup: it never lights the floor.

const BUILD = 'd7 compass options';
const AW = 192;                 // analysis width in px (height follows the camera's aspect)
const BITS = 7;                 // stripe code: 2^BITS cells across the projection, per axis
const MIN_CONTRAST = 18;        // a pixel decodes only if a stripe and its inverse differ by this (summed rgb, per frame)
const SETTLE_PAD_MS = 200;      // after showing a pattern, wait latency + this before reading the camera
const SCAN_FRAMES = 40;         // frames averaged for the empty floor
const T_REL = 0.35;             // summed |frame - floor| / (floor + REL_EPS) over rgb that counts as "not the floor"
const REL_EPS = 40;             // keeps dark pixels from dominating
const K_SIGMA = 6;              // ...plus this many times the pixel's own measured noise (relative)
const T_MOTION = 0.3;           // same, between this frame and the one ~MOTION_LAG_MS ago: movement
const MOTION_LAG_MS = 200;      // slow walkers shift only a pixel in 100 ms
const FRAME_HIST = 14;
const BODY_W = 0.17;            // shoulder width as a fraction of the frame width (from the snapshots: 215 of 1280 px)
const ADAPT_TAU_S = 25;         // the floor's ambient light follows slow drift with this time constant (0 = off)
const GLOBAL_CHANGE = 0.35;     // more of the frame than this "different" = the room's light moved, not people
const ARROW_LEN = 0.5;          // arrow length, in body widths (shoulder width). a whole body with arms is ~1.7 of these across
const ARROW_AHEAD = 1.3;        // distance from the person to the middle of the arrow: just beyond their body
const EX_PAD_MS = 80;           // timing slack when working out which pixels are under the arrow
const EX_MARGIN = 0.08;         // ...and spatial slack, in body widths
const BOX_DIST = 1.6;           // distance from the person to the centre of each option, in body widths (shoulder width)
const BOX_CLEAR = 0.55;         // no option corner closer than this to the person, however far they are zoomed out
const LETTER = 0.11;            // letter size, in body widths. one size for every label in every round
const PAD_X = 0.07, PAD_Y = 0.05, BOX_MAXW = 1.2;   // padding round the text; the widest an option may be (letters shrink to fit)
const LINE = 0.022;             // outline thickness: thin
const POINTER_LEN = 0.35;       // the pointer: length, in body widths
const POINTER_TO = 0.95;        // ...its tip is at most this far ahead of the person's feet
const POINTER_MIN = 0.14;       // ...and never shorter than this, however close an option is
const FONT = 'system-ui, -apple-system, "Helvetica Neue", sans-serif';
const EDGE_MARGIN = 0.25;       // keep options this far inside the floor the camera sees
const LAYOUT_MIN_SCALE = 1;     // 1 = the options are never zoomed out to fit, so letters are the same size wherever you stand
                                // (near a wall an option squeezes toward you, then swaps sides). lower it to let them shrink instead
const STILL_MS = 700;           // options appear once you have been still this long
const COMMIT_BW = 0.4;          // walking toward an option: this far (body widths) from where you stood chooses it...
const COMMIT_ANGLE = 30 * Math.PI / 180;   // ...if your movement points within this of the option
const AIM_ANGLE = 35 * Math.PI / 180;      // facing within this of an option previews it
const SELECT_MS = 700;          // standing on an option this long chooses it too
const SELECT_REACH = 0.35;      // a person's footprint is wider than the one point we track: an option within this
                                // (body widths) of their feet is the one they are on. the nearest wins
const SELECT_SHOW_MS = 1500;    // the flash, ripples and SELECTED last this long before the next three
const EX_BOX_MARGIN = 0.07;     // the camera ignores the outline's band, this much wider each side
const CHOICES = [['jackson pollock', 'casey reas', 'agnes martin'], ['wassily kandinsky', 'sol lewitt', 'hilma af klint'], ['vera molnar', 'mark rothko', 'lygia clark'], ['joan mitchell', 'frieder nake', 'bridget riley']];
const PARALLAX_STEP = 0.02;
const HEALTH_MS = 10000;        // too many people appearing within this time means something is wrong
const HEALTH_MAX_ENTERS = 5;
const STORAGE_KEY = 'latent-footsteps-test04-calibration';

const cv = document.getElementById('c');
const ctx = cv.getContext('2d');
const video = document.createElement('video');
video.playsInline = true;
video.muted = true;
const small = document.createElement('canvas');
const sctx = small.getContext('2d', { willReadFrequently: true });
sctx.imageSmoothingQuality = 'high';
const hi = document.createElement('canvas');            // full-resolution reads, calibration only
const hictx = hi.getContext('2d', { willReadFrequently: true });
const thumb = document.createElement('canvas');         // the camera's view, re-drawn in projector orientation
const diagCv = document.createElement('canvas');        // which camera pixels respond to the stripes

let W = 0, H = 0;               // projector canvas, px
let ah = 0, N = 0;              // analysis height and pixel count
let frame = null;               // latest camera frame at analysis size (rgba)
let devices = [], deviceIndex = 0;

// calibration results
let Hcam = null, Hinv = null;   // camera (0..1) -> projector (0..1), homography, and back
let lutX = null, lutY = null;   // per analysis pixel: projector (0..1), homography + lens correction
let bgDark = null, sigma = null;// the empty floor per pixel (rgb) and its noise
let latency = 250;              // ms from drawing something to the camera seeing it
let floorN = null;              // usable floor, projector fractions {x0, y0, x1, y1}
let orient = null, projPerCam = 1, nadir = [0, 0];
let calibInfo = '', regInfo = '', diagInfo = '';
let calibCanvas = null;         // projector canvas size the map was made for
let stale = false;              // the canvas has changed size since (fullscreen?): the map is wrong until checked

// per frame scratch
let e, mv, mv2, X, sh, skip, ratios, fhT, fhFn, fhHead = 0;
let pt = null;
const newTracker = () => new FP.PeopleTracker(AW, ah, { bodyW: BODY_W * AW });
let gain = [1, 1, 1];
let shadowPx = 0, evidencePx = 0, motionPx = 0, excludedPx = 0, analysisMs = 0, analysisFps = 0, lastAnalysis = 0, lastReport = 0;
const people = new Map();       // track id -> {state: wait | turn | boxes | picked, round, boxes, want, pos, heading, prompt}
let shapes = [];                // things on the floor the camera must not look at: {kind: ring | solid, cx, cy, ang, w, h, band, m, t_on, t_off}
let persp = null;               // perspective measurement in progress: {step, targets, ks, since}
let eHold = null;               // evidence as it was before the arrow covered a pixel: covered pixels keep it, so they can't move a person
let sizeScale = 1;              // - and = zoom the boxes and arrow
let arrowHist = [];             // where the arrow was drawn, and when: those pixels are ignored while the camera sees it
let enters = [];                // times people appeared, for the health check
let unhealthy = '';             // why arrows are hidden, if they are

let busy = false;
let pattern = null;             // a draw function replacing the scene (calibration patterns)
let parallax = 0.3;             // k = (height of what we track) / (camera height)
let newFrame = false;
let dbg = null;
let toast = '';
let lastErr = -1e9;
let perspDone = false;          // perspective has been measured for this setup
let autoShots = 0, lastAutoShot = 0;

try {
  const kk = parseFloat(localStorage.getItem(STORAGE_KEY + '-k'));
  if (kk >= 0 && kk <= 0.8) parallax = kk;
  perspDone = localStorage.getItem(STORAGE_KEY + '-kdone') === '1';
} catch (err) { /* nothing saved */ }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (a) => Float64Array.from(a).sort()[a.length >> 1];
const clamp = (v, lo, hi2) => Math.min(hi2, Math.max(lo, v));

// --- reporting: server.js saves these to out/ so they can be read back ---------

function report(type, data) {
  const line = JSON.stringify({ t: Math.round(performance.now()), type, ...data });
  fetch('/log', { method: 'POST', body: line }).catch(() => {});
}

function upload(name, c) {
  fetch('/snap/' + name, { method: 'POST', body: c.toDataURL('image/png') }).catch(() => {});
}

function snapshot(name) {
  if (!video.videoWidth) return;
  const c = document.createElement('canvas');
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  c.getContext('2d').drawImage(video, 0, 0);
  upload(name + '-camera', c);
  if (lutX) { renderAligned(); upload(name + '-floor', thumb); }
}

window.addEventListener('error', (ev) => report('error', { message: ev.message, line: ev.lineno }));

function resize() {
  W = cv.width = window.innerWidth;
  H = cv.height = window.innerHeight;
  if (Hcam) refreshGeometry();
  if (calibCanvas && (calibCanvas[0] !== W || calibCanvas[1] !== H)) {
    stale = true;
    toast = 'the window changed size since calibration (' + calibCanvas.join('x') + ' -> ' + W + 'x' + H + '): press b to re-check the map';
  }
}

// --- camera ----------------------------------------------------------------------

async function startCamera(deviceId) {
  if (video.srcObject) video.srcObject.getTracks().forEach((t) => t.stop());
  const constraints = deviceId
    ? { video: { deviceId: { exact: deviceId } } }
    : { video: { width: { ideal: 1280 }, height: { ideal: 720 } } };
  video.srcObject = await navigator.mediaDevices.getUserMedia(constraints);
  await video.play();

  ah = Math.round(AW * video.videoHeight / video.videoWidth);
  small.width = AW;
  small.height = ah;
  N = AW * ah;
  e = new Float32Array(N);
  mv = new Uint8Array(N);
  mv2 = new Uint8Array(N);
  X = new Uint8Array(N);
  sh = new Uint8Array(N);
  eHold = new Float32Array(N);
  skip = new Uint8Array(N);
  ratios = new Float32Array(Math.ceil(N / 3) + 1);
  fhT = new Float64Array(FRAME_HIST).fill(-1e9);   // recent frames, exposure-normalised, for movement
  fhFn = Array.from({ length: FRAME_HIST }, () => new Float32Array(N * 3));
  pt = newTracker();
  Hcam = Hinv = lutX = lutY = bgDark = sigma = floorN = null;

  devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  loadCalibration();
  const track = video.srcObject.getVideoTracks()[0];
  report('camera', { build: BUILD, label: track.label, video: [video.videoWidth, video.videoHeight], window: [W, H], savedCalibration: !!Hcam });
  toast = Hcam ? 'calibration loaded' + (stale ? ' (window size differs: b will re-check the map)' : '') + '. clear the floor and press b (about 10 s)' : 'not calibrated: clear the floor and press c';
}

// resolves on the next new camera frame
function nextFrame() {
  return new Promise((r) => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(() => r()) : requestAnimationFrame(() => r())));
}

function grabFrame() {
  sctx.drawImage(video, 0, 0, AW, ah);
  frame = sctx.getImageData(0, 0, AW, ah).data;
}

async function avgSmall(n) {
  const acc = new Float32Array(N * 3);
  for (let k = 0; k < n; k++) {
    await nextFrame();
    grabFrame();
    for (let i = 0; i < N; i++) { acc[i * 3] += frame[i * 4]; acc[i * 3 + 1] += frame[i * 4 + 1]; acc[i * 3 + 2] += frame[i * 4 + 2]; }
  }
  for (let i = 0; i < acc.length; i++) acc[i] /= n;
  return acc;
}

// summed rgb per pixel over n frames, at the camera's full resolution
async function capLum(CW, CH, n) {
  const sums = new Uint16Array(CW * CH);
  for (let k = 0; k < n; k++) {
    await nextFrame();
    hictx.drawImage(video, 0, 0, CW, CH);
    const d = hictx.getImageData(0, 0, CW, CH).data;
    for (let i = 0, j = 0; i < sums.length; i++, j += 4) sums[i] += d[j] + d[j + 1] + d[j + 2];
  }
  return sums;
}

// --- mapping helpers --------------------------------------------------------------

// analysis px (fractional) -> projector px, bilinear in the per-pixel map
function camToProj(x, y) {
  const fx = clamp(x - 0.5, 0, AW - 1.001), fy = clamp(y - 0.5, 0, ah - 1.001);
  const x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0, i = y0 * AW + x0;
  const mix = (a) => (a[i] * (1 - tx) + a[i + 1] * tx) * (1 - ty) + (a[i + AW] * (1 - tx) + a[i + AW + 1] * tx) * ty;
  return [mix(lutX) * W, mix(lutY) * H];
}

// projector px -> analysis px (the homography's inverse: good to a few px, plenty for "ignore around here")
function projToCam(x, y) {
  const [u, v] = FP.applyH(Hinv, x / W, y / H);
  return [u * AW, v * ah];
}

// a person is seen from above at head height, so the floor under them looks further from the camera's
// centre than it is. pull the point back toward the centre by `parallax`.
function toFloor(x, y) {
  const p = camToProj(x, y);
  return [nadir[0] + (p[0] - nadir[0]) * (1 - parallax), nadir[1] + (p[1] - nadir[1]) * (1 - parallax)];
}

function floorPx() {
  return floorN && { x0: floorN.x0 * W, y0: floorN.y0 * H, x1: floorN.x1 * W, y1: floorN.y1 * H };
}

// orientation of the camera against the projector, read off the homography at the image centre
function describeOrientation() {
  const d = 0.02, c = FP.applyH(Hcam, 0.5, 0.5), a = FP.applyH(Hcam, 0.5 + d, 0.5), b = FP.applyH(Hcam, 0.5, 0.5 + d);
  const ex = [(a[0] - c[0]) * W, (a[1] - c[1]) * H], ey = [(b[0] - c[0]) * W, (b[1] - c[1]) * H];
  const lx = Math.hypot(ex[0], ex[1]), ly = Math.hypot(ey[0], ey[1]);
  return {
    rot: Math.atan2(ex[1], ex[0]) * 180 / Math.PI,                       // camera's right, as an angle in projector space
    mirrored: ex[0] * ey[1] - ex[1] * ey[0] < 0,
    sx: lx / (d * AW), sy: ly / (d * ah),                                // projector px per analysis px
    skew: (Math.acos(clamp((ex[0] * ey[0] + ex[1] * ey[1]) / (lx * ly), -1, 1)) - Math.PI / 2) * 180 / Math.PI,
  };
}

function refreshGeometry() {
  Hinv = FP.invertH(Hcam);
  orient = describeOrientation();
  projPerCam = Math.sqrt(orient.sx * orient.sy);
  nadir = camToProj(AW / 2, ah / 2);
}

function orientText() {
  if (!orient) return '';
  const r = ((orient.rot % 360) + 360) % 360;
  return 'camera turned ' + r.toFixed(0) + '° from the projector' + (orient.mirrored ? ', MIRRORED' : '') + ', ' + projPerCam.toFixed(2) + ' projector px per camera px, skew ' + orient.skew.toFixed(1) + '°';
}

// --- calibration -------------------------------------------------------------------

async function setPattern(p) {
  pattern = p;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));   // it has been drawn
}

async function show(p) {
  await setPattern(p);
  await sleep(latency + SETTLE_PAD_MS);
}

const solid = (v) => (g) => { g.fillStyle = v; g.fillRect(0, 0, W, H); };

// gray-code stripes, one bit (counted from the most significant) of the cell index along an axis
function stripes(axis, bit, inverse) {
  const cells = 1 << BITS, size = axis === 0 ? W : H;
  return (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#fff';
    for (let c = 0; c < cells; c++) {
      if (((FP.grayEncode(c) >> (BITS - 1 - bit)) & 1) !== (inverse ? 0 : 1)) continue;
      const a = Math.round(c * size / cells), b = Math.round((c + 1) * size / cells);
      if (axis === 0) g.fillRect(a, 0, b - a, H); else g.fillRect(0, a, W, b - a);
    }
  };
}

// how long from drawing something to the camera seeing it: flash white and time the rise. auto exposure
// pulls the brightness back down within a second, so only the first moments count. never fatal: if the
// flash can't be seen we keep a default and let the stripe scan decide whether the projection is visible.
async function measureLatency() {
  const lum = () => {
    grabFrame();
    let s = 0, n = 0;
    for (let i = 0; i < frame.length; i += 16) { s += frame[i] + frame[i + 1] + frame[i + 2]; n += 3; }
    return s / n;
  };
  toast = 'measuring latency';
  const runs = [], rises = [];
  for (let k = 0; k < 2; k++) {
    await setPattern(solid('#000'));
    await sleep(1200);
    let base = 0;
    for (let i = 0; i < 5; i++) { await nextFrame(); base += lum() / 5; }
    await setPattern(solid('#fff'));
    const t0 = performance.now(), samples = [];
    while (performance.now() - t0 < 1200) { await nextFrame(); samples.push([performance.now() - t0, lum()]); }
    const peak = Math.max(...samples.map((s) => s[1]));
    rises.push(+(peak - base).toFixed(1));
    if (peak - base < 3) continue;
    const hit = samples.find((s) => s[1] >= base + 0.5 * (peak - base));
    if (hit) runs.push(hit[0]);
  }
  if (runs.length) latency = Math.round(median(runs));
  else { latency = 250; toast = 'could not see the flash (rise ' + rises.join(', ') + '): assuming 250ms latency'; }
  report('latency', { latency, rises, measured: runs.length });
}

// green = this pixel clearly sees the stripe pattern, red = it has failed to decode so far, black = no response
function drawDiag(A, B, ok, CW, CH, lim) {
  const dw = (diagCv.width = 320), dh = (diagCv.height = Math.round(320 * CH / CW));
  const g = diagCv.getContext('2d'), img = g.createImageData(dw, dh);
  let good = 0, tot = 0;
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const i = Math.floor(y * CH / dh) * CW + Math.floor(x * CW / dw), o = (y * dw + x) * 4;
      const d = Math.abs(A[i] - B[i]), v = Math.min(255, (d / (lim * 3)) * 255);
      img.data[o] = ok[i] ? 0 : 200;
      img.data[o + 1] = ok[i] ? v : 0;
      img.data[o + 2] = 0;
      img.data[o + 3] = 255;
      tot++;
      if (ok[i]) good++;
    }
  }
  g.putImageData(img, 0, 0);
  diagInfo = (100 * good / tot).toFixed(0) + '% of the camera still decodes';
}

// show every stripe pattern and its inverse; a pixel's bit is whichever one is brighter
async function structuredLight(CW, CH) {
  const n = CW * CH, code = [new Uint16Array(n), new Uint16Array(n)], ok = new Uint8Array(n).fill(1);
  const total = 4 * BITS;
  let step = 0;
  for (let axis = 0; axis < 2; axis++) {
    for (let b = 0; b < BITS; b++) {
      const sums = [];
      for (const inv of [false, true]) {
        toast = 'reading the floor: pattern ' + ++step + '/' + total;
        await show(stripes(axis, b, inv));
        sums.push(await capLum(CW, CH, 3));
      }
      const d = code[axis], lim = MIN_CONTRAST * 3;
      for (let i = 0; i < n; i++) {
        const diff = sums[0][i] - sums[1][i];
        if (diff < lim && diff > -lim) ok[i] = 0;
        d[i] = (d[i] << 1) | (diff > 0 ? 1 : 0);
      }
      drawDiag(sums[0], sums[1], ok, CW, CH, lim);
    }
  }
  return { code, ok };
}

function solveGeometry(CW, CH, dec) {
  const { code, ok } = dec, cells = 1 << BITS, STEP = 4;
  const P = new Float64Array(4 * Math.ceil(CW / STEP) * Math.ceil(CH / STEP));
  let n = 0;
  for (let y = 0; y < CH; y += STEP) {
    for (let x = 0; x < CW; x += STEP) {
      const i = y * CW + x;
      if (!ok[i]) continue;
      P[4 * n] = (x + 0.5) / CW;
      P[4 * n + 1] = (y + 0.5) / CH;
      P[4 * n + 2] = (FP.grayDecode(code[0][i]) + 0.5) / cells;
      P[4 * n + 3] = (FP.grayDecode(code[1][i]) + 0.5) / cells;
      n++;
    }
  }
  if (n < 2000) throw new Error('the camera barely sees the projection (' + n + ' usable points; ' + diagInfo + ')');
  const fit = FP.fitHRobust(P, n, W, H);
  if (!fit) throw new Error('could not fit the mapping');
  Hcam = fit.h;

  // per analysis pixel: the decoded projector position averaged over the pixel, minus what the
  // homography says, blurred over 11x11 pixels. that leaves the slow part: lens distortion.
  const cnt = new Float32Array(N), su = new Float32Array(N), sv = new Float32Array(N);
  for (let k = 0; k < n; k++) {
    const i = Math.min(ah - 1, (P[4 * k + 1] * ah) | 0) * AW + Math.min(AW - 1, (P[4 * k] * AW) | 0);
    cnt[i]++; su[i] += P[4 * k + 2]; sv[i] += P[4 * k + 3];
  }
  const hu = new Float32Array(N), hv = new Float32Array(N), rx = new Float32Array(N), ry = new Float32Array(N), w = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const [u, v] = FP.applyH(Hcam, ((i % AW) + 0.5) / AW, (Math.floor(i / AW) + 0.5) / ah);
    hu[i] = u; hv[i] = v;
    if (cnt[i] >= 3) { rx[i] = su[i] / cnt[i] - u; ry[i] = sv[i] / cnt[i] - v; w[i] = 1; }
  }
  lutX = new Float32Array(N);
  lutY = new Float32Array(N);
  const R = 5;
  for (let y = 0; y < ah; y++) {
    for (let x = 0; x < AW; x++) {
      let sx = 0, sy = 0, sw = 0;
      for (let dy = -R; dy <= R; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= ah) continue;
        for (let dx = -R; dx <= R; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= AW || !w[yy * AW + xx]) continue;
          sx += rx[yy * AW + xx]; sy += ry[yy * AW + xx]; sw++;
        }
      }
      const i = y * AW + x;
      lutX[i] = hu[i] + (sw >= 3 ? sx / sw : 0);
      lutY[i] = hv[i] + (sw >= 3 ? sy / sw : 0);
    }
  }

  // usable floor: the largest rectangle of the projection that the camera frame fully covers. a cell of a
  // 96x54 grid counts if the homography sends its centre inside the camera image (decode holes don't matter)
  const gw = 96, gh = 54, inv = FP.invertH(Hcam), grid = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const [cx, cy] = FP.applyH(inv, (gx + 0.5) / gw, (gy + 0.5) / gh);
      grid[gy * gw + gx] = cx > 0.02 && cx < 0.98 && cy > 0.02 && cy < 0.98 ? 1 : 0;
    }
  }
  const r = FP.largestRect(grid, gw, gh);
  floorN = { x0: (r.x0 + 1) / gw, y0: (r.y0 + 1) / gh, x1: (r.x1 - 1) / gw, y1: (r.y1 - 1) / gh };

  calibCanvas = [W, H];
  stale = false;
  refreshGeometry();
  calibInfo = n + ' points, error median ' + fit.median.toFixed(2) + 'px rms ' + fit.rms.toFixed(2) + 'px, latency ' + latency + 'ms';
  report('calib', {
    ok: true, points: n, inliers: fit.inliers, medianErrPx: +fit.median.toFixed(2), rmsErrPx: +fit.rms.toFixed(2), canvas: [W, H], latency,
    orientation: { ...orient, text: orientText() }, floor: floorN, homography: Hcam,
  });
}

// how much each pixel brightens with this pattern lit, after dividing out the camera's exposure drift
async function measure(label, pat) {
  toast = label;
  await show(pat);
  const f = await avgSmall(6), inc = new Float32Array(N * 3);
  for (let c = 0; c < 3; c++) {
    const a = [];
    for (let i = 0; i < N; i += 5) if (bgDark[i * 3 + c] > 25) a.push(f[i * 3 + c] / bgDark[i * 3 + c]);
    const g = clamp(a.length ? median(a) : 1, 0.5, 2);
    for (let i = 0; i < N; i++) inc[i * 3 + c] = f[i * 3 + c] / g - bgDark[i * 3 + c];
  }
  return inc;
}

// project five discs at known places, find them with the camera, and see where the map says they are.
// if the map is off (the window changed size, the projector or camera moved a little), fit scale + shift and fix it.
async function checkRegistration() {
  const f = floorPx(), r = clamp(0.2 * Math.min(f.x1 - f.x0, f.y1 - f.y0), 25, 70);
  const spots = [[0.2, 0.3], [0.75, 0.22], [0.5, 0.55], [0.27, 0.82], [0.82, 0.74]].map(([a, b]) => ({ x: f.x0 + a * (f.x1 - f.x0), y: f.y0 + b * (f.y1 - f.y0) }));
  const inc = await measure('checking the map against five known spots', (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#fff';
    for (const sp of spots) { g.beginPath(); g.arc(sp.x, sp.y, r, 0, Math.PI * 2); g.fill(); }
  });
  const m = new Uint8Array(N), labels = new Int32Array(N), queue = new Int32Array(N);
  for (let i = 0; i < N; i++) if (inc[i * 3] + inc[i * 3 + 1] + inc[i * 3 + 2] > 50) m[i] = 1;
  const found = FP.components(m, AW, ah, labels, queue, 15), pairs = [];
  for (const sp of spots) {
    let best = null;
    for (const c of found) {
      const [x, y] = camToProj(c.x, c.y), d = Math.hypot(x - sp.x, y - sp.y);
      if (d < 350 && (!best || d < best.d)) best = { mx: x, my: y, kx: sp.x, ky: sp.y, d };
    }
    if (best) pairs.push(best);
  }
  if (pairs.length < 4) {
    regInfo = 'map check: only ' + pairs.length + ' of 5 spots seen';
    report('registration', { ok: false, seen: pairs.length });
    return;
  }
  const line = (a, b) => {   // b ~ s * a + t
    const n = a.length;
    let sa = 0, sb = 0, saa = 0, sab = 0;
    for (let k = 0; k < n; k++) { sa += a[k]; sb += b[k]; saa += a[k] * a[k]; sab += a[k] * b[k]; }
    const den = n * saa - sa * sa, sc = den > 1e-6 ? (n * sab - sa * sb) / den : 1;
    return { s: sc, t: (sb - sc * sa) / n };
  };
  const fx = line(pairs.map((p) => p.mx), pairs.map((p) => p.kx)), fy = line(pairs.map((p) => p.my), pairs.map((p) => p.ky));
  const before = pairs.reduce((a, p) => a + p.d, 0) / pairs.length;
  const after = Math.sqrt(pairs.reduce((a, p) => a + (fx.s * p.mx + fx.t - p.kx) ** 2 + (fy.s * p.my + fy.t - p.ky) ** 2, 0) / pairs.length);
  const fix = before > 12 && after < 30;
  if (fix) {
    for (let i = 0; i < N; i++) {
      lutX[i] = (fx.s * lutX[i] * W + fx.t) / W;
      lutY[i] = (fy.s * lutY[i] * H + fy.t) / H;
    }
    Hcam = FP.mulH([fx.s, 0, fx.t / W, 0, fy.s, fy.t / H, 0, 0, 1], Hcam);
    floorN = { x0: (fx.s * floorN.x0 * W + fx.t) / W, x1: (fx.s * floorN.x1 * W + fx.t) / W, y0: (fy.s * floorN.y0 * H + fy.t) / H, y1: (fy.s * floorN.y1 * H + fy.t) / H };
    refreshGeometry();
    calibCanvas = [W, H];
    stale = false;
    saveCalibration();
  } else if (before <= 12) {
    stale = false;
    calibCanvas = [W, H];
  }
  regInfo = 'map check: ' + pairs.length + ' spots, off by ' + before.toFixed(0) + 'px' + (fix ? ', corrected (scale ' + fx.s.toFixed(3) + ' x ' + fy.s.toFixed(3) + ', shift ' + fx.t.toFixed(0) + ', ' + fy.t.toFixed(0) + '), now within ' + after.toFixed(0) + 'px' : ', fine');
  report('registration', { ok: true, seen: pairs.length, offPx: +before.toFixed(1), corrected: fix, scale: [+fx.s.toFixed(4), +fy.s.toFixed(4)], shift: [+fx.t.toFixed(1), +fy.t.toFixed(1)], residualPx: +after.toFixed(1) });
}

// the empty floor, projector black: ambient light per pixel and how much each pixel flickers
async function scanEmpty() {
  if (!lutX) throw new Error('calibrate first (c)');
  pattern = null;
  toast = 'scanning the empty floor: stay out of view';
  await sleep(latency + 800);
  const sum = new Float32Array(N * 3), sq = new Float32Array(N * 3);
  for (let k = 0; k < SCAN_FRAMES; k++) {
    await nextFrame();
    grabFrame();
    for (let i = 0; i < N; i++) {
      for (let c = 0; c < 3; c++) { const v = frame[i * 4 + c]; sum[i * 3 + c] += v; sq[i * 3 + c] += v * v; }
    }
  }
  bgDark = new Float32Array(N * 3);
  sigma = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    for (let c = 0; c < 3; c++) {
      const m = sum[i * 3 + c] / SCAN_FRAMES;
      bgDark[i * 3 + c] = m;
      sigma[i] += Math.sqrt(Math.max(0, sq[i * 3 + c] / SCAN_FRAMES - m * m));
    }
  }
  await checkRegistration();

  pt = newTracker();
  skip.fill(0);
  eHold.fill(0);
  fhT.fill(-1e9);
  arrowHist = [];
  people.clear();
  shapes = [];
  persp = null;
  enters = [];
  let sg = 0;
  for (let i = 0; i < N; i++) sg += sigma[i];
  report('scan', { frames: SCAN_FRAMES, meanNoise: +(sg / N).toFixed(2), registration: regInfo });
  toast = stale ? 'the map could not be verified at this window size: press c' : 'ready: walk in slowly';
  await setPattern(solid('#000'));   // the check discs are still on: show black and let the camera catch up
  await sleep(latency + 700);
  snapshot('scan');
}

async function calibrate() {
  if (busy) return;
  busy = true;
  pt = newTracker();
  perspDone = false;
  try { localStorage.removeItem(STORAGE_KEY + '-kdone'); } catch (err) { /* ignore */ }
  try {
    toast = 'calibrating: keep the floor clear';
    await sleep(800);
    await measureLatency();
    const CW = video.videoWidth, CH = video.videoHeight;
    hi.width = CW;
    hi.height = CH;
    solveGeometry(CW, CH, await structuredLight(CW, CH));
    saveCalibration();
    await scanEmpty();
  } catch (err) {
    toast = 'calibration failed: ' + err.message;
    report('calib', { ok: false, error: err.message });
  }
  pattern = null;
  busy = false;
}

async function rescan() {
  if (busy) return;
  busy = true;
  try { await scanEmpty(); } catch (err) { toast = err.message; }
  pattern = null;
  busy = false;
}

// geometry survives a reload, the empty floor does not (it has to be scanned fresh)
function saveCalibration() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      AW, ah, Hcam, floorN, latency, calibInfo, canvas: calibCanvas,
      lutX: Array.from(lutX, (v) => Math.round(v * 65535)), lutY: Array.from(lutY, (v) => Math.round(v * 65535)),
    }));
  } catch (err) { /* private window, or too big */ }
}

function loadCalibration() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!s || s.AW !== AW || s.ah !== ah) return;
    Hcam = s.Hcam;
    calibCanvas = s.canvas || null;
    stale = !!calibCanvas && (calibCanvas[0] !== W || calibCanvas[1] !== H);
    floorN = s.floorN;
    latency = s.latency;
    calibInfo = s.calibInfo + ' (saved)';
    lutX = Float32Array.from(s.lutX, (v) => v / 65535);
    lutY = Float32Array.from(s.lutY, (v) => v / 65535);
    refreshGeometry();
  } catch (err) { /* nothing saved */ }
}

// --- detection -----------------------------------------------------------------------

function ready() { return !!(bgDark && lutX && frame && !stale); }

// which camera pixels the arrow was lighting in the frames we are comparing: the camera sees what was drawn
// `latency` ago, and movement compares with a frame MOTION_LAG_MS earlier. those pixels are not looked at.
function rasterShape(s) {
  const c = Math.cos(s.ang), si = Math.sin(s.ang), hw = s.w / 2, hh = s.h / 2, m = s.m, b2 = (s.band || 0) / 2;
  const [cx, cy] = projToCam(s.cx, s.cy), r = (Math.hypot(hw, hh) + b2 + m) / projPerCam + 2;
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(ah - 1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(AW - 1, Math.ceil(cx + r)); x++) {
      const i = y * AW + x, dx = lutX[i] * W - s.cx, dy = lutY[i] * H - s.cy;
      const lx = Math.abs(dx * c + dy * si), ly = Math.abs(-dx * si + dy * c);
      if (s.kind === 'ring') {
        if (lx <= hw + b2 + m && ly <= hh + b2 + m && !(lx < hw - b2 - m && ly < hh - b2 - m)) X[i] = 1;
      } else if (lx <= hw + m && ly <= hh + m) X[i] = 1;
    }
  }
}

// which camera pixels are lit by something we drew, as the camera sees it: the moving arrow (where it was `latency`
// ago, and a frame back for movement), and the boxes' outlines and labels while they are up and for a moment after.
// those pixels are not looked at, so our own light can never be mistaken for a person.
function buildExclusion(now) {
  X.fill(0);
  excludedPx = 0;
  arrowHist = arrowHist.filter((a) => now - a.t < 2500);
  const t0 = now - latency - MOTION_LAG_MS - EX_PAD_MS, t1 = now - latency + EX_PAD_MS;
  for (const a of arrowHist) {
    if (a.t < t0 || a.t > t1) continue;
    const [cx, cy] = projToCam(a.x, a.y), r = a.r / projPerCam;
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(ah - 1, Math.ceil(cy + r)); y++) {
      for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(AW - 1, Math.ceil(cx + r)); x++) {
        if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) X[y * AW + x] = 1;
      }
    }
  }
  const slack = latency + MOTION_LAG_MS + EX_PAD_MS;
  shapes = shapes.filter((s) => s.t_off === null || now < s.t_off + slack);
  for (const s of shapes) rasterShape(s);
  for (let i = 0; i < N; i++) excludedPx += X[i];
}

function analyse(now) {
  grabFrame();
  const dt = lastAnalysis ? Math.min(0.5, (now - lastAnalysis) / 1000) : 0.033;
  analysisFps += ((1 / Math.max(dt, 0.001)) - analysisFps) * 0.1;
  lastAnalysis = now;
  buildExclusion(now);

  // the camera's exposure drifts as people walk in: per channel, the median of frame / floor over pixels that
  // are neither under the arrow nor near a person
  for (let c = 0; c < 3; c++) {
    let n = 0;
    for (let i = 0; i < N; i += 3) {
      if (X[i] || skip[i]) continue;
      const b = bgDark[i * 3 + c];
      if (b < 25) continue;
      ratios[n++] = frame[i * 4 + c] / b;
    }
    if (n > 150) { const sub = ratios.subarray(0, n); sub.sort(); gain[c] = clamp(sub[n >> 1], 0.5, 2); }
  }
  const ig0 = 1 / gain[0], ig1 = 1 / gain[1], ig2 = 1 / gain[2];

  // this frame, exposure-normalised, goes into the history; the reference for movement is the one ~100 ms back
  const slot = fhHead;
  fhHead = (fhHead + 1) % FRAME_HIST;
  const fn = fhFn[slot];
  fhT[slot] = now;
  let ref = -1, bd = 1e9;
  for (let k = 0; k < FRAME_HIST; k++) {
    const age = now - fhT[k];
    if (k === slot || age < 50 || age > 400) continue;
    if (Math.abs(age - MOTION_LAG_MS) < bd) { bd = Math.abs(age - MOTION_LAG_MS); ref = k; }
  }
  const fr = ref >= 0 ? fhFn[ref] : null;

  // evidence (0..1: how clearly a pixel is not the empty floor) and movement. a person's clothes keep the same
  // ratio to the floor whatever the light, so both are relative. thresholds grow with the pixel's own noise.
  evidencePx = 0;
  shadowPx = 0;
  let strong = 0;
  for (let i = 0; i < N; i++) {
    const j = i * 3, k = i * 4;
    fn[j] = frame[k] * ig0; fn[j + 1] = frame[k + 1] * ig1; fn[j + 2] = frame[k + 2] * ig2;
    if (X[i]) { eHold[i] *= 0.995; e[i] = eHold[i]; mv[i] = 0; sh[i] = 0; continue; }   // under the arrow: don't look, keep what we knew
    const b0 = bgDark[j], b1 = bgDark[j + 1], b2 = bgDark[j + 2];
    const noise = sigma[i] / ((b0 + b1 + b2) / 3 + REL_EPS);
    const d = Math.abs(fn[j] - b0) / (b0 + REL_EPS) + Math.abs(fn[j + 1] - b1) / (b1 + REL_EPS) + Math.abs(fn[j + 2] - b2) / (b2 + REL_EPS);
    const thr = T_REL + K_SIGMA * noise, v = (d - thr) / thr;
    // a shadow, or a patch of light: the floor's own colour, just darker or brighter. it is not a person, and it must
    // not drag one: thrown out of evidence and movement
    if (d > 0.6 * thr && FP.lightingChange(fn[j], fn[j + 1], fn[j + 2], b0, b1, b2)) { e[i] = 0; eHold[i] = 0; mv[i] = 0; sh[i] = 1; shadowPx++; continue; }
    sh[i] = 0;
    e[i] = v <= 0 ? 0 : v >= 1 ? 1 : v;
    eHold[i] = e[i];
    if (e[i] > 0.5) strong++;
    if (e[i] > 0.15) evidencePx++;
    if (fr) {
      const m = Math.abs(fn[j] - fr[j]) / (b0 + REL_EPS) + Math.abs(fn[j + 1] - fr[j + 1]) / (b1 + REL_EPS) + Math.abs(fn[j + 2] - fr[j + 2]) / (b2 + REL_EPS);
      mv[i] = m > T_MOTION + K_SIGMA * 1.414 * noise ? 1 : 0;
    } else mv[i] = 0;
  }
  mv2.fill(0);
  motionPx = 0;
  for (let y = 1; y < ah - 1; y++) {
    for (let x = 1; x < AW - 1; x++) {
      const i = y * AW + x;
      if (mv[i] && mv[i - 1] + mv[i + 1] + mv[i - AW] + mv[i + AW] >= 2) { mv2[i] = 1; motionPx++; }
    }
  }

  // if a big part of the frame is "different", the room's light moved (lamps, exposure): that is not people
  const globalChange = strong > GLOBAL_CHANGE * N;
  if (!globalChange) pt.update(e, mv2, now);
  for (const ev of pt.events.splice(0)) {
    report(ev.type, { id: ev.id });
    if (ev.type === 'enter') enters.push(now);
  }
  enters = enters.filter((t) => now - t < HEALTH_MS);
  const why = enters.length > HEALTH_MAX_ENTERS ? 'too many people appeared in ' + HEALTH_MS / 1000 + ' s (' + enters.length + ')' : globalChange ? 'the room light changed' : '';
  if (why !== unhealthy) report('health', { problem: why || 'ok' });
  unhealthy = why;

  // keep pixels near people out of the exposure estimate and the ambient update
  skip.fill(0);
  const m = Math.ceil(pt.cfg.bodyW * pt.cfg.winBW * 1.3);
  for (const t of pt.tracks) {
    for (let y = Math.max(0, Math.floor(t.y - m)); y <= Math.min(ah - 1, Math.ceil(t.y + m)); y++) {
      for (let x = Math.max(0, Math.floor(t.x - m)); x <= Math.min(AW - 1, Math.ceil(t.x + m)); x++) skip[y * AW + x] = 1;
    }
  }
  // the floor's ambient light follows slow drift (clouds, lamps) wherever nobody is
  if (ADAPT_TAU_S > 0) {
    const a = globalChange ? 0.2 : Math.min(0.05, dt / ADAPT_TAU_S);
    for (let i = 0; i < N; i++) {
      if (skip[i] || X[i] || e[i] > 0.15) continue;
      for (let c = 0; c < 3; c++) {
        const j = i * 3 + c;
        bgDark[j] += a * (fn[j] - bgDark[j]);
      }
    }
  }

  updatePeople(now);
  updatePerspective(now);
}

// --- people: three boxes, choosing, edges, perspective ----------------------------------------

const realBody = () => pt.cfg.bodyW * projPerCam;          // shoulder width in projector px
const bodyPx = () => realBody() * sizeScale;               // ...as drawn (zoomable)
const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// one letter size for every label in every round, set by the longest, and every option the same size: they look alike.
// the option is as wide as its widest text (plus padding), and the letters shrink only if that would be too wide.
let metricsCache = null;
function labelMetrics() {
  const body = bodyPx(), key = body.toFixed(1);
  if (metricsCache && metricsCache.key === key) return metricsCache;
  const all = CHOICES.flat().map((t) => t.toUpperCase());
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

const boxOpts = () => { const m = labelMetrics(); return { dist: BOX_DIST * bodyPx(), w: m.w, h: m.h, clear: BOX_CLEAR * realBody() }; };

// the floor the camera can see, pulled in a little: options anywhere else could not be walked to
function visibleRect() {
  const f = floorPx(), m = EDGE_MARGIN * realBody();
  return { x0: f.x0 + m, y0: f.y0 + m, x1: f.x1 - m, y1: f.y1 - m };
}

// the way a person's body faces, as an angle in floor (projector) space: their walk, or while they stand still and
// turn, the shoulder line (the tracker works it out)
function floorFacing(t) {
  if (t.facing === null || t.facing === undefined || t.unstable) return null;
  const [fx, fy] = toFloor(t.x, t.y), [hx, hy] = toFloor(t.x + Math.cos(t.facing) * 4, t.y + Math.sin(t.facing) * 4);
  return Math.atan2(hy - fy, hx - fx);
}

function addShape(s, now) { s.t_on = now; s.t_off = null; shapes.push(s); return s; }

function showBoxes(P, plan, now) {
  const real = realBody(), m = labelMetrics(), texts = CHOICES[P.round % CHOICES.length];
  P.boxes = plan.boxes.map((b, i) => {
    const box = { ...b, text: texts[i].toUpperCase(), lw: LINE * real, picked: false, progress: 0, inSince: null, shownAt: now, flash: null, aim: 0, fs: m.fs * plan.scale };
    ctx.font = '600 ' + box.fs + 'px ' + FONT;
    ctx.letterSpacing = (box.fs * 0.08) + 'px';
    box.tw = ctx.measureText(box.text).width;
    ctx.letterSpacing = '0px';
    // the band the camera ignores is wide enough for the thickened outline and the sweeping bar as well
    box.ring = addShape({ kind: 'ring', cx: b.x, cy: b.y, ang: 0, w: b.w, h: b.h, band: box.lw * 2.6, m: EX_BOX_MARGIN * real }, now);
    box.label = addShape({ kind: 'solid', cx: b.x, cy: b.y, ang: 0, w: box.tw, h: box.fs * 1.2, m: EX_BOX_MARGIN * real }, now);
    return box;
  });
  P.state = 'boxes';
  P.prompt = null;
  report('boxes', {
    id: P.id, round: P.round, texts, names: plan.names, set: plan.set, scale: +plan.scale.toFixed(2), person: [Math.round(P.pos[0]), Math.round(P.pos[1])],
    boxes: P.boxes.map((b) => ({ x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) })), reachPx: Math.round(SELECT_REACH * real),
  });
}

function removeBoxes(P, now) {
  for (const b of P.boxes) { b.ring.t_off = now; b.label.t_off = now; if (b.flash) b.flash.t_off = now; }
  P.boxes = [];
}

// chosen: the other options go, this one flashes and ripples and says SELECTED. the camera ignores the whole flash
// area (the box plus the room the ripples and the caption need) for as long as it lasts.
function pickBox(P, i, now, how, detail) {
  const real = realBody(), b = P.boxes[i], e = 0.35 * real;
  P.boxes.forEach((o, k) => { if (k !== i) { o.ring.t_off = now; o.label.t_off = now; } });
  b.ring.t_off = now;
  b.label.t_off = now;
  b.flash = addShape({ kind: 'solid', cx: b.x, cy: b.y, ang: 0, w: b.w + 2 * e, h: b.h + 2 * e, m: EX_BOX_MARGIN * real }, now);
  b.picked = true;
  P.boxes = [b];
  P.state = 'picked';
  P.pickedAt = now;
  report('select', { id: P.id, round: P.round, text: b.text, name: b.name, how, ...detail, floor: [Math.round(P.pos[0]), Math.round(P.pos[1])] });
}

// no room for the options anywhere around them: an arrow toward the middle of the floor
function setJam(P, real) {
  if (P.state !== 'turn') report('jam', { id: P.id, pos: [Math.round(P.pos[0]), Math.round(P.pos[1])] });
  P.state = 'turn';
  const f = floorPx(), ang = Math.atan2((f.y0 + f.y1) / 2 - P.pos[1], (f.x0 + f.x1) / 2 - P.pos[0]), dx = Math.cos(ang), dy = Math.sin(ang);
  P.prompt = { x: P.pos[0] + dx * ARROW_AHEAD * real, y: P.pos[1] + dy * ARROW_AHEAD * real, dx, dy, len: ARROW_LEN * bodyPx() };
}

// with the options up: which one are they facing (a preview), walking toward (chosen), or standing on (chosen)?
function chooseBox(P, t, now, dt, real) {
  P.nearest = Infinity;
  // walking toward an option: their movement lines up with its bearing from where they stood, and they have gone far enough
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
  // standing on one: the nearest option within reach of their feet
  let near = -1, nd = Infinity;
  P.boxes.forEach((b, i) => {
    const d = FP.boxDistance(b, P.pos[0], P.pos[1]);
    P.nearest = Math.min(P.nearest, d);
    if (d <= SELECT_REACH * real * (b.inSince !== null ? 1.3 : 1) && d < nd) { nd = d; near = i; }
  });
  // facing one while standing still: a preview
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

function updatePeople(now) {
  const alive = new Set(), real = realBody(), rect = visibleRect();
  for (const t of pt.tracks) {
    if (!t.confirmed) continue;
    alive.add(t.id);
    let P = people.get(t.id);
    if (!P) { P = { id: t.id, state: 'wait', round: 0, boxes: [], prompt: null, pos: [0, 0], heading: null, walkAng: null, standAt: null, stillSince: null, lastT: now, nearest: Infinity, aimIdx: -1 }; people.set(t.id, P); }
    const dt = Math.min(0.2, (now - P.lastT) / 1000);
    P.lastT = now;
    P.pos = toFloor(t.x, t.y);   // perspective-corrected: where their feet are
    P.heading = floorFacing(t);
    P.walkAng = null;
    const sp = Math.hypot(t.vx, t.vy);
    if (t.moving && sp > 0.5) {   // the way they are walking right now (a short window, quicker than the heading)
      const [hx, hy] = toFloor(t.x + t.vx / sp * 4, t.y + t.vy / sp * 4);
      P.walkAng = Math.atan2(hy - P.pos[1], hx - P.pos[0]);
    }
    if (t.moving) P.stillSince = null;
    else { if (P.stillSince === null) P.stillSince = now; P.standAt = [P.pos[0], P.pos[1]]; }   // where they last stood: walks are measured from here
    const still = P.stillSince !== null && now - P.stillSince >= STILL_MS;
    if (persp || unhealthy) {   // calibrating, or tracking is in doubt: show nothing
      if (P.boxes.length) { removeBoxes(P, now); P.state = 'wait'; }
      P.prompt = null;
      continue;
    }

    if (P.state === 'boxes') { chooseBox(P, t, now, dt, real); continue; }
    if (P.state === 'picked') {   // flash, ripples, SELECTED, then three new options from where they stand
      if (now - P.pickedAt < SELECT_SHOW_MS) continue;
      removeBoxes(P, now);
      P.round++;
      P.state = 'wait';   // ...and on to placing the next three in this same frame, if they are still
    }

    // wait / turn: options only once they have stopped
    if (still) {
      const plan = FP.layoutCardinal(P.pos[0], P.pos[1], boxOpts(), rect, { minScale: LAYOUT_MIN_SCALE });
      if (plan) showBoxes(P, plan, now); else setJam(P, real);
    } else if (P.state === 'turn') setJam(P, real);   // walking toward the middle: keep the arrow pointing right
  }
  for (const [id, P] of people) {
    if (alive.has(id)) continue;
    if (P.boxes.length) removeBoxes(P, now);
    people.delete(id);
  }
  placePointers();
}

// the pointer: a small arrow just in front of each person's feet, always, so they know they are being tracked.
// heading if there is one; else the way they first moved; else toward the middle of the floor. shortened (never
// removed) if a box is close ahead. hidden only when tracking is in doubt.
function placePointers() {
  const real = realBody(), lead = clamp(latency / 1000, 0, 0.4), f = floorPx();
  for (const t of pt.tracks) {
    const P = people.get(t.id);
    if (!P) continue;
    P.pointer = null;
    if (!t.confirmed || t.unstable || persp || unhealthy) continue;
    let ang = P.heading;
    const sp = Math.hypot(t.vx, t.vy);
    if (ang === null && sp > 1) {
      const [hx, hy] = toFloor(t.x + t.vx / sp * 4, t.y + t.vy / sp * 4);
      ang = Math.atan2(hy - P.pos[1], hx - P.pos[0]);
    }
    if (ang === null) ang = Math.atan2((f.y0 + f.y1) / 2 - P.pos[1], (f.x0 + f.x1) / 2 - P.pos[0]);
    const dx = Math.cos(ang), dy = Math.sin(ang);
    let [fx, fy] = P.pos;
    if (t.moving) {   // the camera sees them a little late: put the pointer where their feet will be when the light lands
      const [ax, ay] = toFloor(t.x + t.vx * lead, t.y + t.vy * lead), l = Math.hypot(ax - fx, ay - fy), k = l > 0.4 * real ? 0.4 * real / l : 1;
      fx += (ax - fx) * k;
      fy += (ay - fy) * k;
    }
    let to = POINTER_TO * real;
    for (const b of P.boxes) {   // stop short of a box in the way
      if (b.picked) continue;
      for (const [x, y] of FP.boxCorners(b)) {
        const along = (x - fx) * dx + (y - fy) * dy, side = Math.abs(-(x - fx) * dy + (y - fy) * dx);
        if (along > 0 && side < 0.3 * real) to = Math.min(to, along - 0.12 * real);
      }
    }
    const len = Math.max(POINTER_MIN * real, Math.min(POINTER_LEN * bodyPx(), to - 0.45 * real));
    to = Math.max(to, 0.45 * real + len);
    const mid = to - len / 2;
    P.pointer = { x: fx + dx * mid, y: fy + dy * mid, dx, dy, len };
  }
}


// start over: boxes, rounds and tracking all cleared, so a test can be run again
function resetTest() {
  const now = performance.now();
  for (const P of people.values()) if (P.boxes.length) removeBoxes(P, now);
  people.clear();
  pt = newTracker();
  eHold.fill(0);
  arrowHist = [];
  enters = [];
  toast = 'reset: walk in again';
  report('reset', {});
}

// perspective: stand on a cross, hold still; k = 1 - |cross - nadir| / |where the camera put you - nadir|. two crosses,
// on opposite sides of the point under the camera, so a camera that is tilted or off-centre shows up as two different k
function startPerspective() {
  if (!ready() || busy) { toast = 'calibrate first (c), then press p'; return; }
  const f = floorPx(), n = nadir, towards = (x, y) => [n[0] + 0.6 * (x - n[0]), n[1] + 0.6 * (y - n[1])];
  const a = towards(f.x1, f.y0), b = towards(f.x0, f.y1);
  persp = { step: 0, targets: [{ x: a[0], y: a[1] }, { x: b[0], y: b[1] }], ks: [], since: null, shapes: [] };
  addCross(0, performance.now());
  toast = 'perspective: stand on the cross, feet together, hold still';
  report('perspective', { start: true, targets: persp.targets, nadir: n });
}

function addCross(step, now) {
  const T = persp.targets[step], real = realBody(), m = EX_BOX_MARGIN * real;
  persp.shapes = [
    addShape({ kind: 'solid', cx: T.x, cy: T.y, ang: 0, w: 0.9 * real, h: LINE * real, m }, now),
    addShape({ kind: 'solid', cx: T.x, cy: T.y, ang: Math.PI / 2, w: 0.9 * real, h: LINE * real, m }, now),
    addShape({ kind: 'solid', cx: T.x, cy: T.y + 0.62 * real, ang: 0, w: 1.5 * real, h: 0.16 * real, m }, now),
  ];
}

function updatePerspective(now) {
  if (!persp) return;
  const T = persp.targets[persp.step], n = nadir, real = realBody();
  // the camera puts a person on the line from the point under it through where they really stand, but further out
  let best = null;
  for (const t of pt.tracks) {
    if (!t.confirmed) continue;
    const [mx, my] = camToProj(t.x, t.y);
    const along = ((mx - n[0]) * (T.x - n[0]) + (my - n[1]) * (T.y - n[1])) / Math.hypot(T.x - n[0], T.y - n[1]) ** 2;   // how far out, relative to the target
    const off = Math.hypot(mx - (n[0] + along * (T.x - n[0])), my - (n[1] + along * (T.y - n[1])));                      // how far off the line
    if (along > 0.8 && along < 3 && off < 1.5 * real && (!best || off < best.off)) best = { t, mx, my, off };
  }
  if (best && !best.t.moving && best.t.motion < 8) {
    if (persp.since === null) persp.since = now;
    toast = 'perspective: hold still... ' + Math.max(0, (2 - (now - persp.since) / 1000)).toFixed(1) + ' s';
    if (now - persp.since >= 2000) {
      const k = FP.solveK(best.mx, best.my, T.x, T.y, n[0], n[1]);
      persp.ks.push(k);
      report('perspective', { step: persp.step, k: +k.toFixed(3), mapped: [Math.round(best.mx), Math.round(best.my)], target: [Math.round(T.x), Math.round(T.y)] });
      for (const sh of persp.shapes) sh.t_off = now;
      persp.since = null;
      persp.step++;
      if (persp.step < persp.targets.length) {
        addCross(persp.step, now);
        toast = 'good (k ' + k.toFixed(2) + '). now walk to the second cross and hold still';
      } else {
        const mean = persp.ks.reduce((a, v) => a + v, 0) / persp.ks.length, spread = Math.abs(persp.ks[0] - persp.ks[1]);
        setK(mean, true);
        toast = 'perspective measured: k = ' + mean.toFixed(3) + (spread > 0.12 ? '  WARNING: the two crosses disagree by ' + spread.toFixed(2) + ' (is the camera tilted?)' : ' (the two crosses agree within ' + spread.toFixed(2) + ')');
        report('perspective', { done: true, k: +mean.toFixed(3), spread: +spread.toFixed(3) });
        persp = null;
      }
    }
  } else if (persp) persp.since = null;
}

function setK(v, measured) {
  parallax = clamp(v, 0, 0.8);
  if (measured) perspDone = true;
  try {
    localStorage.setItem(STORAGE_KEY + '-k', String(parallax));
    if (measured) localStorage.setItem(STORAGE_KEY + '-kdone', '1');
  } catch (err) { /* ignore */ }
}

// --- drawing: just a white arrow in front of each person ---------------------------------

function drawArrow(g, a, hollow) {
  const L = a.len;
  g.save();
  g.translate(a.x, a.y);
  g.rotate(Math.atan2(a.dy, a.dx));
  g.fillStyle = '#fff';
  g.beginPath();   // pointing along +x: a shaft and a wide head
  g.moveTo(-0.5 * L, -0.09 * L);
  g.lineTo(0.1 * L, -0.09 * L);
  g.lineTo(0.1 * L, -0.28 * L);
  g.lineTo(0.5 * L, 0);
  g.lineTo(0.1 * L, 0.28 * L);
  g.lineTo(0.1 * L, 0.09 * L);
  g.lineTo(-0.5 * L, 0.09 * L);
  g.closePath();
  if (hollow) { g.strokeStyle = '#fff'; g.lineWidth = Math.max(4, L * 0.07); g.lineJoin = 'round'; g.stroke(); } else g.fill();
  g.restore();
}

// an option: a thin rectangle with its label. it fades and grows in; the option you face thickens its outline; a bar sweeps
// round it as you commit; chosen, it floods white, ripples and says SELECTED. every lit pixel is inside the band (or the
// flash area) the camera ignores.
function drawBox(g, b, now, P) {
  const real = realBody(), perim = 2 * (b.w + b.h);
  const a = clamp((now - b.shownAt) / 450, 0, 1), ease = 1 - (1 - a) ** 3, sc = 0.7 + 0.3 * ease;
  g.save();
  g.translate(b.x, b.y);
  g.scale(sc, sc);
  g.lineJoin = 'miter';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '600 ' + b.fs + 'px ' + FONT;
  g.letterSpacing = (b.fs * 0.08) + 'px';
  g.fillStyle = '#fff';
  g.strokeStyle = '#fff';
  if (b.picked) {
    const u = clamp((now - P.pickedAt) / SELECT_SHOW_MS, 0, 1);
    g.globalAlpha = 1 - 0.65 * Math.min(1, u * 1.4);   // floods white, then settles
    g.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
    g.fillStyle = '#000';
    g.fillText(b.text, 0, 0);
    g.strokeStyle = '#fff';
    g.lineWidth = b.lw;
    for (let k = 0; k < 2; k++) {   // two ripples spreading outward
      const v = clamp(u * 1.8 - k * 0.4, 0, 1);
      if (v <= 0 || v >= 1) continue;
      const grow = v * 0.3 * real;
      g.globalAlpha = 1 - v;
      g.strokeRect(-b.w / 2 - grow, -b.h / 2 - grow, b.w + 2 * grow, b.h + 2 * grow);
    }
    g.globalAlpha = clamp(u * 4, 0, 1) * (1 - 0.5 * u);
    g.fillStyle = '#fff';
    g.fillText('SELECTED', 0, -b.h / 2 - 0.13 * real);   // same letter size as everything else
  } else {
    g.globalAlpha = ease;
    g.lineWidth = b.lw * (1 + 1.4 * b.aim);   // facing it: the outline thickens
    g.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
    if (b.progress > 0) {   // the sweep: from the top-left, clockwise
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
  for (const P of people.values()) {
    for (const b of P.boxes) drawBox(ctx, b, now, P);
    if (P.state === 'turn' && P.prompt) {   // the way to turn: a big hollow arrow, breathing
      if (!P.pd) P.pd = { ...P.prompt };
      glide(P.pd, P.prompt, 0.4);
      ctx.globalAlpha = 0.65 + 0.35 * Math.sin(now / 260);
      drawArrow(ctx, P.pd, true);
      ctx.globalAlpha = 1;
      arrowHist.push({ t: now, x: P.pd.x, y: P.pd.y, r: 0.57 * P.pd.len + EX_MARGIN * bodyPx() });
    } else P.pd = null;
    if (P.pointer) {   // the pointer: always there, in front of their feet
      if (!P.pt) P.pt = { ...P.pointer };
      glide(P.pt, P.pointer, 0.5);
      drawArrow(ctx, P.pt, false);
      arrowHist.push({ t: now, x: P.pt.x, y: P.pt.y, r: 0.57 * P.pt.len + EX_MARGIN * bodyPx() });
    } else P.pt = null;
  }
}

// move an arrow's drawn pose toward its target, so it glides between camera frames
function glide(cur, target, k) {
  for (const key of ['x', 'y', 'dx', 'dy', 'len']) cur[key] += (target[key] - cur[key]) * k;
  const l = Math.hypot(cur.dx, cur.dy) || 1;
  cur.dx /= l;
  cur.dy /= l;
}

// --- debug window ----------------------------------------------------------------------

function toggleDebug() {
  if (dbg && !dbg.win.closed) { dbg.win.close(); dbg = null; return; }
  const win = window.open('', 'fp-debug', 'width=1000,height=620');
  if (!win) { toast = 'popup blocked: allow popups for this page, then press d'; return; }
  win.document.title = 'test 04 debug';
  win.document.body.innerHTML = '';
  win.document.body.style.cssText = 'margin:0;background:#111;overflow:hidden';
  const canvas = win.document.createElement('canvas');
  win.document.body.appendChild(canvas);
  dbg = { win, canvas, g: canvas.getContext('2d') };
}

// the camera's view re-drawn in projector orientation: red = differs from the empty floor, green = moving,
// blue = ignored (under the arrow)
function renderAligned() {
  const tw = (thumb.width = 480), th = (thumb.height = Math.max(1, Math.round(480 * H / W)));
  const g = thumb.getContext('2d'), img = g.createImageData(tw, th), d = img.data;
  for (let k = 3; k < d.length; k += 4) d[k] = 255;
  for (let i = 0; i < N; i++) {
    const x = Math.floor(lutX[i] * tw), y = Math.floor(lutY[i] * th);
    if (x < 0 || y < 0 || x >= tw - 2 || y >= th - 2) continue;
    let r = frame[i * 4], gr = frame[i * 4 + 1], b = frame[i * 4 + 2];
    if (X && X[i]) { b = Math.min(255, b * 0.5 + 120); r *= 0.6; gr *= 0.6; }
    else if (sh && sh[i]) { r = r * 0.5 + 90; gr *= 0.4; b = b * 0.5 + 130; }
    else if (mv2 && mv2[i]) { r = 40; gr = 255; b = 60; }
    else if (e && e[i] > 0.15) { r = 140 + 115 * e[i]; gr *= 0.5; b *= 0.5; }
    for (let dy = 0; dy < 3; dy++) {
      for (let dx = 0; dx < 3; dx++) { const o = ((y + dy) * tw + x + dx) * 4; d[o] = r; d[o + 1] = gr; d[o + 2] = b; }
    }
  }
  g.putImageData(img, 0, 0);
}

function drawDebug() {
  if (!dbg) return;
  if (dbg.win.closed) { dbg = null; return; }
  const cw = dbg.win.innerWidth, ch = dbg.win.innerHeight, g = dbg.g;
  if (dbg.canvas.width !== cw || dbg.canvas.height !== ch) { dbg.canvas.width = cw; dbg.canvas.height = ch; }
  g.fillStyle = '#111';
  g.fillRect(0, 0, cw, ch);
  g.font = '12px monospace';
  g.textBaseline = 'top';
  const label = (txt, x, y) => { g.fillStyle = '#9cf'; g.fillText(txt, x, y); };

  // left: the floor in projector orientation once calibrated, otherwise the camera itself, big
  const aligned = !!(lutX && frame);
  const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
  const lw = Math.min(cw * 0.62, (ch - 40) * (aligned ? W / H : vw / vh)), lh = aligned ? lw * H / W : lw * vh / vw, ox = 10, oy = 26;
  const sc = lw / W;
  if (aligned) {
    label('floor, as the projector draws it (red = differs from empty floor, green = moving, blue = ignored where we draw, purple = shadow / patch of light, cyan = usable floor)', ox, 8);
    renderAligned();
    g.drawImage(thumb, ox, oy, lw, lh);
  } else {
    label('camera, live (not calibrated yet)', ox, 8);
    if (video.videoWidth) g.drawImage(video, ox, oy, lw, lh);
  }
  g.strokeStyle = '#555';
  g.strokeRect(ox, oy, lw, lh);
  const f = floorPx();
  if (aligned && f) {
    g.strokeStyle = '#0ff';
    g.strokeRect(ox + f.x0 * sc, oy + f.y0 * sc, (f.x1 - f.x0) * sc, (f.y1 - f.y0) * sc);
  }
  if (aligned && pt) {
    for (const P of people.values()) {   // the boxes, in floor coordinates
      for (const b of P.boxes) {
        const c = FP.boxCorners(b);
        g.strokeStyle = b.picked ? '#0f0' : '#fff';
        g.beginPath();
        c.forEach(([x, y], k) => (k ? g.lineTo(ox + x * sc, oy + y * sc) : g.moveTo(ox + x * sc, oy + y * sc)));
        g.closePath();
        g.stroke();
        g.fillStyle = '#fff';
        g.fillText(b.text + (b.progress > 0 ? ' ' + Math.round(b.progress * 100) + '%' : ''), ox + b.x * sc - 30, oy + b.y * sc - 6);
      }
      if (P.state === 'boxes') {   // what counts as standing on a box: within this reach of the feet
        g.strokeStyle = '#0aa';
        g.setLineDash([4, 4]);
        g.beginPath();
        g.arc(ox + P.pos[0] * sc, oy + P.pos[1] * sc, SELECT_REACH * realBody() * sc, 0, Math.PI * 2);
        g.stroke();
        g.setLineDash([]);
      }
      if (P.pointer) {
        g.strokeStyle = '#0f0';
        g.beginPath();
        g.moveTo(ox + (P.pointer.x - P.pointer.dx * P.pointer.len / 2) * sc, oy + (P.pointer.y - P.pointer.dy * P.pointer.len / 2) * sc);
        g.lineTo(ox + (P.pointer.x + P.pointer.dx * P.pointer.len / 2) * sc, oy + (P.pointer.y + P.pointer.dy * P.pointer.len / 2) * sc);
        g.stroke();
      }
      if (P.prompt) {
        g.strokeStyle = '#ff0';
        g.beginPath();
        g.moveTo(ox + P.pos[0] * sc, oy + P.pos[1] * sc);
        g.lineTo(ox + P.prompt.x * sc, oy + P.prompt.y * sc);
        g.stroke();
      }
    }
    for (const t of pt.tracks) {
      if (!t.confirmed) continue;
      const [fx, fy] = toFloor(t.x, t.y), [rx, ry] = camToProj(t.x, t.y), x = ox + fx * sc, y = oy + fy * sc, R = pt.R * projPerCam * sc;
      g.strokeStyle = '#555';   // where the camera first put them (the homography, assuming feet), and the correction
      g.beginPath();
      g.moveTo(ox + rx * sc, oy + ry * sc);
      g.lineTo(x, y);
      g.stroke();
      g.strokeStyle = '#888';
      g.beginPath();
      g.arc(ox + rx * sc, oy + ry * sc, 4, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = t.unstable ? '#f60' : '#f0f';   // the window, on the corrected (feet) position
      g.beginPath();
      g.arc(x, y, R, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = '#f0f';
      g.fillRect(x - 3, y - 3, 6, 6);
      const P = people.get(t.id);
      g.fillStyle = t.unstable ? '#f60' : '#fff';
      g.fillText('#' + t.id + (t.unstable ? ' BOUNCING ' : ' ') + (P ? P.state + ' round ' + P.round : '') + (t.moving ? ' moving' : ' still'), x + 4, y - R - 14);
    }
    if (persp) {
      g.strokeStyle = '#0ff';
      for (const T of persp.targets) { g.beginPath(); g.arc(ox + T.x * sc, oy + T.y * sc, 8, 0, Math.PI * 2); g.stroke(); }
    }
  }

  // right: the live camera (when it isn't already the big view), what the stripe scan could use, and numbers
  const tx = ox + lw + 14, tw = cw - tx - 8;
  let y = 8;
  if (aligned && video.videoWidth && tw > 80) {
    label('camera, live', tx, y);
    const h2 = tw * vh / vw;
    g.drawImage(video, tx, y + 16, tw, h2);
    y += h2 + 26;
  }
  if (diagCv.width && diagInfo && tw > 80 && !aligned) {
    label('stripe scan: ' + diagInfo, tx, y);
    const h2 = tw * diagCv.height / diagCv.width;
    g.drawImage(diagCv, tx, y + 16, tw, h2);
    y += h2 + 26;
  }
  const nPeople = pt ? pt.tracks.filter((t) => t.confirmed).length : 0;
  const lines = [
    'build ' + BUILD,
    busy ? 'BUSY' : ready() ? 'tracking' : 'not ready',
    toast,
    unhealthy ? 'ARROWS HIDDEN: ' + unhealthy : 'health: ok',
    'people: ' + nPeople + '  evidence px: ' + evidencePx + '  moving px: ' + motionPx + '  ignored px: ' + excludedPx + '  shadow/light px: ' + shadowPx,
    'gain: ' + gain.map((v) => v.toFixed(2)).join(' ') + '  analysis: ' + analysisMs.toFixed(1) + ' ms',
    'perspective k ' + parallax.toFixed(3) + ' ( [ ] by hand, p to measure )' + (parallax > 0.02 ? '  tracked point at 1.3 m means a camera ~' + (1.3 / parallax).toFixed(1) + ' m up' : ''),
    'latency: ' + latency + ' ms   size x' + sizeScale.toFixed(1) + ' ( - = )',
    'floor the camera sees: ' + (floorPx() ? ((floorPx().x1 - floorPx().x0) / realBody()).toFixed(1) + ' x ' + ((floorPx().y1 - floorPx().y0) / realBody()).toFixed(1) + ' body widths' : '-'),
    'body width: ' + (BODY_W * AW).toFixed(0) + ' px of ' + AW,
    'camera ' + video.videoWidth + 'x' + video.videoHeight + '  projector ' + W + 'x' + H,
    stale ? 'MAP STALE: window size changed, press b' : '',
    orientText(),
    calibInfo,
    regInfo,
    'c calibrate  b scan  p perspective  r reset  s snap  f full',
  ];
  g.fillStyle = '#ddd';
  for (const l of lines) {
    for (let s = l; s.length; ) {   // wrap to the column
      let k = s.length;
      while (k > 8 && g.measureText(s.slice(0, k)).width > tw) k--;
      if (y < ch - 4) g.fillText(s.slice(0, k), tx, y);
      y += 15;
      s = s.slice(k);
    }
  }
}

// --- loop ----------------------------------------------------------------------------------

function loop(now) {
  requestAnimationFrame(loop);   // first, so that nothing below can ever stop the loop
  try {
    step(now);
  } catch (err) {
    if (now - lastErr > 2000) {
      lastErr = now;
      report('error', { message: err.message, where: (err.stack || '').split('\n').slice(0, 3).join(' | ') });
    }
  }
}

function step(now) {
  if (newFrame && !busy && video.videoWidth) {
    newFrame = false;
    if (ready()) {
      const t0 = performance.now();
      analyse(now);
      analysisMs += (performance.now() - t0 - analysisMs) * 0.1;
      const trouble = pt.tracks.some((t) => t.unstable) || pt.tracks.filter((t) => t.confirmed).length >= 2 || !!unhealthy;
      if (autoShots < 8 && trouble && now - lastAutoShot > 4000) {
        lastAutoShot = now;
        snapshot('auto' + autoShots++);
        report('autoshot', { n: autoShots, people: pt.tracks.length, problem: unhealthy });
      }
    } else {
      grabFrame();
    }
  }
  draw(now);
  drawDebug();

  if (ready() && now - lastReport > 500) {
    lastReport = now;
    report('frame', {
      evidencePx, motionPx, excludedPx, shadowPx, gain: gain.map((v) => +v.toFixed(2)), ms: +analysisMs.toFixed(1), problem: unhealthy || null,
      people: pt.tracks.filter((t) => t.confirmed).map((t) => {
        const [fx, fy] = toFloor(t.x, t.y);
        let heading = null;
        if (t.facing !== null) { const [hx, hy] = toFloor(t.x + Math.cos(t.facing) * 4, t.y + Math.sin(t.facing) * 4); heading = Math.round(Math.atan2(hy - fy, hx - fx) * 180 / Math.PI); }
        return {
          id: t.id, floor: [Math.round(fx), Math.round(fy)], heading, moving: t.moving, speedBW: +t.speedBW.toFixed(2),
          net: +t.netBW.toFixed(2), straight: +t.straight.toFixed(2), motion: Math.round(t.motion), unstable: t.unstable, mass: Math.round(t.mass), state: (people.get(t.id) || {}).state || null, round: (people.get(t.id) || {}).round,
          elong: +t.elong.toFixed(2), aim: (people.get(t.id) || {}).aimIdx, boxDist: (people.get(t.id) && isFinite(people.get(t.id).nearest)) ? +(people.get(t.id).nearest / realBody()).toFixed(2) : null,
        };
      }),
    });
  }
}

function onVideoFrame() {
  newFrame = true;
  video.requestVideoFrameCallback(onVideoFrame);
}

window.addEventListener('resize', resize);
window.addEventListener('keydown', async (ev) => {
  if (ev.key === 'c') { if (!dbg) toggleDebug(); calibrate(); }
  if (ev.key === 'b') rescan();
  if (ev.key === 'd') toggleDebug();
  if (ev.key === '-') sizeScale = clamp(sizeScale - 0.1, 0.3, 3);
  if (ev.key === '=') sizeScale = clamp(sizeScale + 0.1, 0.3, 3);
  if (ev.key === '[') setK(parallax - PARALLAX_STEP);
  if (ev.key === ']') setK(parallax + PARALLAX_STEP);
  if (ev.key === 'p') startPerspective();
  if (ev.key === 'r') resetTest();
  if (ev.key === 's') { snapshot('manual'); toast = 'snapshot saved'; }
  if (ev.key === 'f') {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen();
  }
  if (ev.key === 'v' && devices.length > 1) {
    deviceIndex = (deviceIndex + 1) % devices.length;
    await startCamera(devices[deviceIndex].deviceId);
  }
});

resize();
requestAnimationFrame(loop);
startCamera().then(() => {
  if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(onVideoFrame);
  else setInterval(() => { newFrame = true; }, 33);
}).catch((err) => {
  toast = 'camera failed: ' + err.message + ' (needs localhost or https)';
});
