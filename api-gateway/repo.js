const { DatabaseSync } = require('node:sqlite');

const MIGRATIONS = [`
CREATE TABLE tenants(id INTEGER PRIMARY KEY, name TEXT NOT NULL, plan TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE api_keys(id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id),
  hash TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL, expires_at INTEGER, revoked_at TEXT);
CREATE INDEX idx_keys_tenant ON api_keys(tenant_id);
CREATE TABLE usage(tenant_id INTEGER NOT NULL REFERENCES tenants(id), day TEXT NOT NULL,
  accepted INTEGER NOT NULL DEFAULT 0, rejected INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(tenant_id, day));
`,
`CREATE TABLE buckets(tenant_id INTEGER PRIMARY KEY REFERENCES tenants(id), tokens REAL NOT NULL, at INTEGER NOT NULL);`];

module.exports = function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON');
  const tx = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  for (let v = db.prepare('PRAGMA user_version').get().user_version; v < MIGRATIONS.length; v++)
    tx(() => db.exec(MIGRATIONS[v] + `PRAGMA user_version=${v + 1}`));
  return {
    tx,
    close: () => db.close(),
    get: (sql, ...a) => db.prepare(sql).get(...a),
    all: (sql, ...a) => db.prepare(sql).all(...a),
    run: (sql, ...a) => db.prepare(sql).run(...a),
  };
};
