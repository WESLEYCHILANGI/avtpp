/*
 * Repeated functional trials for Chapter 7 (Table 7.2).
 *
 * Executes the ten functional test cases (TC01–TC10) end-to-end against a
 * running AVTPP server and a live MySQL database, TRIALS times each, and
 * reports per-case pass counts, success rates and timings.
 *
 * Each trial uses freshly registered users, vehicles and plates, so trials are
 * independent of one another. Each trial is also presented as a distinct client
 * (X-Forwarded-For) so the IP-level auth rate limiter — which is evaluated
 * separately in Section 7.3 — does not cut a trial short.
 *
 * Usage (server must already be running):
 *   BASE_URL=http://localhost:5000 GATE_API_KEY=... TRIALS=10 node scripts/functional-trials.js
 */
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE_URL || 'http://localhost:5000';
const GATE_KEY = process.env.GATE_API_KEY;
const TRIALS = parseInt(process.env.TRIALS || '10');
const ADMIN = { email: 'admin@nrfa.gov.zm', password: 'Admin@2026' };
const RUN_ID = Date.now().toString(36).slice(-5).toUpperCase();

async function api(method, url, { token, body, ip, gate } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (ip) headers['X-Forwarded-For'] = ip;
  if (gate) headers['x-gate-key'] = GATE_KEY;
  const t0 = performance.now();
  const res = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const ms = performance.now() - t0;
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, body: json, ms };
}

function check(cond, msg) { if (!cond) throw new Error(msg); }

async function register(tag, ip) {
  const email = `${tag}.${RUN_ID}@trial.avtpp.zm`;
  const password = 'Trial@2026';
  const r = await api('POST', '/api/auth/register', {
    ip, body: { firstName: 'Trial', lastName: tag, email, phone: '+260970000000', password },
  });
  return { ...r, email, password };
}

async function balanceOf(token, ip) {
  const r = await api('GET', '/api/wallet/balance', { token, ip });
  return r.body.balance;
}

// Fund a wallet for test set-up (not a measured test case). The mobile-money
// mock fails ~5% of the time by design, so set-up retries until it succeeds.
async function fund(token, ip, amount) {
  for (let k = 0; k < 10; k++) {
    const r = await api('POST', '/api/wallet/topup', {
      token, ip, body: { amount, provider: 'Airtel_Money', phoneNumber: '+260970000000' },
    });
    if (r.status === 200) return;
  }
  throw new Error('set-up top-up failed 10 times');
}

