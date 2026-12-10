// Where the app's data lives: data.json on this PC, or an online Postgres database
// (e.g. free Neon) when DATABASE_URL is set, so nothing is lost when a host like Render restarts.
const fs = require('fs');
const URL = process.env.DATABASE_URL;
let pool = null;
if (URL) {
  const { Pool } = require('pg');
  pool = new Pool({ connectionString: URL, ssl: /localhost|127\.0\.0\.1/.test(URL) ? false : { rejectUnauthorized: false }, max: 3 });
}

async function load(file) {
  if (pool) {
    await pool.query('CREATE TABLE IF NOT EXISTS app_state (id int PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz DEFAULT now())');
    const r = await pool.query('SELECT data FROM app_state WHERE id = 1');
    if (r.rows.length) return r.rows[0].data;
  }
  // First run with a database: start from the local data.json if there is one
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

let timer = null, latest = null, writing = false;
function save(db, file) {
  fs.writeFileSync(file, JSON.stringify(db, null, 2));
  if (!pool) return;
  latest = JSON.stringify(db);
  clearTimeout(timer);
  timer = setTimeout(flush, 300);
}
async function flush() {
  if (writing || latest === null) { if (latest !== null) timer = setTimeout(flush, 300); return; }
  writing = true; const body = latest; latest = null;
  try {
    await pool.query('INSERT INTO app_state (id, data, updated_at) VALUES (1, $1, now()) ON CONFLICT (id) DO UPDATE SET data = $1, updated_at = now()', [body]);
  } catch (e) {
    console.log('Could not save to the database, retrying in 5 seconds:', e.message);
    if (latest === null) latest = body;
    timer = setTimeout(flush, 5000);
  } finally { writing = false; }
}

module.exports = { load, save, usingDb: !!pool };
