const rateLimit = require('express-rate-limit');

/**
 * Rate limiting middleware (mitigates brute-force / credential-stuffing).
 *
 * Account-level lockout already exists in the login flow (NFR03); these limiters
 * add an IP-level ceiling so register, login and especially the self-service
 * password reset cannot be hammered. Counts are per-IP within a rolling window.
 */

// General ceiling for the auth surface (login, register, profile, etc.).
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 50,                  // 50 auth requests / IP / 15 min
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' },
});

// Stricter ceiling shared by both password-reset steps (request a code, redeem
// a code). Each code also allows only a few wrong guesses (see routes/auth.js).
const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10,                  // 10 reset requests + redemptions / IP / hour
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many password reset attempts. Please try again later.' },
});

module.exports = { authLimiter, passwordResetLimiter };
