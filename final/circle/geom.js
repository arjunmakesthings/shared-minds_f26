// geometry: fitting the projector -> camera mapping (a homography: the floor is flat, so one 3x3 matrix is exact).
// pure maths, no browser. matrices are flat arrays of 9 (row-major).

(function (root) {
  'use strict';

  // solve A x = b by gaussian elimination with pivoting. A: n arrays of n numbers. returns null if singular.
  function solve(A, b) {
    const n = b.length;
    const M = A.map((r, i) => r.concat([b[i]]));
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) return null;
      const tmp = M[c]; M[c] = M[p]; M[p] = tmp;
      for (let r = c + 1; r < n; r++) {
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    const x = new Array(n);
    for (let r = n - 1; r >= 0; r--) {
      let s = M[r][n];
      for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
      x[r] = s / M[r][r];
    }
    return x;
  }

  function mul3(a, b) {
    const o = new Array(9);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    return o;
  }

  function inv3(m) {
    const [a, b, c, d, e, f, g, h, i] = m;
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-14) return null;
    return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
  }

  function apply(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8];
    return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
  }

  // scale + shift that puts the points' centre at 0 and their mean distance at sqrt(2) (keeps the maths well conditioned)
  function normalizer(pts) {
    let cx = 0, cy = 0;
    for (const p of pts) { cx += p[0]; cy += p[1]; }
    cx /= pts.length; cy /= pts.length;
    let d = 0;
    for (const p of pts) d += Math.hypot(p[0] - cx, p[1] - cy);
    d /= pts.length;
    const s = d > 0 ? Math.SQRT2 / d : 1;
    return [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1];
  }

  // least-squares homography taking src[i] to dst[i] (4 or more pairs)
  function fitHomography(src, dst) {
    const n = src.length;
    if (n < 4) return null;
    const Ts = normalizer(src), Td = normalizer(dst);
    const AtA = Array.from({ length: 8 }, () => new Array(8).fill(0)), Atb = new Array(8).fill(0);
    const add = (row, rhs) => {
      for (let i = 0; i < 8; i++) { for (let j = 0; j < 8; j++) AtA[i][j] += row[i] * row[j]; Atb[i] += row[i] * rhs; }
    };
    for (let k = 0; k < n; k++) {
      const [x, y] = apply(Ts, src[k][0], src[k][1]);
      const [X, Y] = apply(Td, dst[k][0], dst[k][1]);
      add([x, y, 1, 0, 0, 0, -X * x, -X * y], X);
      add([0, 0, 0, x, y, 1, -Y * x, -Y * y], Y);
    }
    const h = solve(AtA, Atb);
    if (!h) return null;
    const Tdi = inv3(Td);
    if (!Tdi) return null;
    const H = mul3(Tdi, mul3([h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1], Ts));
    const s = H[8];
    if (!isFinite(s) || Math.abs(s) < 1e-12) return null;
    return H.map((v) => v / s);
  }

  function rng(seed) {   // small deterministic random numbers, so a calibration is repeatable
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // homography that survives wrong pairs (a dot that was not found where it should be, a reflection...):
  // try many random 4-point fits, keep the one most pairs agree with, refit on the agreeing pairs.
  // thresh: how far (in dst units) a pair may be from the fit to count as agreeing. returns {H, inliers, rms} or null.
  function fitHomographyRobust(src, dst, opts) {
    const o = Object.assign({ thresh: 4, iters: 400, minInliers: 6 }, opts);
    const n = src.length;
    if (n < Math.max(4, o.minInliers)) return null;
    const rand = rng(12345);
    const errOf = (H, k) => { const p = apply(H, src[k][0], src[k][1]); return Math.hypot(p[0] - dst[k][0], p[1] - dst[k][1]); };
    const inliersOf = (H) => { const a = []; for (let k = 0; k < n; k++) if (errOf(H, k) <= o.thresh) a.push(k); return a; };

    let best = null;
    for (let it = 0; it < o.iters; it++) {
      const idx = [];
      while (idx.length < 4) { const k = Math.floor(rand() * n); if (!idx.includes(k)) idx.push(k); }
      const H = fitHomography(idx.map((k) => src[k]), idx.map((k) => dst[k]));
      if (!H) continue;
      const inl = inliersOf(H);
      if (!best || inl.length > best.length) best = inl;
      if (best.length === n) break;
    }
    if (!best || best.length < o.minInliers || best.length < n * 0.5) return null;

    let inl = best, H = null;
    for (let pass = 0; pass < 3; pass++) {   // refit on all the agreeing pairs, and see who agrees now
      H = fitHomography(inl.map((k) => src[k]), inl.map((k) => dst[k]));
      if (!H) return null;
      const again = inliersOf(H);
      if (again.length < o.minInliers) return null;
      inl = again;
    }
    let s = 0;
    for (const k of inl) { const e = errOf(H, k); s += e * e; }
    return { H, inliers: inl, rms: Math.sqrt(s / inl.length) };
  }

  // for every floor pixel, which camera pixel to read (a 2x2 block starting there is averaged: less noise).
  // Hfc: floor -> camera. lx/ly are -1 where the camera cannot see that floor pixel.
  function buildLut(Hfc, FW, FH, CW, CH) {
    const n = FW * FH, lx = new Int16Array(n), ly = new Int16Array(n), valid = new Uint8Array(n);
    let count = 0;
    for (let y = 0; y < FH; y++) {
      for (let x = 0; x < FW; x++) {
        const i = y * FW + x;
        const [cx, cy] = apply(Hfc, x + 0.5, y + 0.5);
        const x0 = Math.floor(cx - 0.5), y0 = Math.floor(cy - 0.5);
        if (!(x0 >= 0 && y0 >= 0 && x0 + 1 < CW && y0 + 1 < CH)) { lx[i] = -1; ly[i] = -1; continue; }
        lx[i] = x0; ly[i] = y0; valid[i] = 1; count++;
      }
    }
    return { lx, ly, valid, count, FW, FH, CW, CH };
  }

  const api = { solve, mul3, inv3, apply, fitHomography, fitHomographyRobust, buildLut, rng };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GEOM = api;
})(typeof window !== 'undefined' ? window : globalThis);
