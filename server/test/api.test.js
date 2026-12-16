// API contract tests — these exercise validation, authentication, and routing,
// all of which resolve before any database access, so they need no live DB.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_secret_key';
process.env.GATE_API_KEY = 'test_gate_key';

const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../app');

const userToken = jwt.sign({ userId: 1, email: 'u@x.com' }, process.env.JWT_SECRET, { expiresIn: '1h' });
const adminToken = jwt.sign({ adminId: 1, isAdmin: true }, process.env.JWT_SECRET, { expiresIn: '1h' });

test('GET /api/health returns ok', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
});

test('unknown /api route returns 404 JSON', async () => {
  const res = await request(app).get('/api/does-not-exist');
  assert.equal(res.status, 404);
  assert.ok(res.body.error);
});

test('register requires all fields', async () => {
  const res = await request(app).post('/api/auth/register').send({ email: 'a@b.com' });
  assert.equal(res.status, 400);
});

test('register rejects a password shorter than 8 chars', async () => {
  const res = await request(app).post('/api/auth/register')
    .send({ firstName: 'A', lastName: 'B', email: 'a@b.com', phone: '123', password: 'short' });
  assert.equal(res.status, 400);
});

test('login requires email and password', async () => {
  const res = await request(app).post('/api/auth/login').send({ email: 'a@b.com' });
  assert.equal(res.status, 400);
});

test('protected route rejects a missing token', async () => {
  const res = await request(app).get('/api/vehicles');
  assert.equal(res.status, 401);
});

test('protected route rejects an invalid token', async () => {
  const res = await request(app).get('/api/wallet/balance').set('Authorization', 'Bearer not-a-token');
  assert.equal(res.status, 403);
});

test('gate-trigger rejects a missing device key', async () => {
  const res = await request(app).post('/api/toll/gate-trigger').send({ licencePlate: 'ABC 123 ZM', gateId: 1 });
  assert.equal(res.status, 401);
});

test('gate-trigger rejects a wrong device key', async () => {
  const res = await request(app).post('/api/toll/gate-trigger')
    .set('x-gate-key', 'wrong-key').send({ licencePlate: 'ABC 123 ZM', gateId: 1 });
  assert.equal(res.status, 401);
});

test('admin route rejects a missing token', async () => {
  const res = await request(app).get('/api/admin/dashboard');
  assert.equal(res.status, 401);
});

test('admin route rejects a non-admin (user) token', async () => {
  const res = await request(app).get('/api/admin/dashboard').set('Authorization', `Bearer ${userToken}`);
  assert.equal(res.status, 403);
});

test('top-up enforces the minimum amount', async () => {
  const res = await request(app).post('/api/wallet/topup')
    .set('Authorization', `Bearer ${userToken}`)
    .send({ amount: 5, provider: 'MTN_Money', phoneNumber: '0977000000' });
  assert.equal(res.status, 400);
});

test('top-up rejects an invalid mobile-money provider', async () => {
  const res = await request(app).post('/api/wallet/topup')
    .set('Authorization', `Bearer ${userToken}`)
    .send({ amount: 100, provider: 'NotAProvider', phoneNumber: '0977000000' });
  assert.equal(res.status, 400);
});

test('road-user route rejects an admin token', async () => {
  const res = await request(app).get('/api/vehicles').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(res.status, 403);
});

test('attendant login requires email and password', async () => {
  const res = await request(app).post('/api/auth/attendant/login').send({ email: 'att@nrfa.gov.zm' });
  assert.equal(res.status, 400);
});

test('attendant route rejects a missing token', async () => {
  const res = await request(app).get('/api/attendant/shift');
  assert.equal(res.status, 401);
});

test('attendant route rejects a road-user token', async () => {
  const res = await request(app).get('/api/attendant/shift').set('Authorization', `Bearer ${userToken}`);
  assert.equal(res.status, 403);
});

test('attendant route rejects an admin token', async () => {
  const res = await request(app).post('/api/attendant/cash-tolls').set('Authorization', `Bearer ${adminToken}`)
    .send({ licencePlate: 'BAA 1234 ZM' });
  assert.equal(res.status, 403);
});

