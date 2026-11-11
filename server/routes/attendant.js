const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { query } = require('../config/database');
const { authenticateAttendant } = require('../middleware/attendantAuth');
const { authLimiter } = require('../middleware/rateLimit');
const { closeShift, getShiftSummary, SHIFT_SUMMARY_SQL, formatShift } = require('../utils/shifts');

router.use(authenticateAttendant);

const VEHICLE_CLASSES = ['Class1_Motorcycle', 'Class2_LightVehicle', 'Class3_Minibus', 'Class4_HeavyBus', 'Class5_LightTruck', 'Class6_HeavyTruck'];
const normalizePlate = (p) => String(p || '').toUpperCase().trim().replace(/\s+/g, ' ');

async function tariffFor(gateId, vehicleClass) {
  const rows = await query('SELECT Amount FROM TariffRates WHERE GateID = ? AND VehicleClass = ?', [gateId, vehicleClass]);
  return rows.length ? parseFloat(rows[0].Amount) : null;
}

// Resolve a licence plate to its registered vehicle and owner. The wallet
// balance itself is never returned to the attendant — only whether it covers
// the tariff at their gate.
async function resolveVehicle(plate, gateId) {
  const rows = await query(
    `SELECT v.VehicleID, v.UserID, v.LicencePlate, v.Make, v.Model, v.Year, v.VehicleClass, v.IsActive AS VehicleActive,
            u.FirstName, u.LastName, u.IsActive AS OwnerActive, acc.Balance,
            (SELECT tr.Amount FROM TariffRates tr WHERE tr.GateID = ? AND tr.VehicleClass = v.VehicleClass) AS Tariff
     FROM Vehicles v
     JOIN Users u ON u.UserID = v.UserID
     LEFT JOIN Accounts acc ON acc.UserID = v.UserID
     WHERE v.LicencePlate = ?`,
    [gateId, plate]
  );
  return rows[0] || null;
}

function describeVehicle(row) {
  const tariff = row.Tariff != null ? parseFloat(row.Tariff) : null;
  const balance = row.Balance != null ? parseFloat(row.Balance) : 0;
  const onlineReady = Boolean(row.VehicleActive && row.OwnerActive && tariff != null && balance >= tariff);
  const notes = [];
  if (!row.VehicleActive) notes.push('Vehicle has been removed from its owner\'s account.');
  if (!row.OwnerActive) notes.push('Owner\'s AVTPP account is suspended.');
  if (row.VehicleActive && row.OwnerActive && !onlineReady) notes.push('Wallet does not cover the toll — collect cash.');
  return {
    registered: true,
    vehicle: {
      vehicleId: row.VehicleID,
      licencePlate: row.LicencePlate,
      make: row.Make,
      model: row.Model,
      year: row.Year,
      vehicleClass: row.VehicleClass,
      isActive: Boolean(row.VehicleActive),
    },
    owner: { name: `${row.FirstName} ${row.LastName}`, accountActive: Boolean(row.OwnerActive) },
    tariff,
    walletSufficient: tariff != null && balance >= tariff,
    onlineReady,          // will be charged automatically when scanned at the gate
    notes,
  };
}

// ── GET /api/attendant/shift ── current shift, gate and running totals
router.get('/shift', async (req, res) => {
  try {
    const shift = await getShiftSummary(req.attendant.shiftId);
    if (!shift) return res.status(404).json({ error: 'Shift not found.' });
    res.json({ shift });
  } catch (err) {
    console.error('Attendant shift error:', err);
    res.status(500).json({ error: 'Failed to load shift.' });
  }
});

// ── POST /api/attendant/logout ── clock out and end the session
router.post('/logout', async (req, res) => {
  try {
    await closeShift(req.attendant.shiftId, 'Logout');
    const shift = await getShiftSummary(req.attendant.shiftId);
    res.json({ message: 'Clocked out. Your shift has ended.', shift });
  } catch (err) {
    console.error('Attendant logout error:', err);
    res.status(500).json({ error: 'Failed to clock out.' });
  }
});

