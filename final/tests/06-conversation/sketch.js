// review page for test 06: everyone stands on an 8x8 floor. every round (5 seconds) each person has 3 choices of
// conversation topic laid out on the floor in front of them. you click one (you can change your mind); the bots make up
// their minds at different moments; at 0 everyone steps onto the cell they chose and holds that topic.
// your next 3 choices are rewritten from what the people around you picked: a bridge toward each of the closest people,
// laid out in their direction, plus a wildcard near your own topic. two people on the same topic land and stop.
// the 3 choices are 3 answers to a hidden question the person never sees (press q to reveal yours here, for review).
// keys: enter lock in now, n a new person walks in, o show everybody's choices, q show the hidden question, r new game,
//       ?seed=7 replays the bots.
// the small map (top right) is the topic space itself: each dot a topic, each coloured ring a person's current topic.

const cv = document.getElementById('c');
const ctx = cv.getContext('2d');
const BOT_COLOURS = ['#ff6b6b', '#ffd166', '#06d6a0', '#4cc9f0', '#c77dff', '#ff9f1c', '#9bf6ff', '#caffbf', '#ffadad', '#bdb2ff'];
const PAUSE_MS = 900;                          // after a lock-in, the new choices fade in before the clock restarts

let seed = Number(new URLSearchParams(location.search).get('seed')) || 1;
let game, plan, roundStart, selected, avatars, shownAt;
let showAll = false;
let showQuestion = false;                    // the question is hidden from people; q reveals it here so you can judge the choices
let hits = [];

function resize() { cv.width = innerWidth; cv.height = innerHeight; }
addEventListener('resize', resize); resize();

const floor = () => { const s = Math.min(cv.width - 320, cv.height) - 130; return { x: 24, y: (cv.height - s) / 2 + 6, s, cell: s / Taste.COLS }; };
const sx = (c) => floor().x + (c + 0.5) * floor().cell;
const sy = (r) => floor().y + (r + 0.5) * floor().cell;

const colour = (p) => (p === game.me ? '#ffffff' : BOT_COLOURS[game.bots.indexOf(p) % BOT_COLOURS.length]);

function newGame(s) {
  seed = s; game = Taste.newGame(seed);
  plan = Taste.planBots(game); selected = null; roundStart = performance.now() + PAUSE_MS;
  avatars = new Map(); shownAt = performance.now();
}
newGame(seed);

const decided = (p, elapsed) => p !== game.me && plan.has(p.name) && elapsed >= plan.get(p.name).at && !p.landed;
function target(p, elapsed) {
  if (p === game.me && selected) return game.options.find((o) => o.word === selected).cell;
  if (decided(p, elapsed)) return plan.get(p.name).option.cell;
  return p.pos;
}

function lockIn(now) {
  Taste.step(game, selected, plan);
  selected = null; shownAt = now;
  if (!game.landed) { plan = Taste.planBots(game); roundStart = now + PAUSE_MS; }
}

function fit(text, maxW, size = 14, weight = 600) {
  ctx.font = `${weight} ${size}px system-ui`;
  while (ctx.measureText(text).width > maxW && size > 8) ctx.font = `${weight} ${--size}px system-ui`;
}

function drawMap(now) {
  const S = 270, x0 = cv.width - S - 20, y0 = 20;
  ctx.fillStyle = '#131313'; ctx.fillRect(x0, y0, S, S);
  const mx = (p) => x0 + S / 2 + p[0] * (S / 2 - 18), my = (p) => y0 + S / 2 + p[1] * (S / 2 - 18);
  ctx.textAlign = 'center';
  for (const t of Taste.TOPICS) {
    const p = Taste.MAP[t];
    ctx.fillStyle = '#2a2a2a'; ctx.beginPath(); ctx.arc(mx(p), my(p), 2, 0, 7); ctx.fill();
    ctx.fillStyle = '#3a3a3a'; ctx.font = '8px system-ui'; ctx.fillText(t, mx(p), my(p) - 4);
  }
  // your choices
  for (const o of game.options) {
    const p = Taste.MAP[o.word];
    ctx.strokeStyle = '#ffffff55'; ctx.setLineDash([2, 3]); ctx.beginPath();
    if (game.me.word) { const q = Taste.MAP[game.me.word]; ctx.moveTo(mx(q), my(q)); ctx.lineTo(mx(p), my(p)); ctx.stroke(); }
    ctx.setLineDash([]);
    ctx.fillStyle = selected === o.word ? '#ffe066' : '#bbb'; ctx.beginPath(); ctx.arc(mx(p), my(p), 3.5, 0, 7); ctx.fill();
  }
  // everyone's current topic
  for (const p of game.people()) {
    if (!p.word) continue;
    const q = Taste.MAP[p.word];
    ctx.strokeStyle = colour(p); ctx.lineWidth = p.landed ? 3 : 2; ctx.beginPath(); ctx.arc(mx(q), my(q), p === game.me ? 8 : 6, 0, 7); ctx.stroke();
  }
  ctx.fillStyle = '#666'; ctx.font = '11px system-ui'; ctx.textAlign = 'left'; ctx.fillText('topic space (embeddings, flattened to 2d)', x0, y0 + S + 14);
}

