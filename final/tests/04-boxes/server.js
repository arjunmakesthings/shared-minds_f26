// serves this folder, and saves what the page reports so it can be read back:
//   POST /log          one json line appended to out/log.jsonl
//   POST /snap/<name>  a png data url saved as out/<name>.png
// run from this folder: node server.js   then open http://localhost:8000

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 8000;
const OUT = path.join(__dirname, 'out');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'log.jsonl'), '');   // each run starts a fresh log

function body(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString()));
  });
}

http.createServer(async (req, res) => {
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
  if (!file.startsWith(__dirname) || file.startsWith(OUT) && !file.endsWith('.png') || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.statusCode = 404;
    return res.end('not found');
  }
  res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');   // always serve what is on disk
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log('http://localhost:' + PORT + '   (reports go to out/)'));