// ── GET /api/attendant/feed?sinceId= ── online (wallet) payments at this gate
// credited to the current shift. The console polls this to show a confirmation
// the moment a driver's account is charged. Failed attempts (insufficient
// funds) are included so the attendant knows to collect cash instead.
router.get('/feed', async (req, res) => {
  try {
    const sinceId = parseInt(req.query.sinceId) || 0;
    const payments = await query(
      `SELECT t.TransactionID, t.Amount, t.Status, t.TransactionDateTime,
              v.LicencePlate, v.Make, v.Model, v.VehicleClass, u.FirstName, u.LastName
       FROM Transactions t
       JOIN Vehicles v ON v.VehicleID = t.VehicleID
       JOIN Users u ON u.UserID = v.UserID
       WHERE t.ShiftID = ? AND t.TransactionID > ?
       ORDER BY t.TransactionID DESC
       LIMIT 100`,
      [req.attendant.shiftId, sinceId]
    );
    const shift = await getShiftSummary(req.attendant.shiftId);
    res.json({ payments, shift });
  } catch (err) {
    console.error('Attendant feed error:', err);
    res.status(500).json({ error: 'Failed to load online payments.' });
  }
});

// ── GET /api/attendant/vehicles/lookup?plate= ── verify vehicle details
router.get('/vehicles/lookup', async (req, res) => {
  try {
    const plate = normalizePlate(req.query.plate);
    if (!plate) return res.status(400).json({ error: 'Licence plate is required.' });

    const row = await resolveVehicle(plate, req.attendant.gateId);
    if (!row) {
      return res.status(404).json({
        found: false, registered: false, licencePlate: plate,
        error: 'No AVTPP account is linked to this licence plate. Collect the toll in cash.',
      });
    }
    res.json({ found: true, ...describeVehicle(row) });
  } catch (err) {
    console.error('Vehicle lookup error:', err);
    res.status(500).json({ error: 'Vehicle lookup failed.' });
  }
});

// ── POST /api/attendant/cash-tolls ── initiate a cash toll (awaits confirmation)
// Registered vehicles are charged at their registered class; for unregistered
// vehicles the attendant supplies the class.
router.post('/cash-tolls', async (req, res) => {
  try {
    const plate = normalizePlate(req.body.licencePlate);
    if (!plate) return res.status(400).json({ error: 'Licence plate is required.' });

    const row = await resolveVehicle(plate, req.attendant.gateId);
    const vehicleClass = row ? row.VehicleClass : req.body.vehicleClass;
    if (!VEHICLE_CLASSES.includes(vehicleClass)) {
      return res.status(400).json({ error: 'Select the vehicle class for this unregistered vehicle.' });
    }
    const amount = await tariffFor(req.attendant.gateId, vehicleClass);
    if (amount == null) {
      return res.status(404).json({ error: 'No tariff is configured for this vehicle class at your gate.' });
    }

    const pending = await query(
      "SELECT CashTollID FROM CashTolls WHERE ShiftID = ? AND LicencePlate = ? AND Status IN ('Initiated', 'Processing')",
      [req.attendant.shiftId, plate]
    );
    if (pending.length > 0) {
      return res.status(409).json({ error: 'A cash toll for this vehicle is already awaiting confirmation.', cashTollId: pending[0].CashTollID });
    }

    const ins = await query(
      'INSERT INTO CashTolls (ShiftID, AttendantID, GateID, LicencePlate, VehicleID, VehicleClass, Amount) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [req.attendant.shiftId, req.attendant.attendantId, req.attendant.gateId, plate, row ? row.VehicleID : null, vehicleClass, amount]
    );
    res.status(201).json({
      message: `Collect ${amount.toFixed(2)} ZMW in cash, then confirm to raise the barrier.`,
      cashToll: { cashTollId: ins.insertId, licencePlate: plate, vehicleClass, amount, status: 'Initiated', registered: Boolean(row) },
    });
  } catch (err) {
    console.error('Initiate cash toll error:', err);
    res.status(500).json({ error: 'Failed to initiate cash toll.' });
  }
});

