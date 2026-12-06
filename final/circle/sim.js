// a fake room, for testing without a camera: a floor, a projector that lights it (after a delay), a camera that
// sees it (rotated / flipped / tilted, noisy, auto-exposure swings) and people who walk on it.
// node only. used by test.js.

const G = require('./geom.js');

function createSim(opts) {
  const o = Object.assign({
    FW: 320, FH: 180,            // the projector, in floor pixels
    CW: 480, CH: 270,            // the camera picture
    angle: Math.PI, flip: false, // how the camera is turned relative to the projector
    scale: 0.72,                 // floor pixels per camera pixel (0.72: the camera sees a bit more than the floor)
    persp: [1.5e-4, -1e-4],      // a little perspective
    latencyMs: 150,              // from "we draw" to "the camera frame shows it"
    noise: 2.5,                  // camera noise (per channel, in levels)
    lightGain: 120,              // how much brighter a lit floor pixel gets
    distort: 0,                  // lens distortion (radial, 0.03 = a typical wide lens)
    bloom: 1,                    // how wide the projected light blurs (box blur radius, floor pixels)
    seed: 7,
  }, opts);
  const { FW, FH, CW, CH } = o;

  // camera pixel -> floor pixel
  const cc = [CW / 2, CH / 2], cf = [FW / 2, FH / 2], ca = Math.cos(o.angle), sa = Math.sin(o.angle), fl = o.flip ? -1 : 1;
  const A = [
    o.scale * ca * fl, -o.scale * sa, 0,
    o.scale * sa * fl, o.scale * ca, 0,
    0, 0, 1,
  ];
  // p_f = cf + A (p_c - cc) / (1 + g dx + h dy)
  const Hcf = [
    A[0], A[1], cf[0] - A[0] * cc[0] - A[1] * cc[1],
    A[3], A[4], cf[1] - A[3] * cc[0] - A[4] * cc[1],
    o.persp[0], o.persp[1], 1 - o.persp[0] * cc[0] - o.persp[1] * cc[1],
  ];
  const Hfc = G.inv3(Hcf);

  const fx = new Float32Array(CW * CH), fy = new Float32Array(CW * CH);
  for (let y = 0; y < CH; y++) {
    for (let x = 0; x < CW; x++) {
      const ux = (x + 0.5 - cc[0]) / (CW / 2), uy = (y + 0.5 - cc[1]) / (CH / 2), k = 1 + o.distort * (ux * ux + uy * uy);
      const p = G.apply(Hcf, cc[0] + (x + 0.5 - cc[0]) * k, cc[1] + (y + 0.5 - cc[1]) * k);
      fx[y * CW + x] = p[0]; fy[y * CW + x] = p[1];
    }
  }

  const rand = G.rng(o.seed);
  const hash = (ix, iy) => { let h = Math.imul(ix * 374761393 + iy * 668265263, 1274126177); h ^= h >>> 13; h = Math.imul(h, 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  function floorBase(ix, iy, out) {   // the floor itself: a soft pattern and a fixed grain
    const v = 105 + 25 * Math.sin(ix / 37) * Math.cos(iy / 29) + (hash(ix, iy) - 0.5) * 12;
    const dim = ix >= 0 && ix < FW && iy >= 0 && iy < FH ? 1 : 0.55;   // outside the projector's area: dimmer
    out[0] = (v + 8) * dim; out[1] = v * dim; out[2] = (v - 10) * dim;
  }

  // the projector's light on the floor, from a scene {shapes}
  const lightCache = new WeakMap();
  function lightOf(scene) {
    if (lightCache.has(scene)) return lightCache.get(scene);
    const L = new Float32Array(FW * FH);
    const put = (x, y, v) => { if (x >= 0 && x < FW && y >= 0 && y < FH && v > L[y * FW + x]) L[y * FW + x] = v; };
    const capsule = (x1, y1, x2, y2, hw, a) => {   // a line of half-width hw
      const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
      for (let y = Math.max(0, Math.floor(Math.min(y1, y2) - hw - 2)); y < Math.min(FH, Math.ceil(Math.max(y1, y2) + hw + 2)); y++) {
        for (let x = Math.max(0, Math.floor(Math.min(x1, x2) - hw - 2)); x < Math.min(FW, Math.ceil(Math.max(x1, x2) + hw + 2)); x++) {
          const t = len2 ? Math.min(1, Math.max(0, ((x + 0.5 - x1) * dx + (y + 0.5 - y1) * dy) / len2)) : 0;
          const d = Math.hypot(x + 0.5 - x1 - t * dx, y + 0.5 - y1 - t * dy);
          put(x, y, Math.min(1, Math.max(0, hw + 0.5 - d)) * a);
        }
      }
    };
    for (const s of scene.shapes) {
      const a = s.a === undefined ? 1 : s.a;
      if (s.k === 'fill') { L.fill(Math.max(s.v, 0)); continue; }
      if (s.k === 'line') { capsule(s.x1, s.y1, s.x2, s.y2, s.w / 2, a); continue; }
      if (s.k === 'arrow') { capsule(s.x1, s.y1, s.x2, s.y2, s.w / 2, a); for (let y = -s.head; y <= s.head; y++) for (let x = -s.head; x <= s.head; x++) if (Math.hypot(x, y) <= s.head * 0.6) put(Math.round(s.x2 + x), Math.round(s.y2 + y), a); continue; }
      if (s.k === 'text') {   // letters cover about half of their box
        for (let y = Math.floor(s.y - s.hh); y < s.y + s.hh; y++) for (let x = Math.floor(s.x - s.hw); x < s.x + s.hw; x++) put(x, y, 0.5 * a);
        continue;
      }
      if (s.k === 'frame') {
        const e = s.inset, w = s.w;
        for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
          const m = Math.min(x, y, FW - 1 - x, FH - 1 - y);
          if (m >= e && m < e + w) L[y * FW + x] = Math.max(L[y * FW + x], a);
        }
        continue;
      }
      const R = (s.k === 'dot' ? s.r : s.r + s.w / 2) + 2;
      for (let y = Math.max(0, Math.floor(s.y - R)); y < Math.min(FH, Math.ceil(s.y + R)); y++) {
        for (let x = Math.max(0, Math.floor(s.x - R)); x < Math.min(FW, Math.ceil(s.x + R)); x++) {
          const d = Math.hypot(x + 0.5 - s.x, y + 0.5 - s.y);
          const cover = s.k === 'dot' ? s.r + 0.5 - d : s.w / 2 + 0.5 - Math.abs(d - s.r);
          put(x, y, Math.min(1, Math.max(0, cover)) * a);
        }
      }
    }
    let B = L;   // projector + camera blur (two passes of a box blur: a soft glow round the light)
    for (let pass = 0; pass < 2; pass++) {
      const out = new Float32Array(FW * FH), r = o.bloom;
      for (let y = 0; y < FH; y++) {
        for (let x = 0; x < FW; x++) {
          let s = 0, c = 0;
          for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx >= 0 && xx < FW && yy >= 0 && yy < FH) { s += B[yy * FW + xx]; c++; }
          }
          out[y * FW + x] = s / c;
        }
      }
      B = out;
    }
    lightCache.set(scene, B);
    return B;
  }

  const shown = [{ t: -1e9, scene: { shapes: [] } }];   // what the projector was told, and when
  const people = [];                                     // {a, b, color, at(t) -> {x, y, theta} or null}
  const patches = [];                                    // bits of floor that look different from some time on (boards after an exposure change, a bag)
  let exposure = () => 1;

  const sim = {
    o, Hcf, Hfc,
    setScene(scene, t) { shown.push({ t, scene }); while (shown.length > 60) shown.shift(); },
    addPerson(p) { people.push(p); return p; },
    addPatch(p) { patches.push(p); return p; },
    setExposure(fn) { exposure = fn; },
    lit(t) {   // the scene the camera sees at time t
      let best = shown[0];
      for (const s of shown) if (s.t <= t - o.latencyMs) best = s;
      return best.scene;
    },
    frame(t) {
      const light = lightOf(sim.lit(t)), data = new Uint8ClampedArray(CW * CH * 4), ex = exposure(t);
      const ps = people.map((p) => ({ p, at: p.at(t) })).filter((q) => q.at);
      const base = [0, 0, 0];
      for (let i = 0; i < CW * CH; i++) {
        const X = fx[i], Y = fy[i], ix = Math.floor(X), iy = Math.floor(Y);
        floorBase(ix, iy, base);
        let r = base[0], g = base[1], b = base[2];
        for (const q of patches) if (t >= q.from && X >= q.x0 && X < q.x1 && Y >= q.y0 && Y < q.y1) { r += q.delta[0]; g += q.delta[1]; b += q.delta[2]; }
        if (ix >= 0 && ix < FW && iy >= 0 && iy < FH) {
          const l = light[iy * FW + ix] * o.lightGain;
          r += l; g += l; b += l;
        }
        for (const q of ps) {
          const dx = X - q.at.x, dy = Y - q.at.y, reach = q.p.reach || 30;
          if (Math.abs(dx) > reach || Math.abs(dy) > reach) continue;
          const c = Math.cos(q.at.theta), s = Math.sin(q.at.theta);
          const along = dx * c + dy * s, across = -dx * s + dy * c;   // shoulders are across the way they face
          if (q.p.parts) {   // a person seen from above: shadow, shoulders, two arms (with gaps), a dark head
            const k = q.p.scale, u = along / k, v = across / k, swing = 5 * Math.sin(q.at.phase || 0);
            const cover = (rho, edge) => Math.min(1, Math.max(0, (1 - rho) * edge + 0.5));
            const paint = (col, a) => { if (a > 0) { r += (col[0] - r) * a; g += (col[1] - g) * a; b += (col[2] - b) * a; } };
            paint([r * 0.8, g * 0.8, b * 0.8], 0.55 * cover(Math.hypot((u + 6) / 15, (v + 3) / 22), 6));   // soft shadow (barely above noise)
            paint(q.p.torso, cover(Math.hypot(u / 10, v / 16), 5 * k / 1.2 * 0.4));
            paint(q.p.sleeve, cover(Math.hypot((u - swing) / 7.5, (v - 21.5) / 4), 3 * k / 1.2 * 0.4));
            paint(q.p.sleeve, cover(Math.hypot((u + swing) / 7.5, (v + 21.5) / 4), 3 * k / 1.2 * 0.4));
            paint(q.p.hair, cover(Math.hypot((u - 1) / 6.5, v / 6.5), 5 * k / 1.2 * 0.4));
          } else {
            const rho = Math.sqrt((along / q.p.b) ** 2 + (across / q.p.a) ** 2);
            const alpha = Math.min(1, Math.max(0, (1 - rho) * q.p.b / 1.2 + 0.5));
            if (alpha > 0) { r += (q.p.color[0] - r) * alpha; g += (q.p.color[1] - g) * alpha; b += (q.p.color[2] - b) * alpha; }
          }
        }
        const n = o.noise * Math.sqrt(6);
        data[i * 4] = r * ex + (rand() + rand() - 1) * n;
        data[i * 4 + 1] = g * ex + (rand() + rand() - 1) * n;
        data[i * 4 + 2] = b * ex + (rand() + rand() - 1) * n;
        data[i * 4 + 3] = 255;
      }
      return { data, w: CW, h: CH };
    },
  };
  return sim;
}

