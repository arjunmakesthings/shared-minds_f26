// what we project once two or more people are on the floor. pure, no browser: people in, shapes out.
//
//   idle      nobody, or one person: nothing is shown. two or more for 0.7 s: gather.
//   gather    a frame round the space, the smallest circle round each person. circles too close to each other, or no room
//             for the text: an arrow on each person involved, pointing the way to move. late arrivals join the group.
//             enough room for the text for 0.8 s: question.
//   question  the question is written on the floor (always upright for the floor's bottom edge) and a line joins it to each
//             circle. it fades in, stays about 10 s (longer for a longer question), fades out together with everything else.
//   done      nothing is shown. nobody is shown anything again until the floor has been empty for 3 s.
//
// people: [{id, x, y, r, rx, ry, w}]  centre and circle radius (rx, ry = where the circle is drawn, w = its line width).
// everything in floor pixels. shapes: ring, arrow, line, text, frame (see floor.html, which draws them).

(function (root) {
  'use strict';
  const Q = typeof require !== 'undefined' ? require('./questions.js') : root.QUESTIONS;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // how the question is written: lines, letter size, and the box it fills (half width hw, half height hh)
  function textLayout(q, FW, FH, scale, cfg) {
    const st = cfg.style, room = 2 * (st.inset + cfg.margin);
    let size = st.fontPx > 0 ? st.fontPx * scale : Math.max(cfg.minFont, Math.round(cfg.fontFrac * FH * scale));
    const width = (text, sz) => (cfg.measure ? cfg.measure(text, sz) : text.length * 0.56 * sz);
    for (;;) {
      const maxW = cfg.maxWFrac * FW * scale;
      const lines = [];
      let cur = '';
      for (const word of q.split(/\s+/)) {
        if (cur && width(cur + ' ' + word, size) > maxW) { lines.push(cur); cur = word; } else cur = cur ? cur + ' ' + word : word;
      }
      if (cur) lines.push(cur);
      const w = Math.max(...lines.map((l) => width(l, size))) + 0.7 * size, h = lines.length * 1.2 * size + 0.5 * size;
      if ((w + room <= FW && h + room <= FH) || size <= 2) return { lines, size, hw: w / 2, hh: h / 2 };
      size = Math.max(2, size * 0.9);   // never bigger than the floor itself
    }
  }

  const rectCircleDist = (px, py, x, y, hw, hh) => Math.hypot(Math.max(Math.abs(px - x) - hw, 0), Math.max(Math.abs(py - y) - hh, 0));

  // distance from a point to a segment
  function segDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.min(1, Math.max(0, ((px - x1) * dx + (py - y1) * dy) / l2)) : 0;
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  // would the lines from a text box at (x, y) to every circle cross another person's circle?
  function linesCross(layout, x, y, circles, cfg) {
    for (const a of circles) {
      const qx = Math.min(x + layout.hw, Math.max(x - layout.hw, a.x)), qy = Math.min(y + layout.hh, Math.max(y - layout.hh, a.y));
      for (const b of circles) if (b !== a && segDist(b.x, b.y, qx, qy, a.x, a.y) < b.r + 2) return true;
    }
    return false;
  }

  // the free spot nearest to `near` where the box fits inside the frame without touching any circle (null if none)
  function findSpot(layout, circles, FW, FH, cfg, near) {
    const lo = cfg.style.inset + cfg.margin, step = 3;
    let best = null, bd = 1e18;
    for (let y = lo + layout.hh; y <= FH - lo - layout.hh; y += step) {
      for (let x = lo + layout.hw; x <= FW - lo - layout.hw; x += step) {
        let clear = true;
        for (const c of circles) if (rectCircleDist(c.x, c.y, x, y, layout.hw, layout.hh) < c.r + cfg.margin) { clear = false; break; }
        if (!clear || linesCross(layout, x, y, circles, cfg)) continue;   // (the lines must not run over somebody else)
        const d = Math.hypot(x - near[0], y - near[1]);
        if (d < bd) { bd = d; best = { x, y }; }
      }
    }
    return best;
  }

  // the spot with the most free space round it, even if it does not quite fit (used when the floor is simply too small)
  function findBestSpot(layout, circles, FW, FH, cfg, near) {
    const lo = cfg.style.inset + cfg.margin, step = 3;
    let best = null, bv = -1e18;
    for (let y = lo + layout.hh; y <= FH - lo - layout.hh; y += step) {
      for (let x = lo + layout.hw; x <= FW - lo - layout.hw; x += step) {
        let clear = 1e9;
        for (const c of circles) clear = Math.min(clear, rectCircleDist(c.x, c.y, x, y, layout.hw, layout.hh) - c.r);
        const v = clear - 0.01 * Math.hypot(x - near[0], y - near[1]);
        if (v > bv) { bv = v; best = { x, y }; }
      }
    }
    return best;
  }

  function createGame(opts) {
    const cfg = Object.assign({
      holdTwoMs: 700, holdOkMs: 800, dropMs: 1000, leaveFadeMs: 800, relaxAfterMs: 20000, doneMaxMs: 60000,
      fadeInMs: 1200, fadeOutMs: 2500, arrowLingerMs: 400,
      margin: 6, inset: 4, frameW: 2, minGap: 6,
      fontFrac: 0.075, minFont: 9, maxWFrac: 0.30,
      scales: [1, 0.85, 0.7],
      alwaysCircle: false,   // (tests only) a circle round every person, even one on their own
      rng: Math.random,
    }, opts);
    // the look, in floor pixels (the controller sets these from settings.md); the defaults are used when there is no controller
    cfg.style = Object.assign({ inset: 4, frameW: 2, lineW: 2, arrowW: 3, arrowHead: 8, fontPx: 0, fontFamily: 'Helvetica, Arial, sans-serif', fontWeight: 'bold', baseMs: 8000, perWordMs: 800, resetMs: 1000 }, cfg.style, opts && opts.style);

    let fadeLen = 2500, doneSince = null, gatherStart = 0, st = 'idle', twoSince = null, lessSince = null, okSince = null, emptySince = null, lostSince = null;
    let group = [], q = null, layouts = null, plan = null, qStart = 0, qDur = 0, fadeFrom = null;
    const used = [], arrows = new Map();   // arrows: id -> {angle, shownAt, lastBad}

    const empty = (info) => ({ shapes: [], info });

    function toIdle() { fadeLen = cfg.fadeOutMs; doneSince = null; st = 'idle'; twoSince = lessSince = okSince = emptySince = lostSince = null; group = []; q = null; plan = null; fadeFrom = null; arrows.clear(); }

    // the best fitting size: the biggest letters that still find a free spot
    function fitFor(circles, FW, FH, near) {
      for (let i = 0; i < layouts.length; i++) {
        const spot = findSpot(layouts[i], circles, FW, FH, cfg, near);
        if (spot) return { layout: layouts[i], spot, index: i };
      }
      return null;
    }

    // which way should a person move? away from whoever is too close, slid along the walls if one is in the way
    function awayDir(p, people, bad, FW, FH, cx, cy) {
      let vx = 0, vy = 0;
      for (const o of people) {
        if (o.id === p.id || !bad.has(o.id)) continue;
        const d = Math.hypot(p.x - o.x, p.y - o.y) || 1;
        vx += (p.x - o.x) / d; vy += (p.y - o.y) / d;
      }
      if (Math.hypot(vx, vy) < 0.2) { vx = p.x - cx; vy = p.y - cy; }
      if (Math.hypot(vx, vy) < 0.2) { vx = p.x < FW / 2 ? -1 : 1; vy = 0; }
      const room = p.r + 14, lo = cfg.style.inset + 2;
      if ((vx < 0 && p.x - room < lo) || (vx > 0 && p.x + room > FW - lo)) vx = 0;   // a wall that way: slide along it
      if ((vy < 0 && p.y - room < lo) || (vy > 0 && p.y + room > FH - lo)) vy = 0;
      if (Math.hypot(vx, vy) < 0.05) return null;   // against a wall with nowhere to go: no arrow (the other person moves)
      return Math.atan2(vy, vx);
    }

    function arrowShape(p, ang, a, FH) {
      const len = clamp(0.9 * p.r, 22, 46), start = p.r + 5;
      return { k: 'arrow', x1: p.rx + Math.cos(ang) * start, y1: p.ry + Math.sin(ang) * start, x2: p.rx + Math.cos(ang) * (start + len), y2: p.ry + Math.sin(ang) * (start + len), w: cfg.style.arrowW, head: cfg.style.arrowHead, a };
    }

    function lineShape(p, box, a) {   // from the circle to the nearest point of the text box
      const qx = clamp(p.x, box.x - box.hw, box.x + box.hw), qy = clamp(p.y, box.y - box.hh, box.y + box.hh);
      const d = Math.hypot(qx - p.x, qy - p.y);
      if (d < p.r + 3) return null;
      return { k: 'line', x1: p.x + ((qx - p.x) / d) * p.r, y1: p.y + ((qy - p.y) / d) * p.r, x2: qx, y2: qy, w: cfg.style.lineW, a };
    }

    const ringShape = (p, a) => ({ k: 'ring', x: p.rx, y: p.ry, r: p.r, w: p.w, a });
    const frameShape = (a) => ({ k: 'frame', inset: cfg.style.inset, w: cfg.style.frameW, a });

    function update(allPeople, t, FW, FH) {
      const people = allPeople.filter((p) => !p.gone);   // somebody whose blob has vanished has left: no circle, and they do not keep anything open
      const n = people.length;
      const info = { state: st, people: n };

      if (st === 'idle') {
        twoSince = n >= 2 ? (twoSince === null ? t : twoSince) : null;
        if (twoSince !== null && t - twoSince >= cfg.holdTwoMs) {
          st = 'gather'; okSince = lessSince = null; gatherStart = t;
          q = Q.pickQuestion(cfg.rng, used);
          layouts = cfg.scales.map((s) => textLayout(q, FW, FH, s, cfg));
          info.state = st;
        } else return cfg.alwaysCircle ? { shapes: people.map((p) => ringShape(p, 1)), info } : empty(info);
      }

      if (st === 'done') {
        if (doneSince === null) doneSince = t;
        if (t - doneSince >= cfg.doneMaxMs) { toIdle(); return empty({ state: 'idle', people: n }); }   // never stay blank for ever (somebody who simply stays)
        // back to idle as soon as nobody real has been on the floor for "reset seconds" (pretend people do not hold it open)
        if (people.every((p) => p.fake)) { emptySince = emptySince === null ? t : emptySince; if (t - emptySince >= cfg.style.resetMs) toIdle(); } else emptySince = null;
        info.state = st;
        return empty(info);
      }

      if (st === 'gather') {
        if (n < 2) {
          lessSince = lessSince === null ? t : lessSince;
          if (t - lessSince >= cfg.dropMs) { toIdle(); return empty({ state: 'idle', people: n }); }
        } else lessSince = null;
        info.q = q;
        const shapes = [frameShape(1)];
        if (n >= 2) {
          const cx = people.reduce((s, p) => s + p.x, 0) / n, cy = people.reduce((s, p) => s + p.y, 0) / n;
          let fit = fitFor(people, FW, FH, [cx, cy]);
          const base = layouts[0];
          let tight = Infinity;
          for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) tight = Math.min(tight, Math.hypot(people[i].x - people[j].x, people[i].y - people[j].y) - people[i].r - people[j].r);
          if (!fit && t - gatherStart > cfg.relaxAfterMs && tight >= cfg.minGap) {   // too small a floor to ever fit: best effort
            const L = layouts[layouts.length - 1], spot = findBestSpot(L, people, FW, FH, cfg, [cx, cy]);
            if (spot) { fit = { layout: L, spot, index: layouts.length - 1 }; info.relaxed = true; }
          }
          const bad = new Set();
          let worst = null;
          for (let i = 0; i < n; i++) {
            for (let j = i + 1; j < n; j++) {
              const a = people[i], b = people[j], gap = Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r;
              const phi = Math.atan2(b.y - a.y, b.x - a.x), need = Math.abs(Math.cos(phi)) * 2 * base.hw + Math.abs(Math.sin(phi)) * 2 * base.hh + 2 * cfg.margin;
              if (gap < cfg.minGap || (!fit && gap < need)) { bad.add(a.id); bad.add(b.id); }
              if (!worst || gap - need < worst.v) worst = { v: gap - need, a: a.id, b: b.id };
            }
          }
          if (!fit && !bad.size && worst) { bad.add(worst.a); bad.add(worst.b); }   // nothing obviously wrong, yet no room: the tightest pair moves
          info.arrows = {};
          for (const p of people) {
            let ar = arrows.get(p.id);
            const want = bad.has(p.id) ? awayDir(p, people, bad, FW, FH, cx, cy) : null;
            if (want !== null) {
              if (!ar) ar = { angle: want, shownAt: t, lastBad: t };
              else { let da = want - ar.angle; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; ar.angle += da * 0.15; }
              ar.lastBad = t;
              arrows.set(p.id, ar);
            }
            if (ar && t - ar.lastBad < cfg.arrowLingerMs) {   // an arrow stays a moment after the person is safe: no blinking
              const pulse = 0.7 + 0.3 * Math.sin((t - ar.shownAt) / 1000 * Math.PI * 2 * 0.9);
              shapes.push(arrowShape(p, ar.angle, pulse, FH));
              info.arrows[p.id] = ar.angle;
            } else if (ar) arrows.delete(p.id);
          }
          info.fit = !!fit; info.bad = Array.from(bad); info.worstGap = worst ? worst.v : null;
          const ok = !!fit && bad.size === 0;
          okSince = ok ? (okSince === null ? t : okSince) : null;
          if (ok && t - okSince >= cfg.holdOkMs) {
            st = 'question'; group = people.map((p) => p.id); qStart = t; fadeFrom = null; fadeLen = cfg.fadeOutMs; lostSince = null; arrows.clear();
            const words = q.split(/\s+/).length;
            qDur = clamp(cfg.style.baseMs + cfg.style.perWordMs * words, 3000, 90000);   // "favorite visual artist?" is about 10 s
            plan = { layout: fit.layout, x: fit.spot.x, y: fit.spot.y };
          }
        } else okSince = null;
        for (const p of people) shapes.push(ringShape(p, 1));
        if (st === 'gather') { info.state = st; return { shapes, info }; }
      }

      // st === 'question'
      const members = people.filter((p) => group.includes(p.id));
      if (members.length < 2) {   // somebody left: after a moment everything fades away quickly (at once if everybody left)
        lostSince = lostSince === null ? t : lostSince;
        if ((t - lostSince >= cfg.dropMs || members.length === 0) && fadeFrom === null) { fadeFrom = t; fadeLen = cfg.leaveFadeMs; }
      } else lostSince = null;
      const fadeStart = fadeFrom !== null ? fadeFrom : qStart + qDur - cfg.fadeOutMs;
      const fl = fadeFrom !== null ? fadeLen : cfg.fadeOutMs;
      const out = clamp(1 - (t - fadeStart) / fl, 0, 1), inn = clamp((t - qStart) / cfg.fadeInMs, 0, 1);
      if (t - fadeStart >= fl) { st = 'done'; emptySince = null; doneSince = t; info.state = st; return empty(info); }

      // the text stays where it is, unless somebody walks into it: then it moves to the nearest free spot
      const L = plan.layout;
      if (members.some((p) => rectCircleDist(p.x, p.y, plan.x, plan.y, L.hw, L.hh) < p.r + 1)) {
        const spot = findSpot(L, members, FW, FH, cfg, [plan.x, plan.y]);
        if (spot) { plan.x += (spot.x - plan.x) * 0.25; plan.y += (spot.y - plan.y) * 0.25; }
      }
      const box = { x: plan.x, y: plan.y, hw: L.hw, hh: L.hh };
      const shapes = [frameShape(out)];
      for (const p of members) shapes.push(ringShape(p, out));
      for (const p of members) { const l = lineShape(p, box, inn * out); if (l) shapes.push(l); }
      shapes.push({ k: 'text', x: box.x, y: box.y, hw: box.hw, hh: box.hh, lines: L.lines, size: L.size, font: cfg.style.fontFamily, weight: cfg.style.fontWeight, a: inn * out });
      info.q = q; info.box = box; info.remainingMs = Math.max(0, qStart + qDur - t); info.group = group.slice(); info.state = st;
      return { shapes, info };
    }

    return { update, reset: toIdle, get state() { return st; }, cfg };
  }

  const api = { createGame, textLayout, findSpot, findBestSpot, rectCircleDist };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GAME = api;
})(typeof window !== 'undefined' ? window : globalThis);
