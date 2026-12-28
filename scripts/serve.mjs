// Runs the site on this computer the way Cloudflare does: /drivers opens drivers.html, a wrong address opens 404.html.
// (python -m http.server only opens exact file names, so there every page but the first gives an error.)
//
//   node scripts/serve.mjs          then open http://localhost:8000
//   node scripts/serve.mjs 3000     another port
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8' };
let port = Number(process.argv[2]) || 8000;

const server = http.createServer(async (req, res) => {
  const send = (status, type, body) => res.writeHead(status, { 'content-type': type, 'cache-control': 'no-cache' }).end(body);
  try {
    const { pathname, search } = new URL(req.url, 'http://localhost');
    const wanted = decodeURIComponent(pathname);
    // One address per page, as on the live site
    const clean = wanted.replace(/(?:index)?\.html$/, '').replace(/(.)\/$/, '$1');
    if (clean !== wanted) return res.writeHead(308, { location: encodeURI(clean) + search }).end();
    const file = path.resolve(ROOT, `.${wanted === '/' ? '/index' : wanted}${path.extname(wanted) ? '' : '.html'}`);
    if (!file.startsWith(ROOT + path.sep) || wanted.includes('/.')) throw new Error('outside the site');
    send(200, TYPES[path.extname(file)] || 'application/octet-stream', await readFile(file));
  } catch {
    send(404, TYPES['.html'], await readFile(path.join(ROOT, '404.html')).catch(() => 'Not found'));
  }
});
server.on('error', err => {
  if (err.code !== 'EADDRINUSE') throw err;
  console.log(`Port ${port} is in use, trying ${port + 1}`);
  server.listen(++port, 'localhost');
});
server.on('listening', () => console.log(`PitCorner is running at http://localhost:${port}   (Ctrl+C stops it)`));
server.listen(port, 'localhost');