// a person who walks through waypoints [{x, y, t}] (t in seconds from t0), absent before the first and after the last
function walker(waypoints, t0, look) {
  const o = Object.assign({ a: 16, b: 10, color: [60, 55, 80] }, look);
  if (o.parts) Object.assign(o, { scale: o.scale || 1, reach: 40 * (o.scale || 1), torso: o.torso || [150, 140, 135], sleeve: o.sleeve || [110, 70, 60], hair: o.hair || [35, 30, 30] });
  return Object.assign(o, {
    waypoints, t0,
    at(tms) {
      const t = (tms - t0) / 1000, w = waypoints;
      if (t < w[0].t || t > w[w.length - 1].t) return null;
      let k = 0;
      while (k < w.length - 2 && t > w[k + 1].t) k++;
      const a = w[k], b = w[k + 1], u = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
      // facing: the direction of the last segment that moved
      let j = k;
      while (j > 0 && Math.hypot(w[j + 1].x - w[j].x, w[j + 1].y - w[j].y) < 1e-6) j--;
      const theta = Math.atan2(w[j + 1].y - w[j].y, w[j + 1].x - w[j].x);
      const moving = Math.hypot(b.x - a.x, b.y - a.y) > 1e-6 && b.t > a.t;
      const sway = moving ? 0 : 2.2;   // standing people never hold perfectly still
      return { x: a.x + (b.x - a.x) * u + sway * Math.sin(tms / 530), y: a.y + (b.y - a.y) * u + sway * Math.cos(tms / 710), theta, moving, phase: moving ? tms / 180 : 0, vx: moving ? (b.x - a.x) / (b.t - a.t) : 0, vy: moving ? (b.y - a.y) / (b.t - a.t) : 0, segStart: a.t };
    },
  });
}

module.exports = { createSim, walker };
