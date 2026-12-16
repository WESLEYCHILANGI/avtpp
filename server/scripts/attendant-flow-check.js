/*
 * End-to-end check of the toll attendant workflow against a running server
 * and live database:
 *  - clock-in / resume / clock-out
 *  - online (wallet) tolls credited automatically to the attendant on duty
 *  - cash tolls: initiate, confirm (receipt, change), cancel, double-confirm guard
 *  - admin views (shift log, daily collections, reports, force clock-out, deactivation)
 *
 * Usage (server must already be running):
 *   BASE_URL=http://localhost:5000 GATE_API_KEY=... node scripts/attendant-flow-check.js
 */
const BASE = process.env.BASE_URL || 'http://localhost:5000';
const GATE_KEY = process.env.GATE_API_KEY;
const ADMIN = { email: 'admin@nrfa.gov.zm', password: 'Admin@2026' };
const RUN = Date.now().toString(36).slice(-5).toUpperCase();
const IP = `10.88.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200) + 1}`;

async function api(method, url, { token, body, gate } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': IP };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (gate) headers['x-gate-key'] = GATE_KEY;
  const res = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, body: json };
}

const results = [];
async function check(id, name, fn) {
  try {
    const detail = await fn();
    results.push({ id, name, pass: true, detail: detail || '' });
  } catch (e) {
    results.push({ id, name, pass: false, detail: e.message });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const near = (a, b) => Math.abs(a - b) < 0.001;

(async () => {
  assert(GATE_KEY, 'GATE_API_KEY env var is required');
  // ── set-up: admin, a dedicated attendant at a gate with no one else on duty, a funded driver
  const adm = await api('POST', '/api/auth/admin/login', { body: ADMIN });
  assert(adm.status === 200, `admin login ${adm.status}`);
  const A = adm.body.token;
  const gates = (await api('GET', '/api/admin/gates', { token: A })).body.gates.filter(g => g.IsActive);
  const gate = gates.find(g => g.GateName === 'Zimba Toll Plaza') || gates[0];
  const otherGate = gates.find(g => g.GateID !== gate.GateID);
  const tariffs = (await api('GET', `/api/toll/tariffs/${gate.GateID}`)).body.tariffs;
  const fee = cls => parseFloat(tariffs.find(t => t.VehicleClass === cls).Amount);

  const att = { email: `att.${RUN}@trial.nrfa.gov.zm`, password: 'Booth@2026' };
  const created = await api('POST', '/api/admin/attendants', { token: A, body: {
    employeeNumber: `T-${RUN}`, firstName: 'Trial', lastName: `Attendant${RUN}`, email: att.email,
    phone: '+260960000000', gateId: gate.GateID, password: att.password,
  } });
  assert(created.status === 201, `create attendant ${created.status} ${created.body?.error}`);
  const attendantId = created.body.attendantId;

  const reg = await api('POST', '/api/auth/register', { body: { firstName: 'Trial', lastName: 'Driver', email: `driver.${RUN}@trial.avtpp.zm`, phone: '+260970000000', password: 'Driver@2026' } });
  const U = reg.body.token;
  for (let k = 0; k < 10; k++) {
    const t = await api('POST', '/api/wallet/topup', { token: U, body: { amount: 500, provider: 'MTN_Money', phoneNumber: '+260970000000' } });
    if (t.status === 200) break;
  }
  const car = `C${RUN}A`, truck = `C${RUN}H`, walkIn = `W${RUN}X`;
  await api('POST', '/api/vehicles', { token: U, body: { licencePlate: car, make: 'Toyota', model: 'Corolla', year: 2018, vehicleClass: 'Class2_LightVehicle' } });
  await api('POST', '/api/vehicles', { token: U, body: { licencePlate: truck, make: 'Scania', model: 'R450', year: 2016, vehicleClass: 'Class6_HeavyTruck' } });
  const balance = async () => (await api('GET', '/api/wallet/balance', { token: U })).body.balance;
  const scan = (plate, gateId) => api('POST', '/api/toll/gate-trigger', { gate: true, body: { licencePlate: plate, gateId } });

  let T, shiftId;
  await check('AT01', 'Sign-in clocks the attendant in at the assigned gate', async () => {
    const r = await api('POST', '/api/auth/attendant/login', { body: att });
    assert(r.status === 200 && r.body.token && r.body.resumed === false && r.body.shift.isOpen, `login ${r.status}`);
    assert(r.body.shift.GateID === gate.GateID, 'wrong gate');
    const age = Date.now() - new Date(r.body.shift.ClockIn).getTime();
    assert(Math.abs(age) < 120000, `clock-in time off by ${age} ms`);
    T = r.body.token; shiftId = r.body.shift.ShiftID;
    return `shift ${shiftId} at ${gate.GateName}, clocked in ${r.body.shift.ClockIn}`;
  });

  await check('AT02', 'Signing in again resumes the open shift (no duplicate)', async () => {
    const r = await api('POST', '/api/auth/attendant/login', { body: att });
    assert(r.status === 200 && r.body.resumed === true && r.body.shift.ShiftID === shiftId, 'shift not resumed');
    T = r.body.token;
  });

  await check('AT03', 'Verify vehicle shows details and that it pays online', async () => {
    const r = await api('GET', `/api/attendant/vehicles/lookup?plate=${encodeURIComponent(car.toLowerCase())}`, { token: T });
    assert(r.status === 200 && r.body.registered, `lookup ${r.status}`);
    assert(r.body.vehicle.vehicleClass === 'Class2_LightVehicle' && r.body.owner.name === 'Trial Driver', 'wrong details');
    assert(near(r.body.tariff, fee('Class2_LightVehicle')) && r.body.onlineReady === true, 'wrong tariff / online status');
    assert(r.body.balance === undefined && r.body.Balance === undefined, 'wallet balance leaked to attendant');
  });

  await check('AT04', 'Unregistered plate is reported as cash-only', async () => {
    const r = await api('GET', `/api/attendant/vehicles/lookup?plate=${walkIn}`, { token: T });
    assert(r.status === 404 && r.body.registered === false, `status ${r.status}`);
  });

  let sinceId = 0;
  await check('AT05', 'Online payment at the gate is credited to the attendant automatically', async () => {
    const before = await balance();
    const s = await scan(car, gate.GateID);
    assert(s.status === 200 && s.body.transaction.barrierSignal === 'RAISE', `scan ${s.status}`);
    assert(near(before - (await balance()), fee('Class2_LightVehicle')), 'wallet not charged');
    const f = await api('GET', '/api/attendant/feed?sinceId=0', { token: T });
    const p = f.body.payments.find(x => x.TransactionID === s.body.transaction.transactionId);
    assert(p && p.Status === 'Completed' && p.LicencePlate === car, 'payment missing from attendant feed');
    assert(near(f.body.shift.onlineCollected, fee('Class2_LightVehicle')) && f.body.shift.onlineCount === 1, 'shift total not increased');
    sinceId = s.body.transaction.transactionId;
    return `feed shows ${car} K${p.Amount}; shift total K${f.body.shift.collected}`;
  });

  await check('AT06', 'Online payment at a different gate is not credited to this attendant', async () => {
    const s = await scan(car, otherGate.GateID);
    assert(s.status === 200, `scan ${s.status}`);
    const f = await api('GET', `/api/attendant/feed?sinceId=${sinceId}`, { token: T });
    assert(f.body.payments.length === 0 && f.body.shift.onlineCount === 1, 'foreign-gate payment credited');
  });

  await check('AT07', 'Failed online payment (insufficient funds) is flagged on the console', async () => {
    const before = await balance();
    const s = await scan(truck, gate.GateID);
    assert(s.status === 402 && s.body.barrierSignal === 'CLOSED', `scan ${s.status}`);
    const f = await api('GET', `/api/attendant/feed?sinceId=${sinceId}`, { token: T });
    assert(f.body.payments.some(x => x.Status === 'Failed' && x.LicencePlate === truck), 'failure not in feed');
    assert(f.body.shift.failedCount === 1 && near(await balance(), before), 'failure count/balance wrong');
  });

  let cashId;
  await check('AT08', 'Cash toll for an unregistered vehicle needs a class, then uses the gate tariff', async () => {
    const noClass = await api('POST', '/api/attendant/cash-tolls', { token: T, body: { licencePlate: walkIn } });
    assert(noClass.status === 400, `no-class status ${noClass.status}`);
    const r = await api('POST', '/api/attendant/cash-tolls', { token: T, body: { licencePlate: walkIn, vehicleClass: 'Class3_Minibus' } });
    assert(r.status === 201 && near(r.body.cashToll.amount, fee('Class3_Minibus')) && r.body.cashToll.registered === false, `initiate ${r.status}`);
    cashId = r.body.cashToll.cashTollId;
  });

  await check('AT09', 'A second cash toll for the same vehicle is blocked while one is pending', async () => {
    const r = await api('POST', '/api/attendant/cash-tolls', { token: T, body: { licencePlate: walkIn, vehicleClass: 'Class3_Minibus' } });
    assert(r.status === 409 && r.body.cashTollId === cashId, `status ${r.status}`);
  });

  await check('AT10', 'Confirming cash: short amounts rejected, change and receipt issued, no double confirm', async () => {
    const short = await api('POST', `/api/attendant/cash-tolls/${cashId}/confirm`, { token: T, body: { amountReceived: fee('Class3_Minibus') - 1 } });
    assert(short.status === 400, `short status ${short.status}`);
    const paid = fee('Class3_Minibus') + 50;
    const [a, b] = await Promise.all([
      api('POST', `/api/attendant/cash-tolls/${cashId}/confirm`, { token: T, body: { amountReceived: paid } }),
      api('POST', `/api/attendant/cash-tolls/${cashId}/confirm`, { token: T, body: { amountReceived: paid } }),
    ]);
    const ok = [a, b].filter(x => x.status === 200), dup = [a, b].filter(x => x.status === 409);
    assert(ok.length === 1 && dup.length === 1, `statuses ${a.status}/${b.status}`);
    const rc = ok[0].body.receipt;
    assert(ok[0].body.barrierSignal === 'RAISE' && near(rc.change, 50) && /^CASH-\d{2}-\d{6}$/.test(rc.receiptNumber), 'bad receipt');
    return `receipt ${rc.receiptNumber}, change K${rc.change}`;
  });

  await check('AT11', 'Cash toll for a registered vehicle uses its class, notifies the owner, leaves the wallet alone', async () => {
    const before = await balance();
    const r = await api('POST', '/api/attendant/cash-tolls', { token: T, body: { licencePlate: truck, vehicleClass: 'Class1_Motorcycle' } });
    assert(r.status === 201 && r.body.cashToll.vehicleClass === 'Class6_HeavyTruck' && r.body.cashToll.registered, 'class not taken from registration');
    const c = await api('POST', `/api/attendant/cash-tolls/${r.body.cashToll.cashTollId}/confirm`, { token: T, body: {} });
    assert(c.status === 200, `confirm ${c.status}`);
    assert(near(await balance(), before), 'wallet charged for a cash toll');
    const n = await api('GET', '/api/notifications', { token: U });
    assert(n.body.notifications.some(x => x.Title === 'Cash Toll Recorded' && x.Message.includes(c.body.receipt.receiptNumber)), 'owner not notified');
  });

  await check('AT12', 'Cancelling a pending cash toll records nothing', async () => {
    const r = await api('POST', '/api/attendant/cash-tolls', { token: T, body: { licencePlate: `V${RUN}Z`, vehicleClass: 'Class2_LightVehicle' } });
    const c = await api('POST', `/api/attendant/cash-tolls/${r.body.cashToll.cashTollId}/cancel`, { token: T, body: { reason: 'Driver turned back' } });
    assert(c.status === 200 && c.body.barrierSignal === 'CLOSED', `cancel ${c.status}`);
  });

  const expectOnline = fee('Class2_LightVehicle');
  const expectCash = fee('Class3_Minibus') + fee('Class6_HeavyTruck');
  await check('AT13', 'Shift totals split online and cash correctly', async () => {
    const s = (await api('GET', '/api/attendant/shift', { token: T })).body.shift;
    assert(near(s.onlineCollected, expectOnline) && s.onlineCount === 1, `online ${s.onlineCollected}/${s.onlineCount}`);
    assert(near(s.cashCollected, expectCash) && s.cashCount === 2, `cash ${s.cashCollected}/${s.cashCount}`);
    assert(near(s.collected, expectOnline + expectCash) && s.failedCount === 1 && s.cancelledCount === 1, 'combined totals wrong');
    return `online K${s.onlineCollected} + cash K${s.cashCollected} = K${s.collected}`;
  });

  await check('AT14', 'Sign-out clocks out, cancels pending cash and ends the session', async () => {
    const p = await api('POST', '/api/attendant/cash-tolls', { token: T, body: { licencePlate: `P${RUN}Q`, vehicleClass: 'Class2_LightVehicle' } });
    const r = await api('POST', '/api/attendant/logout', { token: T });
    assert(r.status === 200 && r.body.shift.ClockOut && r.body.shift.ClockOutType === 'Logout', 'not clocked out');
    assert(r.body.shift.pendingCount === 0 && r.body.shift.cancelledCount === 2, 'pending cash not cancelled');
    const after = await api('GET', '/api/attendant/shift', { token: T });
    assert(after.status === 401 && p.status === 201, `token still accepted (${after.status})`);
  });

  await check('AT15', 'No attendant on duty: online payments are not credited to anyone', async () => {
    const s = await scan(car, gate.GateID);
    assert(s.status === 200, `scan ${s.status}`);
    const shifts = await api('GET', `/api/admin/shifts?attendantId=${attendantId}`, { token: A });
    const row = shifts.body.shifts.find(x => x.ShiftID === shiftId);
    assert(row.onlineCount === 1, `closed shift gained a payment (${row.onlineCount})`);
  });

  await check('AT16', 'Admin sees the online/cash split in shifts, daily collections and reports', async () => {
    const s = await api('GET', `/api/admin/shifts?attendantId=${attendantId}`, { token: A });
    const row = s.body.shifts.find(x => x.ShiftID === shiftId);
    assert(row && near(row.onlineCollected, expectOnline) && near(row.cashCollected, expectCash), 'shift log split wrong');
    const c = await api('GET', `/api/admin/attendant-collections?gateId=${gate.GateID}`, { token: A });
    const day = c.body.collections.find(x => x.AttendantID === attendantId);
    assert(day && near(day.onlineCollected, expectOnline) && near(day.cashCollected, expectCash) && near(day.collected, expectOnline + expectCash), 'daily collection wrong');
    const rep = await api('GET', `/api/admin/reports?gateId=${gate.GateID}`, { token: A });
    assert(rep.body.summary.cashRevenue >= expectCash - 0.001 && near(rep.body.summary.combinedRevenue, rep.body.summary.totalRevenue + rep.body.summary.cashRevenue), 'report cash totals wrong');
  });

  await check('AT18', 'Settings: profile is read-only except phone; password change verifies the current password', async () => {
    const r = await api('POST', '/api/auth/attendant/login', { body: att });
    const T2 = r.body.token;
    const p = await api('GET', '/api/attendant/profile', { token: T2 });
    // Emails are stored normalised to lower case.
    assert(p.status === 200 && p.body.profile.Email === att.email.toLowerCase() && p.body.profile.PasswordHash === undefined, 'profile wrong or leaks hash');
    const bad = await api('PUT', '/api/attendant/profile', { token: T2, body: { phone: 'not-a-phone' } });
    const ok = await api('PUT', '/api/attendant/profile', { token: T2, body: { phone: '+260977123456', firstName: 'Hacker', email: 'x@y.z' } });
    const after = (await api('GET', '/api/attendant/profile', { token: T2 })).body.profile;
    assert(bad.status === 400 && ok.status === 200 && after.PhoneNumber === '+260977123456', 'phone update failed');
    assert(after.FirstName === 'Trial' && after.Email === att.email.toLowerCase(), 'name/email should not be editable by the attendant');
    const wrong = await api('PUT', '/api/attendant/change-password', { token: T2, body: { currentPassword: 'Wrong@Pass1', newPassword: 'Booth@2027x' } });
    assert(wrong.status === 400, `wrong current password should be 400 (not a session error), got ${wrong.status}`);
    const changed = await api('PUT', '/api/attendant/change-password', { token: T2, body: { currentPassword: att.password, newPassword: 'Booth@2027x' } });
    assert(changed.status === 200, `change ${changed.status}`);
    await api('POST', '/api/attendant/logout', { token: T2 });
    const oldPw = await api('POST', '/api/auth/attendant/login', { body: att });
    const newPw = await api('POST', '/api/auth/attendant/login', { body: { email: att.email, password: 'Booth@2027x' } });
    assert(oldPw.status === 401 && newPw.status === 200, `old ${oldPw.status}, new ${newPw.status}`);
    await api('POST', '/api/attendant/logout', { token: newPw.body.token });
    att.password = 'Booth@2027x';
  });

  await check('AT17', 'Force clock-out and deactivation end access; role tokens are not interchangeable', async () => {
    const r = await api('POST', '/api/auth/attendant/login', { body: att });
    assert(r.body.resumed === false, 'should start a new shift after sign-out');
    const co = await api('POST', `/api/admin/shifts/${r.body.shift.ShiftID}/clock-out`, { token: A });
    const after = await api('GET', '/api/attendant/shift', { token: r.body.token });
    assert(co.status === 200 && after.status === 401, `clock-out ${co.status}, token ${after.status}`);
    await api('PUT', `/api/admin/attendants/${attendantId}`, { token: A, body: { isActive: false } });
    const blocked = await api('POST', '/api/auth/attendant/login', { body: att });
    const asUser = await api('GET', '/api/attendant/shift', { token: U });
    assert(blocked.status === 403 && asUser.status === 403, `deactivated ${blocked.status}, user token ${asUser.status}`);
  });

  const pass = results.filter(r => r.pass).length;
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.id}  ${r.name}${r.detail ? `  — ${r.detail}` : ''}`);
  console.log(`\n${pass}/${results.length} attendant checks passed`);
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
