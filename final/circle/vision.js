// picture maths for the floor, all in floor space (= projector pixels). pure, no browser.

(function (root) {
  'use strict';

  // camera frame {data: rgba, w, h} -> floor picture (FW*FH*3), through the lookup table from geom.buildLut
  function warp(frame, lut, out) {
    const { lx, ly, valid } = lut, d = frame.data, w = frame.w, n = lut.FW * lut.FH;
    for (let i = 0; i < n; i++) {
      if (!valid[i]) { out[i * 3] = 0; out[i * 3 + 1] = 0; out[i * 3 + 2] = 0; continue; }
      const a = (ly[i] * w + lx[i]) * 4, b = a + 4, c = a + w * 4, e = c + 4;
      out[i * 3] = (d[a] + d[b] + d[c] + d[e]) >> 2;
      out[i * 3 + 1] = (d[a + 1] + d[b + 1] + d[c + 1] + d[e + 1]) >> 2;
      out[i * 3 + 2] = (d[a + 2] + d[b + 2] + d[c + 2] + d[e + 2]) >> 2;
    }
  }

  // --- the empty floor: mean colour and how noisy each pixel is ------------------------------

  function createBackground(n) {
    return { n, mean: new Float32Array(n * 3), s: new Float32Array(n), m2: new Float32Array(n), sd: new Float32Array(n), count: 0 };
  }

  function bgAdd(bg, img) {
    const k = ++bg.count;
    for (let i = 0; i < bg.n; i++) {
      const r = img[i * 3], g = img[i * 3 + 1], b = img[i * 3 + 2];
      bg.mean[i * 3] += (r - bg.mean[i * 3]) / k;
      bg.mean[i * 3 + 1] += (g - bg.mean[i * 3 + 1]) / k;
      bg.mean[i * 3 + 2] += (b - bg.mean[i * 3 + 2]) / k;
      const sum = r + g + b, delta = sum - bg.s[i];
      bg.s[i] += delta / k;
      bg.m2[i] += delta * (sum - bg.s[i]);
    }
  }

  function bgFinish(bg) {
    for (let i = 0; i < bg.n; i++) bg.sd[i] = bg.count > 1 ? Math.sqrt(bg.m2[i] / (bg.count - 1)) : 0;
  }

  // --- what differs from the empty floor ---------------------------------------------------------
  // distance = |dr|+|dg|+|db| against the empty floor scaled by the global gain.
  // a pixel is "weak" above max(tLo, kSd * its own noise) and "strong" above strongMul times that:
  // a blob counts only if it has strong pixels in it (hysteresis: faint clothing is kept, faint noise is not).
  // clipping: a pixel that was at the top of the range when the floor was scanned (>= 240) can only have got darker now, so a
  // "brighter" reading there means nothing (the camera cannot show it); and an expected value above 250 cannot be seen either.
  // without this, bright boards react to the camera's auto exposure in a way one global gain cannot follow, and show up as ghosts.
  // diff (optional) receives the distance of every pixel, so that blobs can be told apart by how strongly they differ.
  function foreground(img, bg, gain, ignore, valid, cfg, weak, strong, diff) {
    const n = bg.n;
    let weakCount = 0;
    for (let i = 0; i < n; i++) {
      if (!valid[i] || ignore[i]) { weak[i] = 0; strong[i] = 0; if (diff) diff[i] = 0; continue; }
      let d = 0;
      for (let c = 0; c < 3; c++) {
        const b = bg.mean[i * 3 + c];
        let e = b * gain[c], dv;
        if (b >= 240) { dv = img[i * 3 + c] - e; if (dv > 0) dv = 0; }
        else { if (e > 250) e = 250; dv = img[i * 3 + c] - e; }
        d += dv < 0 ? -dv : dv;
      }
      if (diff) diff[i] = d;
      const tlo = Math.max(cfg.tLo, cfg.kSd * bg.sd[i]);
      weak[i] = d > tlo ? 1 : 0;
      strong[i] = d > tlo * cfg.strongMul ? 1 : 0;
      weakCount += weak[i];
    }
    return weakCount;
  }

  // global brightness change (auto exposure): the median of "pixel / empty floor" over all pixels we can see.
  // (the median ignores a person covering less than half of them; pixels that look different must NOT be left out,
  // or when the whole room brightens at once there would be nothing left to measure the change from)
  function estimateGain(img, bg, valid, ignore, weak, gain) {
    const r = [[], [], []];
    for (let i = 0; i < bg.n; i += 7) {
      if (!valid[i] || ignore[i]) continue;
      for (let c = 0; c < 3; c++) {
        const b = bg.mean[i * 3 + c];
        if (b > 20) r[c].push(img[i * 3 + c] / b);
      }
    }
    for (let c = 0; c < 3; c++) {
      if (r[c].length < 80) continue;
      r[c].sort((a, b) => a - b);
      const m = Math.min(2, Math.max(0.4, r[c][r[c].length >> 1]));
      gain[c] += (m - gain[c]) * (Math.abs(m - gain[c]) > 0.06 ? 0.85 : 0.25);   // a jump is taken at once, drift gently
    }
  }

  // --- morphology (square element, radius r) ---------------------------------------------------------

  function morph(src, w, h, r, dilate, outside) {
    const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let hit = false;   // dilate: any 1 in reach. erode: any 0 in reach.
        for (let k = -r; k <= r && !hit; k++) {
          const xx = x + k, s = xx < 0 || xx >= w ? outside : src[y * w + xx];
          if (dilate ? s : !s) hit = true;
        }
        tmp[y * w + x] = dilate ? (hit ? 1 : 0) : (hit ? 0 : 1);
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let hit = false;
        for (let k = -r; k <= r && !hit; k++) {
          const yy = y + k, s = yy < 0 || yy >= h ? outside : tmp[yy * w + x];
          if (dilate ? s : !s) hit = true;
        }
        out[y * w + x] = dilate ? (hit ? 1 : 0) : (hit ? 0 : 1);
      }
    }
    return out;
  }
  const dilate = (m, w, h, r) => morph(m, w, h, r, true, 0);
  const erode = (m, w, h, r, outside) => morph(m, w, h, r, false, outside === undefined ? 0 : outside);
  const open = (m, w, h, r) => dilate(erode(m, w, h, r, 0), w, h, r);          // removes specks
  const close = (m, w, h, r) => erode(dilate(m, w, h, r), w, h, r, 1);         // joins fragments of one body

  // --- blobs ---------------------------------------------------------------------------------------------
  // groups of touching pixels (4-neighbour) with at least minArea pixels and at least minStrong strong pixels.
  // labels (Int32Array, filled in) gets the blob number (1..) per pixel, 0 for none.
  function components(mask, strong, w, h, minArea, minStrong, labels) {
    const n = w * h, seen = new Uint8Array(n), stack = new Int32Array(n), pix = new Int32Array(n);
    labels.fill(0);
    const comps = [];
    for (let s = 0; s < n; s++) {
      if (!mask[s] || seen[s]) continue;
      let sp = 0, np = 0, sx = 0, sy = 0, st = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
      stack[sp++] = s;
      seen[s] = 1;
      while (sp) {
        const i = stack[--sp], x = i % w, y = (i / w) | 0;
        pix[np++] = i;
        sx += x; sy += y; st += strong[i];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && mask[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack[sp++] = i - 1; }
        if (x < w - 1 && mask[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack[sp++] = i + 1; }
        if (y > 0 && mask[i - w] && !seen[i - w]) { seen[i - w] = 1; stack[sp++] = i - w; }
        if (y < h - 1 && mask[i + w] && !seen[i + w]) { seen[i + w] = 1; stack[sp++] = i + w; }
      }
      if (np < minArea || st < minStrong) continue;
      const id = comps.length + 1, cx = sx / np + 0.5, cy = sy / np + 0.5;
      let rmax = 0;   // how far the farthest pixel is from the centre
      const dist = new Float32Array(np);
      for (let k = 0; k < np; k++) {
        labels[pix[k]] = id;
        dist[k] = Math.hypot((pix[k] % w) + 0.5 - cx, ((pix[k] / w) | 0) + 0.5 - cy);
        if (dist[k] > rmax) rmax = dist[k];
      }
      dist.sort();
      const rp = dist[Math.min(np - 1, Math.floor(0.95 * np))];   // 95% of the body is inside this radius: what the circle is sized from
      comps.push({ id, area: np, strong: st, cx, cy, rmax, rp, x0, x1, y0, y1 });
    }
    return comps;
  }

  // pieces of one body (head, shoulders, two arms, with small gaps between them) must become ONE blob, or each
  // piece would be taken for a person. a piece much smaller than the other blob, within k of its radius, is joined to it
  // (it scales with the person, so it works whatever the camera height); blobs of similar size are never joined.
  function mergeComps(comps, labels, k) {
    const n = comps.length;
    if (n < 2) return comps;
    const parent = comps.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const r = comps.map((c) => Math.sqrt(c.area / Math.PI));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = comps[i], b = comps[j];
        const gx = Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1)), gy = Math.max(0, Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1));
        const gap = Math.hypot(gx, gy), small = Math.min(a.area, b.area), big = Math.max(a.area, b.area), rBig = Math.max(r[i], r[j]);
        // a small piece close to a big one is part of it (an arm, a bag). two blobs of similar size are two people.
        // (leaning towards fewer blobs: pieces of similar size that nearly touch are still one body; two people standing that
        // close are one blob anyway, and splitBig in controller.js cuts it up again once we know how big a person is)
        if (gap <= 0.4 * rBig || (small < 0.6 * big && gap <= k * rBig)) parent[find(i)] = find(j);
      }
    }
    const groups = new Map();
    comps.forEach((c, i) => { const g = find(i); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(c); });
    const out = [], remap = new Int32Array(n + 1);
    for (const members of groups.values()) {
      const id = out.length + 1;
      let area = 0, strong = 0, sx = 0, sy = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
      for (const c of members) {
        area += c.area; strong += c.strong; sx += c.cx * c.area; sy += c.cy * c.area;
        x0 = Math.min(x0, c.x0); x1 = Math.max(x1, c.x1); y0 = Math.min(y0, c.y0); y1 = Math.max(y1, c.y1);
        remap[c.id] = id;
      }
      const cx = sx / area, cy = sy / area;
      let rmax = 0, rp = 0;
      // (a small far-off fragment must not stretch the circle: only pieces that are a real part of the body set its size)
      for (const c of members) {
        if (members.length > 1 && c.area < 0.15 * area) continue;
        rmax = Math.max(rmax, Math.hypot(c.cx - cx, c.cy - cy) + c.rmax); rp = Math.max(rp, Math.hypot(c.cx - cx, c.cy - cy) + c.rp);
      }
      out.push({ id, area, strong, cx, cy, rmax, rp, x0, x1, y0, y1, parts: members.length });
    }
    for (let i = 0; i < labels.length; i++) if (labels[i]) labels[i] = remap[labels[i]];
    return out;
  }

  // one blob that is really n people standing together: cut it into n pieces (k-means on its pixels, started from where
  // the people were, if we know). replaces the blob's labels with n new blobs and returns them.
  function splitComp(c, labels, W, H, n, hints, firstId) {
    const xs = [], ys = [];
    for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) if (labels[y * W + x] === c.id) { xs.push(x + 0.5); ys.push(y + 0.5); }
    const m = xs.length;
    const centers = hints.slice(0, n).map((h) => [h[0], h[1]]);
    while (centers.length < n) {   // farthest from the centres so far
      let best = 0, bd = -1;
      const from = centers.length ? centers : [[c.cx, c.cy]];
      for (let i = 0; i < m; i++) {
        let d = 1e18;
        for (const q of from) d = Math.min(d, (xs[i] - q[0]) ** 2 + (ys[i] - q[1]) ** 2);
        if (d > bd) { bd = d; best = i; }
      }
      centers.push([xs[best], ys[best]]);
    }
    const owner = new Int32Array(m);
    for (let it = 0; it < 8; it++) {
      const sx = new Float64Array(n), sy = new Float64Array(n), cnt = new Int32Array(n);
      for (let i = 0; i < m; i++) {
        let b = 0, bd = 1e18;
        for (let k = 0; k < n; k++) { const d = (xs[i] - centers[k][0]) ** 2 + (ys[i] - centers[k][1]) ** 2; if (d < bd) { bd = d; b = k; } }
        owner[i] = b; sx[b] += xs[i]; sy[b] += ys[i]; cnt[b]++;
      }
      for (let k = 0; k < n; k++) if (cnt[k]) centers[k] = [sx[k] / cnt[k], sy[k] / cnt[k]];
    }
    const subs = [];
    for (let k = 0; k < n; k++) subs.push({ id: firstId + k, area: 0, strong: 0, cx: centers[k][0], cy: centers[k][1], rmax: 0, x0: W, x1: 0, y0: H, y1: 0, split: true });
    for (let i = 0; i < m; i++) {
      const s = subs[owner[i]], x = Math.floor(xs[i]), y = Math.floor(ys[i]);
      labels[y * W + x] = s.id;
      s.area++; s.x0 = Math.min(s.x0, x); s.x1 = Math.max(s.x1, x); s.y0 = Math.min(s.y0, y); s.y1 = Math.max(s.y1, y);
      s.rmax = Math.max(s.rmax, Math.hypot(xs[i] - s.cx, ys[i] - s.cy));
    }
    for (const s of subs) { s.strong = Math.round(c.strong * s.area / c.area); s.rp = s.rmax * 0.9; }   // (the 95% radius of a piece: close to its farthest pixel)
    return subs.filter((s) => s.area > 0);
  }

  // --- drawing into masks (floor space) -----------------------------------------------------------------

  // 1 where |distance from (cx, cy) - R| <= band: the ring
  function rasterRing(mask, w, h, cx, cy, R, band) {
    const y0 = Math.max(0, Math.floor(cy - R - band - 1)), y1 = Math.min(h - 1, Math.ceil(cy + R + band + 1));
    const x0 = Math.max(0, Math.floor(cx - R - band - 1)), x1 = Math.min(w - 1, Math.ceil(cx + R + band + 1));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (Math.abs(Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - R) <= band) mask[y * w + x] = 1;
      }
    }
  }

  // 1 inside the disc
  function rasterDisc(mask, w, h, cx, cy, R) {
    const y0 = Math.max(0, Math.floor(cy - R - 1)), y1 = Math.min(h - 1, Math.ceil(cy + R + 1));
    const x0 = Math.max(0, Math.floor(cx - R - 1)), x1 = Math.min(w - 1, Math.ceil(cx + R + 1));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= R) mask[y * w + x] = 1;
    }
  }

  // 1 within r of the segment (x1,y1)-(x2,y2)
  function rasterSegment(mask, w, h, x1, y1, x2, y2, r) {
    const y0 = Math.max(0, Math.floor(Math.min(y1, y2) - r - 1)), yb = Math.min(h - 1, Math.ceil(Math.max(y1, y2) + r + 1));
    const x0 = Math.max(0, Math.floor(Math.min(x1, x2) - r - 1)), xb = Math.min(w - 1, Math.ceil(Math.max(x1, x2) + r + 1));
    const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
    for (let y = y0; y <= yb; y++) {
      for (let x = x0; x <= xb; x++) {
        const t = len2 > 0 ? Math.min(1, Math.max(0, ((x + 0.5 - x1) * dx + (y + 0.5 - y1) * dy) / len2)) : 0;
        if (Math.hypot(x + 0.5 - (x1 + t * dx), y + 0.5 - (y1 + t * dy)) <= r) mask[y * w + x] = 1;
      }
    }
  }

  // 1 inside the rectangle [x0,x1] x [y0,y1]
  function rasterRect(mask, w, h, x0, y0, x1, y1) {
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(h - 1, Math.ceil(y1) - 1); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(w - 1, Math.ceil(x1) - 1); x++) mask[y * w + x] = 1;
    }
  }

  // everything we project (shapes of the scene, in floor pixels), as a mask of the pixels the camera must ignore.
  // pad = how far past the edge of each shape (delay jitter, calibration error, things that move while we draw)
  function rasterShapes(mask, w, h, shapes, pad) {
    for (const s of shapes) {
      if (s.k === 'ring') rasterRing(mask, w, h, s.x, s.y, s.r, s.w / 2 + pad);
      else if (s.k === 'line') rasterSegment(mask, w, h, s.x1, s.y1, s.x2, s.y2, s.w / 2 + pad + 2);
      else if (s.k === 'arrow') { rasterSegment(mask, w, h, s.x1, s.y1, s.x2, s.y2, s.w / 2 + pad + 2); rasterDisc(mask, w, h, s.x2, s.y2, s.head + pad); }
      else if (s.k === 'text') rasterRect(mask, w, h, s.x - s.hw - pad, s.y - s.hh - pad, s.x + s.hw + pad, s.y + s.hh + pad);
      else if (s.k === 'frame') {
        const e = s.inset + s.w + pad;
        rasterRect(mask, w, h, 0, 0, w, e); rasterRect(mask, w, h, 0, h - e, w, h);
        rasterRect(mask, w, h, 0, 0, e, h); rasterRect(mask, w, h, w - e, 0, w, h);
      }
    }
  }

  const api = { rasterSegment, rasterRect, rasterShapes, splitComp, warp, createBackground, bgAdd, bgFinish, foreground, estimateGain, dilate, erode, open, close, components, mergeComps, rasterRing, rasterDisc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VISION = api;
})(typeof window !== 'undefined' ? window : globalThis);
