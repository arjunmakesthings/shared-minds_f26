// serves this folder on http://localhost:8000 (the camera needs localhost) and lets the page save what it sees,
// so that what happens on your real floor can be looked at afterwards:
//   POST /snap/<name>   a png data url (the debug view)  ->  out/<name>.png
//   POST /log           one json line                      ->  out/log.jsonl
// only reachable from this computer. run from this folder: node server.js

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 8000;
const OUT = path.join(__dirname, 'out');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.md': 'text/markdown; charset=utf-8' };

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'log.jsonl'), '');   // each run starts a fresh log

// left running for weeks, the log and the snapshots must not fill the disk: the log is cut at 20 MB (the old half is kept as
// log.old.jsonl), and only the newest 60 snapshots are kept
function tidy() {
  try {
    const log = path.join(OUT, 'log.jsonl');
    if (fs.statSync(log).size > 20e6) { fs.renameSync(log, path.join(OUT, 'log.old.jsonl')); fs.writeFileSync(log, ''); }
    const pngs = fs.readdirSync(OUT).filter((f) => f.endsWith('.png')).map((f) => ({ f, t: fs.statSync(path.join(OUT, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const p of pngs.slice(60)) fs.unlinkSync(path.join(OUT, p.f));
  } catch (e) { /* tidying is never worth a crash */ }
}
setInterval(tidy, 60000);

process.on('uncaughtException', (e) => console.error('uncaught:', e && e.message));   // the server must outlive one bad request

function body(req, max = 8e6) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', (c) => { n += c.length; if (n > max) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString()));
  });
}

http.createServer(async (req, res) => {
  try {
    const url = decodeURIComponent(req.url.split('?')[0]);
    if (req.method === 'POST' && url === '/log') {
      fs.appendFileSync(path.join(OUT, 'log.jsonl'), (await body(req)).replace(/\n/g, ' ') + '\n');
      return res.end('ok');
    }
    if (req.method === 'POST' && url.startsWith('/snap/')) {
      const name = url.slice(6).replace(/[^a-z0-9_-]/gi, '');
      const data = (await body(req)).replace(/^data:image\/png;base64,/, '');
      fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(data, 'base64'));
      return res.end('ok');
    }
    const file = path.join(__dirname, url === '/' ? 'index.html' : url);
    if (!file.startsWith(__dirname) || file.startsWith(OUT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; return res.end('not found'); }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    res.statusCode = 500;
    res.end(String(err.message));
  }
}).listen(PORT, '127.0.0.1', () => console.log('http://localhost:' + PORT + '   (open.sh opens both pages; snapshots and a log go to out/)'));