async function runTrial(i, gate, tariffs) {
  const ip = `10.77.${Math.floor(i / 250)}.${(i % 250) + 1}`;
  const res = {};
  const ctx = {};
  const tc = async (id, fn) => {
    const t0 = performance.now();
    try {
      const extra = await fn();
      res[id] = { pass: true, ms: performance.now() - t0, ...(extra || {}) };
    } catch (e) {
      res[id] = { pass: false, ms: performance.now() - t0, reason: e.message };
    }
  };

  // TC01 (FR01) Register a new account -> account + wallet created, user signed in
  await tc('TC01', async () => {
    const r = await register(`u${i}`, ip);
    check(r.status === 201 && r.body.token, `register status ${r.status}`);
    Object.assign(ctx, { token: r.body.token, email: r.email, password: r.password });
    const b = await api('GET', '/api/wallet/balance', { token: ctx.token, ip });
    check(b.status === 200 && b.body.balance === 0, 'wallet not created with zero balance');
  });
  if (!ctx.token) {
    // Later cases need an account; create one as set-up if TC01 failed.
    const r = await register(`u${i}b`, ip);
    Object.assign(ctx, { token: r.body.token, email: r.email, password: r.password });
  }

  // TC02 (FR02) Log in with valid credentials -> authenticated session
  await tc('TC02', async () => {
    const r = await api('POST', '/api/auth/login', { ip, body: { email: ctx.email, password: ctx.password } });
    check(r.status === 200 && r.body.token, `login status ${r.status}`);
    const p = await api('GET', '/api/auth/profile', { token: r.body.token, ip });
    // Emails are stored normalised to lower case (Section 6.2.4).
    check(p.status === 200 && p.body.user.Email === ctx.email.toLowerCase(), `session token not accepted (status ${p.status})`);
  });

  // TC03 (FR02/NFR03) Five failed logins -> account locked for fifteen minutes
  await tc('TC03', async () => {
    const u = await register(`lock${i}`, ip);
    check(u.status === 201, 'set-up registration failed');
    const codes = [];
    for (let k = 0; k < 5; k++) {
      const r = await api('POST', '/api/auth/login', { ip, body: { email: u.email, password: 'Wrong@Pass1' } });
      codes.push(r.status);
    }
    check(codes.slice(0, 4).every(c => c === 401) && codes[4] === 423, `codes ${codes.join(',')}`);
    const ok = await api('POST', '/api/auth/login', { ip, body: { email: u.email, password: u.password } });
    check(ok.status === 423, `correct password not blocked while locked (status ${ok.status})`);
  });

  // TC04 (FR03) Register a vehicle -> saved against the user
  const plate = `T${RUN_ID}${String(i).padStart(2, '0')}A`;
  await tc('TC04', async () => {
    const r = await api('POST', '/api/vehicles', {
      token: ctx.token, ip,
      body: { licencePlate: plate, make: 'Toyota', model: 'Corolla', year: 2018, vehicleClass: 'Class2_LightVehicle' },
    });
    check(r.status === 201, `vehicle status ${r.status}`);
    ctx.vehicleId = r.body.vehicle.vehicleId;
    const list = await api('GET', '/api/vehicles', { token: ctx.token, ip });
    check(list.body.vehicles.some(v => v.LicencePlate === plate), 'vehicle not listed for user');
  });

  // TC05 (FR04) Top up the wallet -> balance increases by the amount
  await tc('TC05', async () => {
    const before = await balanceOf(ctx.token, ip);
    const r = await api('POST', '/api/wallet/topup', {
      token: ctx.token, ip, body: { amount: 500, provider: 'MTN_Money', phoneNumber: '+260970000000' },
    });
    const after = await balanceOf(ctx.token, ip);
    check(r.status === 200, `top-up status ${r.status} (${r.body && r.body.error})`);
    check(Math.abs(after - before - 500) < 0.001, `balance moved by ${after - before}`);
  });
  if ((await balanceOf(ctx.token, ip)) < 500) await fund(ctx.token, ip, 500);

  const class2 = tariffs.find(t => t.VehicleClass === 'Class2_LightVehicle');
  // TC06 (FR05) Trigger a toll event with funds -> correct tariff deducted; barrier raised
  await tc('TC06', async () => {
    const before = await balanceOf(ctx.token, ip);
    const r = await api('POST', '/api/toll/gate-trigger', { gate: true, ip, body: { licencePlate: plate, gateId: gate.GateID } });
    const after = await balanceOf(ctx.token, ip);
    check(r.status === 200 && r.body.transaction.barrierSignal === 'RAISE', `gate status ${r.status}`);
    check(Math.abs(r.body.transaction.amount - parseFloat(class2.Amount)) < 0.001, 'wrong tariff applied');
    check(Math.abs(before - after - parseFloat(class2.Amount)) < 0.001, 'balance not reduced by tariff');
    return { serverMs: r.body.processingTimeMs, endToEndMs: r.ms };
  });

  // TC07 (FR05) Trigger with insufficient funds -> deduction fails; barrier stays closed
  const truck = `T${RUN_ID}${String(i).padStart(2, '0')}H`;
  await tc('TC07', async () => {
    const v = await api('POST', '/api/vehicles', {
      token: ctx.token, ip,
      body: { licencePlate: truck, make: 'Scania', model: 'R450', year: 2016, vehicleClass: 'Class6_HeavyTruck' },
    });
    check(v.status === 201, 'set-up truck registration failed');
    ctx.truckId = v.body.vehicle.vehicleId;
    const before = await balanceOf(ctx.token, ip);
    const r = await api('POST', '/api/toll/gate-trigger', { gate: true, ip, body: { licencePlate: truck, gateId: gate.GateID } });
    const after = await balanceOf(ctx.token, ip);
    check(r.status === 402 && r.body.barrierSignal === 'CLOSED', `status ${r.status}`);
    check(Math.abs(after - before) < 0.001, 'balance changed on failed deduction');
  });

  // TC08 (FR06/07) View and filter payment history -> only matching records listed
  await tc('TC08', async () => {
    const all = await api('GET', '/api/transactions', { token: ctx.token, ip });
    check(all.status === 200 && all.body.transactions.length >= 2, 'history incomplete');
    const byVeh = await api('GET', `/api/transactions?vehicleId=${ctx.truckId}`, { token: ctx.token, ip });
    check(byVeh.body.transactions.length >= 1 && byVeh.body.transactions.every(t => t.VehicleID === ctx.truckId), 'vehicle filter leaked records');
    const failed = await api('GET', '/api/transactions?status=Failed', { token: ctx.token, ip });
    check(failed.body.transactions.length >= 1 && failed.body.transactions.every(t => t.Status === 'Failed'), 'status filter leaked records');
  });

  // TC09 (FR08) Fall below low-balance threshold -> low-balance notification raised
  await tc('TC09', async () => {
    const bal = await balanceOf(ctx.token, ip);
    await api('PUT', '/api/wallet/threshold', { token: ctx.token, ip, body: { threshold: bal + 100 } });
    const r = await api('POST', '/api/toll/gate-trigger', { gate: true, ip, body: { licencePlate: plate, gateId: gate.GateID } });
    check(r.status === 200, `toll status ${r.status}`);
    const n = await api('GET', '/api/notifications', { token: ctx.token, ip });
    check(n.body.notifications.some(x => x.Type === 'low_balance' && x.Title === 'Low Balance Warning'), 'no low-balance notification');
  });

  // TC10 (FR09/10) Generate report; update a tariff -> revenue shown; new fee applied live
  await tc('TC10', async () => {
    const a = await api('POST', '/api/auth/admin/login', { ip, body: ADMIN });
    check(a.status === 200, `admin login ${a.status}`);
    const rep = await api('GET', '/api/admin/reports', { token: a.body.token, ip });
    check(rep.status === 200 && typeof rep.body.summary.totalRevenue === 'number', 'report not generated');
    const original = parseFloat(class2.Amount);
    const newFee = original + 5;
    const u = await api('PUT', `/api/admin/tariffs/${class2.TariffID}`, { token: a.body.token, ip, body: { amount: newFee } });
    check(u.status === 200, 'tariff update failed');
    try {
      const r = await api('POST', '/api/toll/gate-trigger', { gate: true, ip, body: { licencePlate: plate, gateId: gate.GateID } });
      check(r.status === 200 && Math.abs(r.body.transaction.amount - newFee) < 0.001, `new fee not applied (got ${r.body && r.body.transaction && r.body.transaction.amount})`);
    } finally {
      await api('PUT', `/api/admin/tariffs/${class2.TariffID}`, { token: a.body.token, ip, body: { amount: original } });
    }
  });

  return res;
}