// ── POST /api/attendant/cash-tolls/:id/confirm ── cash received; raise barrier
router.post('/cash-tolls/:id/confirm', async (req, res) => {
  const id = parseInt(req.params.id);
  const { shiftId, gateId } = req.attendant;
  try {
    const rows = await query('SELECT * FROM CashTolls WHERE CashTollID = ? AND ShiftID = ?', [id, shiftId]);
    if (rows.length === 0) return res.status(404).json({ error: 'Cash toll not found in your current shift.' });
    const toll = rows[0];
    const amount = parseFloat(toll.Amount);

    let received = null;
    if (req.body.amountReceived !== undefined && req.body.amountReceived !== '' && req.body.amountReceived !== null) {
      received = parseFloat(req.body.amountReceived);
      if (isNaN(received) || received < amount) {
        return res.status(400).json({ error: `Amount received must be at least K${amount.toFixed(2)}.` });
      }
    }

    // Claim it first so a double click / second device cannot confirm twice.
    const claim = await query(
      "UPDATE CashTolls SET Status = 'Processing' WHERE CashTollID = ? AND ShiftID = ? AND Status = 'Initiated'",
      [id, shiftId]
    );
    if (claim.affectedRows === 0) {
      return res.status(409).json({ error: `This cash toll has already been ${toll.Status.toLowerCase()}.` });
    }

    const receipt = `CASH-${String(gateId).padStart(2, '0')}-${String(id).padStart(6, '0')}`;
    await query(
      "UPDATE CashTolls SET Status = 'Confirmed', ResolvedAt = NOW(), ReceiptNumber = ?, AmountReceived = ? WHERE CashTollID = ?",
      [receipt, received ?? amount, id]
    );

    // Let a registered owner know a cash toll was recorded against their plate.
    if (toll.VehicleID) {
      const owner = await query(
        'SELECT v.UserID, g.GateName FROM Vehicles v JOIN TollGates g ON g.GateID = ? WHERE v.VehicleID = ?',
        [gateId, toll.VehicleID]
      );
      if (owner.length) {
        await query('INSERT INTO Notifications (UserID, Title, Message, Type) VALUES (?, ?, ?, ?)', [
          owner[0].UserID, 'Cash Toll Recorded',
          `A cash toll of K${amount.toFixed(2)} was paid at ${owner[0].GateName} for vehicle ${toll.LicencePlate}. Receipt ${receipt}. Your wallet was not charged.`,
          'system',
        ]);
      }
    }

    res.json({
      message: 'Cash received. Barrier raised.',
      barrierSignal: 'RAISE',
      receipt: {
        receiptNumber: receipt, licencePlate: toll.LicencePlate, vehicleClass: toll.VehicleClass,
        amount, amountReceived: received ?? amount, change: received != null ? +(received - amount).toFixed(2) : 0,
      },
    });
  } catch (err) {
    console.error('Confirm cash toll error:', err);
    await query("UPDATE CashTolls SET Status = 'Initiated' WHERE CashTollID = ? AND Status = 'Processing'", [id]).catch(() => {});
    res.status(500).json({ error: 'Failed to confirm cash toll. Please try again.' });
  }
});

// ── POST /api/attendant/cash-tolls/:id/cancel ── cancel an initiated cash toll
router.post('/cash-tolls/:id/cancel', async (req, res) => {
  try {
    const reason = String(req.body.reason || '').trim().slice(0, 200) || 'Cancelled by attendant';
    const result = await query(
      "UPDATE CashTolls SET Status = 'Cancelled', ResolvedAt = NOW(), Note = ? WHERE CashTollID = ? AND ShiftID = ? AND Status = 'Initiated'",
      [reason, parseInt(req.params.id), req.attendant.shiftId]
    );
    if (result.affectedRows === 0) {
      return res.status(409).json({ error: 'Only a cash toll that is awaiting confirmation can be cancelled.' });
    }
    res.json({ message: 'Cash toll cancelled.', barrierSignal: 'CLOSED' });
  } catch (err) {
    console.error('Cancel cash toll error:', err);
    res.status(500).json({ error: 'Failed to cancel cash toll.' });
  }
});

