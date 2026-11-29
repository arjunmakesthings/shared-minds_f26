// checks lib.js and data.js without a browser: node test.js

const D = require('./data.js');
const T = require('./lib.js');
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '   ' + extra : ''));
  if (!ok) failed++;
};

// data and grid
check('every topic has one score per axis, within -1..1', D.WORDS.every(([, v]) => v.length === D.AXES.length && v.every((x) => x >= -1 && x <= 1)));
check('topic names are unique', new Set(D.WORDS.map((w) => w[0])).size === D.WORDS.length);
check('64 topics fill an 8x8 grid, one per cell', new Set(T.WORDS.map((w) => w.pos.join(','))).size === 64);
const d2 = (a, b) => Math.hypot(T.word(a).pos[0] - T.word(b).pos[0], T.word(a).pos[1] - T.word(b).pos[1]);
check('similar topics sit nearer than opposite ones (baroque/rococo vs baroque/minimalism)', d2('baroque', 'rococo') < d2('baroque', 'minimalism'));
check('maximalism and minimalism are far apart on the floor', d2('maximalism', 'minimalism') > 3, d2('maximalism', 'minimalism').toFixed(1) + ' cells');

// a whole-grid sanity check: on average a topic's 3 nearest grid neighbours are more alike (in the 10 scores) than random topics
const vec = Object.fromEntries(D.WORDS.map(([n, v]) => [n, v]));
const vd = (a, b) => Math.hypot(...vec[a].map((x, i) => x - vec[b][i]));
let near = 0, all = 0, nn = 0, na = 0;
for (const a of T.WORDS) for (const b of T.WORDS) {
  if (a === b) continue;
  all += vd(a.name, b.name); na++;
  if (Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1]) <= 1.01) { near += vd(a.name, b.name); nn++; }
}
check('grid neighbours are more alike than random pairs', near / nn < all / na, `${(near / nn).toFixed(2)} vs ${(all / na).toFixed(2)}`);

// the opening choices are spaced out across the floor
const base = T.baseWords();
check('opening choices: 8 topics', base.length === 8, base.map((w) => w.name).join(', '));
const minGap = Math.min(...base.flatMap((a, i) => base.slice(i + 1).map((b) => Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1]))));
check('opening choices are at least 2 cells apart', minGap >= 2, 'closest pair ' + minGap.toFixed(1));
check('opening choices span the floor', Math.max(...base.map((w) => w.pos[0])) - Math.min(...base.map((w) => w.pos[0])) >= 4 &&
  Math.max(...base.map((w) => w.pos[1])) - Math.min(...base.map((w) => w.pos[1])) >= 4);

// you start with the opening choices, even with bots already on the grid
const g0 = T.newGame(1);
check('some bots got a head start and are already on the grid', g0.bots.some((b) => b.picks > 0) && g0.bots.some((b) => b.picks === 0));
check('you are shown 3 opening choices from the spread-out lattice', g0.options.length === 3 && g0.options.every((o) => base.some((w) => w.name === o.word)));
check('different people can be shown different opening choices', new Set(g0.bots.map((b) => b.opening.map((w) => w.name).sort().join())).size > 1);

// after a pick: choices emerge near you: in-betweens toward people on the grid, plus neighbours
const first = g0.options[0].word;
const g1 = T.step(T.newGame(1), first);
const here = T.word(g1.me.word).pos;
const onNames = g1.bots.filter((b) => b.picks > 0).map((b) => b.name);
check('after a pick you always have exactly 3 choices', g1.options.length === 3);
const nearestName = T.closestBot(g1).name;
check('the closest person is behind one of your choices', g1.options.some((o) => o.between.includes(nearestName)));
check('every choice gets you closer to the closest person (or keeps you there)', g1.options.every((o) => Math.hypot(o.pos[0] - T.word(g1.bots.find((b) => b.name === nearestName).word).pos[0], o.pos[1] - T.word(g1.bots.find((b) => b.name === nearestName).word).pos[1]) <= Math.hypot(here[0] - T.word(g1.bots.find((b) => b.name === nearestName).word).pos[0], here[1] - T.word(g1.bots.find((b) => b.name === nearestName).word).pos[1]) + 1e-9));
check('plain neighbours are close to you', g1.options.filter((o) => !o.between.length).every((o) => Math.hypot(o.pos[0] - here[0], o.pos[1] - here[1]) < 4));
check('your current word is never offered as a plain neighbour', g1.options.filter((o) => !o.between.length).every((o) => o.word !== g1.me.word));
check('exposed words are remembered', [...g1.exposed.keys()].every((w) => T.word(w)) && g1.exposed.size >= g0.options.length);

