// Where the app's data lives: data.json on this PC, or an online Postgres database
// (e.g. free Neon) when DATABASE_URL is set, so nothing is lost when a host like Render restarts.
// In the database each order, expense and request is its own small row, so a save only writes what changed.
const fs = require('fs');
const URL = process.env.DATABASE_URL;
let pool = null;
if (URL) {
  const { Pool } = require('pg');
  pool = new Pool({ connectionString: URL, ssl: /localhost|127\.0\.0\.1/.test(URL) ? false : { rejectUnauthorized: false }, max: 3, idleTimeoutMillis: 60000 });
}

const LISTS = { orders: 'order', calls: 'call', expenses: 'exp' };
// Split the app state into rows: key -> JSON text
function rows(db) {
  const out = new Map();
  const meta = { ...db };
  for (const [list, prefix] of Object.entries(LISTS)) {
    delete meta[list];
    for (const item of db[list] || []) out.set(`${prefix}:${item.id}`, JSON.stringify(item));
  }
  delete meta.payImage;
  out.set('meta', JSON.stringify(meta));
  if (db.payImage) out.set('payimg', JSON.stringify(db.payImage));
  return out;
}

let saved = new Map();
async function load(file) {
  if (pool) {
    await pool.query('CREATE TABLE IF NOT EXISTS app_kv (k text PRIMARY KEY, v jsonb NOT NULL)');
    const r = await pool.query('SELECT k, v FROM app_kv');
    if (r.rows.length) {
      const db = {}; for (const list of Object.keys(LISTS)) db[list] = [];
      const byPrefix = Object.fromEntries(Object.entries(LISTS).map(([l, p]) => [p, l]));
      for (const { k, v } of r.rows) {
        if (k === 'meta') Object.assign(db, v);
        else if (k === 'payimg') db.payImage = v;
        else { const [p] = k.split(':'); if (byPrefix[p]) db[byPrefix[p]].push(v); }
        saved.set(k, JSON.stringify(v));
      }
      for (const list of Object.keys(LISTS)) db[list].sort((a, b) => a.id - b.id);
      return db;
    }
    // Older single-row format, if present
    const old = await pool.query("SELECT to_regclass('app_state') AS t");
    if (old.rows[0].t) {
      const o = await pool.query('SELECT data FROM app_state WHERE id = 1');
      if (o.rows.length) return o.rows[0].data;
    }
  }
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

let timer = null, pending = null, writing = false;
function save(db, file) {
  fs.writeFileSync(file, JSON.stringify(db, null, 2));
  if (!pool) return;
  pending = rows(db);
  clearTimeout(timer);
  timer = setTimeout(flush, 300);
}
async function flush() {
  if (writing) { timer = setTimeout(flush, 300); return; }
  if (!pending) return;
  writing = true; const next = pending; pending = null;
  const changed = [...next].filter(([k, v]) => saved.get(k) !== v);
  const gone = [...saved.keys()].filter(k => !next.has(k));
  try {
    if (changed.length || gone.length) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        for (const [k, v] of changed) await c.query('INSERT INTO app_kv (k, v) VALUES ($1, $2) ON CONFLICT (k) DO UPDATE SET v = $2', [k, v]);
        if (gone.length) await c.query('DELETE FROM app_kv WHERE k = ANY($1)', [gone]);
        await c.query('COMMIT');
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    }
    saved = next;
  } catch (e) {
    console.log('Could not save to the database, retrying in 5 seconds:', e.message);
    if (!pending) pending = next;
    timer = setTimeout(flush, 5000);
  } finally { writing = false; }
}

// Database size in MB (only asked for by the owner page, so the database can sleep otherwise)
async function sizeMB() {
  if (!pool) return null;
  const r = await pool.query('SELECT pg_database_size(current_database()) AS b');
  return Math.round(Number(r.rows[0].b) / 1048576 * 10) / 10;
}

module.exports = { load, save, sizeMB, usingDb: !!pool };
