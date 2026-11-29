// checks lib.js and data.js without a browser: node test.js

const D = require('./data.js');
const T = require('./lib.js');
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '   ' + extra : ''));
  if (!ok) failed++;
};

// data
check('every topic has one score per axis, within -1..1', D.WORDS.every(([, v]) => v.length === D.AXES.length && v.every((x) => x >= -1 && x <= 1)));
check('topic names are unique', new Set(D.WORDS.map((w) => w[0])).size === D.WORDS.length);

// the 2d map
const R = T.WORDS.map((w) => Math.hypot(...w.pos));
check('map is scaled to radius 1', Math.abs(Math.max(...R) - 1) < 1e-9);
check('map is centred (mean near 0)', Math.abs(T.WORDS.reduce((s, w) => s + w.pos[0], 0) / T.WORDS.length) < 1e-6);
const d2 = (a, b) => Math.hypot(T.word(a).pos[0] - T.word(b).pos[0], T.word(a).pos[1] - T.word(b).pos[1]);
check('similar topics are nearer than opposite ones (baroque/rococo vs baroque/minimalism)', d2('baroque', 'rococo') < d2('baroque', 'minimalism'));
check('maximalism and minimalism are far apart', d2('maximalism', 'minimalism') > 0.8, d2('maximalism', 'minimalism').toFixed(2));

// the base space: whoever has not picked yet always sees the rim, even if others are already on the map
const g0 = T.newGame(1);
const rim = T.rimWords().map((w) => w.name);
check('first options are 6-8 topics ringing the map', g0.options.length >= 6 && g0.options.length <= 8, g0.options.map((o) => o.word).join(', '));
check('first options are out at the rim', g0.options.every((o) => Math.hypot(...o.pos) > 0.45));
check('some bots got a head start and are already on the map', g0.bots.some((b) => b.picks > 0) && g0.bots.some((b) => b.picks === 0));
check('you are still shown the base space even with bots on the map', g0.options.every((o) => rim.includes(o.word) && o.between.length === 0));

// after your first pick, your options are in-betweens with the people on the map, not the base space
const g1 = T.step(T.newGame(1), g0.options[0].word);
const onMapNames = g1.bots.filter((b) => b.picks > 0).map((b) => b.name);
check('after a pick, options are in-betweens', g1.options.every((o) => o.between.length > 0));
check('every option is between you and someone on the map', g1.options.every((o) => o.between.every((n) => onMapNames.includes(n))));
check('every person on the map is behind at least one option', onMapNames.every((n) => g1.options.some((o) => o.between.includes(n))));

// nobody else on the map -> base space again
const alone = T.newGame(2, 1, [0]);
alone.me.picks = 1; alone.me.pos = alone.options[0].pos;
check('alone on the map: you still see the base space', T.optionsFor(alone, alone.me).every((o) => o.between.length === 0));

// a new person walks in mid-game: they see the base space, and others do not get an option towards them until they pick
const gj = T.step(T.newGame(4), T.newGame(4).options[0].word);
const newcomer = T.addBot(gj);
check('newcomer starts off the map at the centre', newcomer.picks === 0 && newcomer.pos[0] === 0 && newcomer.pos[1] === 0);
check('newcomer is shown the base space', T.optionsFor(gj, newcomer).every((o) => rim.includes(o.word) && o.between.length === 0));
check('nobody gets an in-between towards the newcomer yet', T.optionsFor(gj, gj.me).every((o) => !o.between.includes(newcomer.name)));
const nextWord = gj.options[0].word;
T.step(gj, nextWord);
check('after the newcomer picks, they are on the map', newcomer.picks === 1);
check('and now you can get an in-between with them', T.optionsFor(gj, gj.me).some((o) => o.between.includes(newcomer.name)) || gj.landed !== null);

// full runs: whatever you do, you and someone end on the same word, and it doesn't take forever.
function play(seed, chooser) {
  const g = T.newGame(seed);
  while (!g.landed) T.step(g, chooser(g));
  return g;
}
const choosers = {
  'first option': (g) => g.options[0].word,
  'last option': (g) => g.options[g.options.length - 1].word,
  'always the most extreme': (g) => g.options.reduce((b, o) => (Math.hypot(...o.pos) > Math.hypot(...b.pos) ? o : b)).word,
  'random': (() => { let s = 7; return (g) => g.options[(s = (s * 1103515245 + 12345) & 0x7fffffff) % g.options.length].word; })(),
};
for (const [name, ch] of Object.entries(choosers)) {
  const picks = [], bad = [];
  for (let seed = 1; seed <= 200; seed++) {
    const g = play(seed, ch);
    picks.push(g.landed.picks);
    if (!g.landed.with.length || !T.word(g.landed.word)) bad.push(seed);
  }
  const avg = picks.reduce((s, r) => s + r, 0) / picks.length;
  check(`${name}: 200 games all land on a word with someone`, bad.length === 0, `picks avg ${avg.toFixed(1)}, max ${Math.max(...picks)}`);
  check(`${name}: lands within ${T.MAX_PICKS} picks`, Math.max(...picks) <= T.MAX_PICKS);
}

// new people keep arriving while you play: still lands
{
  const picks = [];
  for (let seed = 1; seed <= 100; seed++) {
    const g = T.newGame(seed);
    let n = 0;
    while (!g.landed) { T.step(g, g.options[0].word); if (++n % 2 === 0 && g.bots.length < 9) T.addBot(g); }
    picks.push(g.landed.picks);
  }
  check('with a new person arriving every 2 picks: 100 games all land', picks.length === 100, `picks avg ${(picks.reduce((s, r) => s + r, 0) / 100).toFixed(1)}, max ${Math.max(...picks)}`);
}

// when you land because you picked the same word as someone, that is the word
const gl = play(3, choosers['first option']);
const last = gl.history[gl.history.length - 1];
check('landing by shared pick: the word is what you and they both picked',
  gl.landed.with.every((n) => last.bots[n] === gl.landed.word && last.me === gl.landed.word) || gl.options.length === 1);

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
