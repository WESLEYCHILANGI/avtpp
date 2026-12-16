const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { query } = require('../config/database');
const { authenticateAdmin } = require('../middleware/adminAuth');
const { normalizeEmail } = require('../utils/normalize');
const { processGateScan } = require('./toll');
const { SHIFT_SUMMARY_SQL, formatShift, closeShift, closeStaleShifts, IDLE_HOURS } = require('../utils/shifts');
const { HEAVY_CLASSES, WAIVER_RULE, previousPeriod, waiverStanding, buildGatePerformance } = require('../utils/reportMetrics');

router.use(authenticateAdmin);

// ── POST /api/admin/gate-simulator ──
// Emulates a roadside device reading a plate at a gate. The scan runs on the
// server under the administrator's session, so the gate device key never
// leaves the server.
router.post('/gate-simulator', async (req, res) => {
  try {
    const result = await processGateScan(req.body.licencePlate, req.body.gateId);
    res.status(result.code).json(result.body);
  } catch (err) {
    console.error('Gate simulator error:', err);
    res.status(500).json({ error: 'Toll processing failed.' });
  }
});

// ── GET /api/admin/dashboard ──
// FR09: System-wide summary stats
router.get('/dashboard', async (req, res) => {
  try {
    const totalUsers = await query('SELECT COUNT(*) as count FROM Users');
    const activeUsers = await query('SELECT COUNT(*) as count FROM Users WHERE IsActive = TRUE');
    const totalVehicles = await query('SELECT COUNT(*) as count FROM Vehicles');
    const totalGates = await query('SELECT COUNT(*) as count FROM TollGates WHERE IsActive = TRUE');

    const todayRevenue = await query(
      "SELECT COALESCE(SUM(Amount), 0) as total FROM Transactions WHERE Status = 'Completed' AND DATE(TransactionDateTime) = CURDATE()"
    );
    const todayTransactions = await query(
      "SELECT COUNT(*) as count FROM Transactions WHERE DATE(TransactionDateTime) = CURDATE()"
    );
    const totalRevenue = await query(
      "SELECT COALESCE(SUM(Amount), 0) as total FROM Transactions WHERE Status = 'Completed'"
    );
    const totalTransactions = await query('SELECT COUNT(*) as count FROM Transactions');

    const monthlyRevenue = await query(
      "SELECT COALESCE(SUM(Amount), 0) as total FROM Transactions WHERE Status = 'Completed' AND MONTH(TransactionDateTime) = MONTH(CURDATE()) AND YEAR(TransactionDateTime) = YEAR(CURDATE())"
    );

    const recentTransactions = await query(
      `SELECT t.*, v.LicencePlate, g.GateName, u.FirstName, u.LastName
       FROM Transactions t
       JOIN Accounts a ON t.AccountID = a.AccountID
       JOIN Users u ON a.UserID = u.UserID
       JOIN Vehicles v ON t.VehicleID = v.VehicleID
       JOIN TollGates g ON t.GateID = g.GateID
       ORDER BY t.TransactionDateTime DESC LIMIT 10`
    );

    await closeStaleShifts();
    const attendantStats = await query(
      `SELECT (SELECT COUNT(*) FROM Attendants WHERE IsActive = TRUE) AS active,
              (SELECT COUNT(DISTINCT AttendantID) FROM Shifts WHERE ClockOut IS NULL) AS onDuty,
              (SELECT COALESCE(SUM(Amount), 0) FROM Transactions
                WHERE AttendantID IS NOT NULL AND Status = 'Completed' AND DATE(TransactionDateTime) = CURDATE()) AS onlineToday,
              (SELECT COALESCE(SUM(Amount), 0) FROM CashTolls
                WHERE Status = 'Confirmed' AND DATE(ResolvedAt) = CURDATE()) AS cashToday,
              (SELECT COUNT(*) FROM Transactions WHERE Status = 'Failed' AND DATE(TransactionDateTime) = CURDATE()) AS declinedToday,
              (SELECT COUNT(*) FROM CashTolls WHERE Status IN ('Initiated', 'Processing')) AS pendingCash`
    );
    const onlineToday = parseFloat(attendantStats[0].onlineToday);
    const cashToday = parseFloat(attendantStats[0].cashToday);

    res.json({
      attendants: {
        active: attendantStats[0].active,
        onDuty: attendantStats[0].onDuty,
        onlineToday,
        cashToday,
        collectedToday: onlineToday + cashToday,
      },
      attention: {
        declinedToday: Number(attendantStats[0].declinedToday),
        pendingCash: Number(attendantStats[0].pendingCash),
      },
      users: { total: totalUsers[0].count, active: activeUsers[0].count },
      vehicles: { total: totalVehicles[0].count },
      gates: { active: totalGates[0].count },
      revenue: {
        today: parseFloat(todayRevenue[0].total),
        monthly: parseFloat(monthlyRevenue[0].total),
        total: parseFloat(totalRevenue[0].total),
        currency: 'ZMW'
      },
      transactions: {
        today: todayTransactions[0].count,
        total: totalTransactions[0].count
      },
      recentTransactions
    });
  } catch (err) {
    console.error('Admin dashboard error:', err);
    res.status(500).json({ error: 'Failed to load dashboard data.' });
  }
});

// ── GATE MANAGEMENT (FR09, UC08) ──
router.get('/gates', async (req, res) => {
  try {
    const gates = await query('SELECT * FROM TollGates ORDER BY Province, GateName');
    res.json({ gates });
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve gates.' });
  }
});

router.post('/gates', async (req, res) => {
  try {
    const { gateName, location, route, province } = req.body;
    if (!gateName || !location || !route || !province) {
      return res.status(400).json({ error: 'All gate fields are required.' });
    }
    const result = await query(
      'INSERT INTO TollGates (GateName, Location, Route, Province) VALUES (?, ?, ?, ?)',
      [gateName, location, route, province]
    );
    res.status(201).json({ message: 'Toll gate added.', gateId: result.insertId });
  } catch (err) {
    res.status(500).json({ error: 'Failed to add gate.' });
  }
});