(async () => {
  check(GATE_KEY, 'GATE_API_KEY env var is required');
  const h = await api('GET', '/api/health');
  check(h.status === 200, 'server not reachable');
  const gates = (await api('GET', '/api/toll/gates')).body.gates;
  const gate = gates[0];
  const tariffs = (await api('GET', `/api/toll/tariffs/${gate.GateID}`)).body.tariffs;

  const trials = [];
  for (let i = 1; i <= TRIALS; i++) {
    const r = await runTrial(i, gate, tariffs);
    trials.push(r);
    const line = Object.entries(r).map(([k, v]) => `${k}:${v.pass ? 'P' : 'F'}`).join(' ');
    console.log(`trial ${String(i).padStart(2)}  ${line}`);
  }

  const ids = Object.keys(trials[0]);
  const summary = ids.map(id => {
    const rows = trials.map(t => t[id]);
    const passes = rows.filter(r => r.pass).length;
    const ms = rows.map(r => r.ms);
    return {
      id, runs: rows.length, passes, failures: rows.length - passes,
      successRate: +(100 * passes / rows.length).toFixed(1),
      meanMs: +(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(1),
      failureReasons: rows.filter(r => !r.pass).map(r => r.reason),
    };
  });
  const toll = trials.map(t => t.TC06).filter(r => r.pass);
  const stat = arr => ({
    min: +Math.min(...arr).toFixed(1), max: +Math.max(...arr).toFixed(1),
    mean: +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1),
  });
  const out = {
    runAt: new Date().toISOString(), base: BASE, trials: TRIALS, gate: gate.GateName,
    summary,
    tollTiming: toll.length ? { serverMs: stat(toll.map(r => r.serverMs)), endToEndMs: stat(toll.map(r => r.endToEndMs)) } : null,
    totals: {
      executions: summary.reduce((a, s) => a + s.runs, 0),
      passes: summary.reduce((a, s) => a + s.passes, 0),
    },
    raw: trials,
  };
  const file = path.join(__dirname, `functional-trials-${RUN_ID}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.table(summary.map(({ failureReasons, ...s }) => s));
  console.log('toll timing (TC06):', JSON.stringify(out.tollTiming));
  console.log('totals:', JSON.stringify(out.totals), '\nresults ->', file);
})().catch(e => { console.error(e); process.exit(1); });
