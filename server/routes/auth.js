const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { query } = require('../config/database');
const { authenticateToken } = require('../middleware/auth');
const { normalizeEmail } = require('../utils/normalize');
const { closeShift, closeStaleShifts, getShiftSummary } = require('../utils/shifts');
const crypto = require('crypto');
const { sendSms } = require('../utils/sms');

// Password reset codes: 6 digits, short-lived, few guesses. Only an HMAC of the
// code is stored, so a database leak does not reveal usable codes.
const RESET_CODE_MINUTES = 15;
const RESET_CODE_MAX_ATTEMPTS = 5;
const hashResetCode = (code) =>
  crypto.createHmac('sha256', process.env.JWT_SECRET).update(String(code)).digest('hex');

// ── POST /api/auth/register ──
// FR01: Register with full name, email, phone, password
router.post('/register', async (req, res) => {
  try {
    const { firstName, lastName, phone, password } = req.body;
    const email = normalizeEmail(req.body.email);

    // Validation
    if (!firstName || !lastName || !email || !phone || !password) {
      return res.status(400).json({ error: 'All fields are required.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }

    // Check existing user (case-insensitively, so no near-duplicate accounts)
    const existing = await query('SELECT UserID FROM Users WHERE LOWER(Email) = ?', [email]);
    if (existing.length > 0) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    // Hash password (NFR03: bcrypt)
    const passwordHash = await bcrypt.hash(password, 12);

    // Insert user
    const result = await query(
      'INSERT INTO Users (FirstName, LastName, Email, PasswordHash, PhoneNumber) VALUES (?, ?, ?, ?, ?)',
      [firstName, lastName, email, passwordHash, phone]
    );
    const userId = result.insertId;

    // Create wallet (FR04)
    await query(
      'INSERT INTO Accounts (UserID, Balance, LowBalanceThreshold) VALUES (?, 0.00, 50.00)',
      [userId]
    );

    // Create welcome notification
    await query(
      'INSERT INTO Notifications (UserID, Title, Message, Type) VALUES (?, ?, ?, ?)',
      [userId, 'Welcome to AVTPP!', 'Your account has been created successfully. Add a vehicle and top up your wallet to get started.', 'account']
    );

    // Generate JWT
    const token = jwt.sign(
      { userId, email, firstName, lastName },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '24h' }
    );

    res.status(201).json({
      message: 'Account created successfully.',
      token,
      user: { userId, firstName, lastName, email, phone }
    });
  } catch (err) {
    console.error('Registration error:', err);
    res.status(500).json({ error: 'Registration failed. Please try again.' });
  }
});

// ── POST /api/auth/login ──
// FR02: Secure login with account lockout (NFR03: 5 failed attempts)
router.post('/login', async (req, res) => {
  try {
    const { password } = req.body;
    const email = normalizeEmail(req.body.email);

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const users = await query('SELECT * FROM Users WHERE LOWER(Email) = ?', [email]);
    if (users.length === 0) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const user = users[0];

    // Check account lockout (NFR03)
    if (user.LockedUntil && new Date(user.LockedUntil) > new Date()) {
      const remainingMs = new Date(user.LockedUntil) - new Date();
      const remainingMin = Math.ceil(remainingMs / 60000);
      return res.status(423).json({
        error: `Account locked. Try again in ${remainingMin} minute(s).`
      });
    }

    // Check if account is active
    if (!user.IsActive) {
      return res.status(403).json({ error: 'Account has been deactivated. Contact NRFA support.' });
    }

    // Verify password
    const validPassword = await bcrypt.compare(password, user.PasswordHash);
    if (!validPassword) {
      // Increment failed attempts
      const attempts = (user.FailedLoginAttempts || 0) + 1;
      if (attempts >= 5) {
        // Lock for 15 minutes
        const lockUntil = new Date(Date.now() + 15 * 60 * 1000);
        await query(
          'UPDATE Users SET FailedLoginAttempts = ?, LockedUntil = ? WHERE UserID = ?',
          [attempts, lockUntil, user.UserID]
        );
        return res.status(423).json({
          error: 'Account locked due to too many failed attempts. Try again in 15 minutes.'
        });
      }
      await query('UPDATE Users SET FailedLoginAttempts = ? WHERE UserID = ?', [attempts, user.UserID]);
      return res.status(401).json({
        error: 'Invalid email or password.',
        attemptsRemaining: 5 - attempts
      });
    }

    // Reset failed attempts on successful login
    await query(
      'UPDATE Users SET FailedLoginAttempts = 0, LockedUntil = NULL WHERE UserID = ?',
      [user.UserID]
    );

    // Generate JWT
    const token = jwt.sign(
      { userId: user.UserID, email: user.Email, firstName: user.FirstName, lastName: user.LastName },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '24h' }
    );

    res.json({
      message: 'Login successful.',
      token,
      user: {
        userId: user.UserID,
        firstName: user.FirstName,
        lastName: user.LastName,
        email: user.Email,
        phone: user.PhoneNumber,
        profilePicture: user.ProfilePicture || null
      }
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Login failed. Please try again.' });
  }
});

// ── GET /api/auth/profile ──
router.get('/profile', authenticateToken, async (req, res) => {
  try {
    const users = await query(
      'SELECT UserID, FirstName, LastName, Email, PhoneNumber, DateRegistered, IsActive, ProfilePicture FROM Users WHERE UserID = ?',
      [req.user.userId]
    );
    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found.' });
    }
    res.json({ user: users[0] });
  } catch (err) {
    console.error('Profile error:', err);
    res.status(500).json({ error: 'Failed to fetch profile.' });
  }
});

// ── PUT /api/auth/profile ──
// Update the authenticated user's name and phone
router.put('/profile', authenticateToken, async (req, res) => {
  try {
    const { firstName, lastName, phone } = req.body;
    if (!firstName || !lastName || !phone) {
      return res.status(400).json({ error: 'First name, last name and phone are required.' });
    }
    await query(
      'UPDATE Users SET FirstName = ?, LastName = ?, PhoneNumber = ? WHERE UserID = ?',
      [firstName, lastName, phone, req.user.userId]
    );
    res.json({ message: 'Profile updated.', user: { firstName, lastName, phone } });
  } catch (err) {
    console.error('Profile update error:', err);
    res.status(500).json({ error: 'Failed to update profile.' });
  }
});

// ── PUT /api/auth/change-password ──
// Change password while logged in (requires the current password)
router.put('/change-password', authenticateToken, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current and new passwords are required.' });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }
    const users = await query('SELECT PasswordHash FROM Users WHERE UserID = ?', [req.user.userId]);
    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found.' });
    }
    const valid = await bcrypt.compare(currentPassword, users[0].PasswordHash);
    // 400, not 401: the client treats 401 as an expired session and signs out.
    if (!valid) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }
    const hash = await bcrypt.hash(newPassword, 12);
    await query('UPDATE Users SET PasswordHash = ? WHERE UserID = ?', [hash, req.user.userId]);
    res.json({ message: 'Password changed successfully.' });
  } catch (err) {
    console.error('Change password error:', err);
    res.status(500).json({ error: 'Failed to change password.' });
  }
});

