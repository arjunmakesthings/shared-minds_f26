// review page for test 04: the topic space as a 2d map. you and 5 bots, some already on the map when you arrive.
// you always start by seeing the base space (the rim). once you have picked, your options are the topics halfway
// between you and each person on the map, and every pick pulls you toward someone until you share a word.
// keys: n a new person walks in (they see the base space), r new game, space show/hide every topic.
// click the map after landing to play again.
// ?seed=7 in the url replays the same bots.

const cv = document.getElementById('c');
const ctx = cv.getContext('2d');
const BOT_COLOURS = ['#ff6b6b', '#ffd166', '#06d6a0', '#4cc9f0', '#c77dff'];

let seed = Number(new URLSearchParams(location.search).get('seed')) || 1;
let game = Taste.newGame(seed);
let showAll = true;
let view = { cx: 0, cy: 0, half: 1.2 };       // the map window (world units), eased toward `target` every frame
let target = { ...view };
let hits = [];                                 // clickable option boxes, rebuilt every frame

function resize() { cv.width = innerWidth; cv.height = innerHeight; }
addEventListener('resize', resize); resize();

// world -> screen
const scale = () => Math.min(cv.width, cv.height) / (2 * view.half);
const sx = (x) => cv.width / 2 + (x - view.cx) * scale();
const sy = (y) => cv.height / 2 + (y - view.cy) * scale();

// frame everyone: you, the bots, the options. never tighter than 0.25 so single words stay readable.
function frame() {
  const pts = [game.me.pos, ...game.bots.filter((b) => b.picks).map((b) => b.pos), ...game.options.map((o) => o.pos)];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  target = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, half: Math.max(0.25, (x1 - x0) / 2 + 0.25, (y1 - y0) / 2 + 0.25) };
}
frame();

function newGame(s) { seed = s; game = Taste.newGame(seed); frame(); }

function drawWord(w, alpha) {
  ctx.fillStyle = `rgba(255,255,255,${alpha})`;
  ctx.beginPath(); ctx.arc(sx(w.pos[0]), sy(w.pos[1]), 2, 0, 7); ctx.fill();
  ctx.font = '11px system-ui'; ctx.textAlign = 'left';
  ctx.fillText(w.name, sx(w.pos[0]) + 6, sy(w.pos[1]) + 4);
}

function drawOption(o) {
  const x = sx(o.pos[0]), y = sy(o.pos[1]);
  ctx.font = '600 15px system-ui'; ctx.textAlign = 'center';
  const w = ctx.measureText(o.word).width + 22, h = 30;
  ctx.fillStyle = '#f2f2f2'; ctx.strokeStyle = '#fff';
  ctx.beginPath(); ctx.roundRect(x - w / 2, y - h / 2, w, h, 6); ctx.fill();
  ctx.fillStyle = '#111'; ctx.fillText(o.word, x, y + 5);
  // who this in-between sits between you and
  o.between.forEach((n, i) => {
    const k = game.bots.findIndex((b) => b.name === n);
    ctx.fillStyle = BOT_COLOURS[k % BOT_COLOURS.length]; ctx.beginPath(); ctx.arc(x - w / 2 + 8 + i * 10, y + h / 2 + 8, 4, 0, 7); ctx.fill();
  });
  hits.push({ x: x - w / 2, y: y - h / 2, w, h, word: o.word });
}

