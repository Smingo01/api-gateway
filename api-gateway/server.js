const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const openDb = require('./repo');
const createService = require('./service');
const createProxy = require('./proxy');

function createApp({ dbFile, adminToken, upstream, trustProxy }) {
  const proxy = createProxy(upstream), failures = new Map();
  const repo = openDb(dbFile), svc = createService(repo);
  const hash = s => crypto.createHash('sha256').update(s).digest();
  const isAdmin = req => crypto.timingSafeEqual(hash(req.headers.authorization || ''), hash('Bearer ' + adminToken));

  async function body(req) {
    let s = '';
    for await (const c of req) {
      s += c;
      if (s.length > 10000) throw Object.assign(new Error('ข้อมูลใหญ่เกินไป'), { status: 413 });
    }
    try { return JSON.parse(s || '{}') || {}; }
    catch { throw Object.assign(new Error('JSON ไม่ถูกต้อง'), { status: 400 }); }
  }

  const server = http.createServer(async (req, res) => {
    const rid = crypto.randomUUID(), start = Date.now();
    let tenantId;
    const send = (status, data, headers = {}, type = 'application/json') => {
      res.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'X-Request-ID': rid, 'Cache-Control': 'no-store', ...headers });
      res.end(type === 'application/json' ? JSON.stringify(data) : data);
    };
    res.on('finish', () => console.log(JSON.stringify({ rid, tenantId, method: req.method, path: req.url.split('?')[0], status: res.statusCode, ms: Date.now() - start })));
    try {
      const url = new URL(req.url, 'http://x'), p = url.pathname, m = req.method;
      if (p === '/health') { repo.get('SELECT 1'); return send(200, { status: 'ok' }); }
      if (p === '/' && m === 'GET') return send(200, fs.readFileSync(path.join(__dirname, 'public/index.html')), {}, 'text/html');
      if (p.startsWith('/v1/')) {
        const r = svc.consume(req.headers['x-api-key']);
        tenantId = r.tenantId;
        if (!r.ok) return send(429, { error: r.reason }, r.headers);
        return proxy(req, res, p.slice(3) + url.search, { ...r.headers, 'X-Request-ID': rid }, r.tenantId, send);
      }
      if (!p.startsWith('/admin/')) return send(404, { error: 'ไม่พบหน้านี้' });
      const ip = (trustProxy && req.headers['x-forwarded-for']?.split(',').pop().trim()) || req.socket.remoteAddress;
      let f = failures.get(ip);
      if (!f || f.until < Date.now()) f = { n: 0, until: Date.now() + 900000 };
      if (f.n >= 10) return send(429, { error: 'ใส่รหัสผิดหลายครั้ง รอ 15 นาที' });
      if (!isAdmin(req)) { f.n++; failures.set(ip, f); return send(401, { error: 'รหัสผู้ดูแลไม่ถูกต้อง' }); }
      if (p === '/admin/tenants' && m === 'GET') return send(200, svc.list());
      if (p === '/admin/tenants' && m === 'POST') return send(201, svc.create(await body(req)));
      const a = p.match(/^\/admin\/tenants\/(\d+)(?:\/(rotate|revoke))?$/);
      if (a && m === 'POST' && a[2] === 'rotate') return send(200, svc.rotate(+a[1]));
      if (a && m === 'POST' && a[2] === 'revoke') { svc.revoke(+a[1]); return send(200, {}); }
      if (a && m === 'DELETE' && !a[2]) { svc.remove(+a[1]); return send(200, {}); }
      if (p === '/admin/billing.csv' && m === 'GET') return send(200, svc.billingCsv(url.searchParams.get('month') || ''), {}, 'text/csv');
      send(404, { error: 'ไม่พบหน้านี้' });
    } catch (e) {
      if (!e.status) console.error(JSON.stringify({ rid, error: e.stack }));
      send(e.status || 500, { error: e.status ? e.message : 'ระบบขัดข้อง' });
    }
  });
  server.on('close', () => repo.close());
  return server;
}
module.exports = createApp;

if (require.main === module) {
  const { ADMIN_TOKEN: adminToken = '', UPSTREAM_URL: upstream, DB_FILE = 'gateway.db', PORT = 3000, HOST = '127.0.0.1', TRUST_PROXY } = process.env;
  if (adminToken.length < 24 || !upstream) {
    console.error('ต้องตั้ง ADMIN_TOKEN (อย่างน้อย 24 ตัวอักษร) และ UPSTREAM_URL');
    process.exit(1);
  }
  const server = createApp({ dbFile: DB_FILE, adminToken, upstream, trustProxy: TRUST_PROXY === '1' });
  server.listen(PORT, HOST, () => console.log(`พร้อมใช้งานที่พอร์ต ${PORT}`));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.close(); server.closeAllConnections(); });
}