function draw(now) {
  const f = floor();
  const elapsed = now - roundStart;
  if (!game.landed && elapsed >= Taste.ROUND_MS) lockIn(now);

  ctx.fillStyle = '#0d0d0d'; ctx.fillRect(0, 0, cv.width, cv.height);
  hits = [];

  // the floor
  ctx.strokeStyle = '#1d1d1d'; ctx.lineWidth = 1;
  for (let i = 0; i <= Taste.COLS; i++) {
    ctx.beginPath(); ctx.moveTo(f.x + i * f.cell, f.y); ctx.lineTo(f.x + i * f.cell, f.y + f.s); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(f.x, f.y + i * f.cell); ctx.lineTo(f.x + f.s, f.y + i * f.cell); ctx.stroke();
  }

  // a group that has landed: a ring on its cells
  for (const p of game.people()) if (p.landed) {
    ctx.strokeStyle = '#ffe06688'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(sx(p.pos[0]), sy(p.pos[1]), f.cell * 0.4, 0, 7); ctx.stroke();
  }

  // everybody's choices (o): small tags in each person's colour
  if (showAll) for (const b of game.bots) if (!b.landed) for (const o of Taste.optionsFor(game, b)) {
    ctx.strokeStyle = colour(b) + '99'; ctx.lineWidth = 1; ctx.strokeRect(sx(o.cell[0]) - f.cell * 0.4, sy(o.cell[1]) - 8, f.cell * 0.8, 16);
    ctx.fillStyle = colour(b) + 'cc'; ctx.textAlign = 'center'; fit(o.word, f.cell * 0.75, 10, 500); ctx.fillText(o.word, sx(o.cell[0]), sy(o.cell[1]) + 4);
  }

  // your 3 choices, in front of you
  if (!game.landed) {
    const t = Math.max(0.05, Math.min(1, (now - shownAt) / 500));
    for (const o of game.options) {
      const x = sx(o.cell[0]), y = sy(o.cell[1]), bw = f.cell - 8, bh = Math.min(36, f.cell * 0.42), on = selected === o.word;
      ctx.globalAlpha = t;
      ctx.strokeStyle = '#ffffff33'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(sx(game.me.pos[0]), sy(game.me.pos[1])); ctx.lineTo(x, y); ctx.stroke();
      ctx.fillStyle = on ? '#ffe066' : '#f2f2f2'; ctx.beginPath(); ctx.roundRect(x - bw / 2, y - bh / 2, bw, bh, 6); ctx.fill();
      if (on) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke(); }
      ctx.fillStyle = '#111'; ctx.textAlign = 'center'; fit(o.word, bw - 8); ctx.fillText(o.word, x, y + 5);
      o.toward.forEach((n, i) => {
        const q = game.people().find((p) => p.name === n);
        ctx.fillStyle = colour(q); ctx.beginPath(); ctx.arc(x - bw / 2 + 8 + i * 10, y + bh / 2 + 7, 4, 0, 7); ctx.fill();
      });
      ctx.globalAlpha = 1;
      hits.push({ x: x - bw / 2, y: y - bh / 2, w: bw, h: bh, word: o.word });
    }
  }

  // people: circles that glide to where they are going, with the topic they hold
  const ppl = game.people();
  ppl.forEach((p, i) => {
    const goal = target(p, elapsed);
    let a = avatars.get(p.name);
    if (!a) { a = { x: p.pos[0], y: p.pos[1] }; avatars.set(p.name, a); }
    a.x += (goal[0] - a.x) * 0.08; a.y += (goal[1] - a.y) * 0.08;
    const ang = (i / ppl.length) * Math.PI * 2, off = f.cell * 0.16;
    const x = sx(a.x) + Math.cos(ang) * off, y = sy(a.y) + Math.sin(ang) * off;
    const me = p === game.me, r = me ? f.cell * 0.16 : f.cell * 0.12;
    ctx.fillStyle = colour(p); ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    if (me) { ctx.strokeStyle = '#000'; ctx.lineWidth = 2; ctx.stroke(); }
    ctx.textAlign = 'center'; ctx.fillStyle = '#ccc'; ctx.font = '11px system-ui';
    ctx.fillText(p.name + (decided(p, elapsed) ? ' ✓' : ''), x, y - r - 4);
    if (p.word) { ctx.fillStyle = colour(p); fit(p.word, f.cell * 0.9, 11, 600); ctx.fillText(p.word, x, y + r + 12); }
  });

  // clock
  const left = Math.max(0, Math.min(Taste.ROUND_MS, Taste.ROUND_MS - elapsed));
  ctx.fillStyle = '#1b1b1b'; ctx.fillRect(f.x, 18, f.s, 6);
  ctx.fillStyle = left < 1500 ? '#ff6b6b' : '#eee'; ctx.fillRect(f.x, 18, f.s * (left / Taste.ROUND_MS), 6);
  ctx.fillStyle = '#eee'; ctx.font = '600 22px system-ui'; ctx.textAlign = 'left';
  ctx.fillText(game.landed || elapsed < 0 ? '' : (left / 1000).toFixed(1) + 's', f.x, 54);
  if (showQuestion && game.question && !game.landed) { ctx.fillStyle = '#ffe066'; ctx.font = '600 15px system-ui'; ctx.fillText('hidden question: ' + game.question, f.x + 90, 54); }

  // text under the map: who has landed on what
  ctx.textAlign = 'left'; ctx.font = '13px system-ui';
  const tx = cv.width - 290;
  ctx.fillStyle = '#aaa';
  ctx.fillText(`round ${game.round}   your picks ${game.me.picks}   seed ${seed}`, tx, 330);
  ctx.fillStyle = '#666';
  ctx.fillText(selected ? `you chose: ${selected}` : (game.me.picks ? 'choose where to stand (or stay put)' : 'your first choices come from your seed: ' + game.me.seed), tx, 350);
  ctx.fillStyle = '#ffe066'; ctx.font = '600 13px system-ui';
  game.groups.forEach((g, i) => ctx.fillText(`${g.members.join(' + ')} landed on ${g.word}`, tx, 384 + i * 18));
  ctx.fillStyle = '#555'; ctx.font = '12px system-ui';
  ctx.fillText('click a choice   enter lock in   n new person   o all choices   q hidden question   r new game', 24, cv.height - 14);

  drawMap(now);

  if (game.landed) {
    const L = game.landed;
    ctx.fillStyle = 'rgba(13,13,13,0.82)'; ctx.fillRect(0, cv.height / 2 - 100, cv.width, 200);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
    if (L.forced) {
      ctx.font = '600 28px system-ui'; ctx.fillText('you did not land on anything this time', cv.width / 2, cv.height / 2 - 10);
      ctx.font = '14px system-ui'; ctx.fillStyle = '#aaa';
      ctx.fillText(game.groups.length ? 'but ' + game.groups.map((g) => g.members.join(' + ') + ' landed on ' + g.word).join(', ') : 'and nobody else did either', cv.width / 2, cv.height / 2 + 24);
    } else {
      ctx.font = '14px system-ui'; ctx.fillText(`pick ${L.picks}: you and ${L.with.join(' + ')} landed on`, cv.width / 2, cv.height / 2 - 46);
      ctx.font = '600 56px system-ui'; ctx.fillText(L.word, cv.width / 2, cv.height / 2 + 16);
      const others = game.groups.filter((g) => g.word !== L.word);
      if (others.length) { ctx.font = '13px system-ui'; ctx.fillStyle = '#ffe066'; ctx.fillText('also: ' + others.map((g) => g.members.join(' + ') + ' on ' + g.word).join(', '), cv.width / 2, cv.height / 2 + 48); }
    }
    ctx.fillStyle = '#888'; ctx.font = '13px system-ui'; ctx.fillText('click for a new game', cv.width / 2, cv.height / 2 + 80);
  }
  requestAnimationFrame(draw);
}

cv.addEventListener('click', (e) => {
  if (game.landed) return newGame(seed + 1);
  const hit = hits.find((h) => e.clientX >= h.x && e.clientX <= h.x + h.w && e.clientY >= h.y && e.clientY <= h.y + h.h);
  if (hit) selected = hit.word;
});
addEventListener('keydown', (e) => {
  if (e.key === 'r') newGame(seed + 1);
  if (e.key === 'o') showAll = !showAll;
  if (e.key === 'q') showQuestion = !showQuestion;
  if (e.key === 'Enter' && !game.landed) lockIn(performance.now());
  if (e.key === 'n' && !game.landed) { const b = Taste.addBot(game); plan.set(b.name, Taste.planBot(game, b)); }
});

requestAnimationFrame(draw);
