// lib.js: the maths and the rules for test 04, with nothing browser-specific in it so test.js can check it in node.
//  - the topics are flattened from 10 numbers to a 2d map (pca), scaled so the outermost topic sits at radius 1
//  - a game: you and 5 bots start in the middle. round 1 offers topics around the rim. after every pick, the next
//    options are the topics sitting halfway between you and each bot. picks pull everyone together until you and a
//    bot stand on the same word.

(function (root) {
  const D = typeof module !== 'undefined' && module.exports ? require('./data.js') : root.TasteData;
  const G = {};

  // --- the 2d map ----------------------------------------------------------------

  // pca by power iteration: the two directions along which the topics differ most. deterministic.
  function layout(rows) {
    const n = rows.length, d = rows[0].length;
    const mean = Array.from({ length: d }, (_, j) => rows.reduce((s, r) => s + r[j], 0) / n);
    let X = rows.map((r) => r.map((v, j) => v - mean[j]));
    const axes = [];
    for (let k = 0; k < 2; k++) {
      let v = Array.from({ length: d }, (_, j) => 1 + j * 0.01);
      for (let it = 0; it < 200; it++) {
        const w = new Array(d).fill(0);
        for (const r of X) { const p = r.reduce((s, x, j) => s + x * v[j], 0); for (let j = 0; j < d; j++) w[j] += p * r[j]; }
        const norm = Math.hypot(...w) || 1;
        v = w.map((x) => x / norm);
      }
      const big = v.reduce((b, x) => (Math.abs(x) > Math.abs(b) ? x : b), 0);
      if (big < 0) v = v.map((x) => -x);                       // fixed sign so the map never flips between runs
      axes.push(v);
      X = X.map((r) => { const p = r.reduce((s, x, j) => s + x * v[j], 0); return r.map((x, j) => x - p * v[j]); });  // deflate
    }
    const pts = rows.map((r) => axes.map((v) => r.reduce((s, x, j) => s + (x - mean[j]) * v[j], 0)));
    const R = Math.max(...pts.map((p) => Math.hypot(p[0], p[1])));
    return pts.map((p) => [p[0] / R, p[1] / R]);
  }

  const pts = layout(D.WORDS.map((w) => w[1]));
  G.WORDS = D.WORDS.map(([name], i) => ({ name, pos: pts[i] }));
  const byName = Object.fromEntries(G.WORDS.map((w) => [w.name, w]));
  G.word = (name) => byName[name];

  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

  G.nearestWord = (p) => G.WORDS.reduce((best, w) => (dist(w.pos, p) < dist(best.pos, p) ? w : best));

  // round 1: the outermost topic in each of `sectors` angular slices, so the options ring the map.
  G.rimWords = (sectors = 8) => {
    const best = new Array(sectors).fill(null);
    for (const w of G.WORDS) {
      const s = Math.min(sectors - 1, Math.floor(((Math.atan2(w.pos[1], w.pos[0]) + Math.PI) / (2 * Math.PI)) * sectors));
      if (!best[s] || Math.hypot(...w.pos) > Math.hypot(...best[s].pos)) best[s] = w;
    }
    return best.filter(Boolean);
  };

  // --- the game ------------------------------------------------------------------
  // everyone (you and the bots) has their own options:
  //   - a person who has not picked yet always sees the base space (the rim topics), however many people are around
  //   - once they have picked, and other people are on the map, their options are the topics halfway between them
  //     and each of those people. if nobody else is on the map they see the base space again.
  // a person is "on the map" once they have picked at least once. a newcomer starts off the map.

  const BOT_NAMES = ['ana', 'bo', 'cy', 'di', 'ev', 'fay', 'gus', 'hal', 'ida', 'jo'];
  G.MIN_PICKS = 2;       // you must have picked this many times before a shared word counts as landing
  G.MAX_PICKS = 12;

  function mulberry32(a) {
    return () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const rimOptions = () => G.rimWords().map((w) => ({ word: w.name, pos: w.pos, between: [] }));
  const onMap = (p) => p.picks > 0;

  // an option is { word, pos, between: [names] } ; between is empty for base-space options
  G.optionsFor = (g, who) => {
    const others = [g.me, ...g.bots].filter((p) => p !== who && onMap(p));
    if (!onMap(who) || !others.length) return rimOptions();
    const out = new Map();
    for (const o of others) {
      const w = G.nearestWord(mid(who.pos, o.pos));
      if (!out.has(w.name)) out.set(w.name, { word: w.name, pos: w.pos, between: [] });
      out.get(w.name).between.push(o.name);
    }
    return [...out.values()];
  };

  const newPerson = (g, name) => {
    const w = G.WORDS[Math.floor(g.rng() * G.WORDS.length)];
    return { name, taste: w.pos.slice(), pos: [0, 0], word: null, picks: 0 };
  };

  // bots choose the option nearest their own taste, with a little noise.
  const botPick = (g, bot, options) => {
    let best = null, bestScore = Infinity;
    for (const o of options) {
      const score = dist(bot.taste, o.pos) + (g.rng() - 0.5) * 0.15;
      if (score < bestScore) { bestScore = score; best = o; }
    }
    return best;
  };

  // everyone who is not you takes a turn at once, from the options they were looking at. a bot's taste also drifts
  // toward the crowd a bit each turn, like a person who is listening.
  function botsTurn(g) {
    const picks = g.bots.map((b) => ({ bot: b, option: botPick(g, b, G.optionsFor(g, b)) }));
    for (const { bot, option } of picks) { bot.word = option.word; bot.pos = option.pos; bot.picks++; }
    const on = [g.me, ...g.bots].filter(onMap);
    const cx = on.reduce((s, p) => s + p.pos[0], 0) / on.length, cy = on.reduce((s, p) => s + p.pos[1], 0) / on.length;
    for (const b of g.bots) b.taste = [b.taste[0] + (cx - b.taste[0]) * 0.25, b.taste[1] + (cy - b.taste[1]) * 0.25];
  }

  // `ahead`: how many turns the bots have already taken among themselves before you arrive (a few get a head start,
  // so some are already mid-journey when you walk in).
  G.newGame = (seed = 1, bots = 5, ahead = [0, 1, 2]) => {
    const g = { rng: mulberry32(seed), bots: [], me: null, history: [], landed: null, options: [] };
    g.me = newPerson(g, 'you');
    for (let i = 0; i < bots; i++) g.bots.push(newPerson(g, BOT_NAMES[i % BOT_NAMES.length]));
    // head start: bots i with ahead[i % n] > 0 take that many turns before you, together with the other early bots
    const turns = Math.max(...ahead);
    const early = g.bots.filter((b, i) => ahead[i % ahead.length] > 0);
    for (let t = 1; t <= turns; t++) {
      const movers = early.filter((b) => ahead[g.bots.indexOf(b) % ahead.length] >= t);
      const keep = g.bots; g.bots = movers; botsTurn(g); g.bots = keep;
    }
    g.options = G.optionsFor(g, g.me);
    return g;
  };

  // a new person walks in: off the map, about to see the base space.
  G.addBot = (g) => {
    const used = new Set(g.bots.map((b) => b.name));
    const name = BOT_NAMES.find((n) => !used.has(n)) || 'x' + g.bots.length;
    const b = newPerson(g, name);
    g.bots.push(b);
    g.options = G.optionsFor(g, g.me);
    return b;
  };

  // you pick a word from g.options. everyone else takes their turn, then the game decides if two people landed.
  G.step = (g, wordName) => {
    if (g.landed) return g;
    const choice = g.options.find((o) => o.word === wordName);
    if (!choice) throw new Error('not an option: ' + wordName);

    botsTurn(g);                                  // bots decide from the options they had, before you move
    g.me.word = choice.word; g.me.pos = choice.pos; g.me.picks++;
    g.history.push({ pick: g.me.picks, me: choice.word, bots: Object.fromEntries(g.bots.map((b) => [b.name, b.word])) });

    const same = g.bots.filter((b) => b.word === g.me.word).map((b) => b.name);
    if (g.me.picks >= G.MIN_PICKS && same.length) { g.landed = { word: g.me.word, with: same, picks: g.me.picks }; return g; }

    g.options = G.optionsFor(g, g.me);
    if (g.options.length === 1 && g.options[0].between.length) {     // every in-between is the same word: nowhere else to go
      g.landed = { word: g.options[0].word, with: g.options[0].between, picks: g.me.picks };
    } else if (g.me.picks >= G.MAX_PICKS) {                          // safety net, should not happen
      const on = g.bots.filter(onMap);
      const cx = (g.me.pos[0] + on.reduce((s, p) => s + p.pos[0], 0)) / (on.length + 1);
      const cy = (g.me.pos[1] + on.reduce((s, p) => s + p.pos[1], 0)) / (on.length + 1);
      g.landed = { word: G.nearestWord([cx, cy]).name, with: on.map((b) => b.name), picks: g.me.picks };
    }
    return g;
  };

  // the bot on the map that is closest to you right now (for the page to show).
  G.closestBot = (g) => g.bots.filter(onMap).reduce((b, x) => (!b || dist(x.pos, g.me.pos) < dist(b.pos, g.me.pos) ? x : b), null);

  if (typeof module !== 'undefined' && module.exports) module.exports = G;
  else root.Taste = G;
})(typeof self !== 'undefined' ? self : this);
