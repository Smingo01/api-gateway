const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const createApp = require('./server');
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + s.address().port)));

test('ส่งต่อคำขอจริง และจำกัดการใช้งาน', async t => {
  const up = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    res.end(JSON.stringify({ url: req.url, body, key: req.headers['x-api-key'] ?? null }));
  });
  const adminToken = 'a'.repeat(32);
  const app = createApp({ dbFile: ':memory:', adminToken, upstream: await listen(up) });
  const url = await listen(app);
  t.after(() => { for (const s of [app, up]) { s.close(); s.closeAllConnections(); } });
  const made = await (await fetch(url + '/admin/tenants', { method: 'POST', headers: { Authorization: 'Bearer ' + adminToken }, body: '{"name":"ร้านน้ำ","plan":"free"}' })).json();
  const call = () => fetch(url + '/v1/orders?a=1', { method: 'POST', headers: { 'X-API-Key': made.key }, body: 'hello' });
  assert.deepEqual(await (await call()).json(), { url: '/orders?a=1', body: 'hello', key: null });
  for (let i = 0; i < 9; i++) await (await call()).text();
  const blocked = await call();
  assert.equal(blocked.status, 429);
  assert.ok(blocked.headers.get('retry-after'));
  assert.equal((await fetch(url + '/')).status, 200);
});
