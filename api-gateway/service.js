const crypto = require('node:crypto');

const PLANS = {
  free:     { perMin: 10,  monthly: 1000,    fee: 0,    per1k: 0 },
  pro:      { perMin: 120, monthly: 100000,  fee: 990,  per1k: 5 },
  business: { perMin: 600, monthly: 1000000, fee: 4900, per1k: 3 },
};
const fail = (status, message) => Object.assign(new Error(message), { status });
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

module.exports = function createService(repo, now = Date.now) {
  const day = () => new Date(now()).toISOString().slice(0, 10);

  function newKey(tenantId) {
    const key = 'gk_' + crypto.randomBytes(24).toString('base64url');
    repo.run('INSERT INTO api_keys(tenant_id,hash,prefix) VALUES(?,?,?)', tenantId, sha(key), key.slice(0, 9));
    return key;
  }
  function tenant(id) {
    const t = repo.get('SELECT * FROM tenants WHERE id=? AND deleted_at IS NULL', id);
    if (!t) throw fail(404, 'ไม่พบลูกค้า');
    return t;
  }
  const used = (id, month) => repo.get(
    'SELECT COALESCE(SUM(accepted),0) a, COALESCE(SUM(rejected),0) r FROM usage WHERE tenant_id=? AND day LIKE ?',
    id, month + '%');
  const count = (id, col) => repo.run(
    `INSERT INTO usage(tenant_id,day,${col}) VALUES(?,?,1) ON CONFLICT(tenant_id,day) DO UPDATE SET ${col}=${col}+1`,
    id, day());

  return {
    create({ name, plan } = {}) {
      if (typeof name !== 'string' || !/^[\p{L}\p{M}\p{N} ._-]{1,60}$/u.test(name) || /^[-.]/.test(name))
        throw fail(400, 'ชื่อต้องยาว 1-60 ตัว ใช้ตัวอักษร ตัวเลข เว้นวรรค . _ - และไม่ขึ้นต้นด้วย . หรือ -');
      if (!Object.hasOwn(PLANS, plan)) throw fail(400, 'แพ็กเกจไม่ถูกต้อง');
      return repo.tx(() => {
        const id = Number(repo.run('INSERT INTO tenants(name,plan) VALUES(?,?)', name, plan).lastInsertRowid);
        return { id, key: newKey(id) };
      });
    },
    // คีย์เก่ายังใช้ได้ต่ออีก 24 ชม. เพื่อให้ลูกค้าสลับคีย์โดยไม่มี downtime
    rotate(id) {
      tenant(id);
      return repo.tx(() => {
        const until = now() + 86400000;
        repo.run('UPDATE api_keys SET expires_at=? WHERE tenant_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)', until, id, until);
        return { key: newKey(id) };
      });
    },
    revoke(id) {
      tenant(id);
      repo.run("UPDATE api_keys SET revoked_at=datetime('now') WHERE tenant_id=? AND revoked_at IS NULL", id);
    },
    remove(id) {
      tenant(id);
      repo.run("UPDATE tenants SET deleted_at=datetime('now') WHERE id=?", id);
    },
    list() {
      return repo.all('SELECT id,name,plan FROM tenants WHERE deleted_at IS NULL ORDER BY id').map(t => {
        const u = used(t.id, day().slice(0, 7));
        return { ...t, ...PLANS[t.plan], used: u.a, rejected: u.r };
      });
    },
    consume(key) {
      const t = key && repo.get(
        `SELECT t.id,t.plan FROM api_keys k JOIN tenants t ON t.id=k.tenant_id
         WHERE k.hash=? AND k.revoked_at IS NULL AND t.deleted_at IS NULL AND (k.expires_at IS NULL OR k.expires_at>?)`,
        sha(key), now());
      if (!t) throw fail(401, 'API Key ไม่ถูกต้องหรือหมดอายุ');
      const p = PLANS[t.plan], time = now(), d = new Date(time);
      const b = repo.get('SELECT tokens,at FROM buckets WHERE tenant_id=?', t.id) || { tokens: p.perMin, at: time };
      b.tokens = Math.min(p.perMin, b.tokens + (time - b.at) * p.perMin / 60000);
      b.at = time;
            const total = used(t.id, day().slice(0, 7)).a;
      const overQuota = total >= p.monthly, limited = b.tokens < 1;
      const ok = !overQuota && !limited;
      if (ok) b.tokens -= 1;
      repo.run('INSERT OR REPLACE INTO buckets VALUES(?,?,?)', t.id, b.tokens, b.at);
      count(t.id, ok ? 'accepted' : 'rejected');
      const wait = overQuota
        ? Math.ceil((Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - time) / 1000)
        : Math.ceil((1 - b.tokens) * 60 / p.perMin);
      const headers = {
        'RateLimit-Limit': p.perMin,
        'RateLimit-Remaining': Math.floor(b.tokens),
        'RateLimit-Reset': Math.ceil((p.perMin - b.tokens) * 60 / p.perMin),
        'X-Quota-Remaining': Math.max(0, p.monthly - total - (ok ? 1 : 0)),
      };
      if (!ok) headers['Retry-After'] = Math.max(1, wait);
      return { ok, tenantId: t.id, headers, reason: overQuota ? 'โควตาเดือนนี้หมด' : 'เรียกถี่เกินไป' };
    },
    billingCsv(month) {
      if (!/^\d{4}-\d{2}$/.test(month)) throw fail(400, 'รูปแบบเดือนคือ YYYY-MM');
      const rows = repo.all('SELECT id,name,plan,deleted_at FROM tenants ORDER BY id').flatMap(t => {
        const u = used(t.id, month), p = PLANS[t.plan];
        if (t.deleted_at && !u.a) return [];
        return [[t.id, `"${t.name}"`, t.plan, u.a, u.r, (p.fee + u.a / 1000 * p.per1k).toFixed(2)].join(',')];
      });
      return '\ufefftenant_id,name,plan,accepted,rejected,amount_thb\n' + rows.join('\n') + '\n';
    },
  };
};
