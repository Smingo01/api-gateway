const test = require('node:test');
const assert = require('node:assert');
const openDb = require('./repo');
const createService = require('./service');

test('rate limit, rotate, revoke, ไม่เก็บคีย์ดิบ', () => {
  let time = Date.UTC(2026, 0, 10);
  const repo = openDb(':memory:'), s = createService(repo, () => time);
  const { id, key } = s.create({ name: 'ทดสอบ', plan: 'free' });
  assert.ok(!JSON.stringify(repo.all('SELECT * FROM api_keys')).includes(key));
  for (let i = 0; i < 10; i++) assert.ok(s.consume(key).ok);
  const blocked = s.consume(key);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.headers['Retry-After'], 6);
  time += 6000;
  assert.ok(s.consume(key).ok);
  const next = s.rotate(id).key;
  time += 60000;
  assert.ok(s.consume(key).ok);
  time += 86400000;
  assert.throws(() => s.consume(key), { status: 401 });
  assert.ok(s.consume(next).ok);
  s.revoke(id);
  assert.throws(() => s.consume(next), { status: 401 });
});
