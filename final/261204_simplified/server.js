// serves this folder, keeps the photos, and saves what the page reports so it can be read back:
//   POST /log                 one json line appended to out/log.jsonl
//   POST /snap/<name>         a png data url saved as out/<name>.png
//   POST /photo/<artist-slug> a jpeg data url saved as photos/<artist-slug>/<time>.jpg      -> {file}
//   GET  /api/photos          {artist-slug: [file, ...]}
//   GET  /photos/<slug>/<file>.jpg
// photos persist between runs (they are people's faces: photos/ is git-ignored). only reachable from this computer.
// run from this folder: node server.js   then open http://localhost:8000

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 8000;
const OUT = path.join(__dirname, 'out');
const PHOTOS = path.join(__dirname, 'photos');
const ARTISTS = require('./artists.js');
const FL = require('./flow.js');
const SLUGS = new Set(ARTISTS.map((a) => FL.slug(a.name)));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg' };

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(PHOTOS, { recursive: true });
fs.writeFileSync(path.join(OUT, 'log.jsonl'), '');   // each run starts a fresh log

function body(req, max = 6e6) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', (c) => { n += c.length; if (n > max) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString()));
  });
}

function listPhotos() {
  const out = {};
  for (const slug of SLUGS) {
    const dir = path.join(PHOTOS, slug);
    out[slug] = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).sort() : [];
  }
  return out;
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

    if (req.method === 'POST' && url.startsWith('/photo/')) {
      const slug = url.slice(7);
      if (!SLUGS.has(slug)) { res.statusCode = 400; return res.end('unknown artist'); }
      const data = (await body(req)).replace(/^data:image\/jpeg;base64,/, '');
      const buf = Buffer.from(data, 'base64');
      if (buf.length < 500 || buf[0] !== 0xff || buf[1] !== 0xd8) { res.statusCode = 400; return res.end('not a jpeg'); }
      fs.mkdirSync(path.join(PHOTOS, slug), { recursive: true });
      const file = Date.now() + '.jpg';
      fs.writeFileSync(path.join(PHOTOS, slug, file), buf);
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ file }));
    }

    if (req.method === 'GET' && url === '/api/photos') {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      return res.end(JSON.stringify(listPhotos()));
    }

    const file = path.join(__dirname, url === '/' ? 'index.html' : url);
    const inOut = file.startsWith(OUT) && !file.endsWith('.png');
    if (!file.startsWith(__dirname) || inOut || file.endsWith('server.js') || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.statusCode = 404;
      return res.end('not found');
    }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');   // always serve what is on disk
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    res.statusCode = 500;
    res.end(String(err.message));
  }
}).listen(PORT, '127.0.0.1', () => console.log('http://localhost:' + PORT + '   (photos in photos/, reports in out/)'));
