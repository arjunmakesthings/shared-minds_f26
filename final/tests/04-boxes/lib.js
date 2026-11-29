// lib.js: the maths for test 03, with nothing browser-specific in it so test.js can check it in node.
//  - gray codes (structured-light calibration), homography fit / inverse / product
//  - largest empty rectangle in a grid (the usable floor)
//  - box blur
//  - PeopleTracker: people are body-sized windows that sit on the centre of mass of 'evidence'

(function (root) {
  const FP = {};

  // --- gray code -----------------------------------------------------------------

  FP.grayEncode = (n) => n ^ (n >> 1);
  FP.grayDecode = (g) => {
    let n = g;
    while ((g >>= 1)) n ^= g;
    return n;
  };

  // --- homography ----------------------------------------------------------------

  // P is flat [x, y, u, v, x, y, u, v, ...] for n points. returns h (9 numbers, h8 = 1) so that
  // (u, v) ~ applyH(h, x, y). least squares over every point: normal equations, 8x8 solve.
  FP.fitH = (P, n) => {
    const M = new Float64Array(72);   // 8 rows x (8 + rhs)
    const row = new Float64Array(8);
    const add = (rhs) => {
      for (let i = 0; i < 8; i++) {
        const ri = row[i];
        for (let j = 0; j < 8; j++) M[i * 9 + j] += ri * row[j];
        M[i * 9 + 8] += ri * rhs;
      }
    };
    for (let k = 0; k < n; k++) {
      const x = P[4 * k], y = P[4 * k + 1], u = P[4 * k + 2], v = P[4 * k + 3];
      row[0] = x; row[1] = y; row[2] = 1; row[3] = 0; row[4] = 0; row[5] = 0; row[6] = -u * x; row[7] = -u * y;
      add(u);
      row[0] = 0; row[1] = 0; row[2] = 0; row[3] = x; row[4] = y; row[5] = 1; row[6] = -v * x; row[7] = -v * y;
      add(v);
    }
    for (let c = 0; c < 8; c++) {   // gaussian elimination, partial pivot
      let p = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(M[r * 9 + c]) > Math.abs(M[p * 9 + c])) p = r;
      if (p !== c) for (let j = 0; j < 9; j++) { const t = M[c * 9 + j]; M[c * 9 + j] = M[p * 9 + j]; M[p * 9 + j] = t; }
      const d = M[c * 9 + c];
      if (Math.abs(d) < 1e-12) return null;
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const f = M[r * 9 + c] / d;
        if (!f) continue;
        for (let j = c; j < 9; j++) M[r * 9 + j] -= f * M[c * 9 + j];
      }
    }
    const h = [];
    for (let i = 0; i < 8; i++) h.push(M[i * 9 + 8] / M[i * 9 + i]);
    h.push(1);
    return h;
  };

  FP.applyH = (h, x, y) => {
    const w = h[6] * x + h[7] * y + 1;
    return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
  };

  FP.invertH = (m) => {
    const [a, b, c, d, e, f, g, h, i] = m;
    const adj = [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];
    return adj.map((v) => v / adj[8]);
  };

  // fit, throw away points that sit far from the fit (bad decodes), fit again. su, sv convert the
  // dst units to pixels so the residuals mean something. returns {h, rms, median, inliers}.
  FP.fitHRobust = (P, n, su, sv, iters = 4) => {
    let Q = P, m = n, h = null, rms = 0, med = 0;
    const res = new Float64Array(n);
    for (let it = 0; it < iters; it++) {
      h = FP.fitH(Q, m);
      if (!h) return null;
      for (let k = 0; k < n; k++) {
        const [u, v] = FP.applyH(h, P[4 * k], P[4 * k + 1]);
        res[k] = Math.hypot((u - P[4 * k + 2]) * su, (v - P[4 * k + 3]) * sv);
      }
      med = Float64Array.from(res).sort()[n >> 1];
      const lim = Math.max(2.5 * med, 1.5);
      Q = new Float64Array(4 * n);
      m = 0;
      let sq = 0;
      for (let k = 0; k < n; k++) {
        if (res[k] > lim) continue;
        Q.set(P.subarray(4 * k, 4 * k + 4), 4 * m);
        sq += res[k] * res[k];
        m++;
      }
      rms = Math.sqrt(sq / Math.max(1, m));
    }
    return { h, rms, median: med, inliers: m };
  };

  // --- largest empty rectangle -----------------------------------------------------

  // largest axis-aligned rectangle of 1s in a gw x gh grid. returns {x0, y0, x1, y1, area}, x1 / y1 exclusive.
  FP.largestRect = (g, gw, gh) => {
    const hts = new Int32Array(gw);
    let best = { area: 0, x0: 0, y0: 0, x1: 0, y1: 0 };
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) hts[x] = g[y * gw + x] ? hts[x] + 1 : 0;
      const st = [];
      for (let x = 0; x <= gw; x++) {
        const cur = x === gw ? 0 : hts[x];
        while (st.length && hts[st[st.length - 1]] >= cur) {
          const hh = hts[st.pop()];
          const left = st.length ? st[st.length - 1] + 1 : 0;
          if (hh * (x - left) > best.area) best = { area: hh * (x - left), x0: left, x1: x, y0: y - hh + 1, y1: y + 1 };
        }
        st.push(x);
      }
    }
    return best;
  };

  // 4-connected components of mask (w x h). labels (Int32Array) and queue (Int32Array) are scratch the caller
  // owns. components smaller than minArea are labelled -1 and left out. centroids are in pixel-centre coordinates.
  FP.components = (mask, w, h, labels, queue, minArea) => {
    labels.fill(0);
    const comps = [];
    let id = 0;
    for (let s = 0; s < w * h; s++) {
      if (!mask[s] || labels[s]) continue;
      id++;
      let head = 0, tail = 0, sx = 0, sy = 0, x0 = w, x1 = -1, y0 = h, y1 = -1;
      queue[tail++] = s;
      labels[s] = id;
      while (head < tail) {
        const p = queue[head++], x = p % w, y = (p / w) | 0;
        sx += x; sy += y;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (x > 0 && mask[p - 1] && !labels[p - 1]) { labels[p - 1] = id; queue[tail++] = p - 1; }
        if (x < w - 1 && mask[p + 1] && !labels[p + 1]) { labels[p + 1] = id; queue[tail++] = p + 1; }
        if (y > 0 && mask[p - w] && !labels[p - w]) { labels[p - w] = id; queue[tail++] = p - w; }
        if (y < h - 1 && mask[p + w] && !labels[p + w]) { labels[p + w] = id; queue[tail++] = p + w; }
      }
      if (tail >= minArea) comps.push({ id, area: tail, x: sx / tail + 0.5, y: sy / tail + 0.5, x0, x1, y0, y1 });
      else for (let k = 0; k < tail; k++) labels[queue[k]] = -1;
    }
    return comps;
  };

  // --- shadows --------------------------------------------------------------------------------

  // is this pixel just "the floor, but darker or brighter"? a shadow, or a patch of light, scales the floor's colour
  // evenly: the ratio of frame to empty floor is about the same in r, g and b. a person's clothes don't: a gray shirt on
  // an orange floor, jeans, black trousers, a white top all have unequal ratios. f* = this frame (exposure-normalised),
  // b* = the empty floor. dark deep shadows (below 45% of the floor) are not trusted as shadows: black clothes live there.
  FP.lightingChange = (f0, f1, f2, b0, b1, b2) => {
    if (b0 < 25 || b1 < 25 || b2 < 25) return false;
    const r0 = f0 / b0, r1 = f1 / b1, r2 = f2 / b2, m = (r0 + r1 + r2) / 3, spread = Math.max(r0, r1, r2) - Math.min(r0, r1, r2);
    return Math.abs(m - 1) >= 0.06 && m >= 0.45 && m <= 1.6 && spread <= 0.08 + 0.12 * Math.abs(m - 1);
  };

  // --- perspective ---------------------------------------------------------------------
  //
  // the camera is a pinhole looking straight down from height Hc. a floor point at distance r from the point
  // directly under it lands at image radius f * r / Hc. a person's centre of mass is at height h, so it lands at
  // f * r / (Hc - h): the homography, which assumes everything is on the floor, puts it at r * Hc / (Hc - h),
  // further out. so with k = h / Hc:  mapped = nadir + (true - nadir) / (1 - k),  true = nadir + (mapped - nadir) * (1 - k).
  // somebody standing to the right appears even further right, by an amount that grows with the distance.
  FP.unproject = (mx, my, nx, ny, k) => [nx + (mx - nx) * (1 - k), ny + (my - ny) * (1 - k)];

  // k from one measurement: where a person stood (tx, ty), where the camera put them (mx, my), nadir (nx, ny)
  FP.solveK = (mx, my, tx, ty, nx, ny) => {
    const rm = Math.hypot(mx - nx, my - ny), rt = Math.hypot(tx - nx, ty - ny);
    return rm > 1e-6 ? Math.min(0.8, Math.max(0, 1 - rt / rm)) : 0;
  };

  // --- options on the floor ---------------------------------------------------------------

  FP.boxCorners = (b) => {
    const c = Math.cos(b.ang), s = Math.sin(b.ang);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, d]) => [b.x + a * b.w / 2 * c - d * b.h / 2 * s, b.y + a * b.w / 2 * s + d * b.h / 2 * c]);
  };

  // do two rotated rectangles overlap (separating axis test), with `gap` of clearance required
  FP.boxesOverlap = (a, b, gap = 0) => {
    const grow = (q) => ({ ...q, w: q.w + gap, h: q.h + gap });
    const A = FP.boxCorners(grow(a)), B = FP.boxCorners(grow(b));
    for (const P of [A, B]) {
      for (let i = 0; i < 2; i++) {
        const ex = P[i + 1][0] - P[i][0], ey = P[i + 1][1] - P[i][1], nx = -ey, ny = ex;
        const pr = (Q) => Q.map((p) => p[0] * nx + p[1] * ny);
        const pa = pr(A), pb = pr(B);
        if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return false;
      }
    }
    return true;
  };

  // options at fixed compass points around a person at (px, py): top, left, right, in screen coordinates (y down), all text
  // upright. so to choose one a person has to turn to face it. near a wall a direction with no room is swapped for the
  // opposite one (top, left, right -> bottom, left, right ...), and a box squeezes toward the person (never closer than
  // o.clear to its nearest corner) before giving up. the whole set zooms out (size and distance together) down to minScale.
  // returns {boxes, names, scale, set} or null if nothing fits.
  FP.layoutCardinal = (px, py, o, rect, opt = {}) => {
    const minScale = opt.minScale === undefined ? 0.6 : opt.minScale;
    const U = { top: [0, -1], left: [-1, 0], right: [1, 0], bottom: [0, 1] };
    const sets = opt.sets || [['top', 'left', 'right'], ['bottom', 'left', 'right'], ['top', 'left', 'bottom'], ['top', 'right', 'bottom']];
    const place = (name, s) => {
      const u = U[name];
      for (let d = o.dist * s; d >= 0.3 * o.dist * s; d -= 0.04 * o.dist) {
        const b = { x: px + u[0] * d, y: py + u[1] * d, ang: 0, w: o.w * s, h: o.h * s, name };
        const cs = FP.boxCorners(b);
        if (cs.some(([x, y]) => Math.hypot(x - px, y - py) < o.clear)) return null;   // too close to the person: no room this way
        if (cs.every(([x, y]) => x >= rect.x0 && x <= rect.x1 && y >= rect.y0 && y <= rect.y1)) return b;
      }
      return null;
    };
    for (let k = 0; k < sets.length; k++) {
      for (let s = 1; s >= minScale - 1e-9; s -= 0.05) {
        const boxes = sets[k].map((n) => place(n, s));
        if (boxes.every(Boolean)) return { boxes, names: sets[k], scale: s, set: k };
      }
    }
    return null;
  };

  // distance from a point to the rectangle (0 inside it): how far a person's feet are from standing on a box
  FP.boxDistance = (b, x, y) => {
    const c = Math.cos(b.ang), s = Math.sin(b.ang), dx = x - b.x, dy = y - b.y;
    return Math.hypot(Math.max(0, Math.abs(dx * c + dy * s) - b.w / 2), Math.max(0, Math.abs(-dx * s + dy * c) - b.h / 2));
  };

  FP.mulH = (a, b) => {   // the homography "b, then a"
    const r = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]);
    return r.map((v) => v / r[8]);
  };

  // --- box blur --------------------------------------------------------------------

  // mean over a (2r+1) square, zero outside. float32 in, float32 out, tmp is scratch. O(pixels).
  FP.boxBlur = (src, dst, tmp, w, h, r) => {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let s = 0;
      for (let x = 0; x <= r && x < w; x++) s += src[row + x];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = s;
        if (x + r + 1 < w) s += src[row + x + r + 1];
        if (x - r >= 0) s -= src[row + x - r];
      }
    }
    const k = 1 / ((2 * r + 1) * (2 * r + 1));
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = 0; y <= r && y < h; y++) s += tmp[y * w + x];
      for (let y = 0; y < h; y++) {
        dst[y * w + x] = s * k;
        if (y + r + 1 < h) s += tmp[(y + r + 1) * w + x];
        if (y - r >= 0) s -= tmp[(y - r) * w + x];
      }
    }
  };

  // --- people ------------------------------------------------------------------------

  // input each frame: e = evidence that a pixel is not the empty floor (0..1, float32), mv = 1 where there is
  // movement (uint8). a person is NOT a blob: it is a body-sized window (radius winBW * bodyW) that sits on
  // the evidence-weighted centre of mass of what is inside it. a head, two shoulders and a hand, each a separate
  // fragment of evidence, are all inside one window, so they can't become several people. a new person starts
  // only at a body-sized peak of smoothed evidence that has movement in it, so leftovers never start one.
  // units are the frame's own pixels; speeds are in body widths per second, so camera height doesn't matter.
  FP.PeopleTracker = class {
    constructor(w, h, cfg) {
      this.w = w;
      this.h = h;
      this.cfg = Object.assign({
        bodyW: 30,          // shoulder width, px
        winBW: 0.8,         // window radius, in body widths
        blurBW: 0.18,       // smoothing radius for finding new people, in body widths
        suppBW: 1.3,        // no new person this close (body widths) to an existing one
        massMin: 0.06,      // evidence (as a share of the window's area) a person needs to still count as seen
        birthS: 0.25,       // smoothed evidence needed to start a person
        birthMotion: 0.03,  // ...and this share of the smoothing window must be moving
        confirmHits: 5,
        absentMs: 1500,     // unseen this long and the person has left
        histMs: 1200,       // heading and bouncing are judged over this much history
        velMs: 450,         // the velocity used to predict where a person will be uses only this much
        posAlpha: 0.6,
        velAlpha: 0.5,
        motionMin: 15,      // moving pixels in the window (smoothed) before the person counts as moving at all
        minSpanMs: 700,     // no heading until a person has been followed this long
        moveNetBW: 0.3,     // walked at least this far (body widths) over the history = moving, and the heading is that way
        stillNetBW: 0.15,   // ...below this = standing still, the heading is kept
        straightMin: 0.5,   // net distance / path length: a heading is only trusted if the path is this straight
        bounceBW: 1.0,      // moved this much path per second (body widths)...
        bounceStraight: 0.35, // ...along a path this crooked...
        bounceHoldMs: 400,  // ...for this long = bouncing: the track is flagged unstable and the heading frozen
        dirBlend: 0.25,     // how fast the heading follows while moving
        elongMin: 1.35,     // the body's shape must be at least this elongated (long axis / short axis, as variances) to read a facing from it
        faceBlend: 0.2,     // how fast the facing follows the shoulder line while standing still
        maxBirths: 3,
      }, cfg);
      const n = w * h;
      this.S = new Float32Array(n);
      this.Sm = new Float32Array(n);
      this.mvF = new Float32Array(n);
      this.tmp = new Float32Array(n);
      this.tracks = [];
      this.events = [];
      this.nextId = 1;
      this.lastT = 0;
    }

    get R() { return this.cfg.winBW * this.cfg.bodyW; }

    // evidence-weighted centre of mass inside a disc
    _window(e, cx, cy) {
      const w = this.w, h = this.h, R = this.R, R2 = R * R;
      let m = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
      for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(h - 1, Math.ceil(cy + R)); y++) {
        for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(w - 1, Math.ceil(cx + R)); x++) {
          const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
          if (dx * dx + dy * dy > R2) continue;
          const v = e[y * w + x];
          if (v < 0.15) continue;
          const px = x + 0.5, py = y + 0.5;
          m += v; sx += v * px; sy += v * py; sxx += v * px * px; syy += v * py * py; sxy += v * px * py;
        }
      }
      if (m <= 0) return { m: 0, x: cx, y: cy, cxx: 0, cyy: 0, cxy: 0 };
      const mx = sx / m, my = sy / m;
      return { m, x: mx, y: my, cxx: sxx / m - mx * mx, cyy: syy / m - my * my, cxy: sxy / m - mx * my };   // centre of mass and spread
    }

    _clear(S, cx, cy, r) {
      const w = this.w, h = this.h;
      for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, Math.ceil(cy + r)); y++) {
        for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++) S[y * w + x] = 0;
      }
    }

    update(e, mv, now) {
      const c = this.cfg, w = this.w, h = this.h, T = this.tracks, R = this.R, R2 = R * R;
      const dt = this.lastT ? Math.min(0.5, Math.max(0.001, (now - this.lastT) / 1000)) : 0.033;
      this.lastT = now;
      const massMin = c.massMin * Math.PI * R2;
      for (const t of T) { t.px = t.x + t.vx * dt; t.py = t.y + t.vy * dt; }

      // 1. every bit of evidence goes to the nearest person within a window's reach
      if (T.length) {
        const acc = T.map(() => ({ m: 0, sx: 0, sy: 0 }));
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const v = e[y * w + x];
            if (v < 0.15) continue;
            let b = -1, bd = R2;
            for (let k = 0; k < T.length; k++) {
              const dx = x + 0.5 - T[k].px, dy = y + 0.5 - T[k].py, d = dx * dx + dy * dy;
              if (d < bd) { bd = d; b = k; }
            }
            if (b >= 0) { acc[b].m += v; acc[b].sx += v * (x + 0.5); acc[b].sy += v * (y + 0.5); }
          }
        }
        // 2. each window slides onto its centre of mass (twice, so a fast walker is caught)
        for (let k = 0; k < T.length; k++) {
          const t = T[k], a = acc[k];
          let m = 0, cx = t.px, cy = t.py, shape = null;
          if (a.m > 0) {
            m = a.m; cx = a.sx / a.m; cy = a.sy / a.m;
            for (let it = 0; it < 2; it++) {
              const win = this._window(e, cx, cy);
              if (win.m > 0) { m = win.m; cx = win.x; cy = win.y; shape = win; }
            }
          }
          if (m >= massMin) this._hit(t, cx, cy, m, this._motion(mv, cx, cy), now, shape); else this._miss(t, now);
        }
      }

      // 3. new people: body-sized peaks of smoothed evidence, with movement in them, away from everyone we have
      const r = Math.max(1, Math.round(c.blurBW * c.bodyW));
      for (let i = 0; i < w * h; i++) this.mvF[i] = mv[i];
      FP.boxBlur(e, this.S, this.tmp, w, h, r);
      FP.boxBlur(this.mvF, this.Sm, this.tmp, w, h, r);
      const supp = c.suppBW * c.bodyW;
      for (const t of T) if (!t.dead) this._clear(this.S, t.x, t.y, supp);
      for (let b = 0, tries = 0; b < c.maxBirths && tries < 12; tries++) {
        let bi = -1, bv = c.birthS;
        for (let i = 0; i < w * h; i++) if (this.S[i] > bv) { bv = this.S[i]; bi = i; }
        if (bi < 0) break;
        const px = (bi % w) + 0.5, py = Math.floor(bi / w) + 0.5;
        this._clear(this.S, px, py, supp);
        if (this.Sm[bi] < c.birthMotion) continue;
        let win = this._window(e, px, py);
        for (let it = 0; it < 2 && win.m > 0; it++) win = this._window(e, win.x, win.y);
        if (win.m < massMin) continue;
        T.push({
          id: this.nextId++, x: win.x, y: win.y, px: win.x, py: win.y, vx: 0, vy: 0, mass: win.m, motion: 0, hits: 1, confirmed: false,
          lastSeen: now, hist: [{ t: now, x: win.x, y: win.y }], moving: false, dir: null, facing: null, elong: 0, speedBW: 0, netBW: 0, straight: 1, bounceMs: 0, unstable: false, lastHeadingT: now, dead: false,
        });
        this._clear(this.S, win.x, win.y, supp);
        b++;
      }

      // 4. two windows that ended up on the same body are one person: keep the older
      for (let i = 0; i < T.length; i++) {
        for (let j = i + 1; j < T.length; j++) {
          if (T[i].dead || T[j].dead) continue;
          if (Math.hypot(T[i].x - T[j].x, T[i].y - T[j].y) < 0.5 * c.bodyW) {
            const gone = T[i].id > T[j].id ? T[i] : T[j];
            gone.dead = true;
            if (gone.confirmed) this.events.push({ type: 'leave', id: gone.id });
          }
        }
      }
      this.tracks = T.filter((t) => !t.dead);
    }

    // moving pixels inside a window
    _motion(mv, cx, cy) {
      const w = this.w, h = this.h, R = this.R, R2 = R * R;
      let n = 0;
      for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(h - 1, Math.ceil(cy + R)); y++) {
        for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(w - 1, Math.ceil(cx + R)); x++) {
          const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
          if (dx * dx + dy * dy <= R2 && mv[y * w + x]) n++;
        }
      }
      return n;
    }

    _hit(t, cx, cy, m, mo, now, shape) {
      const c = this.cfg;
      t.motion += 0.3 * (mo - t.motion);
      t.x = t.px + c.posAlpha * (cx - t.px);
      t.y = t.py + c.posAlpha * (cy - t.py);
      t.mass += 0.2 * (m - t.mass);
      t.hits++;
      t.lastSeen = now;
      t.hist.push({ t: now, x: t.x, y: t.y });
      while (t.hist.length > 2 && now - t.hist[0].t > c.histMs) t.hist.shift();
      let o = t.hist[0];
      for (const s of t.hist) if (now - s.t <= c.velMs) { o = s; break; }   // the short window, for prediction only
      const vs = (now - o.t) / 1000;
      if (vs >= 0.25) {
        t.vx += c.velAlpha * ((t.x - o.x) / vs - t.vx);
        t.vy += c.velAlpha * ((t.y - o.y) / vs - t.vy);
      }
      if (!t.confirmed && t.hits >= c.confirmHits) {
        t.confirmed = true;
        this.events.push({ type: 'enter', id: t.id });
      }
      this._heading(t, now);
      this._orient(t, shape);
    }

    _miss(t, now) {
      if (!t.confirmed) { t.dead = true; return; }
      t.x = t.px; t.y = t.py;   // coast
      t.motion *= 0.8;
      t.vx *= 0.85; t.vy *= 0.85;
      if (now - t.lastSeen > this.cfg.absentMs) {
        t.dead = true;
        this.events.push({ type: 'leave', id: t.id });
      }
    }

    // which way the body faces. walking: the way they walk. standing still (turning on the spot): the shoulder line, which
    // is the long axis of the body's shape seen from above; the facing is perpendicular to it. that leaves two answers
    // (front and back), so take the one nearer to where they were facing a moment ago: a turn is continuous, so it never flips.
    _orient(t, shape) {
      const c = this.cfg;
      if (t.dir && t.facing === null) t.facing = Math.atan2(t.dir.y, t.dir.x);
      if (t.moving && t.dir) { t.facing = Math.atan2(t.dir.y, t.dir.x); return; }
      if (t.facing === null || !shape || shape.m <= 0) return;
      const tr = shape.cxx + shape.cyy, det = Math.sqrt(((shape.cxx - shape.cyy) / 2) ** 2 + shape.cxy ** 2), l1 = tr / 2 + det, l2 = tr / 2 - det;
      t.elong = l2 > 1e-6 ? l1 / l2 : 99;
      if (t.elong < c.elongMin) return;
      const axis = 0.5 * Math.atan2(2 * shape.cxy, shape.cxx - shape.cyy), wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
      let cand = axis + Math.PI / 2;
      if (Math.abs(wrap(cand - t.facing)) > Math.PI / 2) cand += Math.PI;
      const b = c.faceBlend;
      t.facing = Math.atan2(Math.sin(t.facing) * (1 - b) + Math.sin(cand) * b, Math.cos(t.facing) * (1 - b) + Math.cos(cand) * b);
    }

    // heading comes from where the person got to over the last ~1.2 s, not from instant velocity: a centre of
    // mass jitters by a pixel or two, which is nothing next to a long walk but everything next to a slow one.
    // and a path that covers a lot of ground without going anywhere is bouncing: that is an error, not a person.
    _heading(t, now) {
      const c = this.cfg, H = t.hist, first = H[0], span = (now - first.t) / 1000, dtMs = now - t.lastHeadingT;
      t.lastHeadingT = now;
      let path = 0, lx = first.x, ly = first.y, lt = first.t;
      for (let k = 1; k < H.length; k++) {   // path length, sampled no faster than every 80 ms
        if (H[k].t - lt < 80) continue;
        path += Math.hypot(H[k].x - lx, H[k].y - ly);
        lx = H[k].x; ly = H[k].y; lt = H[k].t;
      }
      const nx = t.x - first.x, ny = t.y - first.y, net = Math.hypot(nx, ny);
      const long = span * 1000 >= c.minSpanMs;
      t.netBW = net / c.bodyW;
      t.speedBW = long ? net / span / c.bodyW : 0;
      t.straight = path > 1e-6 ? net / path : 1;
      const bouncing = long && path / span / c.bodyW > c.bounceBW && t.straight < c.bounceStraight;
      t.bounceMs = bouncing ? Math.min(2 * c.bounceHoldMs, t.bounceMs + dtMs) : Math.max(0, t.bounceMs - 2 * dtMs);
      t.unstable = t.bounceMs > c.bounceHoldMs;
      // standing still shows no movement in the picture, whatever the centre of mass does: a person who isn't
      // moving in the picture can't change heading, and can't be "moving"
      const alive = t.motion >= c.motionMin;
      if (long && alive && !t.unstable && t.netBW >= c.moveNetBW && t.straight >= c.straightMin) {
        t.moving = true;
        const ux = nx / net, uy = ny / net;
        if (!t.dir) t.dir = { x: ux, y: uy };
        else {
          const dx = t.dir.x + (ux - t.dir.x) * c.dirBlend, dy = t.dir.y + (uy - t.dir.y) * c.dirBlend, l = Math.hypot(dx, dy) || 1;
          t.dir = { x: dx / l, y: dy / l };
        }
      } else if (t.netBW < c.stillNetBW || !alive) {
        t.moving = false;   // standing still: the heading stays what it was
      }
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = FP;
  else root.FP = FP;
})(typeof window !== 'undefined' ? window : globalThis);
