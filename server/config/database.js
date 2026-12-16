const mysql = require('mysql2/promise');
require('dotenv').config();
const fs = require('fs');
const path = require('path');

let pool;

// Resolve DB connection settings from (in order of precedence):
//   1. A connection URL (DATABASE_URL / MYSQL_URL) — common on managed hosts
//   2. Discrete DB_* vars
//   3. Managed-host MYSQL* vars (e.g. Railway)
//   4. Local defaults
function getDbConfig() {
  const url = process.env.DATABASE_URL || process.env.MYSQL_URL;
  // Only treat it as a connection URL if it actually looks like one. A bare
  // host (e.g. "gateway01...tidbcloud.com") is NOT usable here — fall back to
  // the discrete DB_* vars instead of crashing.
  if (url && /^[a-z]+:\/\//i.test(url)) {
    try {
      const u = new URL(url);
      return {
        host: u.hostname,
        port: u.port ? parseInt(u.port) : 3306,
        user: decodeURIComponent(u.username),
        password: decodeURIComponent(u.password),
        database: u.pathname.replace(/^\//, ''),
      };
    } catch (e) {
      console.error('Invalid DATABASE_URL — falling back to DB_* vars:', e.message);
    }
  }
  return {
    host: process.env.DB_HOST || process.env.MYSQLHOST || 'localhost',
    port: parseInt(process.env.DB_PORT || process.env.MYSQLPORT || '3306'),
    user: process.env.DB_USER || process.env.MYSQLUSER || 'root',
    password: process.env.DB_PASSWORD ?? process.env.MYSQLPASSWORD ?? '',
    database: process.env.DB_NAME || process.env.MYSQLDATABASE || 'avtpp_db',
  };
}

function sslOption() {
  // Many managed MySQL providers require TLS. Enable with DB_SSL=true.
  return process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined;
}

async function getPool() {
  if (!pool) {
    const cfg = getDbConfig();
    pool = mysql.createPool({
      ...cfg,
      ssl: sslOption(),
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      // NOTE: multipleStatements is intentionally NOT enabled on the application
      // query pool — keeping it off means a single query can never run stacked
      // statements, removing a whole class of SQL-injection risk. Schema setup,
      // which legitimately needs multi-statement execution, uses its own
      // dedicated connections in initializeDatabase() below.
    });
  }
  return pool;
}

async function initializeDatabase() {
  const cfg = getDbConfig();

  // Best-effort: create the database if it doesn't exist (local dev / self-hosted).
  // On managed databases the DB already exists and the user may lack CREATE
  // DATABASE privilege — that's fine, we just skip this step.
  try {
    const root = await mysql.createConnection({
      host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password,
      ssl: sslOption(), multipleStatements: true,
    });
    await root.query(`CREATE DATABASE IF NOT EXISTS \`${cfg.database}\``);
    await root.end();
  } catch (err) {
    console.log('ℹ️  Skipping database creation (using existing database):', err.code || err.message);
  }

  // Create tables inside the target database.
  const conn = await mysql.createConnection({
    ...cfg, ssl: sslOption(), multipleStatements: true,
  });
  try {
    const schemaPath = path.join(__dirname, '..', 'models', 'schema.sql');
    const schema = fs.readFileSync(schemaPath, 'utf8');
    await conn.query(schema);
    await ensureColumns(conn);
    console.log('✅ Database schema initialized successfully');
  } catch (err) {
    console.error('❌ Database initialization error:', err.message);
    throw err;
  } finally {
    await conn.end();
  }
}

// Idempotently add columns that may be missing on pre-existing databases
// (CREATE TABLE IF NOT EXISTS won't alter an existing table).
async function ensureColumns(conn) {
  const statements = [
    'ALTER TABLE Users ADD COLUMN ProfilePicture MEDIUMTEXT DEFAULT NULL',
    // Soft-delete flag so a vehicle with toll history can be removed from the
    // user's view without deleting the (financial) transaction records.
    'ALTER TABLE Vehicles ADD COLUMN IsActive TINYINT(1) NOT NULL DEFAULT 1',
    // Attendant attribution: the attendant/shift on duty at the gate when an
    // online (wallet) toll was charged. NULL when no attendant was on duty.
    'ALTER TABLE Transactions ADD COLUMN AttendantID INT DEFAULT NULL',
    'ALTER TABLE Transactions ADD COLUMN ShiftID INT DEFAULT NULL',
    'ALTER TABLE Transactions ADD INDEX idx_tx_shift (ShiftID)',
    // Vehicle class at the time of the charge, so a later reclassification does
    // not move past revenue to another class.
    "ALTER TABLE Transactions ADD COLUMN VehicleClass ENUM('Class1_Motorcycle', 'Class2_LightVehicle', 'Class3_Minibus', 'Class4_HeavyBus', 'Class5_LightTruck', 'Class6_HeavyTruck') DEFAULT NULL",
    // Rows from before that column existed take the vehicle's current class
    // (once; later runs find none), so reports read Transactions alone.
    'UPDATE Transactions t JOIN Vehicles v ON v.VehicleID = t.VehicleID SET t.VehicleClass = v.VehicleClass WHERE t.VehicleClass IS NULL',
    // Covers the revenue report's date-range aggregates, so they read only the
    // period's index entries instead of every transaction row.
    'ALTER TABLE Transactions ADD INDEX idx_tx_time_report (TransactionDateTime, GateID, Status, VehicleClass, WaiverID, Amount)',
    // Set when a frequent-traveller waiver covered the trip (Amount is 0).
    'ALTER TABLE Transactions ADD COLUMN WaiverID INT DEFAULT NULL',
    // Reports filter by gate and date; the waiver rule counts trips per
    // vehicle per gate in a rolling window.
    'ALTER TABLE Transactions ADD INDEX idx_tx_gate_time (GateID, TransactionDateTime)',
    'ALTER TABLE Transactions ADD INDEX idx_tx_vehicle_gate_time (VehicleID, GateID, TransactionDateTime)',
  ];
  for (const sql of statements) {
    try {
      await conn.query(sql);
    } catch (err) {
      if (err.code !== 'ER_DUP_FIELDNAME' && err.code !== 'ER_DUP_KEYNAME') {
        console.log('ℹ️  ensureColumns:', err.code || err.message);
      }
    }
  }
}

async function query(sql, params) {
  const p = await getPool();
  const [rows] = await p.execute(sql, params);
  return rows;
}

async function queryRaw(sql, params) {
  const p = await getPool();
  const [rows] = await p.query(sql, params);
  return rows;
}

module.exports = { getPool, initializeDatabase, query, queryRaw, getDbConfig };
