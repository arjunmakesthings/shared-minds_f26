// checks lib.js without a browser: node test.js

const T = require('./lib.js');
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '   ' + extra : ''));
  if (!ok) failed++;
};
const cheb = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
const eu = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;

// the topic space is real embeddings
check('64 topics, each with a vector', T.TOPICS.length === 64 && T.TOPICS.every((t) => T.vec(t).length > 100));
check('food is nearer to cooking than to death', T.sim('food', 'cooking') > T.sim('food', 'death'));
check('40 hidden questions, every topic answers at least one', T.QUESTIONS.length === 40 && T.TOPICS.every((t) => T.QUESTIONS.some((q) => T.answers(q).includes(t))));

// the floor: one topic per cell, and neighbouring cells hold related topics
const cells = T.TOPICS.map((t) => T.cellOf(t));
check('every topic has its own cell on the 8x8 floor', new Set(cells.map((c) => c.join())).size === 64 && T.TOPICS.every((t) => T.wordAt(T.cellOf(t)) === t));
{
  const adj = [];
  for (const t of T.TOPICS) for (const c of T.neighbourCells(T.cellOf(t))) adj.push(T.sim(t, T.wordAt(c)));
  const all = [];
  for (const a of T.TOPICS) for (const b of T.TOPICS) if (a !== b) all.push(T.sim(a, b));
  check('neighbouring cells hold related topics (mean similarity of neighbours vs any two topics)', mean(adj) > mean(all) + 0.1, `${mean(adj).toFixed(2)} vs ${mean(all).toFixed(2)}`);
  check('food and cooking end up within 2 cells of each other', cheb(T.cellOf('food'), T.cellOf('cooking')) <= 2, `${cheb(T.cellOf('food'), T.cellOf('cooking'))} cells`);
}

// everyone stands on a cell, holding its topic, and has 3 choices one square away
const g0 = T.newGame(1);
check('everyone is on the floor holding the topic of the cell they stand on', g0.people().every((p) => T.wordAt(p.pos) === p.word));
check('everyone has exactly 3 distinct choices, each exactly one square away, on the floor', g0.people().every((p) => {
  const o = T.optionsFor(g0, p);
  return o.length === 3 && new Set(o.map((x) => x.word)).size === 3 &&
    o.every((x) => cheb(x.cell, p.pos) === 1 && x.cell[0] >= 0 && x.cell[0] < 8 && x.cell[1] >= 0 && x.cell[1] < 8 && T.wordAt(x.cell) === x.word);
}));
check('the 3 choices sit next to each other (a fan, not scattered)', g0.people().every((p) => {
  const o = T.optionsFor(g0, p);
  return o.every((x) => o.some((y) => y !== x && cheb(x.cell, y.cell) <= 2)) && Math.max(...o.flatMap((x) => o.map((y) => cheb(x.cell, y.cell)))) <= 2;
}));
check('choices do not change on their own (same state, same choices)', JSON.stringify(T.optionsFor(g0, g0.me)) === JSON.stringify(T.optionsFor(g0, g0.me)));
check('different people are seeded in different places', new Set(g0.people().map((p) => p.pos.join())).size > 3);

// nobody ever moves more than one square, and a choice puts you on its cell
{
  let worst = 0, rounds = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const g = T.newGame(seed);
    while (!g.landed) {
      const before = g.people().map((p) => p.pos.slice());
      T.step(g, g.options[1].word, T.planBots(g));
      g.people().forEach((p, i) => { worst = Math.max(worst, cheb(before[i], p.pos)); });
      rounds++;
    }
  }
  check('over 60 games nobody ever moves more than one square in a round', worst <= 1, `largest move ${worst}, ${rounds} rounds`);
  const g = T.newGame(2);
  const o = g.options[0];
  T.step(g, o.word, T.planBots(g));
  check('picking a choice puts you on its cell and gives you that topic', g.me.word === o.word && g.me.pos.join() === o.cell.join() && g.me.picks === 1);
  const h = T.newGame(2); const p = h.me.pos.slice(); T.step(h, null, T.planBots(h));
  check('staying put keeps you where you are', h.me.pos.join() === p.join() && h.me.picks === 0);
}

// the 3 choices answer a hidden question
{
  const rel = [], base = [];
  let repeats = 0, rounds = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const g = T.newGame(seed);
    const seen = new Set();
    for (let r = 0; r < 5 && !g.landed; r++) {
      rel.push(mean(g.options.map((o) => T.relevance(g.question, o.word))));
      if (seen.has(g.question)) repeats++;
      seen.add(g.question); rounds++;
      T.step(g, g.options[0].word, T.planBots(g));
    }
  }
  for (const q of T.QUESTIONS) base.push(mean(T.TOPICS.map((t) => T.relevance(q, t))));
  check('the 3 choices are good answers to their question (mean relevance, in standard deviations, vs 0 for a random topic)', mean(rel) > 1, `${mean(rel).toFixed(2)} over ${rel.length} rounds`);
  check('you are never asked the same question twice', repeats === 0);
}

