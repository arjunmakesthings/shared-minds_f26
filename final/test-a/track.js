// test a: the tracking maths. no browser needed, so `node test.js` can check it.
//
// the algorithm is the one from musical-connections/movement-music-test, kept as simple as it was:
//   empty-floor background -> pixels that differ -> clean up speckle -> largest blob = the person
//   -> the blob's centre of mass = the person -> where that centre went in the last half second = direction
// what is new: pixels we are lighting ourselves (the ring, the word) are removed from the mask first,
// otherwise our own light would be "a person" and drag the ring after itself.

(function (root) {
  'use strict';

  // --- picture maths ---------------------------------------------------------------------

  // erode, then dilate: removes single-pixel noise, keeps people
  function clean(mask, w, h) {
    const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        tmp[i] = mask[i] && mask[i - 1] && mask[i + 1] && mask[i - w] && mask[i + w] ? 1 : 0;
      }
    }
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        out[i] = tmp[i] || tmp[i - 1] || tmp[i + 1] || tmp[i - w] || tmp[i + w] ? 1 : 0;
      }
    }
    return out;
  }

  // one pixel wider
  function grow(mask, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        out[i] = mask[i] || (x > 0 && mask[i - 1]) || (x < w - 1 && mask[i + 1]) || (y > 0 && mask[i - w]) || (y < h - 1 && mask[i + w]) ? 1 : 0;
      }
    }
    return out;
  }

  // the biggest group of touching pixels (4-neighbour), or null if smaller than minPix.
  // returns {pix: [pixel index], area, cx, cy}
  function largestBlob(mask, w, h, minPix) {
    const seen = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);   // a pixel is marked when pushed, so it is pushed once
    let best = null;
    for (let s = 0; s < w * h; s++) {
      if (!mask[s] || seen[s]) continue;
      const pix = [];
      let sp = 0;
      stack[sp++] = s;
      seen[s] = 1;
      while (sp) {
        const i = stack[--sp];
        pix.push(i);
        const x = i % w;
        if (x > 0 && mask[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack[sp++] = i - 1; }
        if (x < w - 1 && mask[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack[sp++] = i + 1; }
        if (i >= w && mask[i - w] && !seen[i - w]) { seen[i - w] = 1; stack[sp++] = i - w; }
        if (i < w * (h - 1) && mask[i + w] && !seen[i + w]) { seen[i + w] = 1; stack[sp++] = i + w; }
      }
      if (!best || pix.length > best.length) best = pix;
    }
    if (!best || best.length < minPix) return null;
    let sx = 0, sy = 0;
    for (const i of best) { sx += i % w; sy += (i / w) | 0; }
    return { pix: best, area: best.length, cx: sx / best.length, cy: sy / best.length };
  }

  // --- the tracker -----------------------------------------------------------------------
  // feed it the blob (or null) once per camera frame, with the time in ms.
  // state: pos {x,y} smoothed centre | r0 body radius (the circle with the same area as the blob)
  //        hist [{t,x,y}] last ~0.5 s of positions | disp where it went over that window
  //        moving | heading {x,y} unit vector, the direction we assume (held while standing still)

  function createTracker(cfg) {
    const c = Object.assign({
      smooth: 0.3,        // position smoothing per frame
      windowMs: 500,      // direction = where the person went in this long
      moveMin: 0.8,       // ...and it only counts as walking if that is at least this many body radii
      turn: 0.35,         // how fast the assumed direction follows a new one
      lostMs: 1000,       // blob gone this long = person gone
    }, cfg);
    const s = { pos: null, r0: 0, hist: [], disp: null, speed: 0, moving: false, heading: null, lastSeen: -1e9 };

    function reset() {
      s.pos = null; s.r0 = 0; s.hist = []; s.disp = null; s.speed = 0; s.moving = false; s.heading = null;
    }

    function update(blob, t) {
      if (!blob) {
        if (s.pos && t - s.lastSeen > c.lostMs) reset();
        return s;
      }
      s.lastSeen = t;
      const r = Math.sqrt(blob.area / Math.PI);
      s.r0 = s.r0 ? s.r0 + (r - s.r0) * 0.1 : r;
      if (!s.pos) s.pos = { x: blob.cx, y: blob.cy };
      else { s.pos.x += (blob.cx - s.pos.x) * c.smooth; s.pos.y += (blob.cy - s.pos.y) * c.smooth; }

      s.hist.push({ t, x: s.pos.x, y: s.pos.y });
      while (s.hist.length > 2 && t - s.hist[1].t >= c.windowMs) s.hist.shift();   // hist[0] = about windowMs ago

      const a = s.hist[0], span = t - a.t;
      const dx = s.pos.x - a.x, dy = s.pos.y - a.y, dist = Math.hypot(dx, dy);
      s.disp = { x: dx, y: dy };
      s.speed = span > 0 ? (dist / span) * 1000 / s.r0 : 0;   // body radii per second
      s.moving = span >= c.windowMs * 0.7 && dist >= c.moveMin * s.r0;

      if (s.moving) {
        const ux = dx / dist, uy = dy / dist;
        if (!s.heading) s.heading = { x: ux, y: uy };
        else {   // turn towards the new direction by the shortest way round (blending the vectors would stick on a u-turn)
          const from = Math.atan2(s.heading.y, s.heading.x);
          let da = Math.atan2(uy, ux) - from;
          while (da > Math.PI) da -= 2 * Math.PI;
          while (da < -Math.PI) da += 2 * Math.PI;
          s.heading = { x: Math.cos(from + da * c.turn), y: Math.sin(from + da * c.turn) };
        }
      }
      return s;
    }

    return { state: s, update, reset };
  }

  // --- what we draw ----------------------------------------------------------------------
  // everything in camera-picture coordinates (the projector shows the same picture stretched to the floor).
  // one circle round the person, and the word STOP ahead of them, turned so it reads upright to them:
  // the top of the letters points the way they are walking.

  const RING_K = 2.0;     // ring radius, in body radii
  const BAND_K = 0.35;    // the camera ignores this much either side of the ring line
  const GAP_K = 0.4;      // space between ring and word
  const SIZE_K = 1.5;     // letter height, in body radii

  function scene(s) {
    if (!s.pos) return null;
    const sc = { x: s.pos.x, y: s.pos.y, R: RING_K * s.r0, band: BAND_K * s.r0, line: 0.25 * s.r0, banner: null };
    if (s.heading) {
      const f = s.heading, size = SIZE_K * s.r0;
      const d = sc.R + GAP_K * s.r0 + size * 0.5;
      sc.banner = {
        x: s.pos.x + f.x * d, y: s.pos.y + f.y * d,
        angle: Math.atan2(f.y, f.x) + Math.PI / 2,   // text's own x axis = the walker's right hand
        size, halfW: 1.45 * size, halfH: 0.6 * size,
      };
    }
    return sc;
  }

  // is the picture point (x, y) lit by this scene (so the camera must ignore it)?
  function lit(sc, x, y) {
    if (Math.abs(Math.hypot(x - sc.x, y - sc.y) - sc.R) <= sc.band) return true;
    const b = sc.banner;
    if (b) {
      const ca = Math.cos(b.angle), sa = Math.sin(b.angle), dx = x - b.x, dy = y - b.y;
      const u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
      if (Math.abs(u) <= b.halfW && Math.abs(v) <= b.halfH) return true;
    }
    return false;
  }

  function litMask(sc, w, h) {
    const m = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (lit(sc, x + 0.5, y + 0.5)) m[y * w + x] = 1;
    return m;
  }

  const api = { clean, grow, largestBlob, createTracker, scene, lit, litMask };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TRACK = api;
})(typeof window !== 'undefined' ? window : globalThis);
