// the game logic on its own (made-up people, no camera): node test-game.js   (a few seconds)
const { createGame, rectCircleDist } = require('./game.js');
const { QUESTIONS } = require('./questions.js');

let failed = 0;
function ok(cond, name, extra) { console.log((cond ? 'ok   ' : 'FAIL ') + name + (extra !== undefined ? '   ' + extra : '')); if (!cond) failed++; }

const FW = 320, FH = 180;
const P = (id, x, y, r = 30) => ({ id, x, y, r, rx: x, ry: y, w: 3 });
const kinds = (shapes) => { const k = {}; shapes.forEach((s) => (k[s.k] = (k[s.k] || 0) + 1)); return k; };

function sim(rng) {
  const g = createGame({ rng: rng || (() => 0) });   // rng 0 = the first question: "favorite visual artist?"
  let t = 0, last = null;
  const run = (ms, people) => { for (const end = t + ms; t < end; t += 33) last = g.update(typeof people === 'function' ? people(t) : people, t, FW, FH); return last; };
  return { g, run, get t() { return t; }, get last() { return last; } };
}

// --- nothing for one person ------------------------------------------------------------------------------------------

{
  const s = sim();
  const r = s.run(4000, [P(1, 100, 90)]);
  ok(r.shapes.length === 0 && r.info.state === 'idle', 'one person: nothing is shown, not even a circle or the frame');
  const r0 = s.run(2000, []);
  ok(r0.shapes.length === 0, 'nobody: nothing');
}

// --- two people: circles, frame, arrows -----------------------------------------------------------------------------------

{
  const s = sim();
  s.run(300, [P(1, 100, 90), P(2, 160, 90)]);
  ok(s.last.shapes.length === 0, 'two people for less than 0.7 s: not yet (people flicker in and out at the edge)');
  const r = s.run(600, [P(1, 100, 90), P(2, 160, 90)]);
  const k = kinds(r.shapes);
  ok(r.info.state === 'gather' && k.ring === 2 && k.frame === 1, 'two people: a frame round the space and a circle round each', JSON.stringify(k));
  ok(k.arrow === 2, 'circles that touch: an arrow on each of them', JSON.stringify(k));
  const arrows = r.shapes.filter((x) => x.k === 'arrow');
  const a1 = arrows.find((a) => a.x1 < 100), a2 = arrows.find((a) => a.x1 > 160);
  ok(a1 && a2 && a1.x2 < a1.x1 && a2.x2 > a2.x1, '   ...pointing away from each other (left one goes left, right one goes right)');
  ok(r.shapes.every((x) => x.k !== 'text' && x.k !== 'line'), '   ...and no text yet');
}

// --- they move apart: arrows go, text comes -------------------------------------------------------------------------------

{
  const s = sim();
  s.run(1000, [P(1, 100, 90), P(2, 160, 90)]);
  // slide apart over 4 s
  const people = (t0) => (t) => { const u = Math.min(1, (t - t0) / 4000); return [P(1, 100 - 40 * u, 90), P(2, 160 + 100 * u, 90)]; };
  const t0 = s.t;
  let arrowsGone = null, textAt = null;
  for (let t = s.t; t < t0 + 9000; t += 33) {
    const r = s.g.update(people(t0)(t), t, FW, FH);
    if (arrowsGone === null && !r.shapes.some((x) => x.k === 'arrow')) arrowsGone = t - t0;
    if (textAt === null && r.shapes.some((x) => x.k === 'text')) textAt = t - t0;
  }
  ok(arrowsGone !== null && arrowsGone > 300, 'moving apart: the arrows disappear once they are far enough', Math.round(arrowsGone) + ' ms in');
  ok(textAt !== null && textAt >= arrowsGone, '   ...and the text follows, never before', Math.round(textAt) + ' ms in');
}

// --- the question ----------------------------------------------------------------------------------------------------------

