// checks lib.js without a browser: node test.js

const T = require('./lib.js');
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '   ' + extra : ''));
  if (!ok) failed++;
};
const cellKey = (c) => c.join(',');

// the topic space is real embeddings: related topics are nearer than unrelated ones
check('64 topics, each with a vector', T.TOPICS.length === 64 && T.TOPICS.every((t) => T.vec(t).length > 100));
check('food is nearer to cooking than to death', T.sim('food', 'cooking') > T.sim('food', 'death'));
check('fear is nearer to regrets than to gardening', T.sim('fear', 'regrets') > T.sim('fear', 'gardening'));
check('every topic has a 2d map position within radius 1', T.TOPICS.every((t) => Math.hypot(...T.MAP[t]) <= 1 + 1e-9));

// everyone is on the floor from the start, and has 3 choices laid out in front of them
const g0 = T.newGame(1);
check('everyone starts on the floor, on its edge', g0.people().every((p) => p.pos[0] >= 0 && p.pos[0] < 8 && p.pos[1] >= 0 && p.pos[1] < 8 && (p.pos[0] % 7 === 0 || p.pos[1] % 7 === 0)));
check('everyone has exactly 3 distinct choices on 3 distinct floor cells', g0.people().every((p) => {
  const o = T.optionsFor(g0, p);
  return o.length === 3 && new Set(o.map((x) => x.word)).size === 3 && new Set(o.map((x) => cellKey(x.cell))).size === 3 &&
    o.every((x) => x.cell[0] >= 0 && x.cell[0] < 8 && x.cell[1] >= 0 && x.cell[1] < 8 && cellKey(x.cell) !== cellKey(p.pos));
}));
check('choices do not change on their own (same state, same choices)', JSON.stringify(T.optionsFor(g0, g0.me)) === JSON.stringify(T.optionsFor(g0, g0.me)));

// every set of 3 choices answers one hidden question
check('there are 40 hidden questions, every topic answers at least one of them', T.QUESTIONS.length === 40 && T.TOPICS.every((t) => T.QUESTIONS.some((q) => T.answers(q).includes(t))));
check('"what was the best part of your childhood?" is answered by childhood, nostalgia, growing up', ['childhood', 'nostalgia', 'growing up'].every((t) => T.answers('what was the best part of your childhood?').includes(t)));
check('first choices answer the question fitted to the person\'s seed', g0.people().every((p) => {
  const fits = T.QUESTIONS.slice().sort((a, b) => T.relevance(b, p.seed) - T.relevance(a, p.seed)).slice(0, 3);
  const { question, options } = T.choicesFor(g0, p);
  return fits.includes(question) && options.every((o) => T.answers(question).includes(o.word));
}));
check('different people get different first choices', new Set(g0.people().map((p) => p.opening.join())).size === g0.people().length);
{
  let all = 0, total = 0, repeats = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const g = T.newGame(seed);
    const seen = new Set([g.question]);
    for (let r = 0; r < 4 && !g.landed; r++) {
      const { question, options } = T.choicesFor(g, g.me);
      total++; if (question && options.every((o) => T.answers(question, g.me.used).includes(o.word))) all++;   // best answers among topics you have not picked yet
      T.step(g, g.options[0].word, T.planBots(g));
      if (r > 0 && g.question && seen.has(g.question)) repeats++;
      seen.add(g.question);
    }
  }
  check('in every round all 3 choices are among the best answers to that round\'s question', all === total, `${all}/${total}`);
  check('you are never asked the same question twice', repeats === 0);
}

