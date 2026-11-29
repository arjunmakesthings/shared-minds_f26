// review page for test 05: the floor as an 8x8 grid of topics, with a person (circle) for you and each bot.
// everyone has 3 choices. every round lasts 5 seconds: you click a choice (you can change your mind), the bots make up
// their minds at different moments, and at 0 everyone locks in and stands on the cell they picked. the next 3 choices
// are the topics halfway toward the closest people. keep going until you stand on the same word as someone.
// if you do not click anything you stay where you are.
// keys: enter lock in now, n a new person walks in (they see their opening choices), r new game,
//       a show/hide every word, ?seed=7 replays the same bots.

const cv = document.getElementById('c');
const ctx = cv.getContext('2d');
const BOT_COLOURS = ['#ff6b6b', '#ffd166', '#06d6a0', '#4cc9f0', '#c77dff', '#ff9f1c', '#9bf6ff', '#caffbf', '#ffadad', '#bdb2ff'];
const PAUSE_MS = 900;                          // after a lock-in, the new choices fade in before the clock restarts

let seed = Number(new URLSearchParams(location.search).get('seed')) || 1;
let game, plan, roundStart, selected, avatars, appeared;
let showAll = false;
let hits = [];

function resize() { cv.width = innerWidth; cv.height = innerHeight; }
addEventListener('resize', resize); resize();

const floor = () => { const s = Math.min(cv.width, cv.height) - 150; return { x: (cv.width - s) / 2, y: (cv.height - s) / 2 - 10, s, cell: s / Taste.COLS }; };
const sx = (c) => floor().x + (c + 0.5) * floor().cell;      // cell units -> pixels
const sy = (r) => floor().y + (r + 0.5) * floor().cell;

const people = () => [game.me, ...game.bots];
const colour = (p) => (p === game.me ? '#ffffff' : BOT_COLOURS[game.bots.indexOf(p) % BOT_COLOURS.length]);

function noteAppearances() { for (const w of game.exposed.keys()) if (!appeared.has(w)) appeared.set(w, performance.now()); }

function newGame(s) {
  seed = s; game = Taste.newGame(seed);
  plan = Taste.planBots(game); selected = null; roundStart = performance.now() + PAUSE_MS;
  avatars = new Map(); appeared = new Map(); noteAppearances();
}
newGame(seed);

// where a person is standing while the round is running: the lobby (just below the floor) until they have picked,
// then their cell. you walk toward the choice you clicked, a bot walks toward its pick once it has decided.
function lobbySlot(p) {
  const lobby = people().filter((q) => !q.picks);
  return [Taste.COLS / 2 - 0.5 + (lobby.indexOf(p) - (lobby.length - 1) / 2) * 0.8, Taste.ROWS + 0.45];
}
function decided(p, elapsed) { return p !== game.me && plan.has(p.name) && elapsed >= plan.get(p.name).at; }
function target(p, elapsed) {
  if (p === game.me && selected) return game.options.find((o) => o.word === selected).pos;
  if (decided(p, elapsed)) return plan.get(p.name).option.pos;
  return p.picks ? p.pos : lobbySlot(p);
}

function lockIn(now) {
  Taste.step(game, selected, plan);
  noteAppearances();
  selected = null;
  if (!game.landed) { plan = Taste.planBots(game); roundStart = now + PAUSE_MS; }
}

function label(text, x, y, maxW) {
  let size = 14;
  ctx.font = `600 ${size}px system-ui`;
  while (ctx.measureText(text).width > maxW && size > 8) ctx.font = `600 ${--size}px system-ui`;
  ctx.fillText(text, x, y);
}