function draw() {
  for (const k of ['cx', 'cy', 'half']) view[k] += (target[k] - view[k]) * 0.12;
  ctx.fillStyle = '#0d0d0d'; ctx.fillRect(0, 0, cv.width, cv.height);
  hits = [];

  // every topic, faint
  if (showAll) Taste.WORDS.forEach((w) => drawWord(w, 0.22));

  // the middle, where everyone starts
  ctx.strokeStyle = '#2a2a2a'; ctx.beginPath(); ctx.arc(sx(0), sy(0), 6, 0, 7); ctx.stroke();

  // paths so far
  const trail = (pos, colour) => { ctx.strokeStyle = colour; ctx.lineWidth = 1; ctx.beginPath(); pos.forEach((p, i) => (i ? ctx.lineTo(sx(p[0]), sy(p[1])) : ctx.moveTo(sx(p[0]), sy(p[1])))); ctx.stroke(); };
  trail([[0, 0], ...game.history.map((h) => Taste.word(h.me).pos)], 'rgba(255,255,255,0.45)');
  game.bots.forEach((b, k) => trail([[0, 0], ...game.history.filter((h) => h.bots[b.name]).map((h) => Taste.word(h.bots[b.name]).pos)], BOT_COLOURS[k % BOT_COLOURS.length] + '66'));

  // dashed line from you to each bot, with the in-between marked on it
  ctx.setLineDash([4, 5]);
  game.bots.forEach((b, k) => {
    if (!b.picks) return;
    ctx.strokeStyle = BOT_COLOURS[k % BOT_COLOURS.length] + '88';
    ctx.beginPath(); ctx.moveTo(sx(game.me.pos[0]), sy(game.me.pos[1])); ctx.lineTo(sx(b.pos[0]), sy(b.pos[1])); ctx.stroke();
  });
  ctx.setLineDash([]);

  if (!game.landed) game.options.forEach(drawOption);

  // bots and you
  game.bots.forEach((b, k) => {
    const x = sx(b.pos[0]), y = sy(b.pos[1]);
    const c = BOT_COLOURS[k % BOT_COLOURS.length];
    ctx.beginPath(); ctx.arc(x, y, 7, 0, 7);
    if (b.picks) { ctx.fillStyle = c; ctx.fill(); } else { ctx.strokeStyle = c; ctx.stroke(); }   // hollow = not on the map yet
    ctx.fillStyle = b.picks ? c : '#777'; ctx.font = '12px system-ui'; ctx.textAlign = 'left';
    ctx.fillText(b.picks ? b.name + ': ' + b.word : b.name + ' (just arrived)', x + 11, y - 9 - (b.picks ? 0 : game.bots.filter((o) => !o.picks).indexOf(b) * 14));
  });
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(sx(game.me.pos[0]), sy(game.me.pos[1]), 9, 0, 7); ctx.fill();
  ctx.font = '600 12px system-ui'; ctx.textAlign = 'left';
  ctx.fillText('you' + (game.me.word ? ': ' + game.me.word : ''), sx(game.me.pos[0]) + 13, sy(game.me.pos[1]) + 4);

  // corner text
  ctx.fillStyle = '#aaa'; ctx.font = '13px system-ui'; ctx.textAlign = 'left';
  const near = Taste.closestBot(game);
  ctx.fillText(`your picks ${game.me.picks}   people on the map ${game.bots.filter((b) => b.picks).length}   seed ${seed}` + (game.me.picks && near ? `   closest: ${near.name}` : ''), 16, 26);
  ctx.fillStyle = '#666';
  ctx.fillText(game.me.picks ? 'these topics sit between you and the people on the map (dots show who)' : 'the base space: pick a topic', 16, 46);
  ctx.fillText('n new person walks in   r new game   space show/hide all topics', 16, cv.height - 16);

  if (game.landed) {
    const L = game.landed;
    ctx.fillStyle = 'rgba(13,13,13,0.75)'; ctx.fillRect(0, cv.height / 2 - 90, cv.width, 180);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
    ctx.font = '14px system-ui'; ctx.fillText(`pick ${L.picks}: you and ${L.with.join(' + ')} landed on`, cv.width / 2, cv.height / 2 - 40);
    ctx.font = '600 56px system-ui'; ctx.fillText(L.word, cv.width / 2, cv.height / 2 + 20);
    ctx.fillStyle = '#888'; ctx.font = '13px system-ui'; ctx.fillText('click for a new game', cv.width / 2, cv.height / 2 + 60);
  }
  requestAnimationFrame(draw);
}

cv.addEventListener('click', (e) => {
  if (game.landed) return newGame(seed + 1);
  const hit = hits.find((h) => e.clientX >= h.x && e.clientX <= h.x + h.w && e.clientY >= h.y && e.clientY <= h.y + h.h);
  if (!hit) return;
  Taste.step(game, hit.word);
  frame();
});
addEventListener('keydown', (e) => {
  if (e.key === 'r') newGame(seed + 1);
  if (e.key === 'n' && !game.landed) { Taste.addBot(game); frame(); }
  if (e.key === ' ') { showAll = !showAll; e.preventDefault(); }
});

draw();