router.put('/gates/:id', async (req, res) => {
  try {
    const { gateName, location, route, province, isActive } = req.body;
    await query(
      'UPDATE TollGates SET GateName = COALESCE(?, GateName), Location = COALESCE(?, Location), Route = COALESCE(?, Route), Province = COALESCE(?, Province), IsActive = COALESCE(?, IsActive) WHERE GateID = ?',
      [gateName, location, route, province, isActive, req.params.id]
    );
    res.json({ message: 'Toll gate updated.' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update gate.' });
  }
});

// ── USER MANAGEMENT (UC10) ──
router.get('/users', async (req, res) => {
  try {
    const { page = 1, limit = 20, search } = req.query;
    // Bounded integers — inlined into the SQL (some MySQL servers reject
    // placeholder LIMIT/OFFSET in prepared statements). Safe: not user strings.
    const lim = Math.min(Math.max(parseInt(limit) || 20, 1), 100);
    const off = Math.max((parseInt(page) - 1) * lim, 0);

    let sql = 'SELECT UserID, FirstName, LastName, Email, PhoneNumber, DateRegistered, IsActive FROM Users';
    const params = [];

    if (search) {
      sql += ' WHERE FirstName LIKE ? OR LastName LIKE ? OR Email LIKE ?';
      const s = `%${search}%`;
      params.push(s, s, s);
    }

    const countResult = await query(sql.replace('SELECT UserID, FirstName, LastName, Email, PhoneNumber, DateRegistered, IsActive', 'SELECT COUNT(*) as total'), params);

    sql += ` ORDER BY DateRegistered DESC LIMIT ${lim} OFFSET ${off}`;

    const users = await query(sql, params);
    res.json({ users, total: countResult[0].total });
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve users.' });
  }
});

router.put('/users/:id', async (req, res) => {
  try {
    const { isActive } = req.body;
    await query('UPDATE Users SET IsActive = ? WHERE UserID = ?', [isActive, req.params.id]);
    res.json({ message: `User ${isActive ? 'activated' : 'suspended'}.` });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update user.' });
  }
});

// ── Admin Password Reset ──
// Allows admin to reset a user's password when they forget it
router.put('/users/:id/reset-password', async (req, res) => {
  try {
    const { newPassword } = req.body;
    if (!newPassword || newPassword.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }

    // Verify user exists
    const users = await query('SELECT UserID, Email FROM Users WHERE UserID = ?', [req.params.id]);
    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found.' });
    }

    // Hash the new password and update
    const salt = await bcrypt.genSalt(12);
    const hash = await bcrypt.hash(newPassword, salt);
    await query(
      'UPDATE Users SET PasswordHash = ?, FailedLoginAttempts = 0, LockedUntil = NULL WHERE UserID = ?',
      [hash, req.params.id]
    );

    res.json({ message: `Password reset for ${users[0].Email}.` });
  } catch (err) {
    console.error('Password reset error:', err);
    res.status(500).json({ error: 'Failed to reset password.' });
  }
});

// ── TARIFF MANAGEMENT (FR10) ──
router.get('/tariffs', async (req, res) => {
  try {
    const tariffs = await query(
      'SELECT tr.*, tg.GateName FROM TariffRates tr JOIN TollGates tg ON tr.GateID = tg.GateID ORDER BY tg.GateName, tr.VehicleClass'
    );
    res.json({ tariffs });
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve tariffs.' });
  }
});

router.put('/tariffs/:id', async (req, res) => {
  try {
    const { amount } = req.body;
    if (!amount || amount <= 0) {
      return res.status(400).json({ error: 'Valid amount required.' });
    }
    await query('UPDATE TariffRates SET Amount = ? WHERE TariffID = ?', [amount, req.params.id]);
    res.json({ message: 'Tariff updated.' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update tariff.' });
  }
});

// ── TOLL ATTENDANTS ──
router.get('/attendants', async (req, res) => {
  try {
    await closeStaleShifts();
    const attendants = await query(
      `SELECT a.AttendantID, a.EmployeeNumber, a.FirstName, a.LastName, a.Email, a.PhoneNumber,
              a.AssignedGateID, g.GateName, a.IsActive, a.DateCreated, a.LastLogin,
              (SELECT s.ShiftID FROM Shifts s WHERE s.AttendantID = a.AttendantID AND s.ClockOut IS NULL ORDER BY s.ClockIn DESC LIMIT 1) AS OpenShiftID,
              (SELECT s.ClockIn FROM Shifts s WHERE s.AttendantID = a.AttendantID AND s.ClockOut IS NULL ORDER BY s.ClockIn DESC LIMIT 1) AS OnShiftSince,
              (SELECT COALESCE(SUM(t.Amount), 0) FROM Transactions t
                WHERE t.AttendantID = a.AttendantID AND t.Status = 'Completed' AND DATE(t.TransactionDateTime) = CURDATE()) AS OnlineToday,
              (SELECT COALESCE(SUM(c.Amount), 0) FROM CashTolls c
                WHERE c.AttendantID = a.AttendantID AND c.Status = 'Confirmed' AND DATE(c.ResolvedAt) = CURDATE()) AS CashToday
       FROM Attendants a
       LEFT JOIN TollGates g ON g.GateID = a.AssignedGateID
       ORDER BY a.IsActive DESC, a.LastName, a.FirstName`
    );
    res.json({
      attendants: attendants.map(a => {
        const online = parseFloat(a.OnlineToday) || 0;
        const cash = parseFloat(a.CashToday) || 0;
        return { ...a, OnlineToday: online, CashToday: cash, CollectedToday: online + cash };
      }),
    });
  } catch (err) {
    console.error('Get attendants error:', err);
    res.status(500).json({ error: 'Failed to retrieve attendants.' });
  }
});

router.post('/attendants', async (req, res) => {
  try {
    const { firstName, lastName, phone, employeeNumber, password } = req.body;
    const email = normalizeEmail(req.body.email);
    const gateId = req.body.gateId ? parseInt(req.body.gateId) : null;
    if (!firstName || !lastName || !email || !phone || !employeeNumber || !password || !gateId) {
      return res.status(400).json({ error: 'All attendant fields, including the assigned gate, are required.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    const gate = await query('SELECT GateID FROM TollGates WHERE GateID = ?', [gateId]);
    if (gate.length === 0) return res.status(400).json({ error: 'Assigned toll gate does not exist.' });
    const dup = await query('SELECT AttendantID FROM Attendants WHERE LOWER(Email) = ? OR EmployeeNumber = ?',
      [email, String(employeeNumber).trim()]);
    if (dup.length > 0) {
      return res.status(409).json({ error: 'An attendant with this email or employee number already exists.' });
    }
    const hash = await bcrypt.hash(password, 12);
    const result = await query(
      'INSERT INTO Attendants (EmployeeNumber, FirstName, LastName, Email, PasswordHash, PhoneNumber, AssignedGateID) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [String(employeeNumber).trim(), firstName.trim(), lastName.trim(), email, hash, phone.trim(), gateId]
    );
    res.status(201).json({ message: 'Toll attendant created.', attendantId: result.insertId });
  } catch (err) {
    console.error('Create attendant error:', err);
    res.status(500).json({ error: 'Failed to create attendant.' });
  }
});

router.put('/attendants/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = await query('SELECT * FROM Attendants WHERE AttendantID = ?', [id]);
    if (existing.length === 0) return res.status(404).json({ error: 'Attendant not found.' });
    const cur = existing[0];

    const firstName = req.body.firstName?.trim() || cur.FirstName;
    const lastName = req.body.lastName?.trim() || cur.LastName;
    const phone = req.body.phone?.trim() || cur.PhoneNumber;
    const gateId = req.body.gateId !== undefined ? (req.body.gateId ? parseInt(req.body.gateId) : null) : cur.AssignedGateID;
    const isActive = req.body.isActive !== undefined ? Boolean(req.body.isActive) : Boolean(cur.IsActive);
    if (gateId) {
      const gate = await query('SELECT GateID FROM TollGates WHERE GateID = ?', [gateId]);
      if (gate.length === 0) return res.status(400).json({ error: 'Assigned toll gate does not exist.' });
    }

    await query(
      'UPDATE Attendants SET FirstName = ?, LastName = ?, PhoneNumber = ?, AssignedGateID = ?, IsActive = ? WHERE AttendantID = ?',
      [firstName, lastName, phone, gateId, isActive, id]
    );

    // Deactivating an attendant, or moving them to another gate, ends any open
    // shift: the shift belongs to the gate it was started at.
    let shiftClosed = false;
    if (!isActive || gateId !== cur.AssignedGateID) {
      const open = await query('SELECT ShiftID FROM Shifts WHERE AttendantID = ? AND ClockOut IS NULL', [id]);
      for (const s of open) { if (await closeShift(s.ShiftID, 'Admin')) shiftClosed = true; }
    }
    res.json({ message: 'Attendant updated.' + (shiftClosed ? ' Their open shift was clocked out.' : ''), shiftClosed });
  } catch (err) {
    console.error('Update attendant error:', err);
    res.status(500).json({ error: 'Failed to update attendant.' });
  }
});

router.put('/attendants/:id/reset-password', async (req, res) => {
  try {
    const { newPassword } = req.body;
    if (!newPassword || newPassword.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    const hash = await bcrypt.hash(newPassword, 12);
    const result = await query(
      'UPDATE Attendants SET PasswordHash = ?, FailedLoginAttempts = 0, LockedUntil = NULL WHERE AttendantID = ?',
      [hash, parseInt(req.params.id)]
    );
    if (result.affectedRows === 0) return res.status(404).json({ error: 'Attendant not found.' });
    res.json({ message: 'Attendant password reset.' });
  } catch (err) {
    console.error('Reset attendant password error:', err);
    res.status(500).json({ error: 'Failed to reset password.' });
  }
});

// ── ATTENDANT SHIFTS (clock-in / clock-out log) ──
router.get('/shifts', async (req, res) => {
  try {
    await closeStaleShifts();
    const { dateFrom, dateTo, attendantId, gateId, status } = req.query;
    let sql = `${SHIFT_SUMMARY_SQL} WHERE 1=1`;
    const params = [];
    if (dateFrom) { sql += ' AND s.ClockIn >= ?'; params.push(dateFrom); }
    if (dateTo) { sql += ' AND s.ClockIn <= ?'; params.push(dateTo + ' 23:59:59'); }
    if (attendantId) { sql += ' AND s.AttendantID = ?'; params.push(parseInt(attendantId)); }
    if (gateId) { sql += ' AND s.GateID = ?'; params.push(parseInt(gateId)); }
    if (status === 'open') sql += ' AND s.ClockOut IS NULL';
    if (status === 'closed') sql += ' AND s.ClockOut IS NOT NULL';
    sql += ' ORDER BY s.ClockIn DESC LIMIT 500';

    const shifts = (await query(sql, params)).map(formatShift);
    const totals = shifts.reduce((t, s) => ({
      shifts: t.shifts + 1,
      open: t.open + (s.isOpen ? 1 : 0),
      minutes: t.minutes + (s.durationMinutes || 0),
      completed: t.completed + s.completedCount,
      online: t.online + s.onlineCollected,
      cash: t.cash + s.cashCollected,
      collected: t.collected + s.collected,
    }), { shifts: 0, open: 0, minutes: 0, completed: 0, online: 0, cash: 0, collected: 0 });
    res.json({ shifts, totals, idleHours: IDLE_HOURS });
  } catch (err) {
    console.error('Get shifts error:', err);
    res.status(500).json({ error: 'Failed to retrieve shifts.' });
  }
});

router.post('/shifts/:id/clock-out', async (req, res) => {
  try {
    const closed = await closeShift(parseInt(req.params.id), 'Admin');
    if (!closed) return res.status(409).json({ error: 'Shift not found or already clocked out.' });
    res.json({ message: 'Attendant clocked out.' });
  } catch (err) {
    console.error('Admin clock-out error:', err);
    res.status(500).json({ error: 'Failed to clock out shift.' });
  }
});

// ── DAILY COLLECTIONS BY ATTENDANT ──
// One row per attendant per day (the day a shift was clocked in), summing that
// attendant's shifts: hours worked and the tolls they confirmed.
router.get('/attendant-collections', async (req, res) => {
  try {
    await closeStaleShifts();
    const { dateFrom, dateTo, gateId } = req.query;
    let inner = `${SHIFT_SUMMARY_SQL} WHERE 1=1`;
    const params = [];
    if (dateFrom) { inner += ' AND s.ClockIn >= ?'; params.push(dateFrom); }
    if (dateTo) { inner += ' AND s.ClockIn <= ?'; params.push(dateTo + ' 23:59:59'); }
    if (gateId) { inner += ' AND s.GateID = ?'; params.push(parseInt(gateId)); }

    const rows = await query(
      `SELECT DATE_FORMAT(x.ClockIn, '%Y-%m-%d') AS day, x.AttendantID, x.FirstName, x.LastName, x.EmployeeNumber,
              GROUP_CONCAT(DISTINCT x.GateName ORDER BY x.GateName SEPARATOR ', ') AS gates,
              COUNT(*) AS shifts, MIN(x.ClockIn) AS firstClockIn, MAX(x.ClockOut) AS lastClockOut,
              SUM(x.ClockOut IS NULL) AS openShifts,
              SUM(x.durationMinutes) AS minutesWorked,
              SUM(x.onlineCount) AS onlineCount, SUM(x.onlineCollected) AS onlineCollected,
              SUM(x.cashCount) AS cashCount, SUM(x.cashCollected) AS cashCollected,
              SUM(x.failedCount) AS failedCount, SUM(x.cancelledCount) AS cancelledCount
       FROM (${inner}) x
       GROUP BY DATE_FORMAT(x.ClockIn, '%Y-%m-%d'), x.AttendantID, x.FirstName, x.LastName, x.EmployeeNumber
       ORDER BY day DESC, x.LastName, x.FirstName`,
      params
    );
    const collections = rows.map(r => {
      const onlineCollected = parseFloat(r.onlineCollected) || 0;
      const cashCollected = parseFloat(r.cashCollected) || 0;
      return {
        ...r,
        shifts: Number(r.shifts), openShifts: Number(r.openShifts), minutesWorked: Number(r.minutesWorked),
        onlineCount: Number(r.onlineCount), cashCount: Number(r.cashCount),
        completedCount: Number(r.onlineCount) + Number(r.cashCount),
        failedCount: Number(r.failedCount), cancelledCount: Number(r.cancelledCount),
        onlineCollected, cashCollected, collected: onlineCollected + cashCollected,
      };
    });
    const total = collections.reduce((t, r) => t + r.collected, 0);
    const online = collections.reduce((t, r) => t + r.onlineCollected, 0);
    const cash = collections.reduce((t, r) => t + r.cashCollected, 0);
    res.json({ collections, total, online, cash });
  } catch (err) {
    console.error('Attendant collections error:', err);
    res.status(500).json({ error: 'Failed to retrieve attendant collections.' });
  }
});

// ── TRANSACTION LOG (wallet + cash, read-only) ──
// One list across both payment methods for the operator Transactions screen.
const TX_LOG_SQL = `
  SELECT 'wallet' AS method, t.TransactionID AS refId,
         CONCAT('TX-', LPAD(t.TransactionID, 6, '0')) AS receipt,
         t.TransactionDateTime AS at, v.LicencePlate AS plate, v.VehicleClass AS vehicleClass,
         v.Make AS make, v.Model AS model, t.GateID AS gateId, g.GateName AS gateName, g.Province AS province,
         t.Amount AS amount,
         CASE t.Status WHEN 'Completed' THEN 'Paid' WHEN 'Failed' THEN 'Declined' ELSE 'Pending' END AS status,
         t.BalanceAfter AS balanceAfter, CONCAT(u.FirstName, ' ', u.LastName) AS owner,
         t.AttendantID AS attendantId, CONCAT(a.FirstName, ' ', a.LastName) AS attendant,
         NULL AS amountReceived, NULL AS note
  FROM Transactions t
  JOIN Vehicles v ON v.VehicleID = t.VehicleID
  JOIN Users u ON u.UserID = v.UserID
  JOIN TollGates g ON g.GateID = t.GateID
  LEFT JOIN Attendants a ON a.AttendantID = t.AttendantID
  UNION ALL
  SELECT 'cash', c.CashTollID,
         COALESCE(c.ReceiptNumber, CONCAT('CT-', LPAD(c.CashTollID, 6, '0'))),
         COALESCE(c.ResolvedAt, c.InitiatedAt), c.LicencePlate, c.VehicleClass,
         v.Make, v.Model, c.GateID, g.GateName, g.Province,
         c.Amount,
         CASE c.Status WHEN 'Confirmed' THEN 'Paid' WHEN 'Cancelled' THEN 'Cancelled' ELSE 'Awaiting cash' END,
         NULL, CASE WHEN u.UserID IS NULL THEN NULL ELSE CONCAT(u.FirstName, ' ', u.LastName) END,
         c.AttendantID, CONCAT(a.FirstName, ' ', a.LastName),
         c.AmountReceived, c.Note
  FROM CashTolls c
  JOIN TollGates g ON g.GateID = c.GateID
  JOIN Attendants a ON a.AttendantID = c.AttendantID
  LEFT JOIN Vehicles v ON v.VehicleID = c.VehicleID
  LEFT JOIN Users u ON u.UserID = v.UserID
`;

router.get('/transactions', async (req, res) => {
  try {
    const { q, dateFrom, dateTo, gateId, method, status } = req.query;
    const lim = Math.min(Math.max(parseInt(req.query.limit) || 25, 1), 100);
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const off = (page - 1) * lim;

    let where = ' WHERE 1=1';
    const params = [];
    if (q && String(q).trim()) {
      const like = `%${String(q).trim().toUpperCase().replace(/\s+/g, ' ')}%`;
      where += ' AND (UPPER(x.plate) LIKE ? OR UPPER(x.receipt) LIKE ?)';
      params.push(like, like);
    }
    if (dateFrom) { where += ' AND x.at >= ?'; params.push(dateFrom); }
    if (dateTo) { where += ' AND x.at <= ?'; params.push(`${dateTo} 23:59:59`); }
    if (gateId) { where += ' AND x.gateId = ?'; params.push(parseInt(gateId)); }
    if (method === 'wallet' || method === 'cash') { where += ' AND x.method = ?'; params.push(method); }
    if (['Paid', 'Declined', 'Awaiting cash', 'Cancelled'].includes(status)) { where += ' AND x.status = ?'; params.push(status); }

    const count = await query(`SELECT COUNT(*) AS total FROM (${TX_LOG_SQL}) x${where}`, params);
    const rows = await query(
      `SELECT * FROM (${TX_LOG_SQL}) x${where} ORDER BY x.at DESC, x.refId DESC LIMIT ${lim} OFFSET ${off}`,
      params
    );
    const total = Number(count[0].total);
    res.json({
      transactions: rows.map(r => ({
        ...r,
        amount: parseFloat(r.amount) || 0,
        balanceAfter: r.balanceAfter != null ? parseFloat(r.balanceAfter) : null,
        amountReceived: r.amountReceived != null ? parseFloat(r.amountReceived) : null,
      })),
      pagination: { page, limit: lim, total, totalPages: Math.max(1, Math.ceil(total / lim)) },
    });
  } catch (err) {
    console.error('Transaction log error:', err);
    res.status(500).json({ error: 'Failed to load transactions.' });
  }
});

// ── Analytics helpers ──
// Day-by-day wallet and cash revenue for a date range (default: the last 30
// days ending today). Every day in the range is present, so charts have no gaps.
async function dailySeries({ dateFrom, dateTo, gateId }) {
  const [{ today }] = await query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS today");
  const iso = (d) => d.toISOString().slice(0, 10);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(dateTo || '') ? dateTo : today;
  let from = /^\d{4}-\d{2}-\d{2}$/.test(dateFrom || '') ? dateFrom : null;
  if (!from) {
    const d = new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 29); from = iso(d);
  }
  // Cap at one year of daily points.
  const maxFrom = new Date(`${to}T00:00:00Z`); maxFrom.setUTCDate(maxFrom.getUTCDate() - 365);
  if (new Date(`${from}T00:00:00Z`) < maxFrom) from = iso(maxFrom);

  const gateSql = gateId ? ' AND GateID = ?' : '';
  const gateParam = gateId ? [parseInt(gateId)] : [];
  const wallet = await query(
    `SELECT DATE_FORMAT(TransactionDateTime, '%Y-%m-%d') AS day,
            SUM(CASE WHEN Status = 'Completed' THEN Amount ELSE 0 END) AS walletRevenue,
            SUM(Status = 'Completed') AS completed, SUM(Status = 'Failed') AS failed
     FROM Transactions
     WHERE TransactionDateTime >= ? AND TransactionDateTime <= ?${gateSql}
     GROUP BY day`,
    [from, `${to} 23:59:59`, ...gateParam]
  );
  const cash = await query(
    `SELECT DATE_FORMAT(ResolvedAt, '%Y-%m-%d') AS day, SUM(Amount) AS cashRevenue, COUNT(*) AS cashCount
     FROM CashTolls
     WHERE Status = 'Confirmed' AND ResolvedAt >= ? AND ResolvedAt <= ?${gateSql}
     GROUP BY day`,
    [from, `${to} 23:59:59`, ...gateParam]
  );
  const byDay = new Map();
  for (let d = new Date(`${from}T00:00:00Z`); iso(d) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    byDay.set(iso(d), { day: iso(d), walletRevenue: 0, cashRevenue: 0, completed: 0, failed: 0, cashCount: 0 });
  }
  for (const w of wallet) {
    const row = byDay.get(w.day);
    if (row) Object.assign(row, { walletRevenue: parseFloat(w.walletRevenue) || 0, completed: Number(w.completed), failed: Number(w.failed) });
  }
  for (const c of cash) {
    const row = byDay.get(c.day);
    if (row) Object.assign(row, { cashRevenue: parseFloat(c.cashRevenue) || 0, cashCount: Number(c.cashCount) });
  }
  return { from, to, days: [...byDay.values()] };
}

// Online (wallet, credited while on duty) and cash collections per attendant.
async function collectionsByAttendant({ dateFrom, dateTo, gateId }) {
  const where = (dateCol) => {
    let sql = ''; const p = [];
    if (dateFrom) { sql += ` AND ${dateCol} >= ?`; p.push(dateFrom); }
    if (dateTo) { sql += ` AND ${dateCol} <= ?`; p.push(dateTo + ' 23:59:59'); }
    if (gateId) { sql += ' AND x.GateID = ?'; p.push(parseInt(gateId)); }
    return { sql, p };
  };
  const w = where('x.TransactionDateTime');
  const c = where('x.ResolvedAt');
  const online = await query(
    `SELECT x.AttendantID, COUNT(*) AS n, SUM(x.Amount) AS amount FROM Transactions x
     WHERE x.AttendantID IS NOT NULL AND x.Status = 'Completed'${w.sql} GROUP BY x.AttendantID`, w.p);
  const cash = await query(
    `SELECT x.AttendantID, COUNT(*) AS n, SUM(x.Amount) AS amount FROM CashTolls x
     WHERE x.Status = 'Confirmed'${c.sql} GROUP BY x.AttendantID`, c.p);
  const people = await query('SELECT AttendantID, FirstName, LastName, EmployeeNumber FROM Attendants');
  const rows = new Map(people.map(a => [a.AttendantID, {
    attendantId: a.AttendantID, name: `${a.FirstName} ${a.LastName}`, employeeNumber: a.EmployeeNumber,
    onlineCount: 0, online: 0, cashCount: 0, cash: 0,
  }]));
  for (const o of online) { const r = rows.get(o.AttendantID); if (r) { r.onlineCount = Number(o.n); r.online = parseFloat(o.amount) || 0; } }
  for (const k of cash) { const r = rows.get(k.AttendantID); if (r) { r.cashCount = Number(k.n); r.cash = parseFloat(k.amount) || 0; } }
  return [...rows.values()]
    .map(r => ({ ...r, total: r.online + r.cash }))
    .filter(r => r.total > 0)
    .sort((a, b) => b.total - a.total);
}

// ── Report helpers: gate performance, class revenue, hourly profile ──
const VEHICLE_CLASSES = ['Class1_Motorcycle', 'Class2_LightVehicle', 'Class3_Minibus', 'Class4_HeavyBus', 'Class5_LightTruck', 'Class6_HeavyTruck'];
// Class recorded on the transaction at charge time. Rows from before the
// column existed are backfilled at startup (config/database.js), so report
// queries read one table instead of joining Vehicles for every row.
const TX_CLASS = 't.VehicleClass';
const HEAVY_IN = HEAVY_CLASSES.map(c => `'${c}'`).join(', ');

function rangeWhere(dateCol, from, to, gateCol, gateId) {
  let sql = ''; const p = [];
  if (from) { sql += ` AND ${dateCol} >= ?`; p.push(from); }
  if (to) { sql += ` AND ${dateCol} <= ?`; p.push(`${to} 23:59:59`); }
  if (gateCol && gateId) { sql += ` AND ${gateCol} = ?`; p.push(parseInt(gateId)); }
  return { sql, p };
}

// Wallet and cash aggregates per gate for one period. Never filtered by gate:
// the ranking always covers the whole network so a single gate can be compared.
async function gateAggregates(from, to) {
  const w = rangeWhere('t.TransactionDateTime', from, to);
  const walletQuery = query(
    `SELECT t.GateID,
            SUM(t.Status = 'Completed') AS completed,
            SUM(t.Status = 'Failed') AS failed,
            SUM(t.Status = 'Completed' AND t.WaiverID IS NOT NULL) AS waived,
            SUM(CASE WHEN t.Status = 'Completed' THEN t.Amount ELSE 0 END) AS revenue,
            SUM(t.Status = 'Completed' AND ${TX_CLASS} IN (${HEAVY_IN})) AS heavy
     FROM Transactions t
     WHERE 1=1${w.sql}
     GROUP BY t.GateID`, w.p);
  const c = rangeWhere('c.ResolvedAt', from, to);
  const cashQuery = query(
    `SELECT c.GateID, COUNT(*) AS cashCount, COALESCE(SUM(c.Amount), 0) AS cashRevenue,
            SUM(c.VehicleClass IN (${HEAVY_IN})) AS heavy
     FROM CashTolls c
     WHERE c.Status = 'Confirmed'${c.sql}
     GROUP BY c.GateID`, c.p);
  const [wallet, cash] = await Promise.all([walletQuery, cashQuery]);
  return {
    wallet: new Map(wallet.map(r => [r.GateID, r])),
    cash: new Map(cash.map(r => [r.GateID, r])),
  };
}

// Vehicles charged and revenue per class (wallet + cash), with the tariff for
// each class. Waived and declined wallet passages are counted separately.
async function classBreakdown({ dateFrom, dateTo, gateId }) {
  const w = rangeWhere('t.TransactionDateTime', dateFrom, dateTo, 't.GateID', gateId);
  const wallet = await query(
    `SELECT ${TX_CLASS} AS VehicleClass,
            SUM(t.Status = 'Completed' AND t.WaiverID IS NULL) AS charged,
            SUM(t.Status = 'Completed' AND t.WaiverID IS NOT NULL) AS waived,
            SUM(t.Status = 'Failed') AS declined,
            SUM(CASE WHEN t.Status = 'Completed' THEN t.Amount ELSE 0 END) AS revenue
     FROM Transactions t
     WHERE 1=1${w.sql}
     GROUP BY ${TX_CLASS}`, w.p);
  const c = rangeWhere('c.ResolvedAt', dateFrom, dateTo, 'c.GateID', gateId);
  const cash = await query(
    `SELECT c.VehicleClass, COUNT(*) AS cashCount, COALESCE(SUM(c.Amount), 0) AS cashRevenue
     FROM CashTolls c
     WHERE c.Status = 'Confirmed'${c.sql}
     GROUP BY c.VehicleClass`, c.p);
  const tariffs = await query(
    `SELECT VehicleClass, MIN(Amount) AS minRate, MAX(Amount) AS maxRate
     FROM TariffRates${gateId ? ' WHERE GateID = ?' : ''}
     GROUP BY VehicleClass`, gateId ? [parseInt(gateId)] : []);
  const byClass = (rows) => new Map(rows.map(r => [r.VehicleClass, r]));
  const wm = byClass(wallet); const cm = byClass(cash); const tm = byClass(tariffs);
  const n = (v) => Number(v) || 0;
  return VEHICLE_CLASSES.map((cls) => {
    const wr = wm.get(cls) || {}; const cr = cm.get(cls) || {}; const tr = tm.get(cls);
    const walletCharged = n(wr.charged); const cashCharged = n(cr.cashCount);
    const walletRevenue = parseFloat(wr.revenue) || 0; const cashRevenue = parseFloat(cr.cashRevenue) || 0;
    return {
      VehicleClass: cls,
      vehiclesCharged: walletCharged + cashCharged,
      walletCharged, cashCharged,
      waived: n(wr.waived), declined: n(wr.declined),
      walletRevenue, cashRevenue, revenue: walletRevenue + cashRevenue,
      rateMin: tr ? parseFloat(tr.minRate) : null,
      rateMax: tr ? parseFloat(tr.maxRate) : null,
    };
  });
}

// Vehicles passing per hour of day (wallet passages incl. waived, plus cash).
async function hourlyProfile({ dateFrom, dateTo, gateId }) {
  const w = rangeWhere('t.TransactionDateTime', dateFrom, dateTo, 't.GateID', gateId);
  const wallet = await query(
    `SELECT HOUR(t.TransactionDateTime) AS h, COUNT(*) AS n FROM Transactions t
     WHERE t.Status = 'Completed'${w.sql} GROUP BY h`, w.p);
  const c = rangeWhere('c.ResolvedAt', dateFrom, dateTo, 'c.GateID', gateId);
  const cash = await query(
    `SELECT HOUR(c.ResolvedAt) AS h, COUNT(*) AS n FROM CashTolls c
     WHERE c.Status = 'Confirmed'${c.sql} GROUP BY h`, c.p);
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, vehicles: 0 }));
  for (const r of [...wallet, ...cash]) hours[Number(r.h)].vehicles += Number(r.n) || 0;
  return hours;
}

// ── REPORTS (UC09) ──
router.get('/reports', async (req, res) => {
  try {
    const { dateFrom, dateTo, gateId } = req.query;

    let revenueByGateSql = `
      SELECT g.GateName, g.Province,
             COUNT(*) as transactionCount,
             SUM(CASE WHEN t.Status = 'Completed' THEN t.Amount ELSE 0 END) as revenue,
             SUM(CASE WHEN t.Status = 'Completed' THEN 1 ELSE 0 END) as successCount,
             SUM(CASE WHEN t.Status = 'Failed' THEN 1 ELSE 0 END) as failedCount,
             SUM(CASE WHEN t.Status = 'Completed' AND t.WaiverID IS NOT NULL THEN 1 ELSE 0 END) as waivedCount
      FROM Transactions t
      JOIN TollGates g ON t.GateID = g.GateID
      WHERE 1=1
    `;
    const params = [];

    if (dateFrom) { revenueByGateSql += ' AND t.TransactionDateTime >= ?'; params.push(dateFrom); }
    if (dateTo) { revenueByGateSql += ' AND t.TransactionDateTime <= ?'; params.push(dateTo + ' 23:59:59'); }
    if (gateId) { revenueByGateSql += ' AND t.GateID = ?'; params.push(parseInt(gateId)); }

    revenueByGateSql += ' GROUP BY g.GateID, g.GateName, g.Province ORDER BY revenue DESC';

    // Cash tolls collected by attendants (kept separate from the wallet
    // figures above so existing report totals are unchanged).
    let cashSql = `
      SELECT g.GateName, COUNT(*) AS cashCount, COALESCE(SUM(c.Amount), 0) AS cashRevenue
      FROM CashTolls c JOIN TollGates g ON g.GateID = c.GateID
      WHERE c.Status = 'Confirmed'
    `;
    const cashParams = [];
    if (dateFrom) { cashSql += ' AND c.ResolvedAt >= ?'; cashParams.push(dateFrom); }
    if (dateTo) { cashSql += ' AND c.ResolvedAt <= ?'; cashParams.push(dateTo + ' 23:59:59'); }
    if (gateId) { cashSql += ' AND c.GateID = ?'; cashParams.push(parseInt(gateId)); }
    cashSql += ' GROUP BY g.GateID, g.GateName ORDER BY cashRevenue DESC';

    // The sections are independent, so their queries run side by side.
    // Gate performance covers every gate (idle ones included) so the selected
    // gate can be ranked against the network.
    const [revenueByGate, revenueByClass, cashRows, daily, byAttendant, hourly, gates, current] = await Promise.all([
      query(revenueByGateSql, params),
      classBreakdown({ dateFrom, dateTo, gateId }),
      query(cashSql, cashParams),
      dailySeries({ dateFrom, dateTo, gateId }),
      collectionsByAttendant({ dateFrom, dateTo, gateId }),
      hourlyProfile({ dateFrom, dateTo, gateId }),
      query('SELECT GateID, GateName, Province, Route, IsActive FROM TollGates'),
      gateAggregates(dateFrom, dateTo),
    ]);
    const totalRevenue = revenueByGate.reduce((sum, g) => sum + parseFloat(g.revenue), 0);
    const totalTransactions = revenueByGate.reduce((sum, g) => sum + g.transactionCount, 0);
    const cashByGate = cashRows.map(r => ({ ...r, cashRevenue: parseFloat(r.cashRevenue) }));
    const cashRevenue = cashByGate.reduce((s, g) => s + g.cashRevenue, 0);
    const cashTransactions = cashByGate.reduce((s, g) => s + Number(g.cashCount), 0);
    const completedCount = revenueByGate.reduce((s, g) => s + Number(g.successCount), 0);
    const failedCount = revenueByGate.reduce((s, g) => s + Number(g.failedCount), 0);
    const waivedCount = revenueByGate.reduce((s, g) => s + Number(g.waivedCount), 0);

    // Trend compares with the period of equal length just before this one.
    const prevRange = dateFrom ? previousPeriod(dateFrom, dateTo || daily.to) : null;
    const prev = prevRange ? await gateAggregates(prevRange.from, prevRange.to) : { wallet: new Map(), cash: new Map() };
    const performance = buildGatePerformance({
      gates, wallet: current.wallet, cash: current.cash,
      prevWallet: prev.wallet, prevCash: prev.cash, hasPrevious: !!prevRange,
    });
    performance.previousPeriod = prevRange;

    res.json({
      summary: {
        totalRevenue, totalTransactions, cashRevenue, cashTransactions,
        combinedRevenue: totalRevenue + cashRevenue,
        completedCount, failedCount, waivedCount,
        chargedCount: completedCount - waivedCount,
        successRate: completedCount + failedCount > 0 ? completedCount / (completedCount + failedCount) : null,
        currency: 'ZMW',
      },
      revenueByGate,
      revenueByClass,
      cashByGate,
      daily,
      hourly,
      byAttendant,
      performance,
    });
  } catch (err) {
    console.error('Reports error:', err);
    res.status(500).json({ error: 'Failed to generate report.' });
  }
});

// ── FREQUENT TRAVELLERS & WAIVERS ──
// Paid trips per vehicle per gate in the rolling window (wallet trips that were
// not waived, plus confirmed cash tolls for registered vehicles).
const TRIPS_SQL = `
  SELECT VehicleID, GateID, TransactionDateTime AS at FROM Transactions
   WHERE Status = 'Completed' AND WaiverID IS NULL
     AND TransactionDateTime >= NOW() - INTERVAL ${WAIVER_RULE.windowDays} DAY
  UNION ALL
  SELECT VehicleID, GateID, ResolvedAt AS at FROM CashTolls
   WHERE Status = 'Confirmed' AND VehicleID IS NOT NULL
     AND ResolvedAt >= NOW() - INTERVAL ${WAIVER_RULE.windowDays} DAY`;

const positiveInt = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

// GET /api/admin/frequent-travellers?gateId=
// Vehicles at or approaching the waiver threshold at a plaza.
router.get('/frequent-travellers', async (req, res) => {
  try {
    const gateId = req.query.gateId ? positiveInt(req.query.gateId) : null;
    if (req.query.gateId && !gateId) return res.status(400).json({ error: 'Invalid gate.' });
    const rows = await query(
      `SELECT f.VehicleID, f.GateID, f.trips, f.lastTrip, v.LicencePlate, v.VehicleClass, v.UserID,
              u.FirstName, u.LastName, g.GateName
       FROM (SELECT x.VehicleID, x.GateID, COUNT(*) AS trips, MAX(x.at) AS lastTrip
             FROM (${TRIPS_SQL}) x
             ${gateId ? 'WHERE x.GateID = ?' : ''}
             GROUP BY x.VehicleID, x.GateID
             HAVING COUNT(*) >= ?) f
       JOIN Vehicles v ON v.VehicleID = f.VehicleID
       JOIN Users u ON u.UserID = v.UserID
       JOIN TollGates g ON g.GateID = f.GateID
       ORDER BY f.trips DESC, f.lastTrip DESC
       LIMIT 200`,
      [...(gateId ? [gateId] : []), WAIVER_RULE.approachingFrom]
    );
    const active = await query(
      "SELECT WaiverID, VehicleID, GateID, ValidTo FROM Waivers WHERE Status = 'Active' AND ValidTo > NOW()"
    );
    const activeByKey = new Map(active.map(w => [`${w.VehicleID}:${w.GateID}`, w]));
    const travellers = rows.map(r => {
      const w = activeByKey.get(`${r.VehicleID}:${r.GateID}`);
      return {
        vehicleId: r.VehicleID, gateId: r.GateID, gate: r.GateName,
        plate: r.LicencePlate, vehicleClass: r.VehicleClass,
        owner: `${r.FirstName} ${r.LastName}`, userId: r.UserID,
        trips: Number(r.trips), lastTrip: r.lastTrip,
        standing: waiverStanding(Number(r.trips)),
        activeWaiver: w ? { waiverId: w.WaiverID, validTo: w.ValidTo } : null,
      };
    });
    res.json({ rule: WAIVER_RULE, travellers });
  } catch (err) {
    console.error('Frequent travellers error:', err);
    res.status(500).json({ error: 'Failed to load frequent travellers.' });
  }
});

// GET /api/admin/waivers?status=active|all
router.get('/waivers', async (req, res) => {
  try {
    const all = req.query.status === 'all';
    const waivers = await query(
      `SELECT w.WaiverID, w.VehicleID, w.GateID, w.TripsAtAward, w.ValidFrom, w.ValidTo, w.Status,
              w.AwardedAt, w.RevokedAt, w.Note, v.LicencePlate, v.VehicleClass, g.GateName,
              u.FirstName, u.LastName, a.Name AS AwardedByName,
              (SELECT COUNT(*) FROM Transactions t WHERE t.WaiverID = w.WaiverID) AS waivedTrips,
              (w.Status = 'Active' AND w.ValidTo > NOW()) AS isCurrent
       FROM Waivers w
       JOIN Vehicles v ON v.VehicleID = w.VehicleID
       JOIN TollGates g ON g.GateID = w.GateID
       JOIN Users u ON u.UserID = w.UserID
       LEFT JOIN Admins a ON a.AdminID = w.AwardedBy
       ${all ? '' : "WHERE w.Status = 'Active' AND w.ValidTo > NOW()"}
       ORDER BY w.AwardedAt DESC
       LIMIT 500`
    );
    res.json({
      waivers: waivers.map(w => ({
        waiverId: w.WaiverID, vehicleId: w.VehicleID, gateId: w.GateID, gate: w.GateName,
        plate: w.LicencePlate, vehicleClass: w.VehicleClass, owner: `${w.FirstName} ${w.LastName}`,
        tripsAtAward: w.TripsAtAward, waivedTrips: Number(w.waivedTrips),
        validFrom: w.ValidFrom, validTo: w.ValidTo, awardedAt: w.AwardedAt, awardedBy: w.AwardedByName,
        revokedAt: w.RevokedAt, note: w.Note,
        status: w.Status === 'Revoked' ? 'Revoked' : (Number(w.isCurrent) ? 'Active' : 'Expired'),
      })),
    });
  } catch (err) {
    console.error('Waivers list error:', err);
    res.status(500).json({ error: 'Failed to load waivers.' });
  }
});

// POST /api/admin/waivers { vehicleId, gateId, note? }
// Awards a waiver. The trip count is re-checked here, so a stale screen cannot
// award one to a vehicle that has dropped below the threshold.
router.post('/waivers', async (req, res) => {
  try {
    const vehicleId = positiveInt(req.body.vehicleId);
    const gateId = positiveInt(req.body.gateId);
    if (!vehicleId || !gateId) return res.status(400).json({ error: 'Vehicle and gate are required.' });
    const note = req.body.note ? String(req.body.note).slice(0, 255) : null;

    const [vehicle] = await query(
      'SELECT v.VehicleID, v.UserID, v.LicencePlate, g.GateName FROM Vehicles v JOIN TollGates g ON g.GateID = ? WHERE v.VehicleID = ? AND v.IsActive = 1',
      [gateId, vehicleId]
    );
    if (!vehicle) return res.status(404).json({ error: 'Vehicle or gate not found.' });

    const [existing] = await query(
      "SELECT WaiverID, ValidTo FROM Waivers WHERE VehicleID = ? AND GateID = ? AND Status = 'Active' AND ValidTo > NOW()",
      [vehicleId, gateId]
    );
    if (existing) return res.status(409).json({ error: 'This vehicle already has an active waiver at this gate.', waiverId: existing.WaiverID });

    const [{ trips }] = await query(
      `SELECT COUNT(*) AS trips FROM (${TRIPS_SQL}) x WHERE x.VehicleID = ? AND x.GateID = ?`,
      [vehicleId, gateId]
    );
    if (Number(trips) < WAIVER_RULE.tripThreshold) {
      return res.status(422).json({
        error: `Not eligible: ${trips} of ${WAIVER_RULE.tripThreshold} trips in the last ${WAIVER_RULE.windowDays} days.`,
        trips: Number(trips),
      });
    }

    const result = await query(
      `INSERT INTO Waivers (VehicleID, GateID, UserID, TripsAtAward, ValidFrom, ValidTo, AwardedBy, Note)
       VALUES (?, ?, ?, ?, NOW(), NOW() + INTERVAL ${WAIVER_RULE.durationDays} DAY, ?, ?)`,
      [vehicleId, gateId, vehicle.UserID, Number(trips), req.admin.adminId, note]
    );
    await query(
      'INSERT INTO Notifications (UserID, Title, Message, Type) VALUES (?, ?, ?, ?)',
      [vehicle.UserID, 'Frequent-Traveller Waiver Awarded',
       `Vehicle ${vehicle.LicencePlate} passes ${vehicle.GateName} toll-free for the next ${WAIVER_RULE.durationDays} days, after ${trips} trips in ${WAIVER_RULE.windowDays} days.`,
       'account']
    );
    res.status(201).json({ message: 'Waiver awarded.', waiverId: result.insertId, trips: Number(trips) });
  } catch (err) {
    console.error('Award waiver error:', err);
    res.status(500).json({ error: 'Failed to award waiver.' });
  }
});

// PUT /api/admin/waivers/:id/revoke { note? }
router.put('/waivers/:id/revoke', async (req, res) => {
  try {
    const waiverId = positiveInt(req.params.id);
    if (!waiverId) return res.status(400).json({ error: 'Invalid waiver.' });
    const note = req.body && req.body.note ? String(req.body.note).slice(0, 255) : null;
    const result = await query(
      "UPDATE Waivers SET Status = 'Revoked', RevokedBy = ?, RevokedAt = NOW(), Note = COALESCE(?, Note) WHERE WaiverID = ? AND Status = 'Active'",
      [req.admin.adminId, note, waiverId]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'No active waiver with that ID.' });
    const [w] = await query(
      'SELECT w.UserID, v.LicencePlate, g.GateName FROM Waivers w JOIN Vehicles v ON v.VehicleID = w.VehicleID JOIN TollGates g ON g.GateID = w.GateID WHERE w.WaiverID = ?',
      [waiverId]
    );
    if (w) {
      await query(
        'INSERT INTO Notifications (UserID, Title, Message, Type) VALUES (?, ?, ?, ?)',
        [w.UserID, 'Waiver Ended', `The toll waiver for ${w.LicencePlate} at ${w.GateName} has been ended. Normal tolls apply.`, 'account']
      );
    }
    res.json({ message: 'Waiver revoked.' });
  } catch (err) {
    console.error('Revoke waiver error:', err);
    res.status(500).json({ error: 'Failed to revoke waiver.' });
  }
});

