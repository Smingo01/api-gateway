const http = require('node:http');
const https = require('node:https');

module.exports = function createProxy(upstream) {
  const base = new URL(upstream), lib = base.protocol === 'https:' ? https : http;
  let failures = 0, openUntil = 0; // circuit breaker
  return (req, res, path, headers, tenantId, send) => {
    if (Date.now() < openUntil) return send(503, { error: 'บริการปลายทางไม่พร้อม ลองใหม่ภายหลัง' }, { ...headers, 'Retry-After': 30 });
    const out = { ...req.headers, host: base.host, 'x-tenant-id': String(tenantId), 'x-request-id': headers['X-Request-ID'] };
    for (const h of ['x-api-key', 'connection', 'keep-alive', 'upgrade', 'te', 'proxy-authorization']) delete out[h];
    let done = false;
    const failed = () => { if (++failures >= 5) openUntil = Date.now() + 30000; };
    const up = lib.request({
      protocol: base.protocol, hostname: base.hostname, port: base.port,
      path: base.pathname.replace(/\/$/, '') + path, method: req.method, headers: out,
    }, r => {
      done = true;
      if (r.statusCode >= 502) failed(); else failures = 0;
      res.writeHead(r.statusCode, { ...r.headers, ...headers });
      r.pipe(res);
      r.on('error', () => res.destroy());
    });
    up.setTimeout(15000, () => up.destroy(new Error('timeout')));
    up.on('error', () => {
      if (done || res.destroyed) return res.destroy();
      done = true;
      failed();
      send(502, { error: 'ติดต่อบริการปลายทางไม่ได้' }, headers);
    });
    res.on('close', () => { if (!res.writableFinished) { done = true; up.destroy(); } });
    req.pipe(up);
  };
};
