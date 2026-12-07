// the whole system as a state machine: feed it camera frames, it tells you what the projector should show.
// no browser, no timers, no randomness: time comes in with each frame, so the simulator can test all of it.
//
// what it does by itself, in order (nothing for you to set):
//   settling     the projector shows black; wait for the camera's auto exposure to settle, remember the black floor.
//   delay        flash the whole floor white and black, measure how long the light takes to reach the camera
//                (projector + camera + software). this is the time we need to know to ignore our own light correctly.
//   locating     show 24 dots one at a time, find each in the camera, fit the projector -> camera mapping.
//                this also finds out by itself whether the camera is flipped, rotated or looks at only part of the floor.
//   scanning     with the projector black: average 40 frames of the empty floor, and how noisy each pixel is.
//   tracking     from then on every camera frame is warped into projector space ("floor space"), compared with the
//                empty floor, and what is left, minus the light we ourselves put there, is people.
// a change of projector window size (fullscreen) starts it all again; a big lighting change re-scans the floor.
//
// floor space = projector pixels, scaled to FW wide (FH from the aspect of the projector window). everything
// (tracking, circles, the debug picture) is in floor space, so a circle at (x, y) is a circle at (x, y) on the floor.

(function (root) {
  'use strict';
  const need = (name, file) => (typeof require !== 'undefined' ? require(file) : root[name]);
  const G = need('GEOM', './geom.js'), V = need('VISION', './vision.js'), TR = need('TRACKER', './tracker.js'), GAME = need('GAME', './game.js'), SET = need('SETTINGS', './settings.js');

  function createController(opts) {
    const cfg = Object.assign({
      FW: 320,
      tLo: 32, kSd: 4.5, strongMul: 1.7,   // how different from the empty floor a pixel must be (sum of |r|+|g|+|b|)
      minArea: 90, minStrong: 12,          // smallest blob (floor pixels) that can be a person
      minContrast: 70,                     // a new person must differ from the empty floor this much on average (settings.md: person contrast)
      ghostMs: 6000,                       // a faint blob that never moves for 6 s is a ghost (anything else: settings.md, still seconds)
      mergeK: 1.4,                         // a small piece closer than this many body radii to a bigger blob is part of it
      scanFrames: 40,
      ringK: 1.0,                          // circle radius = this times the distance to the body's farthest point (arms included)
      dotCols: 6, dotRows: 4,
      splitK: 1.9,                         // a blob this many times the size of one person is several people (high: better one circle too few than two too many)
      game: {},                            // options for game.js
      maxBlobs: 7, maxBirths: 5,           // this many blobs at once, or new people within 2 s, is an error rather than a crowd
      maxJumps: 20,                        // this many "impossible jumps" (a blob too far from anyone for a human to have got there) in 1 s is an error too
      maxGapMs: 1500,                      // no camera picture for this long (page throttled, camera asleep): what we knew is stale, start tracking afresh
      maxPeople: 8,                        // never follow more people than this (the weakest are dropped)
      noIgnore: false,                     // (tests only) do not ignore our own light
    }, opts);

    const S = {
      cfg, phase: 'waiting for the floor page', msg: '', t: 0, phaseT: 0,
      floor: { connected: false, w: 0, h: 0, lastSeen: -1e9 },
      FW: cfg.FW, FH: Math.round(cfg.FW * 9 / 16), CW: 0, CH: 0,
      scene: { FW: cfg.FW, FH: Math.round(cfg.FW * 9 / 16), shapes: [] }, sceneSeq: 0, sceneT: 0,
      lag: 300, lagTol: 100, lagValues: [],
      calErr: 1, hfc: null, hcf: null, lut: null, coverage: 0, inliers: 0, dots: [], dotNow: null,
      steps: { settle: '', delay: '', locate: '', scan: '' },
      gain: [1, 1, 1], fgFrac: 0, fps: 0, hot: 0, lastScanAt: -1e9, sizeUsed: null, sizeChangedAt: 0,
      attempt: 0, lit: [], noise: 0, calibrations: 0, holdSettle: false, needExposure: null, events: [], birthTimes: [], lastBorn: 0, stormUntil: 0, storms: [], jumpTimes: [], lastJumps: 0, gapMs: 0,
    };
    let tracker = TR.createTracker({ minContrast: cfg.minContrast });
    S.tracker = tracker;
    const game = GAME.createGame(cfg.game);
    S.areaSamples = []; S.refArea = 0; S.extSamples = []; S.refExt = 0;   // how big one person is (learned from people seen alone)
    S.fakes = []; S.obey = true; S.typicalR = 0;        // pretend people, for testing (they walk along the arrows)
    S.people = []; S.gameInfo = { state: 'idle' };
    S.settings = {};                                    // what settings.md says (in projector pixels); see settings.js

    // the look (from settings.md, in projector pixels) in floor pixels, which is what everything here is measured in
    function floorStyle() {
      const d = Object.assign({}, SET.DEFAULTS, S.settings), k = S.FW / Math.max(1, S.floor.w || S.FW), px = (v) => Math.max(0.2, v * k);
      return { circleScale: d.circleSize / 100, circleW: px(d.circleWidth), lineW: px(d.lineWidth), arrowW: px(d.arrowWidth), arrowHead: px(d.arrowSize), frameW: px(d.frameWidth), inset: Math.max(0.5, d.frameInset * k),
        fontPx: px(d.fontSize), fontFamily: d.googleFont ? '"' + d.googleFont + '", ' + d.font : d.font, fontWeight: d.fontWeight, baseMs: d.questionBase * 1000, perWordMs: d.perWord * 1000, resetMs: d.resetSeconds * 1000 };
    }

    // --- small helpers ---------------------------------------------------------------------------

    const weightNumber = (w) => (/^\d+$/.test(String(w)) ? +w : /bold/i.test(String(w)) ? 700 : 400);
    function show(shapes, t) {
      const gf = S.settings && S.settings.googleFont;   // a Google Fonts family: both pages load it
      S.scene = { FW: S.FW, FH: S.FH, shapes, gfont: gf ? { name: gf, weight: weightNumber(S.settings.fontWeight || 'bold') } : null };
      S.sceneSeq++;
      S.sceneT = t;
    }
    function enter(phase, t, msg) { S.phase = phase; S.phaseT = t; if (msg !== undefined) S.msg = msg; }
    function frameMean(f) {
      const d = f.data, n = f.w * f.h;
      let s = 0, c = 0;
      for (let i = 0; i < n; i += 13) { s += d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]; c++; }
      return s / (3 * c);
    }
    function accumulate(buf, f) {
      const d = f.data, n = f.w * f.h;
      for (let i = 0; i < n; i++) { buf[i * 3] += d[i * 4]; buf[i * 3 + 1] += d[i * 4 + 1]; buf[i * 3 + 2] += d[i * 4 + 2]; }
    }
    const median = (a) => { const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; };

    function fail(msg, t) {
      enter('failed', t, msg);
      show([], t);
      S.retryAt = t + 6000;
    }

    function startCalibration(t, why) {
      S.FH = Math.max(60, Math.round(S.FW * S.floor.h / S.floor.w));
      S.sizeUsed = { w: S.floor.w, h: S.floor.h };
      S.calibrations = (S.calibrations || 0) + 1;
      S.lut = null; S.hfc = null; S.hcf = null; S.dots = []; S.dotNow = null; S.lit = [];
      S.steps = { settle: '', delay: '', locate: '', scan: '' };
      S.means = []; S.attempt = 0; S.hot = 0;
      tracker.reset(); game.reset(); S.areaSamples = []; S.refArea = 0; S.extSamples = []; S.refExt = 0;
      show([], t);
      enter('settling', t, why || '');
    }

    // --- the phases ------------------------------------------------------------------------------

    function settling(frame, t) {
      if (S.holdSettle) { S.phaseT = t; S.means = []; return; }   // the page is still adjusting the camera exposure
      const m = frameMean(frame);
      S.means.push(m);
      if (S.means.length > 15) S.means.shift();
      const stable = S.means.length >= 15 && Math.max(...S.means) - Math.min(...S.means) < Math.max(0.8, 0.01 * m);
      const el = t - S.phaseT;
      if ((el > 1000 && stable) || el > 5000) {
        S.sigmaM = Math.max(0.05, Math.sqrt(S.means.reduce((a, x) => a + (x - m) * (x - m), 0) / S.means.length));
        S.level = m;
        S.ref = { n: 0, A: new Float32Array(frame.w * frame.h * 3), B: new Float32Array(frame.w * frame.h * 3) };
        enter('reference', t);
      }
    }

    function reference(frame, t) {
      const R = S.ref;
      accumulate(R.n < 4 ? R.A : R.B, frame);
      R.n++;
      if (R.n < 8) return;
      const n = frame.w * frame.h;
      S.blackRef = new Float32Array(n * 3);
      let noise = 0, cnt = 0;
      for (let i = 0; i < n * 3; i++) S.blackRef[i] = (R.A[i] + R.B[i]) / 8;
      for (let i = 0; i < n; i += 5) {
        noise += Math.abs(R.A[i * 3] - R.B[i * 3]) + Math.abs(R.A[i * 3 + 1] - R.B[i * 3 + 1]) + Math.abs(R.A[i * 3 + 2] - R.B[i * 3 + 2]);
        cnt++;
      }
      S.noise = noise / cnt / 4;   // typical |difference| between two averages of 4 frames
      S.ref = null;
      S.steps.settle = 'exposure settled, black floor remembered';
      S.lat = { trial: 0, stage: 'white', t0: t, series: [], base: S.level, vals: [] };
      show([{ k: 'fill', v: 1 }], t);
      enter('delay', t);
    }

    // flash white / black, see how long the camera takes to notice
    function delay(frame, t) {
      const L = S.lat, m = frameMean(frame);
      L.series.push([t - L.t0, m]);
      if (t - L.t0 < 1400) return;
      const s = L.series;
      const tail = s.slice(-4).reduce((a, x) => a + x[1], 0) / 4;
      if (L.stage === 'white') {
        const peak = Math.max(...s.filter((x) => x[0] < 1000).map((x) => x[1]));
        if (peak - L.base < Math.max(2, 8 * S.sigmaM)) { fail('the camera does not see the projector light (is it pointed at the lit floor? try another camera with the n key)', t); return; }
        const thr = L.base + 0.5 * (peak - L.base);
        L.vals.push(s.find((x) => x[1] >= thr)[0]);
        L.base = tail; L.stage = 'black'; L.t0 = t; L.series = [];
        show([], t);
      } else {
        const low = Math.min(...s.filter((x) => x[0] < 1000).map((x) => x[1]));
        const thr = L.base - 0.5 * (L.base - low);
        L.vals.push(s.find((x) => x[1] <= thr)[0]);
        L.trial++;
        if (L.trial >= 2) { finishDelay(t); return; }
        L.base = tail; L.stage = 'white'; L.t0 = t; L.series = [];
        show([{ k: 'fill', v: 1 }], t);
      }
    }

    function finishDelay(t) {
      const v = S.lat.vals;
      S.lag = Math.max(30, median(v));
      S.lagTol = Math.max(70, (Math.max(...v) - Math.min(...v)) / 2 + 45);
      S.steps.delay = 'light takes ' + Math.round(S.lag) + ' ms to reach the camera (+/- ' + Math.round(S.lagTol) + ')';
      const pts = [];
      for (let r = 0; r < cfg.dotRows; r++) {
        for (let c = 0; c < cfg.dotCols; c++) {
          const cc = r % 2 ? cfg.dotCols - 1 - c : c;
          pts.push([S.FW * (0.1 + 0.8 * cc / (cfg.dotCols - 1)), S.FH * (0.12 + 0.76 * r / (cfg.dotRows - 1))]);
        }
      }
      S.dp = { i: 0, pts, t0: null, acc: null, n: 0 };
      S.dots = [];
      show([], t);
      enter('locating', t);
    }

    // find the dot in the average of a few camera frames. a projected dot only ever ADDS white light, so a pixel counts by how much
    // all three of its colours went up (the smallest of the three): a shoe, a shadow, a leg moving away change colours unevenly
    // or darken, and do not count. it is compared with the picture of the previous dot (or the black floor for the first),
    // taken a fraction of a second earlier, so slow changes cancel out.
    function detectDot(avg, ref, w, h) {
      const cs = 8, cw = Math.floor(w / cs), ch = Math.floor(h / cs);
      const diff = new Float32Array(w * h), cells = new Float32Array(cw * ch);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const d = Math.max(0, Math.min(avg[i * 3] - ref[i * 3], avg[i * 3 + 1] - ref[i * 3 + 1], avg[i * 3 + 2] - ref[i * 3 + 2]));
          diff[i] = d;
          if (y < ch * cs && x < cw * cs) cells[((y / cs) | 0) * cw + ((x / cs) | 0)] += d;
        }
      }
      let best = 0;
      for (let i = 0; i < cells.length; i++) { cells[i] /= cs * cs; if (cells[i] > cells[best]) best = i; }
      const base = median(Array.from(cells)), peak = cells[best];
      if (peak - base < Math.max(3, 0.5 * S.noise)) return null;
      const level = base + 0.5 * (peak - base), px = ((best % cw) + 0.5) * cs, py = (((best / cw) | 0) + 0.5) * cs;
      const rho = Math.max(24, 0.15 * h);
      let sw = 0, sx = 0, sy = 0, cnt = 0;
      for (let y = Math.max(0, Math.floor(py - rho)); y < Math.min(h, Math.ceil(py + rho)); y++) {
        for (let x = Math.max(0, Math.floor(px - rho)); x < Math.min(w, Math.ceil(px + rho)); x++) {
          const wt = diff[y * w + x] - level;
          if (wt > 0) { sw += wt; sx += wt * x; sy += wt * y; cnt++; }
        }
      }
      if (cnt < 8 || cnt > 0.25 * 4 * rho * rho) return null;
      return { x: sx / sw + 0.5, y: sy / sw + 0.5, strength: peak - base };
    }

    function locating(frame, t) {
      const D = S.dp;
      if (D.t0 === null) {
        D.t0 = t; D.n = 0;
        D.acc = new Float32Array(frame.w * frame.h * 3);
        if (!D.ref) D.ref = S.blackRef;
        const p = D.pts[D.i];
        S.dotNow = { fx: p[0], fy: p[1] };
        show([{ k: 'dot', x: p[0], y: p[1], r: 0.05 * S.FH }], t);
      }
      if (t - D.t0 >= S.lag + S.lagTol + 60) { accumulate(D.acc, frame); D.n++; }   // only frames that show this dot
      if (D.n < 3) return;
      for (let i = 0; i < D.acc.length; i++) D.acc[i] /= 3;
      const found = detectDot(D.acc, D.ref, frame.w, frame.h), p = D.pts[D.i];
      S.dots.push({ fx: p[0], fy: p[1], cx: found ? found.x : null, cy: found ? found.y : null, ok: !!found, strength: found ? found.strength : 0 });
      D.ref = D.acc;   // the next dot is found by what changed since this one
      D.i++; D.t0 = null;
      if (D.i < D.pts.length) return;
      show([], t);
      fitMapping(frame, t);
    }

    function fitMapping(frame, t) {
      const good = S.dots.filter((d) => d.ok);
      const res = G.fitHomographyRobust(good.map((d) => [d.fx, d.fy]), good.map((d) => [d.cx, d.cy]), { thresh: 0.009 * frame.w, minInliers: 6 });
      let err = Infinity, lut = null, inv = null;
      if (res) {
        inv = G.inv3(res.H);
        if (inv) {
          let s = 0;
          for (const k of res.inliers) { const p = G.apply(inv, good[k].cx, good[k].cy); s += (p[0] - good[k].fx) ** 2 + (p[1] - good[k].fy) ** 2; }
          err = Math.sqrt(s / res.inliers.length);
          lut = G.buildLut(res.H, S.FW, S.FH, frame.w, frame.h);
        }
      }
      if (!res || !inv || err > 4 || lut.count < 0.12 * S.FW * S.FH) {
        S.attempt++;
        const strengths = good.map((d) => d.strength), strength = strengths.length ? median(strengths) : 0;
        let sameSpot = false;
        if (good.length >= 6) {
          const xs = good.map((d) => d.cx), ys = good.map((d) => d.cy);
          sameSpot = Math.max(...xs) - Math.min(...xs) < 0.1 * frame.w && Math.max(...ys) - Math.min(...ys) < 0.1 * frame.h;
        }
        let why;
        if (sameSpot) why = 'every dot was found in the same place: something in the camera picture is moving (keep out of it), or one bright spot is fooling it';
        else if (good.length < 6) why = 'only ' + good.length + ' of ' + S.dots.length + ' dots were visible' + (strength ? ' (just ' + strength.toFixed(0) + ' levels brighter than the floor)' : '') + ': the projector light is too weak for the camera. lower the camera exposure ([ key) or dim the room lights';
        else why = 'the ' + good.length + ' dots found do not line up like a flat floor: is something moving in the picture, or is the camera looking at the projected floor?';
        S.needExposure = !sameSpot && (good.length < 6 || strength < 14) ? 'lower' : null;   // the page lowers the camera exposure and calibrates again
        if (S.attempt >= 3) { fail('could not locate the projector: ' + why, t); return; }
        S.dp = { i: 0, pts: S.dp.pts, t0: null, acc: null, n: 0, ref: null };
        S.dots = [];
        S.msg = 'attempt ' + S.attempt + ' failed (' + why + '): trying again';
        enter('locating', t);
        return;
      }
      S.hfc = res.H; S.hcf = inv; S.lut = lut; S.calErr = err; S.inliers = res.inliers.length;
      for (const d of good) d.inlier = false;
      for (const k of res.inliers) good[k].inlier = true;
      S.coverage = lut.count / (S.FW * S.FH);
      S.CW = frame.w; S.CH = frame.h;
      S.steps.locate = res.inliers.length + ' of ' + S.dots.length + ' dots fit, error ' + err.toFixed(2) + ' px, camera sees ' + Math.round(100 * S.coverage) + '% of the projection';
      allocFloor();
      beginScan(t);
    }

    function allocFloor() {
      const n = S.FW * S.FH;
      S.img = new Uint8ClampedArray(n * 3);
      S.weak = new Uint8Array(n); S.strong = new Uint8Array(n); S.diff = new Float32Array(n);
      S.ignore = new Uint8Array(n); S.freeze = new Uint8Array(n);
      S.labels = new Int32Array(n);
      S.compTrack = {};
    }

    function beginScan(t) {
      show([], t);
      S.bg = V.createBackground(S.FW * S.FH);
      S.gain = [1, 1, 1];
      S.lit = []; S.hot = 0; S.lastScanAt = t;
      S.weak.fill(0); S.strong.fill(0); S.ignore.fill(0); S.labels.fill(0);
      tracker.reset(); game.reset();
      enter('scanning', t);
    }

    function scanning(frame, t) {
      if (t - S.phaseT < S.lag + S.lagTol + 400) return;   // let the last bit of our own light leave the floor
      V.warp(frame, S.lut, S.img);
      V.bgAdd(S.bg, S.img);
      if (S.bg.count < cfg.scanFrames) return;
      V.bgFinish(S.bg);
      let moving = 0;
      for (let i = 0; i < S.bg.n; i++) if (S.lut.valid[i] && S.bg.sd[i] > 30) moving++;
      if (moving > 0.01 * S.lut.count) {   // somebody walked through the scan: it would be part of the "empty" floor
        S.bg = V.createBackground(S.FW * S.FH);
        S.msg = 'something moved during the scan: keep out of the picture';
        S.phaseT = t - S.lag - S.lagTol - 400;
        return;
      }
      S.steps.scan = 'empty floor scanned (' + cfg.scanFrames + ' frames)';
      S.msg = '';
      enter('tracking', t);
    }

    // --- tracking ----------------------------------------------------------------------------------------

    function ringFor(tr) {
      const st = floorStyle(), r0 = tr.r0, w = st.circleW;
      const lead = tr.moving ? Math.min(S.lag, 400) / 1000 : 0;   // the circle will be drawn this much later: aim ahead
      let dx = tr.vx * lead, dy = tr.vy * lead;
      const dl = Math.hypot(dx, dy), cap = 1.5 * r0;
      if (dl > cap) { dx *= cap / dl; dy *= cap / dl; }
      // sized from the radius that 95% of the body is inside (plus a small margin that grows with walking speed, because the camera
      // ignores our circle over the delay and its jitter), then scaled by "circle size" in settings.md
      const margin = 1.5 + Math.hypot(tr.vx, tr.vy) * (S.lagTol / 1000 + 0.05);
      return { x: tr.x + dx, y: tr.y + dy, r: Math.max((cfg.ringK * tr.ext + margin) * st.circleScale, 1.05 * r0 + 3), w, band: w / 2 + 2 + 1.2 * S.calErr };
    }


    // two people standing together are one blob. once we know how big one person is, a blob twice that size is split in two
    // (starting from where the two people were, if they were already followed).
    function splitBig(comps) {
      if (!S.refArea) return comps;
      const out = [];
      let nextId = comps.reduce((m, c) => Math.max(m, c.id), 0) + 1;
      for (const c of comps) {
        if (c.area > 4.5 * S.refArea) continue;   // more than four people in one blob is not a crowd, it is the camera re-exposing: ignore it
        const n = Math.min(4, Math.round(c.area / S.refArea));
        if (c.area > cfg.splitK * S.refArea && n >= 2) {
          const hints = tracker.tracks.filter((tr) => tr.x >= c.x0 - 4 && tr.x <= c.x1 + 4 && tr.y >= c.y0 - 4 && tr.y <= c.y1 + 4).map((tr) => [tr.x, tr.y]);
          out.push(...V.splitComp(c, S.labels, S.FW, S.FH, n, hints, nextId));
          nextId += n;
        } else out.push(c);
      }
      return out;
    }

    // the size of one person: the median blob of somebody who is alone on the floor (and not at the edge, where they are cut off)
    function learnSize(comps) {
      const tr = tracker.tracks;
      if (tr.length !== 1 || !tr[0].confirmed || tr[0].hits < 30 || comps.length !== 1 || comps[0].split) return;
      const c = comps[0];
      if (c.x0 < 2 || c.y0 < 2 || c.x1 > S.FW - 3 || c.y1 > S.FH - 3 || S.gameInfo.state !== 'idle') return;
      S.areaSamples.push(c.area); S.extSamples.push(tr[0].ext);
      if (S.areaSamples.length > 150) { S.areaSamples.shift(); S.extSamples.shift(); }
      if (S.areaSamples.length >= 30) { S.refArea = median(S.areaSamples); S.refExt = median(S.extSamples); }
    }

    function stepFakes(arrows, dt) {   // a pretend stranger who does as the arrow says
      for (const f of S.fakes) {
        const a = arrows && arrows[f.id];
        if (!S.obey || a === undefined || f.held) continue;
        f.x = Math.min(S.FW - f.r - 6, Math.max(f.r + 6, f.x + Math.cos(a) * 42 * dt));
        f.y = Math.min(S.FH - f.r - 6, Math.max(f.r + 6, f.y + Math.sin(a) * 42 * dt));
      }
    }

    // how strongly each blob differs from the empty floor, on average: a person differs a lot, a patch of boards that the
    // camera's auto exposure changed differs only a little
    function addContrast(comps) {
      for (const k of comps) {
        let sum = 0, n = 0;
        for (let y = k.y0; y <= k.y1; y++) for (let x = k.x0; x <= k.x1; x++) { const i = y * S.FW + x; if (S.labels[i] === k.id) { sum += S.diff[i]; n++; } }
        k.contrast = n ? sum / n : 0;
      }
    }

    // forget a "person" that is really a patch of floor: learn what the floor looks like there now, and drop the track
    function absorb(tr, t, why) {
      const k = S.comps.find((q) => q.id === tr.compId);
      if (k) for (let y = k.y0; y <= k.y1; y++) for (let x = k.x0; x <= k.x1; x++) {
        const i = y * S.FW + x;
        if (S.labels[i] === k.id) for (let ch = 0; ch < 3; ch++) S.bg.mean[i * 3 + ch] = S.img[i * 3 + ch] / S.gain[ch];
      }
      S.events.push({ event: 'absorbed', t: Math.round(t), why, id: tr.id, x: Math.round(tr.x), y: Math.round(tr.y), contrast: tr.contrast === undefined ? null : Math.round(tr.contrast), still_s: Math.round(tr.staticMs / 1000) });
      const at = tracker.tracks.indexOf(tr);
      if (at >= 0) tracker.tracks.splice(at, 1);
    }

    // "blob storm": more blobs at once, more new people in 2 s, or more humanly impossible jumps in 1 s than a real room can produce.
    // that is noise (a flicker, the camera re-adjusting), not a crowd. show nothing, forget everyone, and pause briefly.
    // the second one within 20 s means the empty-floor picture is wrong: learn it again.
    function storm(t, why) {
      S.storms = S.storms.filter((x) => t - x < 20000);
      S.storms.push(t);
      S.events.push({ event: 'storm', t: Math.round(t), why, blobs: S.comps ? S.comps.length : 0, people: tracker.tracks.length, again: S.storms.length > 1 });
      tracker.reset(); game.reset();
      S.birthTimes = []; S.jumpTimes = []; S.lit = []; S.comps = [];
      show([], t);
      S.msg = 'glitch (' + why + '): paused';
      S.stormUntil = t + 1500 * Math.min(4, S.storms.length);   // (never re-scans: that is what lets somebody who stands there become "floor")
      S.hotSince = 0;
    }

    function tracking(frame, t) {
      const n = S.FW * S.FH, W = S.FW, H = S.FH;
      if (t < S.stormUntil) { show([], t); return; }   // paused after a glitch: nothing shown, nothing learned
      if (S.stormUntil) { S.stormUntil = 0; S.msg = ''; S.weak.fill(0); }
      V.warp(frame, S.lut, S.img);

      // 1. our own light, as the camera sees it now: what we commanded one delay ago (give or take the jitter)
      const union = new Uint8Array(n);
      if (!cfg.noIgnore) {
        const lo = t - S.lag - S.lagTol, hi = t - S.lag + S.lagTol;
        for (const e of S.lit) if (e.t >= lo && e.t <= hi && e.mask) for (let i = 0; i < n; i++) if (e.mask[i]) union[i] = 1;
      }
      S.ignore = V.dilate(union, W, H, 1);

      // 2. what differs from the empty floor
      V.estimateGain(S.img, S.bg, S.lut.valid, S.ignore, S.weak, S.gain);
      tracker.cfg.minContrast = Object.assign({}, SET.DEFAULTS, S.settings).minContrast;
      const weakCount = V.foreground(S.img, S.bg, S.gain, S.ignore, S.lut.valid, cfg, S.weak, S.strong, S.diff);
      S.fgFrac = weakCount / S.lut.count;

      // 3. blobs (specks removed, fragments of one body joined), then follow them.
      //    our own light lies over a body now and then (a line, a circle) and hides a strip of it. where such an ignored strip
      //    has foreground on both sides within a few pixels, fill it in: it is part of the same body. it can never grow a blob
      //    by more than that.
      if (S.ignore.some((v) => v)) {
        const closed = V.close(S.weak, W, H, 6);
        for (let i = 0; i < n; i++) if (S.ignore[i] && closed[i] && S.lut.valid[i]) S.weak[i] = 1;
      }
      const mask = V.close(V.open(S.weak, W, H, 1), W, H, 2);
      let comps = V.mergeComps(V.components(mask, S.strong, W, H, cfg.minArea, cfg.minStrong, S.labels), S.labels, cfg.mergeK);
      comps = splitBig(comps);
      addContrast(comps);
      S.comps = comps;
      if (comps.length >= cfg.maxBlobs) { storm(t, comps.length + ' blobs at once'); return; }
      tracker.cfg.maxR0 = S.refArea ? 1.5 * Math.sqrt(S.refArea / Math.PI) : 0;
      tracker.cfg.maxExt = S.refExt ? 1.5 * S.refExt : 0;
      tracker.update(comps, t);

      // physics as error detection: people are born at a human rate and never jump
      for (let k = S.lastBorn; k < tracker.confirms; k++) S.birthTimes.push(t);   // (people who got a circle, not passing specks)
      S.lastBorn = tracker.confirms;
      for (let k = S.lastJumps; k < tracker.jumps; k++) S.jumpTimes.push(t);
      S.lastJumps = tracker.jumps;
      while (S.birthTimes.length && S.birthTimes[0] < t - 2000) S.birthTimes.shift();
      while (S.jumpTimes.length && S.jumpTimes[0] < t - 1000) S.jumpTimes.shift();
      if (S.birthTimes.length >= cfg.maxBirths) { storm(t, S.birthTimes.length + ' new people within 2 s'); return; }
      if (S.jumpTimes.length >= cfg.maxJumps) { storm(t, S.jumpTimes.length + ' impossible jumps within 1 s'); return; }
      if (tracker.tracks.length > cfg.maxPeople) {   // too many: keep the ones we are surest of (seen most, longest)
        tracker.tracks.sort((a, b) => b.hits - a.hits);
        tracker.tracks.length = cfg.maxPeople;
      }
      learnSize(comps);

      // a "person" that has not moved AT ALL for a while is not a person: real people always sway a little. a faint one is dropped
      // after a few seconds; any other after "still seconds" in settings.md (twice as long while a round is on, so that people
      // reading the question are never cut off). we then learn the floor there, so that it cannot come back.
      const stillMs = 1000 * Object.assign({}, SET.DEFAULTS, S.settings).stillSeconds;
      for (const tr of tracker.tracks.slice()) {
        if (!tr.confirmed) continue;
        const playing = S.gameInfo.state === 'gather' || S.gameInfo.state === 'question';
        if (tr.contrast !== undefined && tr.contrast < tracker.cfg.minContrast && tr.staticMs > cfg.ghostMs) absorb(tr, t, 'faint and still');
        else if (tr.staticMs > stillMs * (playing ? 2.5 : 1)) absorb(tr, t, 'perfectly still for ' + Math.round(tr.staticMs / 1000) + ' s');
      }

      // 4. lighting changed for good (everything differs)? then the empty-floor scan is stale: scan again
      //    a person who fills much of the picture (close to the camera, or the camera re-exposing as they walk in) is NOT a lighting
      //    change, and scanning with somebody standing there would learn them as floor. so: with a person tracked, only an almost
      //    total difference counts, and only for a long time; with nobody tracked, a third of the floor differing for a few seconds does.
      const explained = tracker.tracks.some((tr) => tr.confirmed);
      if (S.fgFrac > (explained ? 0.75 : 0.35)) { if (!S.hotSince) S.hotSince = t; } else S.hotSince = 0;
      if (S.hotSince && t - S.hotSince > (explained ? 15000 : 2500) && t - S.lastScanAt > 20000) { S.hotSince = 0; beginScan(t); S.msg = 'lighting changed: scanning the empty floor again'; return; }

      // 5. the empty floor keeps learning (lights drift), but never where we lit it, nor under a person
      S.freeze.fill(0);
      for (const tr of tracker.tracks) { const rg = ringFor(tr); V.rasterDisc(S.freeze, W, H, tr.x, tr.y, rg.r + rg.band + 3); }
      const bg = S.bg, g = S.gain, img = S.img, noTracks = tracker.tracks.length === 0;
      for (let i = 0; i < n; i++) {
        if (!S.lut.valid[i] || S.ignore[i]) continue;
        // under somebody: hardly at all (a person who stands still must not melt into the floor). nobody here at all: quickly,
        // so that anything left over (exposure drift, a moved chair) is forgotten in a few seconds
        const a = S.freeze[i] ? 0.0005 : noTracks ? 0.04 : S.weak[i] ? 0.01 : 0.02;
        bg.mean[i * 3] += (img[i * 3] / g[0] - bg.mean[i * 3]) * a;
        bg.mean[i * 3 + 1] += (img[i * 3 + 1] / g[1] - bg.mean[i * 3 + 1]) * a;
        bg.mean[i * 3 + 2] += (img[i * 3 + 2] / g[2] - bg.mean[i * 3 + 2]) * a;
      }

      // 6. what to draw next: the game decides (nothing for one person; circles, arrows, a question for two or more).
      //    remember exactly where everything is drawn, so that it is ignored when the camera sees it
      const people = [];
      for (const tr of tracker.tracks) {
        if (!tr.confirmed) continue;
        tr.ring = ringFor(tr);
        people.push({ id: tr.id, x: tr.x, y: tr.y, r: tr.ring.r, rx: tr.ring.x, ry: tr.ring.y, w: tr.ring.w, gone: tr.misses >= 6 });   // 6 frames (0.2 s) without a blob: they have left
        S.typicalR = S.typicalR ? S.typicalR + (tr.ring.r - S.typicalR) * 0.02 : tr.ring.r;
      }
      for (const f of S.fakes) people.push({ id: f.id, x: f.x, y: f.y, r: f.r, rx: f.x, ry: f.y, w: f.w, fake: true });
      const fs = floorStyle(), gs = game.cfg.style;
      gs.inset = fs.inset; gs.frameW = fs.frameW; gs.lineW = fs.lineW; gs.arrowW = fs.arrowW; gs.arrowHead = fs.arrowHead;
      gs.fontPx = fs.fontPx; gs.fontFamily = fs.fontFamily; gs.fontWeight = fs.fontWeight; gs.baseMs = fs.baseMs; gs.perWordMs = fs.perWordMs; gs.resetMs = fs.resetMs;
      const out = game.update(people, t, W, H);
      S.people = people; S.gameInfo = out.info;
      stepFakes(out.info.arrows, Math.min(0.1, (t - (S.lastGameT || t)) / 1000));
      S.lastGameT = t;
      const lit = new Uint8Array(n);
      V.rasterShapes(lit, W, H, out.shapes, 2 + 1.2 * S.calErr);
      show(out.shapes, t);
      S.lit.push({ t, mask: out.shapes.length ? lit : null });
      while (S.lit.length && S.lit[0].t < t - S.lag - S.lagTol - 500) S.lit.shift();
    }

    // pretend people, for testing without a crowd: n of them, placed too close to whoever is on the floor, so the arrows show
    function setFakes(n) {
      S.fakes = [];
      const real = tracker.tracks.find((x) => x.confirmed);
      const r = S.typicalR || 0.2 * S.FH, w = floorStyle().circleW;
      for (let k = 0; k < n; k++) {
        let x, y;
        if (real) {   // just beside the real person: circles touch (so arrows show), but never over their body
          const side = k % 2 ? -1 : 1, d = real.ext + r + 8 + 1.2 * r * Math.floor(k / 2);
          x = real.x + side * d; y = real.y + (k ? 0.25 * r * side : 0);
          if (x < r + 6 || x > S.FW - r - 6) { x = real.x - side * d; }
        } else {      // nobody here: side by side round the middle, circles overlapping a little (so the arrows show)
          const d = 1.7 * r, spots = [[d / 2, 0], [-d / 2, 0], [0, 0.9 * d], [0, -0.9 * d]], s = spots[k % 4];
          x = S.FW / 2 + s[0]; y = S.FH / 2 + s[1];
        }
        S.fakes.push({ id: 1000 + k, x: Math.min(S.FW - r - 6, Math.max(r + 6, x)), y: Math.min(S.FH - r - 6, Math.max(r + 6, y)), r, w });
      }
    }
    function moveFake(id, x, y) { const f = S.fakes.find((q) => q.id === id); if (f) { f.x = x; f.y = y; } }
    function holdFake(id, held) { const f = S.fakes.find((q) => q.id === id); if (f) f.held = held; }

    // --- the outside world -----------------------------------------------------------------------------------

    // the floor page says it is there (w x h = its window in pixels), every second or so
    function floorInfo(info, t) {
      if (!info) return;
      S.floor.lastSeen = t;
      S.floor.connected = true;
      if (info.w !== S.floor.w || info.h !== S.floor.h) S.sizeChangedAt = t;
      S.floor.w = info.w; S.floor.h = info.h;
    }

    function recalibrate(t, why) {
      if (S.floor.w > 0) startCalibration(t, why || 'calibrating again');
    }

    function onFrame(frame, t) {
      S.gapMs = S.t ? t - S.t : 0;
      if (S.t) S.fps += (1000 / Math.max(1, t - S.t) - S.fps) * 0.1;
      // the camera went quiet for a while (browser throttled the page, camera slept, machine suspended): positions, our own light
      // log and the speeds we had are all stale. forget them rather than match the first new picture against them.
      if (S.phase === 'tracking' && S.gapMs > cfg.maxGapMs) {
        tracker.reset(); game.reset(); S.lit = []; S.birthTimes = []; S.jumpTimes = [];
        S.weak.fill(0); S.strong.fill(0); S.labels.fill(0);
        S.events.push({ event: 'gap', t: Math.round(t), ms: Math.round(S.gapMs) });
        S.stormUntil = t + 500;   // (and let the camera's exposure settle before anything is learned)
      }
      S.t = t; S.CW = frame.w; S.CH = frame.h; S.frame = frame;

      if (S.floor.connected && t - S.floor.lastSeen > 3000) {   // the floor page went away
        S.floor.connected = false;
        S.sizeUsed = null;
        tracker.reset();
        enter('waiting for the floor page', t, '');
      }
      if (S.phase === 'waiting for the floor page') {
        if (S.floor.connected && S.floor.w > 0) startCalibration(t, '');
        else return;
      }
      if (S.phase === 'failed') { if (t >= S.retryAt && S.floor.connected) startCalibration(t, ''); return; }
      if (S.sizeUsed && (Math.abs(S.floor.w - S.sizeUsed.w) > 2 || Math.abs(S.floor.h - S.sizeUsed.h) > 2) && t - S.sizeChangedAt > 1500) {
        startCalibration(t, 'the projector window changed size: calibrating again');   // (fullscreen changes what the camera sees)
        return;
      }

      switch (S.phase) {
        case 'settling': settling(frame, t); break;
        case 'reference': reference(frame, t); break;
        case 'delay': delay(frame, t); break;
        case 'locating': locating(frame, t); break;
        case 'scanning': scanning(frame, t); break;
        case 'tracking': tracking(frame, t); break;
      }
    }

    // settings from settings.md ({key: value}, see settings.js), and a way to measure real text (the browser has the real font)
    function setStyle(values) { S.settings = Object.assign({}, values); }
    function setMeasure(fn) { game.cfg.measure = fn; }
    const getSettings = () => Object.assign({}, SET.DEFAULTS, S.settings);

    return { S, onFrame, floorInfo, recalibrate, tracker, game, setFakes, moveFake, holdFake, setStyle, setMeasure, getSettings };
  }

  const api = { createController };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CONTROLLER = api;
})(typeof window !== 'undefined' ? window : globalThis);
