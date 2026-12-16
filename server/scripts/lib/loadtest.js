// Shared setup for the traffic generator, verifier and cleanup scripts.
//
// Every generated identity is marked so it can be found and removed later:
// road users and attendants use the email domain below, and attendants'
// employee numbers start with "LT-".
//
// The database is chosen the same way the server chooses it. To target another
// database (e.g. the live one), put DATABASE_URL (and DB_SSL=true if the host
// needs TLS) in a file and pass it as ENV_FILE. Such files are git-ignored
// (.env.live). Writing to a non-local database also requires CONFIRM_REMOTE=yes.
const path = require('path');
const fs = require('fs');

const DOMAIN = 'loadtest.avtpp.zm';
const EMAIL_LIKE = `%@${DOMAIN}`;
// Password for every generated road user and attendant (demo data only).
const LOADTEST_PASSWORD = 'Traffic@2026';

function loadEnv() {
  const dotenv = require('dotenv');
  const envFile = process.env.ENV_FILE;
  if (envFile) {
    const file = path.resolve(process.cwd(), envFile);
    if (!fs.existsSync(file)) throw new Error(`ENV_FILE not found: ${file}`);
    // The target file wins over server/.env for the database settings.
    dotenv.config({ path: file, override: true });
  }
  dotenv.config({ path: path.join(__dirname, '..', '..', '.env') });
}

// Loads the environment, then the app's database module, and reports where
// the scripts are about to work without ever printing credentials.
function connect({ write }) {
  loadEnv();
  const db = require('../../config/database');
  const cfg = db.getDbConfig();
  const local = ['localhost', '127.0.0.1', '::1'].includes(cfg.host);
  console.log(`Database: ${local ? 'local' : 'REMOTE'} ${cfg.host}:${cfg.port} / ${cfg.database}`);
  if (write && !local && process.env.CONFIRM_REMOTE !== 'yes') {
    throw new Error('Refusing to write to a remote database without CONFIRM_REMOTE=yes.');
  }
  return { ...db, cfg, local };
}

// Deterministic random numbers, so a run with the same SEED is reproducible.
function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const r = {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    // Weighted pick from [[value, weight], ...]
    weighted: (pairs) => {
      const total = pairs.reduce((s, [, w]) => s + w, 0);
      let x = next() * total;
      for (const [v, w] of pairs) { x -= w; if (x < 0) return v; }
      return pairs[pairs.length - 1][0];
    },
    poisson: (lambda) => {
      if (lambda <= 0) return 0;
      const L = Math.exp(-lambda); let k = 0; let p = 1;
      do { k += 1; p *= next(); } while (p > L);
      return k - 1;
    },
  };
  return r;
}

// DATETIME strings in the database's own clock. Dates are handled as UTC
// internally so no local time-zone shift creeps in.
const toDate = (s) => new Date(`${s.replace(' ', 'T')}Z`);
const fmt = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

async function dbNow(query) {
  const [{ now }] = await query("SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS now");
  return toDate(now);
}

// Bulk insert in chunks with explicit IDs.
async function insertRows(queryRaw, table, columns, rows, chunk = 1000) {
  for (let i = 0; i < rows.length; i += chunk) {
    await queryRaw(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ?`, [rows.slice(i, i + chunk)]);
  }
}

module.exports = { DOMAIN, EMAIL_LIKE, LOADTEST_PASSWORD, connect, rng, toDate, fmt, dbNow, insertRows, MIN, HOUR, DAY };

// Refresh the optimizer's statistics after bulk writes; stale statistics after
// hundreds of thousands of inserts or deletes lead to very slow query plans.
async function analyzeTables(queryRaw) {
  await queryRaw('ANALYZE TABLE Users, Accounts, Vehicles, Attendants, Shifts, Waivers, TopUps, Transactions, CashTolls, Notifications');
}
module.exports.analyzeTables = analyzeTables;
