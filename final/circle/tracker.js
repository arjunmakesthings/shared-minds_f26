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
      maxSpeed: 14,        // no human moves faster than this many body radii per second (a jog is ~12): anything "faster" is a glitch, not a person
      maxR0: 0, maxExt: 0, // (set from outside once we know how big one person is) a person never gets bigger than this: 0 = no limit
      jitterK: 0.8,       // the centre of a blob wobbles by up to this many body radii from frame to frame (an arm comes and goes)
    }, cfg);
    const tracks = [];
    let nextId = 1, jumps = 0, confirms = 0;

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
      const lim = c.maxSpeed * Math.max(tr.r0, 1), sp = Math.hypot(tr.vx, tr.vy);   // a person cannot be faster than a human: it is noise
      if (sp > lim) { tr.vx *= lim / sp; tr.vy *= lim / sp; }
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
      // a blob can only be the same person if getting there is humanly possible: the wobble of the blob's centre, plus the most a
      // person can walk since we last saw them. a blob further away is somebody else (or noise), never a person who teleported.
      tracks.forEach((tr, ti) => {
        let jumped = false;
        comps.forEach((k, ki) => {
          const d = Math.hypot(k.cx - tr.px, k.cy - tr.py);
          const seenAgo = Math.max(0.033, (t - tr.lastSeen) / 1000);
          const reach = Math.max(c.minGate, Math.min(c.gateK * tr.r0, (c.jitterK + c.maxSpeed * seenAgo) * tr.r0));
          if (d <= reach) pairs.push({ d, ti, ki });
          else if (d <= Math.max(c.minGate, c.gateK * tr.r0)) jumped = true;   // would have matched before: an impossible jump
        });
        if (jumped && tr.confirmed) jumps++;   // (once per person per frame)
      });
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
          if (c.maxR0 > 0) tr.r0 = Math.min(tr.r0, c.maxR0);   // a blob swollen by the camera re-exposing is not a bigger person
          if (c.maxExt > 0) tr.ext = Math.min(tr.ext, c.maxExt);
          tr.x = tr.px + (k.cx - tr.px) * c.alpha;
          tr.y = tr.py + (k.cy - tr.py) * c.alpha;
          tr.hits++; tr.misses = 0; tr.lastSeen = t; tr.compId = k.id; tr.area = k.area;
          if (k.contrast !== undefined) tr.contrast = tr.contrast === undefined ? k.contrast : tr.contrast + (k.contrast - tr.contrast) * 0.1;
          if (Math.hypot(tr.x - tr.anchor.x, tr.y - tr.anchor.y) > c.stillRadius) tr.anchor = { x: tr.x, y: tr.y, t };   // how long it has stayed put: tr.staticMs
          tr.staticMs = t - tr.anchor.t;
          if (tr.hits >= c.confirmHits && !tr.confirmed) { tr.confirmed = true; confirms++; }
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
        // (anything smaller than the person it sits next to counts as a piece of them: better to miss a real neighbour than to
        // give one person two circles)
        if (!k.split) for (const tr of tracks) if (k.area < 0.9 * tr.area && Math.hypot(k.cx - tr.x, k.cy - tr.y) < c.suppressK * Math.max(tr.r0, tr.ext / 1.3)) return;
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

      // two tracks whose centres are closer than one body radius are one person seen twice (two real people cannot stand
      // that close: touching shoulders are about two radii apart). keep the older one, drop the other.
      for (let i = tracks.length - 1; i >= 0; i--) {
        const a = tracks[i];
        if (tracks.some((b) => b !== a && (b.hits > a.hits || (b.hits === a.hits && b.id < a.id)) && Math.hypot(a.x - b.x, a.y - b.y) < Math.max(a.r0, b.r0))) tracks.splice(i, 1);
      }

      for (let i = tracks.length - 1; i >= 0; i--) {   // forget people who are gone
        const tr = tracks[i];
        if (tr.confirmed ? t - tr.lastSeen > c.lostMs : tr.misses >= c.tentativeMiss) tracks.splice(i, 1);
      }
      return tracks;
    }

    return { tracks, update, cfg: c, reset() { tracks.length = 0; }, get born() { return nextId - 1; }, get jumps() { return jumps; }, get confirms() { return confirms; } };
  }

  const api = { createTracker };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TRACKER = api;
})(typeof window !== 'undefined' ? window : globalThis);