test('attendant settings reject a road-user token', async () => {
  const res = await request(app).put('/api/attendant/change-password').set('Authorization', `Bearer ${userToken}`)
    .send({ currentPassword: 'a', newPassword: 'abcdefgh' });
  assert.equal(res.status, 403);
});

test('admin transaction log rejects a road-user token', async () => {
  const res = await request(app).get('/api/admin/transactions').set('Authorization', `Bearer ${userToken}`);
  assert.equal(res.status, 403);
});

test('admin attendant management rejects a road-user token', async () => {
  const res = await request(app).get('/api/admin/attendants').set('Authorization', `Bearer ${userToken}`);
  assert.equal(res.status, 403);
});

test('adding a vehicle requires all fields', async () => {
  const res = await request(app).post('/api/vehicles')
    .set('Authorization', `Bearer ${userToken}`)
    .send({ make: 'Toyota' });
  assert.equal(res.status, 400);
});

test('password reset: requesting a code requires an email', async () => {
  const res = await request(app).post('/api/auth/forgot-password').send({});
  assert.equal(res.status, 400);
});

test('password reset: redeeming requires email, code and new password', async () => {
  const res = await request(app).post('/api/auth/reset-password').send({ email: 'a@b.com', newPassword: 'longenough1' });
  assert.equal(res.status, 400);
});

test('password reset: redeeming rejects a password shorter than 8 chars', async () => {
  const res = await request(app).post('/api/auth/reset-password')
    .send({ email: 'a@b.com', code: '123456', newPassword: 'short' });
  assert.equal(res.status, 400);
});

test('admin gate simulator rejects a request with no token', async () => {
  const res = await request(app).post('/api/admin/gate-simulator').send({ licencePlate: 'ABC 123 ZM', gateId: 1 });
  assert.equal(res.status, 401);
});

test('admin gate simulator rejects a road-user token', async () => {
  const res = await request(app).post('/api/admin/gate-simulator')
    .set('Authorization', `Bearer ${userToken}`)
    .send({ licencePlate: 'ABC 123 ZM', gateId: 1 });
  assert.equal(res.status, 403);
});

test('admin gate simulator validates its input', async () => {
  const res = await request(app).post('/api/admin/gate-simulator')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ gateId: 1 });
  assert.equal(res.status, 400);
});

test('waiver endpoints reject a request with no token', async () => {
  const res = await request(app).post('/api/admin/waivers').send({ vehicleId: 1, gateId: 1 });
  assert.equal(res.status, 401);
  const list = await request(app).get('/api/admin/frequent-travellers');
  assert.equal(list.status, 401);
});

test('waiver endpoints reject a road-user token', async () => {
  const res = await request(app).post('/api/admin/waivers')
    .set('Authorization', `Bearer ${userToken}`)
    .send({ vehicleId: 1, gateId: 1 });
  assert.equal(res.status, 403);
});

test('awarding a waiver requires a vehicle and a gate', async () => {
  const res = await request(app).post('/api/admin/waivers')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ vehicleId: 1 });
  assert.equal(res.status, 400);
  const bad = await request(app).post('/api/admin/waivers')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ vehicleId: 'abc', gateId: 1 });
  assert.equal(bad.status, 400);
});

test('revoking a waiver validates the ID', async () => {
  const res = await request(app).put('/api/admin/waivers/abc/revoke')
    .set('Authorization', `Bearer ${adminToken}`).send({});
  assert.equal(res.status, 400);
});

test('frequent travellers validates the gate filter', async () => {
  const res = await request(app).get('/api/admin/frequent-travellers?gateId=xyz')
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(res.status, 400);
});

test('gate activity requires an admin token', async () => {
  const res = await request(app).get('/api/admin/gates/1/activity');
  assert.equal(res.status, 401);
  const user = await request(app).get('/api/admin/gates/1/activity').set('Authorization', `Bearer ${userToken}`);
  assert.equal(user.status, 403);
});

test('gate activity validates the gate ID', async () => {
  const res = await request(app).get('/api/admin/gates/abc/activity').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(res.status, 400);
});
