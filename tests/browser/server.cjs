'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 8765;
const ROOT = path.join(__dirname, '..', '..');

function file(relativePath, type) {
  return { body: fs.readFileSync(path.join(ROOT, relativePath)), type: type };
}

const PAGE = fs.readFileSync(path.join(__dirname, 'page', 'index.html'));

const ROUTES = {
  '/': { body: PAGE, type: 'text/html; charset=utf-8' },
  '/popup.html': file('popup.html', 'text/html; charset=utf-8'),
  '/popup.css': file('popup.css', 'text/css; charset=utf-8'),
  '/popup.js': file('popup.js', 'text/javascript; charset=utf-8'),
  '/i18n.js': file('i18n.js', 'text/javascript; charset=utf-8'),
  '/bridge.js': file('bridge.js', 'text/javascript; charset=utf-8'),
  // Served for manual checks in a real browser; the CDP test reads them from disk.
  '/ytdl-core.js': file('ytdl-core.js', 'text/javascript; charset=utf-8'),
  '/content.js': file('content.js', 'text/javascript; charset=utf-8')
};

const server = http.createServer((req, res) => {
  const pathname = (req.url || '/').split('?')[0];
  let route = ROUTES[pathname];
  if (!route && /^\/icons\/[a-z0-9_-]+\.png$/i.test(pathname)) {
    route = file(pathname.slice(1).replace(/\//g, path.sep), 'image/png');
  }
  if (!route && /^\/fonts\/[a-z0-9._-]+\.(?:ttf|woff2)$/i.test(pathname)) {
    const type = pathname.toLowerCase().endsWith('.ttf')
      ? 'font/ttf'
      : 'font/woff2';
    route = file(pathname.slice(1).replace(/\//g, path.sep), type);
  }
  // _locales/<lang>/messages.json are JSON files too.
  if (!route && /^\/_locales\/[a-z]+\/messages\.json$/i.test(pathname)) {
    route = file(pathname.slice(1).replace(/\//g, path.sep), 'application/json; charset=utf-8');
  }
  if (!route) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, {
    'Content-Type': route.type,
    'Cache-Control': 'no-store'
  });
  res.end(route.body);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('test server listening on http://127.0.0.1:' + PORT);
});
