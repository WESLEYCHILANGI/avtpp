const jwt = require('jsonwebtoken');
const { query } = require('../config/database');
require('dotenv').config();

/**
 * Toll Attendant Authentication Middleware
 *
 * Verifies an attendant JWT and checks that the shift it was issued for is
 * still open. Closing a shift (logout, admin clock-out or auto clock-out)
 * therefore ends the attendant's session immediately, even though the token
 * itself has not expired. Each authenticated request also records the shift's
 * last activity, which is used to close abandoned shifts accurately.
 */
async function authenticateAttendant(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access denied. No attendant token provided.' });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }
    return res.status(403).json({ error: 'Invalid attendant token.' });
  }

  if (!decoded.isAttendant || !decoded.attendantId || !decoded.shiftId) {
    return res.status(403).json({ error: 'Access denied. Toll attendant privileges required.' });
  }

  try {
    const shifts = await query(
      `SELECT s.ShiftID, s.ClockOut, a.IsActive
       FROM Shifts s JOIN Attendants a ON a.AttendantID = s.AttendantID
       WHERE s.ShiftID = ? AND s.AttendantID = ?`,
      [decoded.shiftId, decoded.attendantId]
    );
    if (shifts.length === 0 || shifts[0].ClockOut) {
      return res.status(401).json({ error: 'Your shift has ended. Please sign in to start a new shift.' });
    }
    if (!shifts[0].IsActive) {
      return res.status(403).json({ error: 'Attendant account has been deactivated.' });
    }
    await query('UPDATE Shifts SET LastActivity = NOW() WHERE ShiftID = ?', [decoded.shiftId]);
  } catch (err) {
    console.error('Attendant auth error:', err);
    return res.status(500).json({ error: 'Failed to verify attendant session.' });
  }

  req.attendant = decoded;
  next();
}

module.exports = { authenticateAttendant };
