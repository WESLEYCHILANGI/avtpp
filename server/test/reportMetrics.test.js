const test = require('node:test');
const assert = require('node:assert');
const {
  WAIVER_RULE, classifyTier, previousPeriod, waiverStanding, buildGatePerformance,
} = require('../utils/reportMetrics');

test('activity tier: busy at 125% of the average, light below 75%', () => {
  assert.equal(classifyTier(125, 100), 'busy');
  assert.equal(classifyTier(124, 100), 'moderate');
  assert.equal(classifyTier(75, 100), 'moderate');
  assert.equal(classifyTier(74, 100), 'light');
  assert.equal(classifyTier(0, 100), 'none');
});

test('previous period has the same length and ends the day before', () => {
  assert.deepEqual(previousPeriod('2026-12-01', '2026-12-30'), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(previousPeriod('2026-12-16', '2026-12-16'), { from: '2026-12-15', to: '2026-12-15' });
  assert.deepEqual(previousPeriod('2026-03-01', '2026-03-07'), { from: '2026-02-22', to: '2026-02-28' });
  assert.equal(previousPeriod(null, '2026-12-16'), null);
  assert.equal(previousPeriod('2026-12-16', '2026-12-01'), null);
});

test('waiver standing: eligible at exactly the threshold, not one below', () => {
  assert.equal(WAIVER_RULE.tripThreshold, 40);
  assert.equal(waiverStanding(40), 'eligible');
  assert.equal(waiverStanding(39), 'approaching');
  assert.equal(waiverStanding(WAIVER_RULE.approachingFrom), 'approaching');
  assert.equal(waiverStanding(WAIVER_RULE.approachingFrom - 1), null);
});

test('gate performance ranks by traffic, keeps idle gates and tiers them', () => {
  const gates = [
    { GateID: 1, GateName: 'A', Province: 'P', Route: 'R', IsActive: 1 },
    { GateID: 2, GateName: 'B', Province: 'P', Route: 'R', IsActive: 1 },
    { GateID: 3, GateName: 'C', Province: 'P', Route: 'R', IsActive: 1 },
    { GateID: 4, GateName: 'Idle', Province: 'P', Route: 'R', IsActive: 1 },
    { GateID: 5, GateName: 'Closed', Province: 'P', Route: 'R', IsActive: 0 },
  ];
  // Wallet passages (completed incl. waived) + cash = vehicles.
  const wallet = new Map([
    [1, { completed: 180, failed: 20, waived: 5, revenue: 7000, heavy: 30 }],
    [2, { completed: 90, failed: 0, waived: 0, revenue: 3600, heavy: 0 }],
    [3, { completed: 20, failed: 5, waived: 0, revenue: 800, heavy: 2 }],
  ]);
  const cash = new Map([[1, { cashCount: 20, cashRevenue: 800, heavy: 10 }]]);
  const prevWallet = new Map([[1, { completed: 160 }]]);
  const perf = buildGatePerformance({ gates, wallet, cash, prevWallet, prevCash: new Map(), hasPrevious: true });

  // Average over the 4 active gates: (200 + 90 + 20 + 0) / 4 = 77.5
  assert.equal(perf.network.averagePerGate, 77.5);
  assert.deepEqual(perf.gates.map(g => g.gate), ['A', 'B', 'C', 'Idle']); // closed gate without traffic is hidden
  const [a, b, c, idle] = perf.gates;
  assert.equal(a.vehicles, 200);
  assert.equal(a.tier, 'busy');        // 200 / 77.5 = 2.58
  assert.equal(b.tier, 'moderate');    // 90 / 77.5 = 1.16
  assert.equal(c.tier, 'light');       // 20 / 77.5 = 0.26
  assert.equal(idle.tier, 'none');
  assert.equal(a.heavyShare, 40 / 200);
  assert.equal(a.change, (200 - 160) / 160);
  assert.equal(b.change, null);        // no traffic in the previous period
  assert.equal(a.declineRate, 20 / 200);
  assert.equal(a.revenue, 7800);
  assert.deepEqual(perf.network.tierCounts, { busy: 1, moderate: 1, light: 1, none: 1 });
});