// ── PUT /api/auth/profile-picture ──
// Store a (downscaled) profile picture as a data URL
router.put('/profile-picture', authenticateToken, async (req, res) => {
  try {
    const { image } = req.body;
    if (!image || typeof image !== 'string' || !image.startsWith('data:image/')) {
      return res.status(400).json({ error: 'A valid image is required.' });
    }
    if (image.length > 2_000_000) {
      return res.status(413).json({ error: 'Image is too large. Please choose a smaller picture.' });
    }
    await query('UPDATE Users SET ProfilePicture = ? WHERE UserID = ?', [image, req.user.userId]);
    res.json({ message: 'Profile picture updated.', profilePicture: image });
  } catch (err) {
    console.error('Profile picture error:', err);
    res.status(500).json({ error: 'Failed to update profile picture.' });
  }
});

// ── DELETE /api/auth/profile-picture ──
router.delete('/profile-picture', authenticateToken, async (req, res) => {
  try {
    await query('UPDATE Users SET ProfilePicture = NULL WHERE UserID = ?', [req.user.userId]);
    res.json({ message: 'Profile picture removed.' });
  } catch (err) {
    console.error('Remove picture error:', err);
    res.status(500).json({ error: 'Failed to remove profile picture.' });
  }
});

// ── POST /api/auth/forgot-password ──
// Step 1 of password reset: issue a one-time code to the phone number on the
// account. The response is the same whether or not the email is registered, so
// it cannot be used to discover which emails have accounts.
router.post('/forgot-password', async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    if (!email) {
      return res.status(400).json({ error: 'Email is required.' });
    }
    const users = await query(
      'SELECT UserID, PhoneNumber FROM Users WHERE LOWER(Email) = ?',
      [email]
    );
    if (users.length > 0) {
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      // Any earlier unused code stops working once a new one is issued.
      await query('UPDATE PasswordResets SET UsedAt = NOW() WHERE UserID = ? AND UsedAt IS NULL', [users[0].UserID]);
      await query(
        'INSERT INTO PasswordResets (UserID, CodeHash, ExpiresAt) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))',
        [users[0].UserID, hashResetCode(code), RESET_CODE_MINUTES]
      );
      await sendSms(users[0].PhoneNumber,
        `Your AVTPP password reset code is ${code}. It expires in ${RESET_CODE_MINUTES} minutes. If you did not ask for it, ignore this message.`);
    }
    res.json({ message: 'If that email has an account, a 6-digit reset code has been sent to its registered phone number.' });
  } catch (err) {
    console.error('Forgot password error:', err);
    res.status(500).json({ error: 'Failed to start password reset.' });
  }
});

