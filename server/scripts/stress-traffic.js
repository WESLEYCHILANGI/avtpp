/*
 * Stress test against a running AVTPP server loaded with generated traffic
 * (scripts/generate-traffic.js). Four phases:
 *   1. gate burst     — GATE_REQUESTS automated gate scans of generated plates
 *                       across all gates, CONCURRENCY at a time;
 *   2. same wallet    — HOTSPOT simultaneous scans of one vehicle, to check the
 *                       wallet row lock (no double charge, no lost update);
 *   3. analytics      — revenue report and gate activity pages, ANALYTICS_REQUESTS
 *                       of each, while
 *   4. mixed          — gate scans keep arriving.
 * Reports throughput, latency percentiles and outcomes, and checks the hotspot
 * wallet afterwards. Run scripts/verify-traffic.js after it for the full check.
 *
 * Usage (from server/; the server must already be running):
 *   BASE_URL=http://localhost:5000 GATE_API_KEY=... node scripts/stress-traffic.js
 * Options: GATE_REQUESTS=3000 CONCURRENCY=50 HOTSPOT=100 ANALYTICS_REQUESTS=60
 */
const fs = require('fs');
const path = require('path');
const { EMAIL_LIKE, connect } = require('./lib/loadtest');

const BASE = process.env.BASE_URL || 'http://localhost:5000';
const GATE_KEY = process.env.GATE_API_KEY;
const GATE_REQUESTS = parseInt(process.env.GATE_REQUESTS || '3000', 10);
const CONCURRENCY = parseInt(process.env.CONCURRENCY || '50', 10);
const HOTSPOT = parseInt(process.env.HOTSPOT || '100', 10);
const ANALYTICS_REQUESTS = parseInt(process.env.ANALYTICS_REQUESTS || '60', 10);
const ADMIN = { email: 'admin@nrfa.gov.zm', password: 'Admin@2026' };

async function call(method, url, { headers = {}, body } = {}) {
  const t0 = performance.now();
  let status = 0; let json = null;
  try {
    const res = await fetch(BASE + url, {
      method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined,
    });
    status = res.status;
    json = await res.json().catch(() => null);
  } catch { status = -1; }
  return { status, json, ms: performance.now() - t0 };
}

// Runs `count` tasks with at most `limit` in flight.
async function pool(count, limit, task) {
  const out = new Array(count);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, count) }, async () => {
    while (next < count) { const i = next++; out[i] = await task(i); }
  }));
  return out;
}

function summarise(name, results, wallMs) {
  const ms = results.map(r => r.ms).sort((a, b) => a - b);
  const q = (p) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
  const codes = {};
  for (const r of results) codes[r.status] = (codes[r.status] || 0) + 1;
  const s = {
    phase: name, requests: results.length, wallSeconds: +(wallMs / 1000).toFixed(2),
    throughputPerSec: +(results.length / (wallMs / 1000)).toFixed(1),
    p50ms: +q(0.5).toFixed(1), p95ms: +q(0.95).toFixed(1), p99ms: +q(0.99).toFixed(1), maxMs: +ms[ms.length - 1].toFixed(1),
    statusCodes: codes, serverErrors: results.filter(r => r.status >= 500 || r.status < 0).length,
  };
  console.log(`${name.padEnd(12)} ${String(s.requests).padStart(5)} req  ${String(s.throughputPerSec).padStart(7)} req/s  p50 ${s.p50ms} ms  p95 ${s.p95ms} ms  p99 ${s.p99ms} ms  max ${s.maxMs} ms  codes ${JSON.stringify(codes)}`);
  return s;
}