// the choices bend toward other people
{
  let tried = 0, closer = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const g = T.newGame(seed);
    T.step(g, g.options[0].word, T.planBots(g));
    if (g.landed) continue;
    const others = g.bots.filter((b) => b.picks && (b.pos.join() !== g.me.pos.join()));
    if (!others.length) continue;
    const nearest = others.reduce((m, b) => (eu(b.pos, g.me.pos) < eu(m.pos, g.me.pos) ? b : m));
    tried++;
    if (g.options.some((o) => eu(o.cell, nearest.pos) < eu(g.me.pos, nearest.pos))) closer++;
  }
  check('at least one of your choices always steps toward the person closest to you', tried > 50 && closer === tried, `${closer}/${tried}`);
  // and the choices change when the people near you are on the other side of you
  let changed = 0, compared = 0;
  const clamp = (x) => Math.max(0, Math.min(7, x));
  for (let seed = 1; seed <= 100; seed++) {
    const a = T.newGame(seed), b = T.newGame(seed);
    T.step(a, a.options[0].word, T.planBots(a)); T.step(b, b.options[0].word, T.planBots(b));
    if (a.landed) continue;
    const others = b.bots.filter((x) => x.picks && x.pos.join() !== b.me.pos.join());
    if (others.length !== b.bots.filter((x) => x.picks).length) continue;
    // everyone near you moves to the mirror image of where they were, across you
    const mirrored = others.map((x) => [clamp(2 * b.me.pos[0] - x.pos[0]), clamp(2 * b.me.pos[1] - x.pos[1])]);
    if (mirrored.some((m) => m.join() === b.me.pos.join())) continue;
    others.forEach((x, i) => { x.pos = mirrored[i]; });
    compared++;
    if (JSON.stringify(T.optionsFor(a, a.me).map((o) => o.word)) !== JSON.stringify(T.optionsFor(b, b.me).map((o) => o.word))) changed++;
  }
  check('your choices change when the people around you are on the other side', compared > 20 && changed >= compared * 0.9, `${changed}/${compared}`);
}

// a new person walks in: seeded, with their own first choices, and not yet a pull for anyone
{
  const g = T.newGame(4);
  T.step(g, g.options[0].word, T.planBots(g));
  const nb = T.addBot(g);
  check('newcomer stands on a cell and has 3 choices one square away', nb.picks === 0 && T.optionsFor(g, nb).length === 3 && T.optionsFor(g, nb).every((o) => cheb(o.cell, nb.pos) === 1));
  check('nobody is pulled toward the newcomer until they have moved', T.optionsFor(g, g.me).every((o) => !o.toward.includes(nb.name)));
}

// full games
function play(seed, chooser, arrivals) {
  const g = T.newGame(seed);
  let n = 0;
  while (!g.landed) {
    T.step(g, chooser(g), T.planBots(g));
    if (arrivals && ++n % arrivals === 0 && g.bots.length < 9) T.addBot(g);
  }
  return g;
}
const rnd = (seed) => { let s = seed; return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); };
const toward = (g) => g.options.reduce((b, o) => (o.toward.length > b.toward.length ? o : b));
const choosers = {
  'always the first choice': () => (g) => g.options[0].word,
  'always the choice toward someone': () => (g) => toward(g).word,
  'always the choice away from everyone': () => (g) => {
    const near = g.bots.filter((b) => b.picks);
    if (!near.length) return g.options[0].word;
    return g.options.reduce((b, o) => (mean(near.map((x) => eu(o.cell, x.pos))) > mean(near.map((x) => eu(b.cell, x.pos))) ? o : b)).word;
  },
  'random': () => { const r = rnd(5); return (g) => g.options[Math.floor(r() * g.options.length)].word; },
};
for (const [name, mk] of Object.entries(choosers)) {
  let youLanded = 0, pairs = 0, picks = 0;
  const N = 200;
  for (let seed = 1; seed <= N; seed++) {
    const g = play(seed, mk());
    if (!g.landed.forced) { youLanded++; picks += g.landed.picks; }
    if (g.groups.some((x) => x.members.length >= 2)) pairs++;
  }
  check(`${name}: in every one of ${N} games at least 2 people land on the same topic`, pairs === N, `${pairs}/${N}`);
  console.log(`info ${name}: you land in ${youLanded}/${N} games, ${youLanded ? (picks / youLanded).toFixed(1) : '-'} picks on average`);
}

// not everyone lands on the same thing
{
  let several = 0, bad = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const g = play(seed, (h) => toward(h).word);
    if (g.groups.length > 1) several++;
    if (g.groups.some((x) => new Set(g.people().filter((p) => x.members.includes(p.name)).map((p) => p.pos.join())).size !== 1)) bad++;
  }
  check('everyone in a group really stands on that group\'s cell', bad === 0);
  console.log(`info in ${several}/200 games more than one group formed (people do not all land on the same thing)`);
}

// people arriving while others play
{
  let pairs = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const g = play(seed, (h) => toward(h).word, 2);
    if (g.groups.some((x) => x.members.length >= 2)) pairs++;
  }
  check('with a new person walking in every 2 rounds, 2+ people still land together in every game', pairs === 100, `${pairs}/100`);
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
