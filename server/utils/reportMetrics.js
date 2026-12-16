// Pure helpers for the revenue report: toll gate activity tiers, the previous
// comparison period, and the frequent-traveller waiver rule. No database access,
// so the rules can be unit-tested on their own.

// A gate's traffic (vehicles that passed) is compared with the network average
// per active gate. Relative tiers stay meaningful whether the network as a whole
// is busy or quiet, unlike fixed top/middle/bottom thirds.
const ACTIVITY_TIERS = {
  busyAtOrAbove: 1.25,    // >= 125% of the network average
  lightBelow: 0.75,       // < 75% of the network average
};

// Classes counted as heavy vehicles for the maintenance indicator.
const HEAVY_CLASSES = ['Class4_HeavyBus', 'Class5_LightTruck', 'Class6_HeavyTruck'];

// Frequent-traveller waiver: paid trips by one vehicle through one plaza in a
// rolling window. Waived trips do not count toward the next waiver.
const WAIVER_RULE = {
  tripThreshold: 40,
  windowDays: 30,
  durationDays: 30,       // free passage at that plaza once awarded
  approachingFrom: 30,    // listed as "approaching" from this many trips
};

function classifyTier(vehicles, networkAverage) {
  if (!vehicles) return 'none';
  if (!networkAverage) return 'moderate';
  const ratio = vehicles / networkAverage;
  if (ratio >= ACTIVITY_TIERS.busyAtOrAbove) return 'busy';
  if (ratio < ACTIVITY_TIERS.lightBelow) return 'light';
  return 'moderate';
}

// The period of equal length immediately before [from, to] (inclusive dates,
// 'YYYY-MM-DD'). Returns null when the report has no start date (all time).
function previousPeriod(from, to) {
  if (!from || !to) return null;
  const iso = (d) => d.toISOString().slice(0, 10);
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  if (isNaN(start) || isNaN(end) || end < start) return null;
  const days = Math.round((end - start) / 86400000) + 1;
  const prevTo = new Date(start); prevTo.setUTCDate(prevTo.getUTCDate() - 1);
  const prevFrom = new Date(prevTo); prevFrom.setUTCDate(prevFrom.getUTCDate() - (days - 1));
  return { from: iso(prevFrom), to: iso(prevTo) };
}

// 'eligible' at the threshold, 'approaching' from approachingFrom, else null.
function waiverStanding(trips, rule = WAIVER_RULE) {
  if (trips >= rule.tripThreshold) return 'eligible';
  if (trips >= rule.approachingFrom) return 'approaching';
  return null;
}

// Combines per-gate wallet and cash aggregates (current and previous period)
// into ranked performance rows plus network figures.
// gates: [{ GateID, GateName, Province, Route, IsActive }]
// wallet/cash/prevWallet/prevCash: Map(GateID -> aggregate row)
function buildGatePerformance({ gates, wallet, cash, prevWallet, prevCash, hasPrevious }) {
  const num = (v) => Number(v) || 0;
  const rows = gates.map((g) => {
    const w = wallet.get(g.GateID) || {};
    const c = cash.get(g.GateID) || {};
    const walletPassed = num(w.completed);           // paid + waived wallet passages
    const cashPassed = num(c.cashCount);
    const vehicles = walletPassed + cashPassed;
    const prev = hasPrevious
      ? num((prevWallet.get(g.GateID) || {}).completed) + num((prevCash.get(g.GateID) || {}).cashCount)
      : null;
    const declined = num(w.failed);
    return {
      gateId: g.GateID,
      gate: g.GateName,
      province: g.Province,
      route: g.Route,
      isActive: !!g.IsActive,
      vehicles,
      walletPassed,
      cashPassed,
      waived: num(w.waived),
      declined,
      declineRate: walletPassed + declined > 0 ? declined / (walletPassed + declined) : null,
      heavy: num(w.heavy) + num(c.heavy),
      walletRevenue: num(w.revenue),
      cashRevenue: num(c.cashRevenue),
      previousVehicles: prev,
    };
  });

  const active = rows.filter((r) => r.isActive);
  const totalVehicles = rows.reduce((s, r) => s + r.vehicles, 0);
  const totalHeavy = rows.reduce((s, r) => s + r.heavy, 0);
  const averagePerGate = active.length ? active.reduce((s, r) => s + r.vehicles, 0) / active.length : 0;

  // Inactive gates are only listed when they still carried traffic.
  const ranked = rows
    .filter((r) => r.isActive || r.vehicles > 0)
    .map((r) => ({
      ...r,
      revenue: r.walletRevenue + r.cashRevenue,
      share: totalVehicles ? r.vehicles / totalVehicles : 0,
      heavyShare: r.vehicles ? r.heavy / r.vehicles : null,
      vsAverage: averagePerGate ? r.vehicles / averagePerGate : null,
      change: r.previousVehicles ? (r.vehicles - r.previousVehicles) / r.previousVehicles : null,
      tier: classifyTier(r.vehicles, averagePerGate),
    }))
    .sort((a, b) => b.vehicles - a.vehicles || b.revenue - a.revenue)
    .map((r, i) => ({ ...r, rank: i + 1 }));

  const tierCounts = { busy: 0, moderate: 0, light: 0, none: 0 };
  for (const r of ranked) tierCounts[r.tier] += 1;

  return {
    gates: ranked,
    network: {
      activeGates: active.length,
      totalVehicles,
      averagePerGate,
      heavyShare: totalVehicles ? totalHeavy / totalVehicles : null,
      previousVehicles: hasPrevious ? rows.reduce((s, r) => s + (r.previousVehicles || 0), 0) : null,
      tierCounts,
      thresholds: ACTIVITY_TIERS,
    },
  };
}

module.exports = {
  ACTIVITY_TIERS, HEAVY_CLASSES, WAIVER_RULE,
  classifyTier, previousPeriod, waiverStanding, buildGatePerformance,
};
