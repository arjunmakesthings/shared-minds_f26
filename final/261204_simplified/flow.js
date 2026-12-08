// pure logic for 261204 (no browser): where the options go in front of a person, how far they can walk before half the
// space is gone, which artists to offer, how a face is turned upright, which photo to show. node test.js checks it.
// uses lib.js (FP) for box geometry. all angles are in projector space (y down), radians.

(function (root) {
  const FP = typeof require !== 'undefined' ? require('./lib.js') : root.FP;
  const FL = {};

  FL.wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  FL.slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  // distance from (px, py) along (cos a, sin a) until it leaves the rectangle (0 if already outside)
  FL.rayExit = (px, py, a, rect) => {
    const dx = Math.cos(a), dy = Math.sin(a);
    if (px < rect.x0 || px > rect.x1 || py < rect.y0 || py > rect.y1) return 0;
    let t = Infinity;
    if (dx > 1e-9) t = Math.min(t, (rect.x1 - px) / dx); else if (dx < -1e-9) t = Math.min(t, (rect.x0 - px) / dx);
    if (dy > 1e-9) t = Math.min(t, (rect.y1 - py) / dy); else if (dy < -1e-9) t = Math.min(t, (rect.y0 - py) / dy);
    return t === Infinity ? 0 : t;
  };

  // the point `d` ahead of (px, py) along `a`, pulled back inside the rectangle
  FL.aheadInside = (px, py, a, d, rect) => {
    const x = px + Math.cos(a) * d, y = py + Math.sin(a) * d;
    return [Math.min(rect.x1, Math.max(rect.x0, x)), Math.min(rect.y1, Math.max(rect.y0, y))];
  };

  // three options in front of a person at (px, py) whose front is the angle `front`.
  // the text is "reader-aligned": its up points the way the person faces (box angle = front + 90 deg), so it reads upright to them
  // whichever way they came in. the middle option is straight ahead, the other two off to each side and a little nearer.
  // the search tries (smallest cost first): turning the fan away from straight ahead (only as far as it must), shrinking the
  // letters (down to o.minScale), bringing it closer, spreading or tightening it. each option must lie wholly inside `rect`,
  // never nearer than o.clear to the person, and not touch another. returns {boxes, scale, rot, spread, dist} or null.
  FL.layoutFan = (px, py, front, o, rect) => {
    const minScale = o.minScale === undefined ? 0.7 : o.minScale;
    const rots = [0, 15, -15, 30, -30, 45, -45, 60, -60, 75, -75, 90, -90].map((d) => d * Math.PI / 180);
    const scales = [1, 0.9, 0.8, 0.7].filter((s) => s >= minScale - 1e-9);
    const dists = [1, 0.88, 0.76, 0.66].map((k) => k * o.dist);
    const spreads = [48, 38, 58, 30, 68].map((d) => d * Math.PI / 180);
    const combos = [];
    for (const rot of rots) for (const s of scales) for (const d of dists) for (const sp of spreads) {
      combos.push({ rot, s, d, sp, cost: Math.abs(rot) / (Math.PI / 2) * 3 + (1 - s) * 6 + (1 - d / o.dist) * 1.5 + Math.abs(sp - 48 * Math.PI / 180) * 0.4 });
    }
    combos.sort((a, b) => a.cost - b.cost);
    const ang = front + Math.PI / 2;
    for (const c of combos) {
      const offs = [-c.sp, 0, c.sp], ds = [c.d * 0.82, c.d, c.d * 0.82];
      const boxes = offs.map((off, i) => ({ x: px + Math.cos(front + c.rot + off) * ds[i], y: py + Math.sin(front + c.rot + off) * ds[i], ang, w: o.w * c.s, h: o.h * c.s, name: i }));
      let ok = true;
      for (const b of boxes) {
        const cs = FP.boxCorners(b);
        if (cs.some(([x, y]) => Math.hypot(x - px, y - py) < o.clear) || !cs.every(([x, y]) => x >= rect.x0 && x <= rect.x1 && y >= rect.y0 && y <= rect.y1)) { ok = false; break; }
      }
      if (ok) for (let i = 0; i < 3 && ok; i++) for (let j = i + 1; j < 3; j++) if (FP.boxesOverlap(boxes[i], boxes[j], 0.04 * o.dist)) { ok = false; break; }
      if (ok) return { boxes, scale: c.s, rot: c.rot, spread: c.sp, dist: c.d };
    }
    return null;
  };

  // three artists. `counts` = {slug: number of stored photos} (or null). if anyone has a photo, at least one option is an
  // artist with a photo, so there is someone to meet; and never all three of one kind (painters / musicians).
  FL.pickArtists = (list, counts, rng) => {
    const r = rng || Math.random, shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const has = (a) => counts && counts[FL.slug(a.name)] > 0;
    const withPhotos = shuffle(list.filter(has));
    const chosen = [];
    if (withPhotos.length) chosen.push(withPhotos[0]);
    for (const a of shuffle(list)) {
      if (chosen.length === 3) break;
      if (chosen.includes(a)) continue;
      if (chosen.length === 2 && chosen.every((c) => c.kind === a.kind)) continue;   // would make three of a kind
      chosen.push(a);
    }
    return shuffle(chosen);
  };

  // which saved photo to show: not the one just taken, prefer one not shown lately. files: names in that artist's folder.
  FL.pickPhoto = (files, own, recent, rng) => {
    const r = rng || Math.random;
    const others = files.filter((f) => f !== own);
    if (!others.length) return null;
    const fresh = others.filter((f) => !(recent || []).includes(f));
    const pool = fresh.length ? fresh : others;
    return pool[Math.floor(r() * pool.length)];
  };

  // mediapipe's face keypoints (normalised x, y): 0 right eye, 1 left eye, 2 nose, 3 mouth. returns the rotation (radians)
  // to apply to the picture so the face is upright (eyes above mouth). uses eye-midpoint -> mouth as "down", so it does not
  // matter which eye is which, or whether they are upside down.
  FL.uprightRotation = (kp, w, h) => {
    const ex = (kp[0].x + kp[1].x) / 2 * w, ey = (kp[0].y + kp[1].y) / 2 * h, mx = kp[3].x * w, my = kp[3].y * h;
    return Math.PI / 2 - Math.atan2(my - ey, mx - ex);
  };

  // scale so a picture of iw x ih, centred on (W/2, H/2) and turned by `rot`, covers a W x H canvas
  FL.coverScale = (W, H, iw, ih, rot) => {
    const c = Math.cos(rot), s = Math.sin(rot);
    let k = 0;
    for (const [x, y] of [[W / 2, H / 2], [-W / 2, H / 2], [W / 2, -H / 2], [-W / 2, -H / 2]]) {
      const u = x * c + y * s, v = -x * s + y * c;   // the corner, in the picture's own axes
      k = Math.max(k, 2 * Math.abs(u) / iw, 2 * Math.abs(v) / ih);
    }
    return k;
  };

  // the next index that is not the last one
  FL.nextIndex = (n, last, rng) => {
    const r = rng || Math.random;
    if (n < 2) return 0;
    let i = Math.floor(r() * n);
    if (i === last) i = (i + 1) % n;
    return i;
  };

  // split text into lines no wider than maxW, using measure(text) -> width
  FL.wrap = (text, maxW, measure) => {
    const words = text.split(/\s+/), lines = [];
    let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (cur && measure(t) > maxW) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
    return lines;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = FL; else root.FL = FL;
})(typeof self !== 'undefined' ? self : this);