// alone on the grid: neighbours emerge
const alone = T.newGame(2, 1, [0]);
T.step(alone, alone.options[0].word);
alone.bots[0].picks = 0;   // pretend nobody else is on the grid
check('alone on the grid: you still get 3 nearby choices', T.optionsFor(alone, alone.me).length === 3);

// a new person walks in mid-game: they see the opening choices again, and nobody gets an in-between toward them yet
const gj = T.step(T.newGame(4), T.newGame(4).options[0].word);
const nc = T.addBot(gj);
check('newcomer starts off the grid in the middle', nc.picks === 0 && nc.pos[0] === T.CENTRE[0] && nc.pos[1] === T.CENTRE[1]);
check('newcomer sees 3 opening choices', T.optionsFor(gj, nc).length === 3 && T.optionsFor(gj, nc).every((o) => base.some((w) => w.name === o.word)));
check('nobody gets an in-between toward the newcomer yet', T.optionsFor(gj, gj.me).every((o) => !o.between.includes(nc.name)));
T.step(gj, gj.options[0].word);
check('after the newcomer picks, they are on the grid', nc.picks === 1);

// a round: bots plan with decision times inside the 5s, you stay or pick, everyone moves at once
{
  const g = T.newGame(9);
  const plan = T.planBots(g);
  check('every bot has a plan with a decision time inside the round', g.bots.every((b) => plan.has(b.name) && plan.get(b.name).at >= 0 && plan.get(b.name).at < T.ROUND_MS));
  const before = g.bots.map((b) => b.picks);
  T.step(g, null, plan);
  check('if you do not pick you stay put, but everyone else still moves', g.me.picks === 0 && g.bots.every((b, i) => b.picks === before[i] + 1));
  check('the bots land exactly where they planned', g.bots.every((b) => b.word === plan.get(b.name).option.word));
}

// full runs
function play(seed, chooser) {
  const g = T.newGame(seed);
  while (!g.landed) T.step(g, chooser(g), T.planBots(g));
  return g;
}
const choosers = {
  'first option': (g) => g.options[0].word,
  'last option': (g) => g.options[g.options.length - 1].word,
  'always the most extreme': (g) => g.options.reduce((b, o) => (Math.hypot(o.pos[0] - T.CENTRE[0], o.pos[1] - T.CENTRE[1]) > Math.hypot(b.pos[0] - T.CENTRE[0], b.pos[1] - T.CENTRE[1]) ? o : b)).word,
  'only neighbours (never in-betweens)': (g) => (g.options.find((o) => !o.between.length) || g.options[0]).word,
  'random': (() => { let s = 7; return (g) => g.options[(s = (s * 1103515245 + 12345) & 0x7fffffff) % g.options.length].word; })(),
};
for (const [name, ch] of Object.entries(choosers)) {
  const picks = [];
  let forced = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const g = play(seed, ch);
    picks.push(g.landed.picks);
    if (g.landed.forced) forced++;
  }
  const avg = picks.reduce((s, r) => s + r, 0) / picks.length;
  check(`${name}: all 200 games land naturally`, forced === 0, `picks avg ${avg.toFixed(1)}, max ${Math.max(...picks)}, safety-net landings ${forced}/200`);
}

// new people keep arriving
{
  const picks = []; let forced = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const g = T.newGame(seed);
    let n = 0;
    while (!g.landed) { T.step(g, g.options[0].word); if (++n % 2 === 0 && g.bots.length < 9) T.addBot(g); }
    picks.push(g.landed.picks); if (g.landed.forced) forced++;
  }
  check('a new person every 2 picks: all 100 games land naturally', forced === 0, `picks avg ${(picks.reduce((s, r) => s + r, 0) / 100).toFixed(1)}, max ${Math.max(...picks)}, forced ${forced}`);
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