// picking moves you to that cell
{
  const g = T.newGame(2);
  const o = g.options[1];
  T.step(g, o.word, T.planBots(g));
  check('picking a choice puts you on its cell and gives you that topic', g.me.word === o.word && cellKey(g.me.pos) === cellKey(o.cell) && g.me.picks === 1);
  check('staying put keeps you where you are', (() => { const h = T.newGame(2); const p = h.me.pos.slice(); T.step(h, null, T.planBots(h)); return cellKey(h.me.pos) === cellKey(p) && h.me.picks === 0; })());

  // options are rewritten from what other people picked
  const onGrid = g.bots.filter((b) => b.picks > 0);
  const closest = onGrid.reduce((b, x) => (T.sim(g.me.word, x.word) > T.sim(g.me.word, b.word) ? x : b));
  const o2 = T.optionsFor(g, g.me);
  check('after a pick you still have 3 choices', o2.length === 3 && new Set(o2.map((x) => x.word)).size === 3);
  check('a choice bridges toward the closest person', o2.some((x) => x.toward.includes(closest.name)), `closest is ${closest.name}`);
  check('every bridge is nearer to that person than you are now (or is their topic)', o2.filter((x) => x.toward.length).every((x) => {
    const q = g.people().find((p) => p.name === x.toward[0]);
    return x.word === q.word || T.sim(x.word, q.word) > T.sim(g.me.word, q.word);
  }));
  check('you are never offered a topic you already picked', o2.every((x) => !g.me.used.has(x.word)));
  check('the bridge is laid out toward that person on the floor', (() => {
    const x = o2.find((y) => y.toward.includes(closest.name));
    if (!x || cellKey(closest.pos) === cellKey(g.me.pos)) return true;
    const want = Math.atan2(closest.pos[1] - g.me.pos[1], closest.pos[0] - g.me.pos[0]);
    const got = Math.atan2(x.cell[1] - g.me.pos[1], x.cell[0] - g.me.pos[0]);
    return Math.abs(Math.atan2(Math.sin(want - got), Math.cos(want - got))) < Math.PI / 2;
  })());
}

// the same person gets different choices depending on what others picked
{
  let tried = 0, changed = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const a = T.newGame(seed), b = T.newGame(seed);
    T.step(a, a.options[0].word, T.planBots(a));
    T.step(b, b.options[0].word, T.planBots(b));
    const other = b.bots.filter((x) => x.picks > 0).reduce((m, x) => (T.sim(b.me.word, x.word) > T.sim(b.me.word, m.word) ? x : m));
    if (T.sim(b.me.word, other.word) > 0.99) continue;                  // they picked the same topic as you: nothing to bridge
    tried++;
    other.word = T.TOPICS.find((t) => t !== b.me.word && t !== other.word && T.sim(t, b.me.word) < 0);   // your closest person picked something else
    if (JSON.stringify(T.optionsFor(a, a.me).map((o) => o.word)) !== JSON.stringify(T.optionsFor(b, b.me).map((o) => o.word))) changed++;
  }
  check('your choices change when the people around you pick differently', tried > 20 && changed === tried, `${changed}/${tried}`);
}

// a new person walks in: seeded choices again, and nobody is pulled toward them until they pick
{
  const g = T.newGame(4);
  T.step(g, g.options[0].word, T.planBots(g));
  const nb = T.addBot(g);
  check('newcomer is on the floor with 3 seeded choices', nb.picks === 0 && T.optionsFor(g, nb).length === 3 && T.optionsFor(g, nb).every((o, i) => nb.opening.includes(o.word)));
  check('nobody is offered a bridge toward the newcomer yet', T.optionsFor(g, g.me).every((o) => !o.toward.includes(nb.name)));
}

// full games
function play(seed, chooser, arrivals) {
  const g = T.newGame(seed);
  let n = 0;
  while (!g.landed) {
    const plan = T.planBots(g);
    T.step(g, chooser(g), plan);
    if (arrivals && ++n % arrivals === 0 && g.bots.length < 9) T.addBot(g);
  }
  return g;
}
const rnd = (seed) => { let s = seed; return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); };
const choosers = {
  'always the first choice': () => (g) => g.options[0].word,
  'always the bridge toward someone': () => (g) => (g.options.find((o) => o.toward.length) || g.options[0]).word,
  'always the wildcard (never toward anyone)': () => (g) => (g.options.filter((o) => !o.toward.length).pop() || g.options[0]).word,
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

// groups: not everyone lands on the same thing
{
  let several = 0, bad = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const g = play(seed, (h) => h.options[0].word);
    if (g.groups.length > 1) several++;
    if (g.groups.some((x) => new Set(g.people().filter((p) => x.members.includes(p.name)).map((p) => p.word)).size !== 1)) bad++;
  }
  check('everyone in a group really is on that group\'s topic', bad === 0);
  console.log(`info in ${several}/200 games more than one group formed (people do not all land on the same thing)`);
}

// people arriving while others play
{
  let pairs = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const g = play(seed, (h) => (h.options.find((o) => o.toward.length) || h.options[0]).word, 2);
    if (g.groups.some((x) => x.members.length >= 2)) pairs++;
  }
  check('with a new person walking in every 2 rounds, 2+ people still land together in every game', pairs === 100, `${pairs}/100`);
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