// ── GET /api/attendant/cash-tolls ── cash tolls in the current shift
router.get('/cash-tolls', async (req, res) => {
  try {
    const cashTolls = await query(
      `SELECT c.CashTollID, c.LicencePlate, c.VehicleClass, c.Amount, c.AmountReceived, c.Status, c.ReceiptNumber,
              c.InitiatedAt, c.ResolvedAt, c.Note, c.VehicleID
       FROM CashTolls c
       WHERE c.ShiftID = ?
       ORDER BY c.CashTollID DESC
       LIMIT 100`,
      [req.attendant.shiftId]
    );
    res.json({ cashTolls });
  } catch (err) {
    console.error('Cash tolls error:', err);
    res.status(500).json({ error: 'Failed to load cash tolls.' });
  }
});

// ── Account settings ──
// Attendants may see their staff record and change only what is theirs to
// change: their phone number and password. Name, email, employee number and
// gate assignment are managed by an administrator.
router.get('/profile', async (req, res) => {
  try {
    const rows = await query(
      `SELECT a.AttendantID, a.EmployeeNumber, a.FirstName, a.LastName, a.Email, a.PhoneNumber,
              a.DateCreated, a.LastLogin, g.GateName, g.Location, g.Province
       FROM Attendants a LEFT JOIN TollGates g ON g.GateID = a.AssignedGateID
       WHERE a.AttendantID = ?`,
      [req.attendant.attendantId]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Attendant not found.' });
    res.json({ profile: rows[0] });
  } catch (err) {
    console.error('Attendant profile error:', err);
    res.status(500).json({ error: 'Failed to load profile.' });
  }
});

router.put('/profile', async (req, res) => {
  try {
    const phone = String(req.body.phone || '').trim();
    if (!/^\+?[0-9 ]{9,20}$/.test(phone)) {
      return res.status(400).json({ error: 'Enter a valid phone number (digits, optional leading +).' });
    }
    await query('UPDATE Attendants SET PhoneNumber = ? WHERE AttendantID = ?', [phone, req.attendant.attendantId]);
    res.json({ message: 'Phone number updated.', phone });
  } catch (err) {
    console.error('Attendant profile update error:', err);
    res.status(500).json({ error: 'Failed to update profile.' });
  }
});

router.put('/change-password', authLimiter, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current and new passwords are required.' });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }
    if (newPassword === currentPassword) {
      return res.status(400).json({ error: 'New password must be different from the current one.' });
    }
    const rows = await query('SELECT PasswordHash FROM Attendants WHERE AttendantID = ?', [req.attendant.attendantId]);
    if (rows.length === 0) return res.status(404).json({ error: 'Attendant not found.' });
    // 400, not 401: the client treats 401 as an expired session and signs out.
    if (!(await bcrypt.compare(currentPassword, rows[0].PasswordHash))) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }
    const hash = await bcrypt.hash(newPassword, 12);
    await query('UPDATE Attendants SET PasswordHash = ? WHERE AttendantID = ?', [hash, req.attendant.attendantId]);
    res.json({ message: 'Password changed. Use it the next time you sign in.' });
  } catch (err) {
    console.error('Attendant change password error:', err);
    res.status(500).json({ error: 'Failed to change password.' });
  }
});

// ── GET /api/attendant/shifts ── the attendant's own recent shifts
router.get('/shifts', async (req, res) => {
  try {
    const rows = await query(
      `${SHIFT_SUMMARY_SQL} WHERE s.AttendantID = ? ORDER BY s.ClockIn DESC LIMIT 30`,
      [req.attendant.attendantId]
    );
    res.json({ shifts: rows.map(formatShift) });
  } catch (err) {
    console.error('Attendant shifts error:', err);
    res.status(500).json({ error: 'Failed to load shift history.' });
  }
});

module.exports = router;
