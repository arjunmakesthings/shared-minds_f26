// follows people from one frame's blobs to the next. pure, no browser.
//
// a new blob must last a few frames before it becomes a person (noise does not get a circle);
// a person who is not seen for a moment is carried along ("coasting") rather than dropped, and only
// lost after lostMs: a short dropout never makes the circle blink.
// direction: a straight line fitted through where the person was in the last 0.4 s. it only counts as walking
// above a speed (hysteresis: walking starts above moveHi, stops below moveLo); standing still keeps the last direction.
// units: floor pixels, milliseconds. speeds are in body radii per second, so they do not depend on the camera height.

(function (root) {
  'use strict';

  function createTracker(cfg) {
    const c = Object.assign({
      confirmHits: 5,      // frames in a row before a blob is a person
      tentativeMiss: 2,    // a tentative blob that disappears for this many frames is dropped
      lostMs: 1500,        // a person not seen this long is gone
      gateK: 2.2,          // a blob may be this many body radii away from where we expect the person
      minGate: 10,         // ...but never closer than this many pixels
      alpha: 0.5,          // how much of the new position is taken per frame
      velWindowMs: 400,
      moveHi: 0.8, moveLo: 0.4,
      turn: 0.3,           // how fast the assumed direction swings to a new one
      suppressK: 2.4,      // a new blob within this many body radii of a person is part of that person
      stillRadius: 2,      // 'perfectly still': it has not left a circle of this many pixels (real people always sway a little more than that)
      minContrast: 0,      // a new person needs a blob that differs from the empty floor at least this much on average (0 = no limit)
    }, cfg);
    const tracks = [];
    let nextId = 1;

    function regress(h, t) {   // velocity (px/s) of the points of the last velWindowMs
      const pts = [];
      for (let i = h.length - 1; i >= 0 && t - h[i].t <= c.velWindowMs; i--) pts.push(h[i]);
      if (pts.length < 4 || pts[0].t - pts[pts.length - 1].t < 150) return null;
      let tm = 0, xm = 0, ym = 0;
      for (const p of pts) { tm += p.t; xm += p.x; ym += p.y; }
      tm /= pts.length; xm /= pts.length; ym /= pts.length;
      let stt = 0, stx = 0, sty = 0;
      for (const p of pts) { const dt = (p.t - tm) / 1000; stt += dt * dt; stx += dt * (p.x - xm); sty += dt * (p.y - ym); }
      return stt > 0 ? { vx: stx / stt, vy: sty / stt } : null;
    }

    function setMotion(tr, t) {
      const v = regress(tr.hist, t);
      if (v) { tr.vx = v.vx; tr.vy = v.vy; }
      tr.speed = Math.hypot(tr.vx, tr.vy) / Math.max(tr.r0, 1);
      if (!tr.moving && tr.speed > c.moveHi) tr.moving = true;
      else if (tr.moving && tr.speed < c.moveLo) tr.moving = false;
      if (tr.moving) {
        const target = Math.atan2(tr.vy, tr.vx);
        if (tr.heading === null) tr.heading = target;
        else {
          let da = target - tr.heading;
          while (da > Math.PI) da -= 2 * Math.PI;
          while (da < -Math.PI) da += 2 * Math.PI;
          tr.heading += da * c.turn;
        }
      }
    }

    function update(comps, t) {
      for (const tr of tracks) {   // where each person should be now
        const dt = Math.min(0.25, (t - tr.t) / 1000);
        tr.px = tr.x + tr.vx * dt;
        tr.py = tr.y + tr.vy * dt;
      }

      // match: closest pairs first
      const pairs = [];
      tracks.forEach((tr, ti) => comps.forEach((k, ki) => {
        const d = Math.hypot(k.cx - tr.px, k.cy - tr.py);
        if (d <= Math.max(c.minGate, c.gateK * tr.r0)) pairs.push({ d, ti, ki });
      }));
      pairs.sort((a, b) => a.d - b.d);
      const trUsed = new Set(), kUsed = new Set(), match = new Map();
      for (const p of pairs) {
        if (trUsed.has(p.ti) || kUsed.has(p.ki)) continue;
        trUsed.add(p.ti); kUsed.add(p.ki);
        match.set(p.ti, p.ki);
      }

      tracks.forEach((tr, ti) => {
        if (match.has(ti)) {
          const k = comps[match.get(ti)];
          // body size: grows quickly (someone walking in is only partly visible at first), shrinks slowly
          const r = Math.sqrt(k.area / Math.PI), e = k.rp;
          const rt = Math.min(1.6 * tr.r0, Math.max(0.6 * tr.r0, r)), et = Math.min(1.6 * tr.ext, Math.max(0.6 * tr.ext, e));
          tr.r0 += (rt - tr.r0) * (rt > tr.r0 ? 0.25 : 0.04);
          tr.ext += (et - tr.ext) * (et > tr.ext ? 0.25 : 0.04);
          tr.x = tr.px + (k.cx - tr.px) * c.alpha;
          tr.y = tr.py + (k.cy - tr.py) * c.alpha;
          tr.hits++; tr.misses = 0; tr.lastSeen = t; tr.compId = k.id; tr.area = k.area;
          if (k.contrast !== undefined) tr.contrast = tr.contrast === undefined ? k.contrast : tr.contrast + (k.contrast - tr.contrast) * 0.1;
          if (Math.hypot(tr.x - tr.anchor.x, tr.y - tr.anchor.y) > c.stillRadius) tr.anchor = { x: tr.x, y: tr.y, t };   // how long it has stayed put: tr.staticMs
          tr.staticMs = t - tr.anchor.t;
          if (tr.hits >= c.confirmHits) tr.confirmed = true;
        } else {   // not seen this frame: carry on at the speed it had, slowing down
          tr.x = tr.px; tr.y = tr.py;
          tr.vx *= 0.85; tr.vy *= 0.85;
          tr.misses++; tr.compId = 0;
          if (!tr.confirmed) tr.hits = 0;
        }
        tr.t = t;
        tr.hist.push({ t, x: tr.x, y: tr.y });
        while (tr.hist.length > 2 && t - tr.hist[0].t > 800) tr.hist.shift();
        if (match.has(ti)) setMotion(tr, t);
        else { tr.speed = Math.hypot(tr.vx, tr.vy) / Math.max(tr.r0, 1); if (tr.moving && tr.speed < c.moveLo) tr.moving = false; }
      });

      // new blobs: a person, unless it is part of someone we already follow
      comps.forEach((k, ki) => {
        if (kUsed.has(ki)) return;
        if (k.contrast !== undefined && k.contrast < c.minContrast) return;   // too faint to be a person: a patch of floor that looks different
        // part of a person we already follow (an arm that came loose for a moment, a bit of the shadow)? not a new person
        // (a blob cut out of a bigger one, or about as big as a person, is a person: only small bits are suppressed)
        if (!k.split) for (const tr of tracks) if (k.area < 0.5 * tr.area && Math.hypot(k.cx - tr.x, k.cy - tr.y) < c.suppressK * Math.max(tr.r0, tr.ext / 1.3)) return;
        tracks.push({
          id: nextId++, confirmed: false, hits: 1, misses: 0, born: t, lastSeen: t, t,
          x: k.cx, y: k.cy, px: k.cx, py: k.cy, vx: 0, vy: 0, speed: 0, moving: false, heading: null,
          contrast: k.contrast, anchor: { x: k.cx, y: k.cy, t }, staticMs: 0,
          r0: Math.sqrt(k.area / Math.PI), ext: k.rp, area: k.area, compId: k.id, hist: [{ t, x: k.cx, y: k.cy }],
        });
      });

      // a track that lost its blob (misses) and now sits inside another person is a leftover of a split: drop it at once
      for (let i = tracks.length - 1; i >= 0; i--) {
        const a = tracks[i];
        if (a.misses < 3) continue;
        if (tracks.some((b) => b !== a && b.misses === 0 && Math.hypot(a.x - b.x, a.y - b.y) < b.ext)) tracks.splice(i, 1);
      }

      for (let i = tracks.length - 1; i >= 0; i--) {   // forget people who are gone
        const tr = tracks[i];
        if (tr.confirmed ? t - tr.lastSeen > c.lostMs : tr.misses >= c.tentativeMiss) tracks.splice(i, 1);
      }
      return tracks;
    }

    return { tracks, update, cfg: c, reset() { tracks.length = 0; }, get born() { return nextId - 1; } };
  }

  const api = { createTracker };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TRACKER = api;
})(typeof window !== 'undefined' ? window : globalThis);