async function main() {
  if (!GATE_KEY) throw new Error('GATE_API_KEY is required.');
  const { queryRaw: query, local } = connect({ write: false });
  if (!local) throw new Error('The stress test only runs against a local database and server.');

  const plates = (await query(
    `SELECT v.LicencePlate, v.VehicleID, a.AccountID FROM Vehicles v JOIN Users u ON u.UserID = v.UserID
     JOIN Accounts a ON a.UserID = u.UserID WHERE u.Email LIKE '${EMAIL_LIKE}'`));
  const gates = (await query('SELECT GateID FROM TollGates WHERE IsActive = TRUE')).map(g => g.GateID);
  if (!plates.length) throw new Error('No generated vehicles; run generate-traffic.js first.');
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const gateScan = () => call('POST', '/api/toll/gate-trigger', {
    headers: { 'x-gate-key': GATE_KEY }, body: { licencePlate: pick(plates).LicencePlate, gateId: pick(gates) },
  });

  const login = await call('POST', '/api/auth/admin/login', { body: ADMIN });
  if (login.status !== 200) throw new Error(`Admin login failed (${login.status}).`);
  const auth = { Authorization: `Bearer ${login.json.token}` };
  const iso = (d) => d.toISOString().slice(0, 10);
  const to = new Date(); const from = new Date(Date.now() - 29 * 86400000);
  const range = `dateFrom=${iso(from)}&dateTo=${iso(to)}`;

  console.log(`Stress test against ${BASE}: ${plates.length} generated vehicles, ${gates.length} gates\n`);
  const phases = [];

  // 1. Gate burst
  let t0 = performance.now();
  const burst = await pool(GATE_REQUESTS, CONCURRENCY, gateScan);
  phases.push(summarise('gate burst', burst, performance.now() - t0));
  const outcomes = { paid: 0, waived: 0, declined: 0 };
  for (const r of burst) {
    if (r.status === 200) r.json?.transaction?.waived ? outcomes.waived++ : outcomes.paid++;
    else if (r.status === 402) outcomes.declined++;
  }
  console.log(`             outcomes ${JSON.stringify(outcomes)}`);

  // 2. Same wallet, simultaneous scans. The wallet with the most tolls'
  // worth of balance at a gate with no waiver for it, so some scans are paid
  // and the rest declined; exactly floor(balance / tariff) may succeed.
  const [target] = await query(
    `SELECT v.LicencePlate, a.AccountID, a.Balance, r.GateID, r.Amount AS tariff
     FROM Vehicles v JOIN Users u ON u.UserID = v.UserID JOIN Accounts a ON a.UserID = u.UserID
     JOIN TariffRates r ON r.VehicleClass = v.VehicleClass
     WHERE u.Email LIKE '${EMAIL_LIKE}' AND a.Balance >= r.Amount
       AND NOT EXISTS (SELECT 1 FROM Waivers w WHERE w.VehicleID = v.VehicleID AND w.GateID = r.GateID AND w.Status = 'Active' AND w.ValidTo > NOW())
       AND (SELECT COUNT(*) FROM Vehicles o WHERE o.UserID = u.UserID) = 1
     ORDER BY ABS(a.Balance / r.Amount - ?) LIMIT 1`, [HOTSPOT / 2]);
  const gateId = target.GateID;
  const before = target.Balance;
  const expectedPaid = Math.min(HOTSPOT, Math.floor(parseFloat(before) / parseFloat(target.tariff)));
  const [{ m: lastTx }] = await query('SELECT COALESCE(MAX(TransactionID), 0) AS m FROM Transactions');
  t0 = performance.now();
  const hot = await pool(HOTSPOT, HOTSPOT, () => call('POST', '/api/toll/gate-trigger', {
    headers: { 'x-gate-key': GATE_KEY }, body: { licencePlate: target.LicencePlate, gateId },
  }));
  phases.push(summarise('same wallet', hot, performance.now() - t0));
  const [{ Balance: after }] = await query('SELECT Balance FROM Accounts WHERE AccountID = ?', [target.AccountID]);
  const [{ charged, paid, failed }] = await query(
    `SELECT COALESCE(SUM(CASE WHEN Status = 'Completed' THEN Amount ELSE 0 END), 0) AS charged,
            SUM(Status = 'Completed') AS paid, SUM(Status = 'Failed') AS failed
     FROM Transactions WHERE AccountID = ? AND TransactionID > ?`, [target.AccountID, lastTx]);
  const hotspotOk = Math.round((parseFloat(before) - parseFloat(charged)) * 100) === Math.round(parseFloat(after) * 100)
    && Number(paid) + Number(failed) === hot.filter(r => r.status === 200 || r.status === 402).length
    && Number(paid) === expectedPaid;
  console.log(`             wallet K${before} → K${after} at K${target.tariff}/toll; ${paid} charged (expected ${expectedPaid}), ${failed} declined; ${hotspotOk ? 'consistent' : 'INCONSISTENT'}`);

  // 3 + 4. Analytics while gate scans continue
  let stop = false;
  const background = [];
  const mixedStart = performance.now();
  const mixed = (async () => {
    while (!stop) background.push(...await pool(CONCURRENCY, CONCURRENCY, gateScan));
  })();
  t0 = performance.now();
  const reports = await pool(ANALYTICS_REQUESTS, 5, () => call('GET', `/api/admin/reports?${range}`, { headers: auth }));
  phases.push(summarise('report page', reports, performance.now() - t0));
  t0 = performance.now();
  const activity = await pool(ANALYTICS_REQUESTS, 5, () => call('GET', `/api/admin/gates/${pick(gates)}/activity?${range}`, { headers: auth }));
  phases.push(summarise('gate page', activity, performance.now() - t0));
  t0 = performance.now();
  const travellers = await pool(Math.ceil(ANALYTICS_REQUESTS / 2), 5, () => call('GET', '/api/admin/frequent-travellers', { headers: auth }));
  phases.push(summarise('waiver list', travellers, performance.now() - t0));
  const mixedWall = performance.now() - mixedStart;
  stop = true;
  await mixed;
  phases.push(summarise('mixed gates', background, mixedWall));

  const result = {
    run: new Date().toISOString(), base: BASE, vehicles: plates.length, gates: gates.length,
    concurrency: CONCURRENCY, phases, gateOutcomes: outcomes,
    hotspot: { requests: HOTSPOT, tariff: parseFloat(target.tariff), expectedPaid, balanceBefore: parseFloat(before), balanceAfter: parseFloat(after), charged: parseFloat(charged), paid: Number(paid), declined: Number(failed), consistent: hotspotOk },
  };
  const file = path.join(__dirname, `stress-results-${Date.now().toString(36).slice(-5).toUpperCase()}.json`);
  fs.writeFileSync(file, JSON.stringify(result, null, 2));
  const errors = phases.reduce((s, p) => s + p.serverErrors, 0);
  console.log(`\nserver errors: ${errors} · hotspot ${hotspotOk ? 'consistent' : 'INCONSISTENT'} · results -> ${file}`);
  process.exit(errors || !hotspotOk ? 1 : 0);
}

main().catch((e) => { console.error(`Error: ${e.message}`); process.exit(2); });