{
  const s = sim();
  const A = [P(1, 60, 90), P(2, 260, 90)];
  s.run(1700, A);
  let first = null, lastText = null, max = 0, trace = [];
  const t0 = s.t;
  for (let t = t0; t < t0 + 16000; t += 33) {
    const r = s.g.update(A, t, FW, FH);
    const tx = r.shapes.find((x) => x.k === 'text');
    if (tx && first === null) first = t;
    if (tx) { lastText = t; max = Math.max(max, tx.a); }
    if (r.info.state === 'question' && Math.round((t - t0) / 1000) % 3 === 0 && trace.length < 3) trace.push(r);
  }
  const shapes = (() => { const g = createGame({ rng: () => 0 }); let r; for (let t = 0; t < 4000; t += 33) r = g.update(A, t, FW, FH); return r.shapes; })();
  const tx = shapes.find((x) => x.k === 'text'), lines = shapes.filter((x) => x.k === 'line'), rings = shapes.filter((x) => x.k === 'ring');
  ok(tx && tx.lines.join(' ') === 'favorite visual artist?', 'the question is written on the floor', tx && JSON.stringify(tx.lines));
  ok(lines.length === 2 && rings.length === 2 && shapes.some((x) => x.k === 'frame'), '   ...a line joins it to each circle, the circles and the frame stay', JSON.stringify(kinds(shapes)));
  const clear = A.every((p) => rectCircleDist(p.x, p.y, tx.x, tx.y, tx.hw, tx.hh) >= p.r + 4);
  ok(clear, '   ...the text sits clear of the circles', 'box ' + Math.round(tx.x) + ',' + Math.round(tx.y) + ' ' + Math.round(2 * tx.hw) + 'x' + Math.round(2 * tx.hh));
  const ends = lines.every((l) => { const nearBox = rectCircleDist(l.x2, l.y2, tx.x, tx.y, tx.hw, tx.hh) < 1.5; const onCircle = A.some((p) => Math.abs(Math.hypot(l.x1 - p.x, l.y1 - p.y) - p.r) < 1.5); return nearBox && onCircle; });
  ok(ends, '   ...each line runs from a circle to the text');
  ok(tx.size >= 9 && tx.a >= 0, '   ...readable size', tx.size + ' px letters');
  const dur = (lastText - first) / 1000;
  ok(dur > 8.5 && dur < 11.5, 'a short question ("favorite visual artist?") stays about 10 seconds', dur.toFixed(1) + ' s');
  ok(max > 0.99, '   ...it fades in fully', 'peak ' + max.toFixed(2));
  const g2 = createGame({ rng: () => 0.99 });   // a long one
  let t = 0, f = null, l = null;
  for (; t < 30000; t += 33) { const r = g2.update(A, t, FW, FH); const x = r.shapes.find((q) => q.k === 'text'); if (x && f === null) f = t; if (x) l = t; }
  const q2 = Array.from(new Set()), long = (l - f) / 1000;
  void q2;
  ok(long > dur, 'a longer question stays up longer', long.toFixed(1) + ' s (the last question in the list)');
}

// --- fade out and clear ----------------------------------------------------------------------------------------------------

{
  const s = sim();
  const A = [P(1, 60, 90), P(2, 260, 90)];
  s.run(1700, A);
  let alphaMid = null;
  const t0 = s.t;
  let sawDone = null, doneBlank = true;
  for (let t = t0; t < t0 + 20000; t += 33) {
    const r = s.g.update(A, t, FW, FH);
    if (alphaMid === null && r.info.remainingMs !== undefined && r.info.remainingMs < 1200 && r.shapes.length) alphaMid = r.shapes.find((x) => x.k === 'text').a;
    if (r.info.state === 'done') { if (sawDone === null) sawDone = t - t0; if (r.shapes.length) doneBlank = false; }
  }
  ok(alphaMid !== null && alphaMid > 0 && alphaMid < 0.8, 'the question fades out (not a sudden cut)', 'alpha ' + (alphaMid && alphaMid.toFixed(2)) + ' in the last second');
  ok(sawDone !== null && doneBlank, 'when it is gone, everything is gone: the circles, lines and frame too', 'blank from ' + Math.round(sawDone) + ' ms');
  const stay = s.run(10000, A);
  ok(stay.shapes.length === 0 && stay.info.state === 'done', 'people who stay: nothing again (they have to leave and come back)');
  s.run(400, []);
  const stillDone = s.run(100, [P(1, 60, 90), P(2, 260, 90)]);
  ok(stillDone.shapes.length === 0, 'the floor must be empty for a second first: two people stepping back in after 0.4 s get nothing');
  s.run(1500, []);
  s.run(1600, [P(1, 60, 90), P(2, 260, 90)]);
  ok(s.last.info.state !== 'done' && s.last.shapes.length > 0, 'after a second empty: a new round starts when two people walk in', s.last.info.state);
}

// --- late arrivals, three people -----------------------------------------------------------------------------------------------

