// lib.js: the maths and the rules for test 05, with nothing browser-specific in it so test.js can check it in node.
//  - the 64 topics sit on an 8x8 grid of floor cells, arranged so similar topics are near each other (pca, then
//    sorted into rows and columns)
//  - the floor starts with a few topics widely spaced out. when you pick one, topics near you emerge: the ones
//    halfway toward each other person on the grid, and your closest neighbours that lean toward someone. every pick pulls you toward
//    someone until you stand on the same word.

(function (root) {
  const D = typeof module !== 'undefined' && module.exports ? require('./data.js') : root.TasteData;
  const G = {};
  const COLS = 8, ROWS = 8;
  G.COLS = COLS; G.ROWS = ROWS;

  // --- the grid ------------------------------------------------------------------

  // pca by power iteration: the two directions along which the topics differ most. deterministic.
  function pca2(rows) {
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
      X = X.map((r) => { const p = r.reduce((s, x, j) => s + x * v[j], 0); return r.map((x, j) => x - p * v[j]); });
    }
    return rows.map((r) => axes.map((v) => r.reduce((s, x, j) => s + (x - mean[j]) * v[j], 0)));
  }

  // 2d positions -> grid cells: split into ROWS rows by the second pca axis, then order each row by the first.
  function toGrid(pts) {
    const idx = pts.map((_, i) => i).sort((a, b) => pts[a][1] - pts[b][1]);
    const cells = new Array(pts.length);
    for (let r = 0; r < ROWS; r++) {
      const row = idx.slice(r * COLS, (r + 1) * COLS).sort((a, b) => pts[a][0] - pts[b][0]);
      row.forEach((i, c) => { cells[i] = [c, r]; });
    }
    return cells;
  }

  if (D.WORDS.length !== COLS * ROWS) throw new Error(`need exactly ${COLS * ROWS} topics, have ${D.WORDS.length}`);
  const cells = toGrid(pca2(D.WORDS.map((w) => w[1])));
  G.WORDS = D.WORDS.map(([name], i) => ({ name, pos: cells[i] }));     // pos = [column, row]
  const byName = Object.fromEntries(G.WORDS.map((w) => [w.name, w]));
  G.word = (name) => byName[name];

  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  G.CENTRE = [(COLS - 1) / 2, (ROWS - 1) / 2];
  G.nearestWord = (p) => G.WORDS.reduce((best, w) => (dist(w.pos, p) < dist(best.pos, p) ? w : best));

  // the opening choices: a lattice spread over the whole floor, minus the cell in the middle where people walk in.
  G.baseWords = () => {
    const lines = [1, 4, 6];
    const picks = [];
    for (const r of lines) for (const c of lines) picks.push(G.nearestWord([c, r]));
    const centre = G.nearestWord(G.CENTRE);
    return picks.filter((w) => w !== centre).slice(0, 8);
  };

  // --- the game ------------------------------------------------------------------
  // everyone (you and the bots) has their own 3 choices:
  //   - not on the grid yet (never picked): 3 opening choices from a lattice spread across the floor
  //   - on the grid: the topics halfway toward the closest people on the grid, filled up to 3 with your nearest
  //     neighbours that lean toward the closest person
  // picking a choice moves you to that cell. a newcomer starts off the grid.
  // a round is a timer: everyone decides, then everyone moves at once.

  const BOT_NAMES = ['ana', 'bo', 'cy', 'di', 'ev', 'fay', 'gus', 'hal', 'ida', 'jo'];
  G.CHOICES = 3;
  G.MIN_PICKS = 2;       // you must have picked this many times before a shared word counts as landing
  G.MAX_PICKS = 12;
  G.ROUND_MS = 5000;

  function mulberry32(a) {
    return () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const onGrid = (p) => p.picks > 0;
  const closest = (who, others) => others.reduce((b, o) => (dist(o.pos, who.pos) < dist(b.pos, who.pos) ? o : b));
  const opt = (w, between = []) => ({ word: w.name, pos: w.pos, between });

  // an option is { word, pos, between: [names] }; between is empty for opening choices and plain neighbours
  G.optionsFor = (g, who) => {
    if (!onGrid(who)) return who.opening.map((w) => opt(w));
    const others = [g.me, ...g.bots].filter((p) => p !== who && onGrid(p)).sort((a, b) => dist(a.pos, who.pos) - dist(b.pos, who.pos));
    const out = new Map();
    for (const o of others) {                                         // strongest connections first = closest people first
      // the cell nearest the halfway point that is not where you stand and is nearer to them than you are
      // (so you can never be offered your own cell, and the last step is onto their cell)
      const m = mid(who.pos, o.pos), gap = dist(who.pos, o.pos);
      const w = G.WORDS.filter((c) => c.pos !== who.pos && dist(c.pos, o.pos) < gap).reduce((b, c) => (dist(c.pos, m) < dist(b.pos, m) ? c : b), o.word ? G.word(o.word) : G.nearestWord(o.pos));
      if (out.has(w.name)) out.get(w.name).between.push(o.name);
      else if (out.size < G.CHOICES) out.set(w.name, opt(w, [o.name]));
    }
    if (out.size < G.CHOICES) {                                       // fill with close neighbours that lean toward the closest person
      const c = others.length ? closest(who, others) : null;
      G.WORDS
        .filter((w) => w.pos !== who.pos && !out.has(w.name))
        .filter((w) => !c || dist(w.pos, c.pos) < dist(who.pos, c.pos))
        .sort((a, b) => dist(a.pos, who.pos) - dist(b.pos, who.pos))
        .slice(0, G.CHOICES - out.size)
        .forEach((w) => out.set(w.name, opt(w)));
    }
    return [...out.values()];
  };

  const newPerson = (g, name) => {
    const w = G.WORDS[Math.floor(g.rng() * G.WORDS.length)];
    const lattice = G.baseWords().slice();
    const opening = [];
    while (opening.length < G.CHOICES) opening.push(lattice.splice(Math.floor(g.rng() * lattice.length), 1)[0]);
    return { name, taste: w.pos.slice(), pos: G.CENTRE.slice(), word: null, picks: 0, opening };
  };

  // bots choose the option nearest their own taste, with a little noise (half a cell).
  const botPick = (g, bot, options) => {
    let best = null, bestScore = Infinity;
    for (const o of options) {
      const score = dist(bot.taste, o.pos) + (g.rng() - 0.5) * 1.0;
      if (score < bestScore) { bestScore = score; best = o; }
    }
    return best;
  };

  // each bot decides from the options it is looking at. `at` is when in the round (ms) it makes up its mind, so
  // the page can show people deciding at different moments; the decision itself does not depend on it.
  G.planBot = (g, b) => ({ option: botPick(g, b, G.optionsFor(g, b)), at: 700 + g.rng() * 3500 });
  G.planBots = (g) => new Map(g.bots.map((b) => [b.name, G.planBot(g, b)]));

  // everyone who is not you moves to what they picked. a bot's taste also drifts toward the crowd a bit each turn,
  // like a person who is listening.
  function applyBots(g, plan) {
    for (const b of g.bots) { const { option } = plan.get(b.name); b.word = option.word; b.pos = option.pos; b.picks++; }
    const on = [g.me, ...g.bots].filter(onGrid);
    const cx = on.reduce((s, p) => s + p.pos[0], 0) / on.length, cy = on.reduce((s, p) => s + p.pos[1], 0) / on.length;
    for (const b of g.bots) b.taste = [b.taste[0] + (cx - b.taste[0]) * 0.25, b.taste[1] + (cy - b.taste[1]) * 0.25];
  }

  const expose = (g) => { for (const o of g.options) g.exposed.set(o.word, g.exposed.get(o.word) ?? g.me.picks); };

  // `ahead`: how many turns some bots have already taken before you arrive, so they are mid-journey when you walk in.
  G.newGame = (seed = 1, bots = 5, ahead = [0, 1, 2]) => {
    const g = { rng: mulberry32(seed), bots: [], me: null, history: [], landed: null, options: [], exposed: new Map() };
    g.me = newPerson(g, 'you');
    for (let i = 0; i < bots; i++) g.bots.push(newPerson(g, BOT_NAMES[i % BOT_NAMES.length]));
    const turns = Math.max(...ahead);
    const early = g.bots.filter((b, i) => ahead[i % ahead.length] > 0);
    for (let t = 1; t <= turns; t++) {
      const movers = early.filter((b) => ahead[g.bots.indexOf(b) % ahead.length] >= t);
      const keep = g.bots; g.bots = movers; applyBots(g, G.planBots(g)); g.bots = keep;
    }
    g.options = G.optionsFor(g, g.me);
    expose(g);
    return g;
  };

  // a new person walks in: off the grid, about to see their opening choices.
  G.addBot = (g) => {
    const used = new Set(g.bots.map((b) => b.name));
    const name = BOT_NAMES.find((n) => !used.has(n)) || 'x' + g.bots.length;
    const b = newPerson(g, name);
    g.bots.push(b);
    g.options = G.optionsFor(g, g.me);
    expose(g);
    return b;
  };

  // the round ends. `wordName` is the word you picked from g.options, or null if you stayed where you were.
  // `plan` is what G.planBots gave at the start of the round (anyone missing from it, like someone who walked in
  // mid-round, decides now). everyone moves at once, then the game decides if two people landed.
  G.step = (g, wordName, plan = null) => {
    if (g.landed) return g;
    const choice = wordName == null ? null : g.options.find((o) => o.word === wordName);
    if (wordName != null && !choice) throw new Error('not an option: ' + wordName);

    const full = new Map(g.bots.map((b) => [b.name, (plan && plan.get(b.name)) || { option: botPick(g, b, G.optionsFor(g, b)), at: 0 }]));
    const before = Object.fromEntries(g.bots.map((b) => [b.name, b.word]));   // where everyone was standing
    applyBots(g, full);
    if (choice) { g.me.word = choice.word; g.me.pos = choice.pos; g.me.picks++; }
    g.history.push({ pick: g.me.picks, me: g.me.word, bots: Object.fromEntries(g.bots.map((b) => [b.name, b.word])) });

    // landing: you and someone end on the same word, or you walked onto the word someone was standing on
    const same = g.me.word == null ? [] : g.bots.filter((b) => b.word === g.me.word || (choice && before[b.name] === g.me.word)).map((b) => b.name);
    if (g.me.picks >= G.MIN_PICKS && same.length) { g.landed = { word: g.me.word, with: same, picks: g.me.picks }; return g; }

    g.options = G.optionsFor(g, g.me);
    expose(g);
    if (g.me.picks >= G.MAX_PICKS) {                                  // safety net
      const on = g.bots.filter(onGrid);
      const cx = (g.me.pos[0] + on.reduce((s, p) => s + p.pos[0], 0)) / (on.length + 1);
      const cy = (g.me.pos[1] + on.reduce((s, p) => s + p.pos[1], 0)) / (on.length + 1);
      g.landed = { word: G.nearestWord([cx, cy]).name, with: on.map((b) => b.name), picks: g.me.picks, forced: true };
    }
    return g;
  };

  // the person on the grid closest to you right now (for the page to show).
  G.closestBot = (g) => g.bots.filter(onGrid).reduce((b, x) => (!b || dist(x.pos, g.me.pos) < dist(b.pos, g.me.pos) ? x : b), null);

  if (typeof module !== 'undefined' && module.exports) module.exports = G;
  else root.Taste = G;
})(typeof self !== 'undefined' ? self : this);