// ── POST /api/auth/reset-password ──
// Step 2 of password reset: exchange a valid one-time code for a new password.
// A code works once, expires after RESET_CODE_MINUTES, and is cancelled after
// RESET_CODE_MAX_ATTEMPTS wrong guesses.
router.post('/reset-password', async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    const code = String(req.body.code || '').trim();
    const { newPassword } = req.body;
    if (!email || !code || !newPassword) {
      return res.status(400).json({ error: 'Email, reset code and a new password are required.' });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    const invalid = () => res.status(400).json({ error: 'That code is invalid or has expired. Request a new one.' });

    const rows = await query(
      `SELECT r.ResetID, r.UserID, r.CodeHash, r.Attempts
         FROM PasswordResets r JOIN Users u ON u.UserID = r.UserID
        WHERE LOWER(u.Email) = ? AND r.UsedAt IS NULL AND r.ExpiresAt > NOW()
        ORDER BY r.ResetID DESC LIMIT 1`,
      [email]
    );
    if (rows.length === 0) return invalid();
    const reset = rows[0];

    const expected = Buffer.from(reset.CodeHash, 'hex');
    const given = Buffer.from(hashResetCode(code), 'hex');
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
      const attempts = reset.Attempts + 1;
      await query(
        'UPDATE PasswordResets SET Attempts = ?, UsedAt = IF(? >= ?, NOW(), UsedAt) WHERE ResetID = ?',
        [attempts, attempts, RESET_CODE_MAX_ATTEMPTS, reset.ResetID]
      );
      return invalid();
    }

    const hash = await bcrypt.hash(newPassword, 12);
    await query('UPDATE PasswordResets SET UsedAt = NOW() WHERE ResetID = ?', [reset.ResetID]);
    await query(
      'UPDATE Users SET PasswordHash = ?, FailedLoginAttempts = 0, LockedUntil = NULL WHERE UserID = ?',
      [hash, reset.UserID]
    );
    await query(
      'INSERT INTO Notifications (UserID, Title, Message, Type) VALUES (?, ?, ?, ?)',
      [reset.UserID, 'Password Changed', 'Your password was reset. If this was not you, contact support immediately.', 'account']
    );
    res.json({ message: 'Password reset successfully. You can now log in with your new password.' });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ error: 'Failed to reset password.' });
  }
});

// ── Admin Login ──
router.post('/admin/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const admins = await query('SELECT * FROM Admins WHERE Email = ?', [email]);
    if (admins.length === 0) {
      return res.status(401).json({ error: 'Invalid admin credentials.' });
    }

    const admin = admins[0];
    if (!admin.IsActive) {
      return res.status(403).json({ error: 'Admin account deactivated.' });
    }

    const valid = await bcrypt.compare(password, admin.PasswordHash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid admin credentials.' });
    }

    // Update last login
    await query('UPDATE Admins SET LastLogin = NOW() WHERE AdminID = ?', [admin.AdminID]);

    const token = jwt.sign(
      { adminId: admin.AdminID, email: admin.Email, name: admin.Name, role: admin.Role, isAdmin: true },
      process.env.JWT_SECRET,
      { expiresIn: '12h' }
    );

    res.json({
      message: 'Admin login successful.',
      token,
      admin: { adminId: admin.AdminID, name: admin.Name, email: admin.Email, role: admin.Role }
    });
  } catch (err) {
    console.error('Admin login error:', err);
    res.status(500).json({ error: 'Admin login failed.' });
  }
});

