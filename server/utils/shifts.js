const { query } = require('../config/database');

// A shift with no attendant activity for this long is treated as abandoned
// (e.g. the browser was closed without signing out) and is closed at the time
// of its last recorded activity, so hours worked are not overstated.
const IDLE_HOURS = Math.max(parseFloat(process.env.SHIFT_IDLE_HOURS || '12') || 12, 1);

// Per-shift statistics, split by payment method:
//  - online: wallet tolls charged at the gate while the attendant was on duty
//    (Transactions.ShiftID, set automatically when the account is charged)
//  - cash:   cash tolls the attendant confirmed (CashTolls)
const SHIFT_SUMMARY_SQL = `
  SELECT s.ShiftID, s.AttendantID, s.GateID, s.ClockIn, s.ClockOut, s.ClockOutType, s.LastActivity,
         a.FirstName, a.LastName, a.EmployeeNumber, g.GateName, g.Location,
         TIMESTAMPDIFF(MINUTE, s.ClockIn, COALESCE(s.ClockOut, NOW())) AS durationMinutes,
         (SELECT COUNT(*) FROM Transactions t WHERE t.ShiftID = s.ShiftID AND t.Status = 'Completed') AS onlineCount,
         (SELECT COALESCE(SUM(t.Amount), 0) FROM Transactions t WHERE t.ShiftID = s.ShiftID AND t.Status = 'Completed') AS onlineCollected,
         (SELECT COUNT(*) FROM Transactions t WHERE t.ShiftID = s.ShiftID AND t.Status = 'Failed') AS failedCount,
         (SELECT COUNT(*) FROM CashTolls c WHERE c.ShiftID = s.ShiftID AND c.Status = 'Confirmed') AS cashCount,
         (SELECT COALESCE(SUM(c.Amount), 0) FROM CashTolls c WHERE c.ShiftID = s.ShiftID AND c.Status = 'Confirmed') AS cashCollected,
         (SELECT COUNT(*) FROM CashTolls c WHERE c.ShiftID = s.ShiftID AND c.Status = 'Cancelled') AS cancelledCount,
         (SELECT COUNT(*) FROM CashTolls c WHERE c.ShiftID = s.ShiftID AND c.Status IN ('Initiated', 'Processing')) AS pendingCount
  FROM Shifts s
  JOIN Attendants a ON a.AttendantID = s.AttendantID
  JOIN TollGates g ON g.GateID = s.GateID
`;

function formatShift(row) {
  const onlineCollected = parseFloat(row.onlineCollected) || 0;
  const cashCollected = parseFloat(row.cashCollected) || 0;
  return {
    ...row,
    onlineCollected,
    cashCollected,
    collected: onlineCollected + cashCollected,
    completedCount: Number(row.onlineCount) + Number(row.cashCount),
    isOpen: !row.ClockOut,
  };
}

async function getShiftSummary(shiftId) {
  const rows = await query(`${SHIFT_SUMMARY_SQL} WHERE s.ShiftID = ?`, [shiftId]);
  return rows.length ? formatShift(rows[0]) : null;
}

// The attendant on duty at a gate, to whom an online toll charged there is
// credited. With several attendants on duty at one gate, the most recently
// active one is chosen. Shifts idle past the abandonment limit are ignored.
// Pass `conn` when the caller already holds a pooled connection: asking the
// pool for a second one while holding the first deadlocks once every
// connection is held by a request waiting for another (a burst of tolls).
async function findOnDutyShift(gateId, conn = null) {
  const sql = `SELECT ShiftID, AttendantID FROM Shifts
     WHERE GateID = ? AND ClockOut IS NULL AND LastActivity >= (NOW() - INTERVAL ? HOUR)
     ORDER BY LastActivity DESC LIMIT 1`;
  const params = [gateId, IDLE_HOURS];
  const rows = conn ? (await conn.execute(sql, params))[0] : await query(sql, params);
  return rows[0] ? { shiftId: rows[0].ShiftID, attendantId: rows[0].AttendantID } : {};
}

// Clock a shift out. `at` (a Date) back-dates the clock-out, used for
// abandoned shifts; otherwise the current time is used. Cash tolls still
// awaiting confirmation are cancelled, because no one is left to confirm them.
async function closeShift(shiftId, type, at = null) {
  const result = at
    ? await query('UPDATE Shifts SET ClockOut = ?, ClockOutType = ? WHERE ShiftID = ? AND ClockOut IS NULL', [at, type, shiftId])
    : await query('UPDATE Shifts SET ClockOut = NOW(), ClockOutType = ? WHERE ShiftID = ? AND ClockOut IS NULL', [type, shiftId]);
  await query(
    "UPDATE CashTolls SET Status = 'Cancelled', ResolvedAt = NOW(), Note = ? WHERE ShiftID = ? AND Status = 'Initiated'",
    ['Shift ended before cash was confirmed', shiftId]
  );
  return result.affectedRows > 0;
}

async function closeStaleShifts() {
  const stale = await query(
    'SELECT ShiftID, LastActivity FROM Shifts WHERE ClockOut IS NULL AND LastActivity < (NOW() - INTERVAL ? HOUR)',
    [IDLE_HOURS]
  );
  for (const s of stale) {
    await closeShift(s.ShiftID, 'Auto', s.LastActivity);
  }
  return stale.length;
}

module.exports = { IDLE_HOURS, SHIFT_SUMMARY_SQL, formatShift, getShiftSummary, findOnDutyShift, closeShift, closeStaleShifts };
