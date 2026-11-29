// lib.js: the rules for test 06, with nothing browser-specific in it so test.js can check it in node.
//
//  - the topic space: 64 conversation topics with real text embeddings (vectors.js). similarity = cosine of the
//    mean-centred vectors, so unrelated topics sit near 0 instead of everything looking alike.
//  - the floor: an 8x8 grid with one topic on every cell, arranged so that cells next to each other hold topics
//    that are close in the embedding space. so where you stand means something, and one step is a small change
//    of subject.
//  - everyone stands on a cell and holds that cell's topic. you move at most ONE square per round (a round is 5s).
//  - a person has 3 choices at a time: 3 neighbouring cells, fanned out in one direction. the 3 choices answer a
//    hidden question (questions.js) the person never has to see.
//      first choices: seeded. you start on a random cell of the topic space and the fan is chosen from there.
//      after that: the fan can only point toward the people closest to you (the choices bend toward others), and out
//        of the directions that do, the one whose 3 topics best answer some question you have not been asked yet wins.
//  - two people land when they stand on the same cell. they stop and become a pull for everyone else. not everyone
//    has to land on the same thing.

(function (root) {
  const TOPICS = typeof module !== 'undefined' && module.exports ? require('./topics.js') : root.TOPICS;
  const RAW = typeof module !== 'undefined' && module.exports ? require('./vectors.js') : root.VECTORS;
  const QUESTIONS = typeof module !== 'undefined' && module.exports ? require('./questions.js') : root.QUESTIONS;
  const QRAW = typeof module !== 'undefined' && module.exports ? require('./qvectors.js') : root.QVECTORS;
  const G = {};
  G.TOPICS = TOPICS;
  G.QUESTIONS = QUESTIONS;
  G.COLS = 8; G.ROWS = 8;
  G.CHOICES = 3;
  G.MIN_PICKS = 2;       // a shared cell only counts once both people have moved at least this many times
  G.MAX_PICKS = 14;
  G.ROUND_MS = 5000;

  function mulberry32(a) {
    return () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // --- the topic space -----------------------------------------------------------

  const dim = RAW[TOPICS[0]].length;
  const mean = new Array(dim).fill(0);
  for (const t of TOPICS) RAW[t].forEach((x, i) => { mean[i] += x / TOPICS.length; });
  const vec = {};
  for (const t of TOPICS) {
    const v = RAW[t].map((x, i) => x - mean[i]);
    const n = Math.hypot(...v) || 1;
    vec[t] = v.map((x) => x / n);
  }
  const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  G.vec = (t) => vec[t];
  G.sim = (a, b) => dot(vec[a], vec[b]);
  G.neighbours = (word, exclude = new Set()) =>
    TOPICS.filter((t) => !exclude.has(t)).sort((a, b) => G.sim(word, b) - G.sim(word, a));

  // how well a topic answers a question: cosine of the centred vectors, then z-scored per topic across all questions so
  // that 'hub' topics that look relevant to everything (the internet, growing up) do not answer every question.
  const REL = (() => {
    const qv = {};
    for (const q of QUESTIONS) {
      const v = QRAW[q].map((x, i) => x - mean[i]);
      const n = Math.hypot(...v) || 1;
      qv[q] = v.map((x) => x / n);
    }
    const out = Object.fromEntries(QUESTIONS.map((q) => [q, {}]));
    for (const t of TOPICS) {
      const xs = QUESTIONS.map((q) => dot(qv[q], vec[t]));
      const m = xs.reduce((a, b) => a + b, 0) / xs.length;
      const sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length) || 1;
      QUESTIONS.forEach((q, i) => { out[q][t] = (xs[i] - m) / sd; });
    }
    return out;
  })();
  G.relevance = (q, t) => REL[q][t];
  G.answers = (q, n = 8) => TOPICS.slice().sort((a, b) => REL[q][b] - REL[q][a]).slice(0, n);

  // --- the floor -----------------------------------------------------------------

  // 8 steps around a cell, in order around the circle, so a "fan" is 3 steps in a row.
  const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const inGrid = (c, r) => c >= 0 && c < G.COLS && r >= 0 && r < G.ROWS;
  const key = (cell) => cell[0] + ',' + cell[1];
  const sameCell = (a, b) => a[0] === b[0] && a[1] === b[1];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const angleOf = (dx, dy) => Math.atan2(dy, dx);
  const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

  // the layout: start from the first two principal directions of the topic space (sorted into rows, then columns),
  // then swap topics around until neighbouring cells hold similar topics.
  const LAYOUT = (() => {
    let X = TOPICS.map((t) => vec[t].slice());
    const axes = [];
    for (let k = 0; k < 2; k++) {
      let v = Array.from({ length: dim }, (_, j) => 1 + ((j * 7919) % 13) * 0.01);
      for (let it = 0; it < 60; it++) {
        const w = new Array(dim).fill(0);
        for (const r of X) { const p = dot(r, v); for (let j = 0; j < dim; j++) w[j] += p * r[j]; }
        const n = Math.hypot(...w) || 1;
        v = w.map((x) => x / n);
      }
      axes.push(v);
      X = X.map((r) => { const p = dot(r, v); return r.map((x, j) => x - p * v[j]); });
    }
    const pts = TOPICS.map((t) => axes.map((v) => dot(vec[t], v)));
    const order = TOPICS.map((_, i) => i).sort((a, b) => pts[a][1] - pts[b][1]);
    const grid = new Array(G.COLS * G.ROWS);                       // grid[r * COLS + c] = topic index
    for (let r = 0; r < G.ROWS; r++) {
      order.slice(r * G.COLS, (r + 1) * G.COLS).sort((a, b) => pts[a][0] - pts[b][0]).forEach((i, c) => { grid[r * G.COLS + c] = i; });
    }
    const S = TOPICS.map((a) => TOPICS.map((b) => G.sim(a, b)));
    const nbrs = grid.map((_, k) => {
      const c = k % G.COLS, r = Math.floor(k / G.COLS), out = [];
      for (const d of DIRS) if (inGrid(c + d[0], r + d[1])) out.push([(r + d[1]) * G.COLS + c + d[0], d[0] && d[1] ? 0.7 : 1]);
      return out;
    });
    const local = (k, item) => nbrs[k].reduce((s, [n, w]) => s + w * S[item][grid[n]], 0);
    const rng = mulberry32(12345);
    const N = 40000;
    for (let i = 0; i < N; i++) {
      const a = Math.floor(rng() * grid.length), b = Math.floor(rng() * grid.length);
      if (a === b) continue;
      const before = local(a, grid[a]) + local(b, grid[b]);
      [grid[a], grid[b]] = [grid[b], grid[a]];
      const delta = local(a, grid[a]) + local(b, grid[b]) - before;
      const T = 0.08 * (1 - i / N) + 0.001;
      if (delta < 0 && rng() > Math.exp(delta / T)) [grid[a], grid[b]] = [grid[b], grid[a]];   // undo
    }
    return grid.map((i) => TOPICS[i]);
  })();
  const CELL_OF = Object.fromEntries(LAYOUT.map((t, k) => [t, [k % G.COLS, Math.floor(k / G.COLS)]]));
  G.wordAt = (cell) => LAYOUT[cell[1] * G.COLS + cell[0]];
  G.cellOf = (word) => CELL_OF[word].slice();
  G.neighbourCells = (cell) => DIRS.map((d) => [cell[0] + d[0], cell[1] + d[1]]).filter((c) => inGrid(c[0], c[1]));

  // --- people --------------------------------------------------------------------

  const NAMES = ['ana', 'bo', 'cy', 'di', 'ev', 'fay', 'gus', 'hal', 'ida', 'jo'];

  function newPerson(g, name) {
    const pos = [Math.floor(g.rng() * G.COLS), Math.floor(g.rng() * G.ROWS)];     // seeded somewhere in the topic space
    const word = G.wordAt(pos);
    return { name, seed: word, taste: vec[word].slice(), pos, word, picks: 0, visited: new Set([key(pos)]), asked: new Set(), landed: null };
  }

  // --- choices -------------------------------------------------------------------

  // 3 neighbouring cells fanned around direction index `d`: the 3 closest in angle among the cells you can step to
  // (so a person against a wall or in a corner still gets 3), skipping cells you have stood on if there are enough others
  // (a cell where someone else stands is always fair game: stepping onto them is how you land).
  function fan(g, p, d) {
    const cells = G.neighbourCells(p.pos).map((c) => ({ c, a: angDiff(angleOf(c[0] - p.pos[0], c[1] - p.pos[1]), angleOf(DIRS[d][0], DIRS[d][1])) }));
    const occupied = new Set(g.people().filter((o) => o !== p && (o.picks > 0 || o.landed)).map((o) => key(o.pos)));
    const fresh = cells.filter((x) => !p.visited.has(key(x.c)) || occupied.has(key(x.c)));
    const pool = fresh.length >= G.CHOICES ? fresh : cells;
    return pool.sort((x, y) => x.a - y.a || x.c[0] - y.c[0] || x.c[1] - y.c[1]).slice(0, G.CHOICES).map((x) => x.c);
  }

  // choices for a person: { question, options } where an option is { word, toward: [names], cell: [col, row] }.
  // same state in, same choices out.
  G.choicesFor = (g, p) => {
    if (p.landed) return { question: null, options: [] };
    const others = g.people().filter((o) => o !== p && !sameCell(o.pos, p.pos) && (o.picks > 0 || o.landed))
      .sort((a, b) => dist(a.pos, p.pos) - dist(b.pos, p.pos));
    const target = others[0];
    const toTarget = target ? angleOf(target.pos[0] - p.pos[0], target.pos[1] - p.pos[1]) : null;

    // which fans are allowed: with someone to move toward, only those that point within 45 degrees of them
    let dirs = DIRS.map((_, d) => d);
    if (target) dirs = dirs.filter((d) => angDiff(angleOf(DIRS[d][0], DIRS[d][1]), toTarget) <= Math.PI / 4 + 1e-9);

    let best = null;
    for (const d of dirs) {
      const cells = fan(g, p, d);
      if (cells.length < G.CHOICES && cells.length < G.neighbourCells(p.pos).length) continue;
      const words = cells.map((c) => G.wordAt(c));
      for (const q of QUESTIONS) {
        const fresh = !p.asked.has(q);
        const score = words.reduce((s, w) => s + REL[q][w], 0) + (fresh ? 0 : -100);
        if (!best || score > best.score) best = { score, question: q, cells };
      }
    }
    // dots on a choice show who it leads toward: the closest people that are roughly in that direction
    const near = others.slice(0, 3);
    const options = best.cells.map((c) => {
      const step = angleOf(c[0] - p.pos[0], c[1] - p.pos[1]);
      const toward = near.filter((o) => angDiff(step, angleOf(o.pos[0] - p.pos[0], o.pos[1] - p.pos[1])) <= Math.PI / 4 + 1e-9).map((o) => o.name);
      return { word: G.wordAt(c), toward, cell: c };
    });
    return { question: best.question, options };
  };
  G.optionsFor = (g, p) => G.choicesFor(g, p).options;

  // --- the game ------------------------------------------------------------------

  G.newGame = (seed = 1, bots = 5) => {
    const g = { rng: mulberry32(seed), bots: [], me: null, groups: [], history: [], landed: null, options: [], question: null, round: 1 };
    g.people = () => [g.me, ...g.bots];
    g.me = newPerson(g, 'you');
    for (let i = 0; i < bots; i++) g.bots.push(newPerson(g, NAMES[i % NAMES.length]));
    const c = G.choicesFor(g, g.me);
    g.options = c.options; g.question = c.question;
    return g;
  };

  // a new person is seeded somewhere in the topic space, about to see their first choices.
  G.addBot = (g) => {
    const used = new Set(g.bots.map((b) => b.name));
    const b = newPerson(g, NAMES.find((n) => !used.has(n)) || 'x' + g.bots.length);
    g.bots.push(b);
    return b;
  };

  // bots take the choice nearest their own taste (a little noise). `at` is when in the round (ms) they make up their
  // mind, so the page can show people deciding at different moments.
  G.planBot = (g, b) => {
    const { question, options } = G.choicesFor(g, b);
    let best = null, bestScore = -Infinity;
    for (const o of options) {
      const s = dot(b.taste, vec[o.word]) + (g.rng() - 0.5) * 0.2;
      if (s > bestScore) { bestScore = s; best = o; }
    }
    return { option: best, question, at: 700 + g.rng() * 3500 };
  };
  G.planBots = (g) => new Map(g.bots.filter((b) => !b.landed).map((b) => [b.name, G.planBot(g, b)]));

  // two people on the same cell: both stop, and the cell keeps a group.
  function land(g, p) {
    const mates = g.people().filter((q) => q !== p && sameCell(q.pos, p.pos) && (q.landed || q.picks >= G.MIN_PICKS));
    if (!mates.length || p.picks < G.MIN_PICKS) return;
    let group = g.groups.find((x) => x.word === p.word);
    if (!group) { group = { word: p.word, members: [] }; g.groups.push(group); }
    for (const q of [p, ...mates]) if (!group.members.includes(q.name)) { group.members.push(q.name); q.landed = p.word; }
  }

  // the round ends. `wordName` is the choice you took from g.options, or null if you stayed put. `plan` is what
  // G.planBots gave at the start of the round (anyone missing, like someone who walked in mid-round, decides now).
  // people step one at a time in the order they decided, so whoever steps onto a cell someone is standing on first is
  // the one who lands with them. nobody moves more than one square.
  G.step = (g, wordName, plan = null) => {
    if (g.landed) return g;
    const mine = wordName == null ? null : g.options.find((o) => o.word === wordName);
    if (wordName != null && !mine) throw new Error('not an option: ' + wordName);

    const events = [];
    for (const b of g.bots) {
      if (b.landed) continue;
      const e = (plan && plan.get(b.name)) || G.planBot(g, b);
      if (e.option) events.push({ p: b, option: e.option, question: e.question, at: e.at });
    }
    if (mine) events.push({ p: g.me, option: mine, question: g.question, at: G.ROUND_MS });
    events.sort((a, b) => a.at - b.at);

    for (const { p, option, question } of events) {
      if (p.landed) continue;                                  // someone already stepped onto them
      p.pos = option.cell.slice(); p.word = option.word; p.picks++; p.visited.add(key(p.pos));
      if (question) p.asked.add(question);
      land(g, p);
    }
    g.history.push({ round: g.round, words: Object.fromEntries(g.people().map((p) => [p.name, p.word])) });
    g.round++;

    // everyone's taste drifts a little toward where the room is, like people who are listening
    const on = g.people().filter((p) => p.picks);
    const room = new Array(dim).fill(0);
    for (const p of on) vec[p.word].forEach((x, i) => { room[i] += x / on.length; });
    for (const b of g.bots) b.taste = b.taste.map((x, i) => x + (room[i] - x) * 0.25);

    if (g.me.landed) {
      const grp = g.groups.find((x) => x.word === g.me.landed);
      g.landed = { word: g.me.landed, with: grp.members.filter((n) => n !== 'you'), picks: g.me.picks };
    } else if (g.me.picks >= G.MAX_PICKS) {
      g.landed = { word: null, with: [], picks: g.me.picks, forced: true };
    }
    const next = G.choicesFor(g, g.me);
    g.options = next.options; g.question = next.question;
    return g;
  };

  // the person standing closest to you (for the page to show).
  G.closestBot = (g) => g.bots.filter((b) => b.picks).reduce((b, x) => (!b || dist(x.pos, g.me.pos) < dist(b.pos, g.me.pos) ? x : b), null);

  if (typeof module !== 'undefined' && module.exports) module.exports = G;
  else root.Taste = G;
})(typeof self !== 'undefined' ? self : this);
