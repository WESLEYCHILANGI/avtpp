/*
 * Verifies that generated traffic (and every toll alongside it) is internally
 * consistent: wallet balances, the running balance after each toll, tariffs,
 * waivers, shift attribution, attendant cover and the revenue split.
 *
 * Read-only. Usage (from server/):
 *   node scripts/verify-traffic.js
 *   ENV_FILE=.env.live node scripts/verify-traffic.js
 * Options: USERS_PER_GATE=700 ATTENDANTS_PER_GATE=7 (the minimums checked)
 */
const { EMAIL_LIKE, connect } = require('./lib/loadtest');
const { WAIVER_RULE } = require('../utils/reportMetrics');

const USERS_PER_GATE = parseInt(process.env.USERS_PER_GATE || '700', 10);
const ATTENDANTS_PER_GATE = parseInt(process.env.ATTENDANTS_PER_GATE || '7', 10);

const results = [];
function check(name, ok, detail = '') {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}
const money = (v) => Math.round((parseFloat(v) || 0) * 100);

async function main() {
  // Plain (text-protocol) queries: as server-side prepared statements, MySQL
  // plans some of these checks far worse on large tables.
  const { queryRaw: query } = connect({ write: false });
  const n = async (sql, p = []) => Number(Object.values((await query(sql, p))[0])[0]);
  const GEN_ACCOUNTS = `(SELECT a.AccountID FROM Accounts a JOIN Users u ON u.UserID = a.UserID WHERE u.Email LIKE '${EMAIL_LIKE}')`;

  // ── Volume ──
  const gates = await query('SELECT GateID, GateName FROM TollGates WHERE IsActive = TRUE');
  const usersPerGate = new Map((await query(
    `SELECT CAST(SUBSTRING_INDEX(SUBSTRING(Email, 2), '.', 1) AS UNSIGNED) AS g, COUNT(*) AS c
     FROM Users WHERE Email LIKE '${EMAIL_LIKE}' AND Email LIKE 'g%' GROUP BY g`)).map(r => [Number(r.g), Number(r.c)]));
  const attPerGate = new Map((await query(
    'SELECT AssignedGateID AS g, COUNT(*) AS c FROM Attendants WHERE IsActive = TRUE GROUP BY AssignedGateID')).map(r => [r.g, Number(r.c)]));
  const shortUsers = gates.filter(g => (usersPerGate.get(g.GateID) || 0) < USERS_PER_GATE);
  const shortAtt = gates.filter(g => (attPerGate.get(g.GateID) || 0) < ATTENDANTS_PER_GATE);
  check(`every gate has at least ${USERS_PER_GATE} generated road users`, shortUsers.length === 0,
    shortUsers.length ? shortUsers.map(g => g.GateName).join(', ') : `${[...usersPerGate.values()].reduce((s, c) => s + c, 0)} users`);
  check(`every gate has at least ${ATTENDANTS_PER_GATE} active attendants`, shortAtt.length === 0,
    shortAtt.length ? shortAtt.map(g => g.GateName).join(', ') : `${[...attPerGate.values()].reduce((s, c) => s + c, 0)} attendants`);

  // ── Wallets ──
  const balanceMismatch = await n(
    `SELECT COUNT(*) FROM Accounts a
     WHERE a.AccountID IN ${GEN_ACCOUNTS}
       AND ROUND(a.Balance, 2) <> ROUND(
             COALESCE((SELECT SUM(t.Amount) FROM TopUps t WHERE t.AccountID = a.AccountID AND t.Status = 'Completed'), 0)
           - COALESCE((SELECT SUM(x.Amount) FROM Transactions x WHERE x.AccountID = a.AccountID AND x.Status = 'Completed'), 0), 2)`);
  check('wallet balance = top-ups − tolls paid, for every generated wallet', balanceMismatch === 0, `${balanceMismatch} mismatched`);
  const negative = await n(`SELECT COUNT(*) FROM Accounts WHERE AccountID IN ${GEN_ACCOUNTS} AND Balance < 0`);
  check('no wallet below zero', negative === 0, `${negative} negative`);

  // Running balance after every toll, in time order (top-ups before tolls at the same second).
  const events = await query(
    `SELECT AccountID, at, kind, Amount, Status, BalanceAfter FROM (
       SELECT t.AccountID, t.CreatedAt AS at, 0 AS kind, t.Amount, t.Status, NULL AS BalanceAfter, t.TopUpID AS id
         FROM TopUps t WHERE t.Status = 'Completed' AND t.AccountID IN ${GEN_ACCOUNTS}
       UNION ALL
       SELECT x.AccountID, x.TransactionDateTime, 1, x.Amount, x.Status, x.BalanceAfter, x.TransactionID
         FROM Transactions x WHERE x.AccountID IN ${GEN_ACCOUNTS}
     ) e ORDER BY AccountID, at, kind, id`);
  let chainErrors = 0; let wrongDeclines = 0; let acct = null; let bal = 0;
  for (const e of events) {
    if (e.AccountID !== acct) { acct = e.AccountID; bal = 0; }
    const amt = money(e.Amount);
    if (e.kind === 0) { bal += amt; continue; }
    if (e.Status === 'Completed') bal -= amt;
    else if (bal >= amt) wrongDeclines += 1;     // declined although the wallet could pay
    if (money(e.BalanceAfter) !== bal) chainErrors += 1;
  }
  check('balance recorded after each toll matches the running wallet balance', chainErrors === 0, `${chainErrors} of ${events.length} events wrong`);
  check('tolls are declined only when the wallet cannot pay', wrongDeclines === 0, `${wrongDeclines} wrong declines`);

  // ── Tariffs ──
  const walletTariff = await n(
    `SELECT COUNT(*) FROM Transactions x JOIN Vehicles v ON v.VehicleID = x.VehicleID
     LEFT JOIN TariffRates r ON r.GateID = x.GateID AND r.VehicleClass = COALESCE(x.VehicleClass, v.VehicleClass)
     WHERE x.AccountID IN ${GEN_ACCOUNTS} AND x.WaiverID IS NULL AND (r.Amount IS NULL OR x.Amount <> r.Amount)`);
  check('every wallet toll charged the gate tariff for its class', walletTariff === 0, `${walletTariff} wrong`);
  const cashTariff = await n(
    `SELECT COUNT(*) FROM CashTolls c LEFT JOIN TariffRates r ON r.GateID = c.GateID AND r.VehicleClass = c.VehicleClass
     WHERE c.Status = 'Confirmed' AND (r.Amount IS NULL OR c.Amount <> r.Amount OR c.AmountReceived < c.Amount)`);
  check('every cash toll charged the gate tariff and received at least that', cashTariff === 0, `${cashTariff} wrong`);
  const classMissing = await n(`SELECT COUNT(*) FROM Transactions WHERE AccountID IN ${GEN_ACCOUNTS} AND VehicleClass IS NULL`);
  check('every generated toll records the vehicle class', classMissing === 0, `${classMissing} missing`);
  const receipts = await n("SELECT COUNT(*) FROM CashTolls WHERE Status = 'Confirmed' AND (ReceiptNumber IS NULL OR ReceiptNumber NOT LIKE 'CASH-%')");
  check('every confirmed cash toll has a receipt number', receipts === 0, `${receipts} missing`);

  // ── Waivers ──
  const badWaived = await n(
    `SELECT COUNT(*) FROM Transactions x LEFT JOIN Waivers w ON w.WaiverID = x.WaiverID
     WHERE x.WaiverID IS NOT NULL AND (w.WaiverID IS NULL OR w.VehicleID <> x.VehicleID OR w.GateID <> x.GateID
       OR x.Amount <> 0 OR x.Status <> 'Completed' OR x.TransactionDateTime < w.ValidFrom OR x.TransactionDateTime >= w.ValidTo
       OR (w.Status = 'Revoked' AND x.TransactionDateTime >= w.RevokedAt))`);
  check('every waived toll is K0, at the waiver\'s vehicle and gate, within its validity', badWaived === 0, `${badWaived} wrong`);
  const missedWaivers = await n(
    `SELECT COUNT(*) FROM Transactions x JOIN Waivers w ON w.VehicleID = x.VehicleID AND w.GateID = x.GateID AND w.Status = 'Active'
     WHERE x.WaiverID IS NULL AND x.TransactionDateTime >= w.ValidFrom AND x.TransactionDateTime < w.ValidTo`);
  check('no vehicle was charged while it had an active waiver at that gate', missedWaivers === 0, `${missedWaivers} charged`);
  const badAwards = await n(
    `SELECT COUNT(*) FROM Waivers w
     WHERE w.TripsAtAward < ${WAIVER_RULE.tripThreshold}
        OR (SELECT COUNT(*) FROM Transactions x WHERE x.VehicleID = w.VehicleID AND x.GateID = w.GateID AND x.Status = 'Completed'
              AND x.WaiverID IS NULL AND x.TransactionDateTime > w.ValidFrom - INTERVAL ${WAIVER_RULE.windowDays} DAY AND x.TransactionDateTime <= w.ValidFrom)
         + (SELECT COUNT(*) FROM CashTolls c WHERE c.VehicleID = w.VehicleID AND c.GateID = w.GateID AND c.Status = 'Confirmed'
              AND c.ResolvedAt > w.ValidFrom - INTERVAL ${WAIVER_RULE.windowDays} DAY AND c.ResolvedAt <= w.ValidFrom) < ${WAIVER_RULE.tripThreshold}`);
  const waiverCount = await n('SELECT COUNT(*) FROM Waivers');
  check(`every waiver was awarded at ${WAIVER_RULE.tripThreshold}+ paid trips in ${WAIVER_RULE.windowDays} days`, badAwards === 0, `${badAwards} of ${waiverCount} not eligible`);
  const overlap = await n(
    `SELECT COUNT(*) FROM Waivers a JOIN Waivers b ON a.VehicleID = b.VehicleID AND a.GateID = b.GateID AND a.WaiverID < b.WaiverID
     WHERE a.Status = 'Active' AND b.Status = 'Active' AND b.ValidFrom < a.ValidTo AND a.ValidFrom < b.ValidTo`);
  check('no vehicle holds two overlapping waivers at one gate', overlap === 0, `${overlap} overlaps`);

  // ── Attendants and shifts ──
  const badTxShift = await n(
    `SELECT COUNT(*) FROM Transactions x JOIN Shifts s ON s.ShiftID = x.ShiftID
     WHERE s.GateID <> x.GateID OR s.AttendantID <> x.AttendantID
        OR x.TransactionDateTime < s.ClockIn OR x.TransactionDateTime > COALESCE(s.ClockOut, NOW())`);
  check('wallet tolls are credited to an attendant on duty at that gate at that time', badTxShift === 0, `${badTxShift} wrong`);
  const badCashShift = await n(
    `SELECT COUNT(*) FROM CashTolls c JOIN Shifts s ON s.ShiftID = c.ShiftID
     WHERE s.GateID <> c.GateID OR s.AttendantID <> c.AttendantID
        OR c.ResolvedAt < s.ClockIn OR c.ResolvedAt > COALESCE(s.ClockOut, NOW())`);
  check('cash tolls were taken by an attendant on duty at that gate', badCashShift === 0, `${badCashShift} wrong`);
  const overlapShift = await n(
    `SELECT COUNT(*) FROM Shifts a JOIN Shifts b ON a.AttendantID = b.AttendantID AND a.ShiftID < b.ShiftID
     WHERE b.ClockIn < COALESCE(a.ClockOut, NOW()) AND a.ClockIn < COALESCE(b.ClockOut, NOW())`);
  check('no attendant works two overlapping shifts', overlapShift === 0, `${overlapShift} overlaps`);
  const future = await n(
    `SELECT (SELECT COUNT(*) FROM Transactions WHERE TransactionDateTime > NOW())
          + (SELECT COUNT(*) FROM CashTolls WHERE ResolvedAt > NOW())
          + (SELECT COUNT(*) FROM TopUps WHERE CreatedAt > NOW())`);
  check('nothing is dated in the future', future === 0, `${future} future rows`);

  // ── Revenue split ──
  const [rev] = await query(
    `SELECT (SELECT COALESCE(SUM(Amount), 0) FROM Transactions WHERE Status = 'Completed') AS wallet,
            (SELECT COALESCE(SUM(Amount), 0) FROM CashTolls WHERE Status = 'Confirmed') AS cash,
            (SELECT COALESCE(SUM(Amount), 0) FROM Transactions WHERE Status = 'Completed' AND ShiftID IS NOT NULL) AS walletOnShift,
            (SELECT COALESCE(SUM(Amount), 0) FROM Transactions WHERE Status = 'Completed' AND ShiftID IS NULL) AS walletNoShift`);
  const wallet = parseFloat(rev.wallet); const cash = parseFloat(rev.cash);
  const byGate = await query(
    `SELECT g.GateID,
            (SELECT COALESCE(SUM(Amount), 0) FROM Transactions x WHERE x.GateID = g.GateID AND x.Status = 'Completed')
          + (SELECT COALESCE(SUM(Amount), 0) FROM CashTolls c WHERE c.GateID = g.GateID AND c.Status = 'Confirmed') AS total
     FROM TollGates g`);
  const gateTotal = byGate.reduce((s, r) => s + parseFloat(r.total), 0);
  check('per-gate revenue adds up to the network total', money(gateTotal) === money(wallet + cash),
    `gates K${gateTotal.toFixed(2)} vs network K${(wallet + cash).toFixed(2)}`);
  check('wallet revenue = credited to shifts + collected with no attendant on duty',
    money(rev.walletOnShift) + money(rev.walletNoShift) === money(wallet));
  const walletShare = wallet / (wallet + cash);
  check('revenue is split between wallet and cash (each 20–80%)', walletShare >= 0.2 && walletShare <= 0.8,
    `wallet K${wallet.toFixed(2)} (${(walletShare * 100).toFixed(1)}%) · cash K${cash.toFixed(2)} (${((1 - walletShare) * 100).toFixed(1)}%)`);

  // ── Waiver standing today ──
  const [standing] = await query(
    `SELECT COUNT(*) AS pairs, SUM(trips >= ${WAIVER_RULE.tripThreshold}) AS eligible FROM (
       SELECT VehicleID, GateID, COUNT(*) AS trips FROM (
         SELECT VehicleID, GateID FROM Transactions WHERE Status = 'Completed' AND WaiverID IS NULL
           AND TransactionDateTime >= NOW() - INTERVAL ${WAIVER_RULE.windowDays} DAY
         UNION ALL
         SELECT VehicleID, GateID FROM CashTolls WHERE Status = 'Confirmed' AND VehicleID IS NOT NULL
           AND ResolvedAt >= NOW() - INTERVAL ${WAIVER_RULE.windowDays} DAY) x
       GROUP BY VehicleID, GateID HAVING trips >= ${WAIVER_RULE.approachingFrom}) f`);
  const activeNow = await n("SELECT COUNT(*) FROM Waivers WHERE Status = 'Active' AND ValidFrom <= NOW() AND ValidTo > NOW()");
  check('some road users have triggered a waiver', waiverCount > 0,
    `${waiverCount} awarded in total, ${activeNow} active now, ${Number(standing.eligible) || 0} vehicles eligible today, ${Number(standing.pairs) - (Number(standing.eligible) || 0)} approaching`);

  const failed = results.filter(r => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(`Error: ${e.message}`); process.exit(2); });