// ── TOLL GATE ACTIVITY (one gate, full detail) ──
// GET /api/admin/gates/:id/activity?dateFrom&dateTo
// Everything the gate processed in the period: traffic and revenue against the
// network, payment split, class mix, daily and hourly patterns, attendants and
// their shifts, the most frequent vehicles, and a log of recent passages.
router.get('/gates/:id/activity', async (req, res) => {
  try {
    const gateId = positiveInt(req.params.id);
    if (!gateId) return res.status(400).json({ error: 'Invalid gate.' });
    const { dateFrom, dateTo } = req.query;

    const [gate] = await query('SELECT * FROM TollGates WHERE GateID = ?', [gateId]);
    if (!gate) return res.status(404).json({ error: 'Toll gate not found.' });

    // Network context: rank, tier and comparison come from the same ranking
    // the analytics page uses. Independent queries run side by side.
    const [tariffs, daily, gates, current, classes, hourly] = await Promise.all([
      query('SELECT VehicleClass, Amount FROM TariffRates WHERE GateID = ? ORDER BY Amount', [gateId]),
      dailySeries({ dateFrom, dateTo, gateId }),
      query('SELECT GateID, GateName, Province, Route, IsActive FROM TollGates'),
      gateAggregates(dateFrom, dateTo),
      classBreakdown({ dateFrom, dateTo, gateId }),
      hourlyProfile({ dateFrom, dateTo, gateId }),
    ]);
    const prevRange = dateFrom ? previousPeriod(dateFrom, dateTo || daily.to) : null;
    const prev = prevRange ? await gateAggregates(prevRange.from, prevRange.to) : { wallet: new Map(), cash: new Map() };
    const performance = buildGatePerformance({
      gates, wallet: current.wallet, cash: current.cash,
      prevWallet: prev.wallet, prevCash: prev.cash, hasPrevious: !!prevRange,
    });
    const standing = performance.gates.find(g => g.gateId === gateId) || null;

    // Payment split for this gate.
    const w = rangeWhere('t.TransactionDateTime', dateFrom, dateTo, 't.GateID', gateId);
    const [walletSplit] = await query(
      `SELECT SUM(t.Status = 'Completed' AND t.WaiverID IS NULL) AS paidCount,
              COALESCE(SUM(CASE WHEN t.Status = 'Completed' THEN t.Amount ELSE 0 END), 0) AS paidAmount,
              SUM(t.Status = 'Completed' AND t.WaiverID IS NOT NULL) AS waivedCount,
              SUM(t.Status = 'Failed') AS declinedCount,
              COALESCE(SUM(CASE WHEN t.Status = 'Failed' THEN t.Amount ELSE 0 END), 0) AS declinedAmount,
              SUM(t.Status = 'Completed' AND t.AttendantID IS NOT NULL) AS attributedCount
       FROM Transactions t WHERE 1=1${w.sql}`, w.p);
    const c = rangeWhere('c.ResolvedAt', dateFrom, dateTo, 'c.GateID', gateId);
    const [cashSplit] = await query(
      `SELECT SUM(c.Status = 'Confirmed') AS confirmedCount,
              COALESCE(SUM(CASE WHEN c.Status = 'Confirmed' THEN c.Amount ELSE 0 END), 0) AS confirmedAmount,
              SUM(c.Status = 'Cancelled') AS cancelledCount,
              SUM(c.Status = 'Confirmed' AND c.VehicleID IS NULL) AS unregisteredCount
       FROM CashTolls c WHERE 1=1${c.sql}`, c.p);
    const n = (v) => Number(v) || 0;
    const payments = {
      walletPaid: { count: n(walletSplit.paidCount), amount: parseFloat(walletSplit.paidAmount) || 0 },
      cash: { count: n(cashSplit.confirmedCount), amount: parseFloat(cashSplit.confirmedAmount) || 0 },
      waived: { count: n(walletSplit.waivedCount) },
      declined: { count: n(walletSplit.declinedCount), amount: parseFloat(walletSplit.declinedAmount) || 0 },
      cashCancelled: { count: n(cashSplit.cancelledCount) },
      cashUnregistered: { count: n(cashSplit.unregisteredCount) },
      walletWithAttendant: { count: n(walletSplit.attributedCount) },
    };

    // Attendants: everyone assigned here or who worked a shift here in the period.
    const s = rangeWhere('s.ClockIn', dateFrom, dateTo);
    const attendantRows = await query(
      `SELECT a.AttendantID, a.EmployeeNumber, a.FirstName, a.LastName, a.IsActive, a.AssignedGateID,
              (SELECT COUNT(*) FROM Shifts s WHERE s.AttendantID = a.AttendantID AND s.GateID = ?${s.sql}) AS shifts,
              (SELECT COALESCE(SUM(TIMESTAMPDIFF(MINUTE, s.ClockIn, COALESCE(s.ClockOut, NOW()))), 0)
                 FROM Shifts s WHERE s.AttendantID = a.AttendantID AND s.GateID = ?${s.sql}) AS minutes,
              (SELECT s.ClockIn FROM Shifts s WHERE s.AttendantID = a.AttendantID AND s.GateID = ? AND s.ClockOut IS NULL
                 ORDER BY s.ClockIn DESC LIMIT 1) AS onDutySince
       FROM Attendants a
       WHERE a.AssignedGateID = ?
          OR EXISTS (SELECT 1 FROM Shifts s WHERE s.AttendantID = a.AttendantID AND s.GateID = ?${s.sql})
       ORDER BY a.IsActive DESC, a.LastName, a.FirstName`,
      [gateId, ...s.p, gateId, ...s.p, gateId, gateId, gateId, ...s.p]
    );
    const collections = new Map((await collectionsByAttendant({ dateFrom, dateTo, gateId })).map(r => [r.attendantId, r]));
    const attendants = attendantRows.map(a => {
      const col = collections.get(a.AttendantID) || { onlineCount: 0, online: 0, cashCount: 0, cash: 0, total: 0 };
      return {
        attendantId: a.AttendantID, name: `${a.FirstName} ${a.LastName}`, employeeNumber: a.EmployeeNumber,
        isActive: !!a.IsActive, assignedHere: a.AssignedGateID === gateId, onDutySince: a.onDutySince,
        shifts: n(a.shifts), minutes: n(a.minutes),
        onlineCount: col.onlineCount, online: col.online, cashCount: col.cashCount, cash: col.cash, total: col.total,
      };
    });

    const recentShifts = (await query(
      `${SHIFT_SUMMARY_SQL} WHERE s.GateID = ?${s.sql} ORDER BY s.ClockIn DESC LIMIT 25`, [gateId, ...s.p]
    )).map(formatShift);

    // Vehicles that used this gate most in the period (wallet + cash, paid or waived).
    const v1 = rangeWhere('TransactionDateTime', dateFrom, dateTo);
    const v2 = rangeWhere('ResolvedAt', dateFrom, dateTo);
    const topVehicles = await query(
      `SELECT x.VehicleID, COUNT(*) AS trips, SUM(x.amount) AS paid, MAX(x.at) AS lastTrip,
              v.LicencePlate, v.VehicleClass, u.FirstName, u.LastName
       FROM (SELECT VehicleID, Amount AS amount, TransactionDateTime AS at FROM Transactions
              WHERE GateID = ? AND Status = 'Completed'${v1.sql}
             UNION ALL
             SELECT VehicleID, Amount, ResolvedAt FROM CashTolls
              WHERE GateID = ? AND Status = 'Confirmed' AND VehicleID IS NOT NULL${v2.sql}) x
       JOIN Vehicles v ON v.VehicleID = x.VehicleID
       JOIN Users u ON u.UserID = v.UserID
       GROUP BY x.VehicleID, v.LicencePlate, v.VehicleClass, u.FirstName, u.LastName
       ORDER BY trips DESC, paid DESC
       LIMIT 10`,
      [gateId, ...v1.p, gateId, ...v2.p]
    );

    // Recent passages at this gate, wallet and cash together.
    const recent = await query(
      `SELECT * FROM (
         SELECT 'wallet' AS method, t.TransactionID AS id, t.TransactionDateTime AS at, v.LicencePlate AS plate,
                ${TX_CLASS} AS vehicleClass, t.Amount AS amount,
                CASE WHEN t.Status = 'Failed' THEN 'Declined' WHEN t.WaiverID IS NOT NULL THEN 'Waived' ELSE 'Paid' END AS outcome,
                CONCAT(a.FirstName, ' ', a.LastName) AS attendant
         FROM Transactions t JOIN Vehicles v ON v.VehicleID = t.VehicleID
         LEFT JOIN Attendants a ON a.AttendantID = t.AttendantID
         WHERE t.GateID = ?${w.sql.replace(/ AND t\.GateID = \?$/, '')}
         ORDER BY t.TransactionDateTime DESC LIMIT 50) wallet
       UNION ALL
       SELECT * FROM (
         SELECT 'cash' AS method, c.CashTollID AS id, COALESCE(c.ResolvedAt, c.InitiatedAt) AS at, c.LicencePlate AS plate,
                c.VehicleClass AS vehicleClass, c.Amount AS amount,
                CASE WHEN c.Status = 'Confirmed' THEN 'Paid' ELSE c.Status END AS outcome,
                CONCAT(a.FirstName, ' ', a.LastName) AS attendant
         FROM CashTolls c JOIN Attendants a ON a.AttendantID = c.AttendantID
         WHERE c.GateID = ?${c.sql.replace(/ AND c\.GateID = \?$/, '')}
         ORDER BY COALESCE(c.ResolvedAt, c.InitiatedAt) DESC LIMIT 50) cash
       ORDER BY at DESC LIMIT 50`,
      [gateId, ...w.p.slice(0, -1), gateId, ...c.p.slice(0, -1)]
    );

    res.json({
      gate: {
        gateId: gate.GateID, name: gate.GateName, location: gate.Location, route: gate.Route,
        province: gate.Province, isActive: !!gate.IsActive,
      },
      tariffs: tariffs.map(t => ({ vehicleClass: t.VehicleClass, amount: parseFloat(t.Amount) })),
      standing,
      network: performance.network,
      gateCount: performance.gates.length,
      previousPeriod: prevRange,
      payments,
      classes,
      daily,
      hourly,
      attendants,
      recentShifts,
      topVehicles: topVehicles.map(v => ({
        vehicleId: v.VehicleID, plate: v.LicencePlate, vehicleClass: v.VehicleClass,
        owner: `${v.FirstName} ${v.LastName}`, trips: n(v.trips), paid: parseFloat(v.paid) || 0, lastTrip: v.lastTrip,
      })),
      recent: recent.map(r => ({ ...r, amount: parseFloat(r.amount) || 0 })),
    });
  } catch (err) {
    console.error('Gate activity error:', err);
    res.status(500).json({ error: 'Failed to load toll gate activity.' });
  }
});

module.exports = router;