{
  const s = sim();
  s.run(1000, [P(1, 100, 90), P(2, 150, 90)]);
  const r = s.run(500, [P(1, 100, 90), P(2, 150, 90), P(3, 125, 140)]);
  ok(r.info.state === 'gather' && kinds(r.shapes).ring === 3, 'a late arrival while gathering joins the group (three circles)', JSON.stringify(kinds(r.shapes)));
  const T = [P(1, 40, 50, 25), P(2, 280, 50, 25), P(3, 160, 150, 25)];
  s.run(6000, T);
  const q = s.last;
  ok(q.info.state === 'question' && kinds(q.shapes).line === 3 && kinds(q.shapes).ring === 3, 'three people: one question joined by a line to each of the three circles', JSON.stringify(kinds(q.shapes)));
  const tx = q.shapes.find((x) => x.k === 'text');
  ok(T.every((p) => rectCircleDist(p.x, p.y, tx.x, tx.y, tx.hw, tx.hh) >= p.r + 4), '   ...the text clear of all three');
  const late = s.run(500, T.concat([P(9, 160, 20, 20)]));
  ok(kinds(late.shapes).ring === 3 && kinds(late.shapes).line === 3, 'somebody arriving once the question is up is not added', JSON.stringify(kinds(late.shapes)));
}

// --- somebody leaves ----------------------------------------------------------------------------------------------------------------

{
  const s = sim();
  const A = [P(1, 60, 90), P(2, 260, 90)];
  s.run(3000, A);
  const alone = s.run(1000, [P(1, 60, 90)]);
  ok(kinds(alone.shapes).line === 1 && kinds(alone.shapes).ring === 1, 'one of two walks off: the line and circle of the other stay for a moment', JSON.stringify(kinds(alone.shapes)));
  const gone = s.run(6000, [P(1, 60, 90)]);
  ok(gone.shapes.length === 0 && gone.info.state === 'done', 'alone for 1 s: the question fades away quickly and everything goes');
}

// --- leaving: it snaps back ------------------------------------------------------------------------------------------------------------

{
  const s = sim();
  const A = [P(1, 60, 90), P(2, 260, 90)];
  s.run(3000, A);
  const gone = A.map((p) => Object.assign({}, p, { gone: true }));   // their blobs vanished: the tracker says they have left
  const t0 = s.t;
  let done = null, idle = null;
  for (let t = t0; t < t0 + 6000; t += 33) {
    const r = s.g.update(gone, t, FW, FH);
    if (r.info.state === 'done' && done === null) done = t - t0;
    if (r.info.state === 'idle' && idle === null) idle = t - t0;
  }
  ok(done !== null && done < 1200, 'everybody walks out mid-question: it is over in about a second, not several', Math.round(done) + ' ms');
  ok(idle !== null && idle < 2800, '   ...and the game is ready for the next round shortly after (the floor must be empty a second)', Math.round(idle) + ' ms');
  const after = sim();
  after.run(15000, A);   // question over, they stay
  const s3 = after.run(1000, A.map((p) => Object.assign({}, p, { gone: true })));
  const s4 = after.run(1500, A.map((p) => Object.assign({}, p, { gone: true })));
  ok(s4.info.state === 'idle', 'after the question, as soon as they have walked out: back to idle within a couple of seconds', s3.info.state + ' then ' + s4.info.state);
  const fk = sim();
  fk.run(15000, [Object.assign(P(1000, 60, 90), { fake: true }), Object.assign(P(1001, 260, 90), { fake: true })]);
  ok(['idle', 'gather', 'question'].includes(fk.last.info.state) && fk.last.info.state !== 'done', 'pretend people do not hold the game open: it carries straight on to the next round', fk.last.info.state);
}

// --- gather: people leave -----------------------------------------------------------------------------------------------------------

{
  const s = sim();
  s.run(1500, [P(1, 100, 90), P(2, 150, 90)]);
  s.run(800, [P(1, 100, 90)]);
  ok(s.last.info.state === 'gather', 'one of two leaves for a moment: the circles stay (no blinking)');
  s.run(1500, [P(1, 100, 90)]);
  ok(s.last.info.state === 'idle' && s.last.shapes.length === 0, '...but if they do not come back, everything is removed', s.last.info.state);
}

// --- arrows near walls, a floor that is too small ----------------------------------------------------------------------------------

