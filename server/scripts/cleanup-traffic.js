/*
 * Removes everything the traffic generator created: generated road users with
 * their wallets, vehicles, trips, top-ups, waivers and notifications, and
 * generated attendants with their shifts and cash tolls. Real accounts are not
 * touched; real wallet tolls that were credited to a generated attendant's
 * shift keep their record but lose that attribution.
 *
 * Usage (from server/):
 *   node scripts/cleanup-traffic.js
 *   ENV_FILE=.env.live CONFIRM_REMOTE=yes node scripts/cleanup-traffic.js
 */
const { EMAIL_LIKE, connect } = require('./lib/loadtest');

async function cleanup(db) {
  const { query } = db;
  const users = `(SELECT UserID FROM Users WHERE Email LIKE '${EMAIL_LIKE}')`;
  const accounts = `(SELECT AccountID FROM Accounts WHERE UserID IN ${users})`;
  const vehicles = `(SELECT VehicleID FROM Vehicles WHERE UserID IN ${users})`;
  const attendants = `(SELECT AttendantID FROM Attendants WHERE Email LIKE '${EMAIL_LIKE}')`;
  // MySQL cannot read and delete from the same table in one statement, so the
  // ID lists are materialised first.
  const ids = async (sql) => (await query(sql)).map(r => Object.values(r)[0]);
  const userIds = await ids(users.slice(1, -1));
  const accountIds = await ids(accounts.slice(1, -1));
  const vehicleIds = await ids(vehicles.slice(1, -1));
  const attendantIds = await ids(attendants.slice(1, -1));
  const shiftIds = attendantIds.length
    ? await ids(`SELECT ShiftID FROM Shifts WHERE AttendantID IN (${attendantIds.join(',')})`) : [];
  const list = (a) => a.join(',');
  const steps = [];
  const run = async (label, sql, arr) => {
    if (!arr.length) { steps.push([label, 0]); return; }
    let affected = 0;
    // Delete in slices so very large ID lists stay within statement limits.
    for (let i = 0; i < arr.length; i += 2000) {
      const r = await query(sql.replace('??', list(arr.slice(i, i + 2000))));
      affected += r.affectedRows || 0;
    }
    steps.push([label, affected]);
  };
  await run('Transactions (generated wallets)', 'DELETE FROM Transactions WHERE AccountID IN (??)', accountIds);
  await run('Transactions attributed to generated shifts (attribution cleared)',
    'UPDATE Transactions SET AttendantID = NULL, ShiftID = NULL WHERE ShiftID IN (??)', shiftIds);
  await run('Cash tolls (generated attendants)', 'DELETE FROM CashTolls WHERE AttendantID IN (??)', attendantIds);
  await run('Cash tolls (generated vehicles)', 'DELETE FROM CashTolls WHERE VehicleID IN (??)', vehicleIds);
  await run('Waivers', 'DELETE FROM Waivers WHERE VehicleID IN (??)', vehicleIds);
  await run('Top-ups', 'DELETE FROM TopUps WHERE AccountID IN (??)', accountIds);
  await run('Notifications', 'DELETE FROM Notifications WHERE UserID IN (??)', userIds);
  await run('Shifts', 'DELETE FROM Shifts WHERE AttendantID IN (??)', attendantIds);
  await run('Vehicles', 'DELETE FROM Vehicles WHERE VehicleID IN (??)', vehicleIds);
  await run('Accounts', 'DELETE FROM Accounts WHERE AccountID IN (??)', accountIds);
  await run('Users', 'DELETE FROM Users WHERE UserID IN (??)', userIds);
  await run('Attendants', 'DELETE FROM Attendants WHERE AttendantID IN (??)', attendantIds);
  await require('./lib/loadtest').analyzeTables(db.queryRaw);
  return steps;
}

module.exports = { cleanup };

if (require.main === module) {
  (async () => {
    const db = connect({ write: true });
    const steps = await cleanup(db);
    for (const [label, n] of steps) console.log(`${String(n).padStart(8)}  ${label}`);
    console.log('Cleanup complete.');
    process.exit(0);
  })().catch((e) => { console.error(e.message); process.exit(1); });
}