// ── Toll Attendant Login (clock-in) ──
// Signing in opens a shift at the attendant's assigned gate and records the
// clock-in time. Signing in again while that shift is still open resumes it,
// so a page refresh or second device does not create duplicate shifts.
router.post('/attendant/login', async (req, res) => {
  try {
    const { password } = req.body;
    const email = normalizeEmail(req.body.email);
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const rows = await query(
      `SELECT a.*, g.GateName, g.Location, g.IsActive AS GateActive
       FROM Attendants a LEFT JOIN TollGates g ON g.GateID = a.AssignedGateID
       WHERE LOWER(a.Email) = ?`,
      [email]
    );
    if (rows.length === 0) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    const att = rows[0];

    if (att.LockedUntil && new Date(att.LockedUntil) > new Date()) {
      const remainingMin = Math.ceil((new Date(att.LockedUntil) - new Date()) / 60000);
      return res.status(423).json({ error: `Account locked. Try again in ${remainingMin} minute(s).` });
    }
    if (!att.IsActive) {
      return res.status(403).json({ error: 'Attendant account has been deactivated. Contact your administrator.' });
    }

    const valid = await bcrypt.compare(password, att.PasswordHash);
    if (!valid) {
      const attempts = (att.FailedLoginAttempts || 0) + 1;
      if (attempts >= 5) {
        await query('UPDATE Attendants SET FailedLoginAttempts = ?, LockedUntil = ? WHERE AttendantID = ?',
          [attempts, new Date(Date.now() + 15 * 60 * 1000), att.AttendantID]);
        return res.status(423).json({ error: 'Account locked due to too many failed attempts. Try again in 15 minutes.' });
      }
      await query('UPDATE Attendants SET FailedLoginAttempts = ? WHERE AttendantID = ?', [attempts, att.AttendantID]);
      return res.status(401).json({ error: 'Invalid email or password.', attemptsRemaining: 5 - attempts });
    }

    if (!att.AssignedGateID || !att.GateActive) {
      return res.status(403).json({ error: 'No active toll gate is assigned to your account. Contact your administrator.' });
    }

    // Clock in: resume the open shift at this gate, or start a new one.
    await closeStaleShifts();
    const open = await query(
      'SELECT ShiftID, GateID FROM Shifts WHERE AttendantID = ? AND ClockOut IS NULL ORDER BY ClockIn DESC',
      [att.AttendantID]
    );
    let shiftId = null;
    for (const s of open) {
      if (!shiftId && s.GateID === att.AssignedGateID) {
        shiftId = s.ShiftID;
      } else {
        await closeShift(s.ShiftID, 'Auto');   // gate reassigned since, or a duplicate
      }
    }
    const resumed = Boolean(shiftId);
    if (!shiftId) {
      const ins = await query('INSERT INTO Shifts (AttendantID, GateID) VALUES (?, ?)', [att.AttendantID, att.AssignedGateID]);
      shiftId = ins.insertId;
    }

    await query('UPDATE Attendants SET FailedLoginAttempts = 0, LockedUntil = NULL, LastLogin = NOW() WHERE AttendantID = ?',
      [att.AttendantID]);

    const token = jwt.sign(
      { attendantId: att.AttendantID, shiftId, gateId: att.AssignedGateID, isAttendant: true, name: `${att.FirstName} ${att.LastName}` },
      process.env.JWT_SECRET,
      { expiresIn: '14h' }
    );
    const shift = await getShiftSummary(shiftId);

    res.json({
      message: resumed ? 'Welcome back. Your shift is still open.' : 'Signed in. Your shift has started.',
      token,
      resumed,
      attendant: {
        attendantId: att.AttendantID,
        employeeNumber: att.EmployeeNumber,
        firstName: att.FirstName,
        lastName: att.LastName,
        email: att.Email,
        gate: { gateId: att.AssignedGateID, name: att.GateName, location: att.Location },
      },
      shift,
    });
  } catch (err) {
    console.error('Attendant login error:', err);
    res.status(500).json({ error: 'Attendant login failed.' });
  }
});

module.exports = router;
