/**
 * SMS delivery (simulated).
 *
 * No SMS provider is integrated (project scope §1.6.2), so messages are written
 * to the server log instead of being sent, in the same way the mobile-money
 * gateway is simulated. A live integration replaces the body of sendSms only.
 */
async function sendSms(phone, message) {
  if (process.env.NODE_ENV !== 'test') {
    console.log(`[SMS SIMULATION] to ${phone}: ${message}`);
  }
  return { delivered: true, mode: 'simulation' };
}

module.exports = { sendSms };