{
  const s = sim();
  const r = s.run(1500, [P(1, 40, 90), P(2, 80, 90)]);
  const wallArrow = r.shapes.find((x) => x.k === 'arrow' && x.x1 < 60), other = r.shapes.find((x) => x.k === 'arrow' && x.x1 > 60);
  ok(!wallArrow && other && other.x2 > other.x1 && other.x2 < FW - 4, 'a person already against the wall gets no arrow (nowhere to go); the other one is told to move away', other && 'arrow to ' + Math.round(other.x2) + ',' + Math.round(other.y2));
  const corner = sim();
  const rc = corner.run(1500, [P(1, 40, 40), P(2, 80, 80)]);
  const ca = rc.shapes.filter((x) => x.k === 'arrow');
  ok(ca.every((a) => a.x2 > 4 && a.x2 < FW - 4 && a.y2 > 4 && a.y2 < FH - 4), 'arrows never leave the space', ca.map((a) => Math.round(a.x2) + ',' + Math.round(a.y2)).join(' '));
  // a floor too small for the text: huge letters (the same as a small floor), circles that do not touch
  const g = createGame({ rng: () => 0, fontFrac: 0.3, minFont: 50, scales: [1] });
  const big = [P(1, 85, 90, 50), P(2, 235, 90, 50)];
  let tt = 0, st4 = null, st23 = null, relaxed = false;
  for (; tt < 24000; tt += 33) {
    const r = g.update(big, tt, FW, FH);
    if (tt >= 4000 && st4 === null) st4 = r.info.state;
    if (r.info.relaxed) relaxed = true;
    st23 = r.info.state;
  }
  ok(st4 === 'gather', 'a floor too small for the text: arrows and waiting at first', st4);
  ok(st23 === 'question' || st23 === 'done', 'a floor too small for the text: after 20 s the question is shown anyway, in the freest spot', 'state ' + st23 + (relaxed ? ' (best effort)' : ''));
}

// --- the questions ----------------------------------------------------------------------------------------------------------------

{
  const words = QUESTIONS.map((x) => x.split(/\s+/).length);
  ok(QUESTIONS.length >= 40 && new Set(QUESTIONS).size === QUESTIONS.length, 'questions: plenty, no repeats', QUESTIONS.length + ' questions');
  ok(QUESTIONS.every((x) => x.endsWith('?')) && Math.max(...words) <= 9, 'questions: all questions, short', 'longest ' + Math.max(...words) + ' words');
  ok(QUESTIONS.includes('favorite visual artist?') && QUESTIONS.includes('favorite song right now?') && QUESTIONS.includes('worst fear?'), 'questions: includes your three examples');
}

// --- questions.md ---------------------------------------------------------------------------------------------------------------------

{
  const fs = require('fs');
  const Qm = require('./questions.js');
  const md = fs.readFileSync(__dirname + '/questions.md', 'utf8');
  const list = Qm.parseMarkdown(md);
  ok(list.length >= 1, 'questions.md: the questions are read from it', list.length + ' found');
  ok(list.length > 0 && !list.some((x) => /^write one question|^one flat/.test(x)), '   ...and the explanations in the file are not taken for questions');
  const mine = Qm.parseMarkdown('# my questions\nsome words\n- what is your name?\n* where were you born?\n1. what do you do?\n\n## a heading changes nothing\n- what keeps you up at night?\n');
  ok(mine.length === 4 && mine[3] === 'what keeps you up at night?', 'questions.md: your own questions, bullets of any kind, are read; headings do not matter', JSON.stringify(mine));
  const before = Qm.QUESTIONS.length;
  ok(Qm.load('nothing useful here') === 0 && Qm.QUESTIONS.length === before, 'questions.md: a file with no questions changes nothing (the built-in ones stay)');
  Qm.load('- only this one?\n');
  const g = createGame({ rng: () => 0.7 });
  let q = null;
  for (let t = 0; t < 3000 && !q; t += 33) { const r = g.update([P(1, 60, 90), P(2, 260, 90)], t, FW, FH); if (r.info.q) q = r.info.q; }
  ok(q === 'only this one?', 'questions.md: the game asks what the file says', q);
  Qm.load('- a?\n- b?\n- c?\n');
  const used = [], seen = [];
  for (let i = 0; i < 6; i++) seen.push(Qm.pickQuestion(Math.random, used));
  ok(new Set(seen.slice(0, 3)).size === 3 && new Set(seen.slice(3)).size === 3, 'questions: none is repeated until all have been asked, then they start again', seen.join(' '));
  Qm.load(md);
}

console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
process.exit(failed ? 1 : 0);