function draw(now) {
  const f = floor();
  const elapsed = now - roundStart;                       // negative during the pause after a lock-in
  if (!game.landed && elapsed >= Taste.ROUND_MS) lockIn(now);

  ctx.fillStyle = '#0d0d0d'; ctx.fillRect(0, 0, cv.width, cv.height);
  hits = [];

  // the grid
  ctx.strokeStyle = '#1b1b1b'; ctx.lineWidth = 1;
  for (let i = 0; i <= Taste.COLS; i++) {
    ctx.beginPath(); ctx.moveTo(f.x + i * f.cell, f.y); ctx.lineTo(f.x + i * f.cell, f.y + f.s); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(f.x, f.y + i * f.cell); ctx.lineTo(f.x + f.s, f.y + i * f.cell); ctx.stroke();
  }

  // words: your 3 choices are boxes, words that emerged earlier stay dimmer, the rest are dots
  const options = new Map(game.options.map((o) => [o.word, o]));
  ctx.textAlign = 'center';
  for (const w of Taste.WORDS) {
    const x = sx(w.pos[0]), y = sy(w.pos[1]);
    const o = options.get(w.name);
    const t = appeared.has(w.name) ? Math.max(0, Math.min(1, (now - appeared.get(w.name)) / 600)) : 0;
    if (o && !game.landed) {
      const bw = f.cell - 8, bh = Math.min(36, f.cell * 0.4), on = selected === w.name;
      ctx.globalAlpha = Math.max(t, 0.05);
      ctx.fillStyle = on ? '#ffe066' : '#f2f2f2'; ctx.beginPath(); ctx.roundRect(x - bw / 2, y - bh / 2, bw, bh, 6); ctx.fill();
      if (on) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke(); }
      ctx.fillStyle = '#111'; label(w.name, x, y + 5, bw - 8);
      o.between.forEach((n, i) => {
        const b = game.bots.find((q) => q.name === n);
        ctx.fillStyle = colour(b); ctx.beginPath(); ctx.arc(x - bw / 2 + 8 + i * 10, y + bh / 2 + 7, 4, 0, 7); ctx.fill();
      });
      ctx.globalAlpha = 1;
      hits.push({ x: x - bw / 2, y: y - bh / 2, w: bw, h: bh, word: w.name });
    } else if (appeared.has(w.name)) {
      ctx.fillStyle = `rgba(255,255,255,${0.35 * t})`; label(w.name, x, y + 4, f.cell - 10);
    } else if (showAll) {
      ctx.fillStyle = 'rgba(255,255,255,0.15)'; label(w.name, x, y + 4, f.cell - 10);
    } else {
      ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(x, y, 2, 0, 7); ctx.fill();
    }
  }

  // a ring on the cell each bot has decided on
  for (const b of game.bots) if (decided(b, elapsed) && !game.landed) {
    const p = plan.get(b.name).option.pos;
    ctx.strokeStyle = colour(b); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(sx(p[0]), sy(p[1]), f.cell * 0.44, 0, 7); ctx.stroke();
  }

  // people: circles that glide toward where they are going
  people().forEach((p, i) => {
    const goal = target(p, elapsed);
    let a = avatars.get(p.name);
    if (!a) { const s = lobbySlot(p); a = { x: s[0], y: s[1] }; avatars.set(p.name, a); }
    a.x += (goal[0] - a.x) * 0.08; a.y += (goal[1] - a.y) * 0.08;
    const ang = (i / Math.max(1, people().length)) * Math.PI * 2, off = f.cell * 0.2;
    const x = sx(a.x) + Math.cos(ang) * off * (p.picks || a.y < Taste.ROWS ? 1 : 0), y = sy(a.y) + Math.sin(ang) * off * (p.picks || a.y < Taste.ROWS ? 1 : 0);
    const me = p === game.me, r = me ? f.cell * 0.16 : f.cell * 0.13;
    ctx.fillStyle = colour(p); ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    if (me) { ctx.strokeStyle = '#000'; ctx.lineWidth = 2; ctx.stroke(); }
    ctx.fillStyle = p.picks || me ? '#ddd' : '#777'; ctx.font = '11px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(p.name + (decided(p, elapsed) ? ' ✓' : '') + (!p.picks && !me ? ' (new)' : ''), x, y - r - 5);
  });

  // clock
  const left = Math.max(0, Math.min(Taste.ROUND_MS, Taste.ROUND_MS - elapsed));
  const bx = f.x, bw = f.s, by = 20;
  ctx.fillStyle = '#1b1b1b'; ctx.fillRect(bx, by, bw, 6);
  ctx.fillStyle = left < 1500 ? '#ff6b6b' : '#eee'; ctx.fillRect(bx, by, bw * (left / Taste.ROUND_MS), 6);
  ctx.fillStyle = '#eee'; ctx.font = '600 22px system-ui'; ctx.textAlign = 'center';
  ctx.fillText(game.landed ? '' : (elapsed < 0 ? '' : (left / 1000).toFixed(1)), cv.width / 2, by + 34);

  // corner text
  ctx.textAlign = 'left'; ctx.fillStyle = '#aaa'; ctx.font = '13px system-ui';
  const near = Taste.closestBot(game);
  ctx.fillText(`your picks ${game.me.picks}   on the grid ${game.bots.filter((b) => b.picks).length}   seed ${seed}` + (game.me.picks && near ? `   closest: ${near.name}` : ''), 16, 26);
  ctx.fillStyle = '#666';
  ctx.fillText(selected ? `you chose: ${selected}` : (game.me.picks ? 'choose where to stand (or stay put)' : 'choose where to start'), 16, 46);
  ctx.fillText('click a choice   enter lock in now   n new person   r new game   a show all words', 16, cv.height - 16);

  if (game.landed) {
    const L = game.landed;
    ctx.fillStyle = 'rgba(13,13,13,0.8)'; ctx.fillRect(0, cv.height / 2 - 90, cv.width, 180);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
    ctx.font = '14px system-ui'; ctx.fillText(`pick ${L.picks}: you and ${L.with.join(' + ')} landed on` + (L.forced ? ' (forced)' : ''), cv.width / 2, cv.height / 2 - 40);
    ctx.font = '600 56px system-ui'; ctx.fillText(L.word, cv.width / 2, cv.height / 2 + 20);
    ctx.fillStyle = '#888'; ctx.font = '13px system-ui'; ctx.fillText('click for a new game', cv.width / 2, cv.height / 2 + 60);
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
  if (e.key === 'a') showAll = !showAll;
  if (e.key === 'Enter' && !game.landed) lockIn(performance.now());
  if (e.key === 'n' && !game.landed) {
    const b = Taste.addBot(game); plan.set(b.name, Taste.planBot(game, b)); noteAppearances();
  }
});

requestAnimationFrame(draw);
