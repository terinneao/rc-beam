/*
 * Zero-dependency HTTP server: static frontend + rebar database + calc API.
 *   GET  /api/standards
 *   GET  /api/bars?standard=TIS24
 *   GET  /api/grades?standard=TIS24
 *   POST /api/calc
 */

'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { analyze } = require('./src/aci318');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DB_PATH = path.join(__dirname, 'db', 'rebar.db');

if (!fs.existsSync(DB_PATH)) {
  console.error(`Rebar database not found at ${DB_PATH}\nRun:  npm run seed`);
  process.exit(1);
}
const db = new DatabaseSync(DB_PATH, { readOnly: true });

const qStandards = db.prepare('SELECT code, title, bar_type, prefix, description FROM standards ORDER BY code');
const qBars = db.prepare(
  `SELECT standard_code, designation, nominal_dia_mm, area_cm2, perimeter_cm, mass_kg_per_m
     FROM bars WHERE standard_code = ? ORDER BY nominal_dia_mm`
);
const qBarsAll = db.prepare(
  `SELECT standard_code, designation, nominal_dia_mm, area_cm2, perimeter_cm, mass_kg_per_m
     FROM bars ORDER BY standard_code, nominal_dia_mm`
);
const qGrades = db.prepare(
  'SELECT standard_code, name, fy_ksc, fu_ksc, notes FROM grades WHERE standard_code = ? ORDER BY fy_ksc'
);
const qGradesAll = db.prepare(
  'SELECT standard_code, name, fy_ksc, fu_ksc, notes FROM grades ORDER BY standard_code, fy_ksc'
);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const full = path.join(PUBLIC_DIR, rel);
  // Keep the resolved path inside PUBLIC_DIR.
  if (!full.startsWith(PUBLIC_DIR + path.sep) && full !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(full, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const { pathname } = url;

  try {
    if (pathname === '/api/standards' && req.method === 'GET') {
      return sendJson(res, 200, { standards: qStandards.all() });
    }

    if (pathname === '/api/bars' && req.method === 'GET') {
      const std = url.searchParams.get('standard');
      return sendJson(res, 200, { bars: std ? qBars.all(std) : qBarsAll.all() });
    }

    if (pathname === '/api/grades' && req.method === 'GET') {
      const std = url.searchParams.get('standard');
      return sendJson(res, 200, { grades: std ? qGrades.all(std) : qGradesAll.all() });
    }

    if (pathname === '/api/catalog' && req.method === 'GET') {
      return sendJson(res, 200, {
        standards: qStandards.all(),
        bars: qBarsAll.all(),
        grades: qGradesAll.all(),
      });
    }

    if (pathname === '/api/calc' && req.method === 'POST') {
      const raw = await readBody(req);
      let payload;
      try {
        payload = JSON.parse(raw || '{}');
      } catch {
        return sendJson(res, 400, { ok: false, errors: ['Malformed JSON request body.'] });
      }
      const result = analyze(payload);
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { ok: false, errors: ['Unknown endpoint.'] });
    }

    return serveStatic(req, res, pathname);
  } catch (err) {
    console.error(err);
    return sendJson(res, 500, { ok: false, errors: [String(err.message || err)] });
  }
});

server.listen(PORT, () => {
  console.log(`RC beam capacity calculator running at http://localhost:${PORT}`);
});
