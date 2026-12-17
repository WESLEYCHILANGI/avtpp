/*
 * Traffic generator: fills the database with realistic toll activity for
 * stress testing and analytics.
 *
 * For every active toll gate it creates attendants (topped up to
 * ATTENDANTS_PER_GATE), USERS_PER_GATE road users who live near that gate, and
 * DAYS of history ending now:
 *  - three 8-hour attendant shifts a day (06:00, 14:00, 22:00), two attendants
 *    per shift, the current shift left open;
 *  - each road user's trips, simulated in time order against their wallet:
 *    top-ups before tolls, wallet tolls at the gate's tariff, declines when a
 *    user lets the balance run out (followed by a cash payment at the booth);
 *  - cash tolls from unregistered vehicles during each shift;
 *  - frequent-traveller waivers: when a vehicle reaches the trip threshold at a
 *    plaza, an administrator awards a waiver to about a third of them a little later, and
 *    the vehicle's trips there are then recorded at K0.
 * Traffic per gate is scaled so some plazas are busy and others light.
 *
 * Everything follows the same rules as the running app, so wallet balances,
 * receipts, shift attribution and waiver eligibility are consistent; check
 * with scripts/verify-traffic.js. Remove it all with scripts/cleanup-traffic.js.
 *
 * Usage (from server/):
 *   node scripts/generate-traffic.js
 *   ENV_FILE=.env.live CONFIRM_REMOTE=yes node scripts/generate-traffic.js
 * Options: USERS_PER_GATE=700 ATTENDANTS_PER_GATE=7 DAYS=60 SEED=2026
 *          DRY_RUN=1 (simulate and report, write nothing)  RESET=1 (remove a previous run first)
 */
const bcrypt = require('bcryptjs');
const {
  DOMAIN, EMAIL_LIKE, LOADTEST_PASSWORD, connect, rng, fmt, dbNow, insertRows, MIN, HOUR, DAY,
} = require('./lib/loadtest');
const { WAIVER_RULE } = require('../utils/reportMetrics');

const USERS_PER_GATE = parseInt(process.env.USERS_PER_GATE || '700', 10);
const ATTENDANTS_PER_GATE = parseInt(process.env.ATTENDANTS_PER_GATE || '7', 10);
const DAYS = parseInt(process.env.DAYS || '60', 10);
const SEED = parseInt(process.env.SEED || '2026', 10);
const DRY_RUN = process.env.DRY_RUN === '1';

const FIRST = ['Mwila', 'Chanda', 'Mutale', 'Bwalya', 'Mulenga', 'Chilufya', 'Kabwe', 'Musonda', 'Natasha', 'Thandiwe', 'Lungu', 'Mwansa',
  'Kondwani', 'Chipo', 'Mapalo', 'Temwani', 'Luyando', 'Kasonde', 'Mubanga', 'Chileshe', 'Mwape', 'Nchimunya', 'Habeenzu', 'Inonge',
  'Mutinta', 'Namwila', 'Kelvin', 'Grace', 'Joseph', 'Mary', 'Patrick', 'Ruth', 'Daniel', 'Esther', 'Brian', 'Agnes', 'Moses', 'Beatrice'];
const LAST = ['Banda', 'Phiri', 'Mwale', 'Tembo', 'Zulu', 'Lungu', 'Mulenga', 'Chola', 'Mwanza', 'Sakala', 'Daka', 'Ngoma', 'Kunda',
  'Mumba', 'Bwalya', 'Chanda', 'Kasonde', 'Nkonde', 'Siame', 'Simukonda', 'Hamududu', 'Mweemba', 'Hichilema', 'Kalaba', 'Musonda'];
const CLASS_MIX = [['Class1_Motorcycle', 5], ['Class2_LightVehicle', 58], ['Class3_Minibus', 15],
  ['Class4_HeavyBus', 5], ['Class5_LightTruck', 9], ['Class6_HeavyTruck', 8]];
const MAKES = {
  Class1_Motorcycle: [['Honda', 'CB125'], ['Yamaha', 'YBR125'], ['Bajaj', 'Boxer']],
  Class2_LightVehicle: [['Toyota', 'Corolla'], ['Toyota', 'Vitz'], ['Nissan', 'X-Trail'], ['Honda', 'Fit'], ['Toyota', 'Hilux'], ['Mazda', 'Demio']],
  Class3_Minibus: [['Toyota', 'Hiace'], ['Nissan', 'Caravan']],
  Class4_HeavyBus: [['Higer', 'KLQ6129'], ['Yutong', 'ZK6122'], ['Scania', 'K410']],
  Class5_LightTruck: [['Isuzu', 'NPR'], ['Toyota', 'Dyna'], ['Mitsubishi', 'Canter']],
  Class6_HeavyTruck: [['Scania', 'R460'], ['Volvo', 'FH16'], ['MAN', 'TGS'], ['Isuzu', 'Giga']],
};
// Relative traffic by hour of day (morning and evening peaks).
const HOUR_WEIGHTS = [0.2, 0.1, 0.1, 0.1, 0.3, 0.8, 1.6, 2.6, 2.4, 1.6, 1.3, 1.3, 1.4, 1.3, 1.4, 1.7, 2.4, 2.7, 2.0, 1.4, 1.0, 0.7, 0.5, 0.3];
const HOUR_PAIRS = HOUR_WEIGHTS.map((w, h) => [h, w]);
const AVG_HOUR_WEIGHT = HOUR_WEIGHTS.reduce((s, w) => s + w, 0) / 24;
// Busier and quieter plazas, so the activity tiers differ.
const BUSY = ['Shimabala', 'Kenneth Kaunda', 'Chirundu', 'Kasumbalesa', 'Kapiri'];
const LIGHT = ['Luangwa', 'Mpika', 'Zimba', 'Solwezi'];
const gateMultiplier = (name) => (BUSY.some(b => name.includes(b)) ? 1.6 : LIGHT.some(l => name.includes(l)) ? 0.45 : 1);
const SHIFT_STARTS = [6, 14, 22];
const SHIFT_HOURS = 8;
const TOPUP_AMOUNTS = [100, 150, 200, 300, 500];
const PROVIDERS = ['MTN_Money', 'Airtel_Money', 'Zamtel_Kwacha'];

async function main() {
  const db = connect({ write: !DRY_RUN });
  const { query, queryRaw } = db;

  try {
    await query('SELECT WaiverID FROM Waivers LIMIT 1');
    await query('SELECT VehicleClass, WaiverID FROM Transactions LIMIT 1');
  } catch {
    throw new Error('This database does not have the Waivers table / new Transactions columns yet. Start the current server against it once first.');
  }
  const [{ n: already }] = await query('SELECT COUNT(*) AS n FROM Users WHERE Email LIKE ?', [EMAIL_LIKE]);
  if (Number(already) > 0) {
    if (process.env.RESET !== '1') throw new Error(`Generated data already present (${already} users). Run cleanup-traffic.js or set RESET=1.`);
    if (!DRY_RUN) {
      console.log('RESET=1: removing the previous run…');
      await require('./cleanup-traffic').cleanup(db);
    }
  }

  const R = rng(SEED);
  const now = await dbNow(query);
  const last = new Date(now.getTime() - 2 * MIN);           // nothing after this
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - DAYS * DAY);

  const gates = (await query('SELECT GateID, GateName FROM TollGates WHERE IsActive = TRUE ORDER BY GateID'))
    .map(g => ({ id: g.GateID, name: g.GateName, mult: gateMultiplier(g.GateName) }));
  if (!gates.length) throw new Error('No active toll gates.');
  const tariff = new Map((await query('SELECT GateID, VehicleClass, Amount FROM TariffRates'))
    .map(t => [`${t.GateID}|${t.VehicleClass}`, parseFloat(t.Amount)]));
  const [admin] = await query('SELECT AdminID FROM Admins ORDER BY AdminID LIMIT 1');
  if (!admin) throw new Error('No administrator account to award waivers.');
  // On TiDB each server caches a block of upcoming AUTO_INCREMENT values, so
  // explicit IDs just above the current maximum could later be handed out
  // again by another server (a duplicate-key error on the next real insert).
  // There, generated IDs start a margin above the table's global allocator.
  const [{ v: version }] = await queryRaw('SELECT VERSION() AS v');
  const tidb = /tidb/i.test(version);
  const TIDB_MARGIN = 1000000;
  const maxId = async (table, col) => {
    let m = Number((await query(`SELECT COALESCE(MAX(${col}), 0) AS m FROM ${table}`))[0].m);
    if (tidb) {
      for (const r of await queryRaw(`SHOW TABLE ${table} NEXT_ROW_ID`)) m = Math.max(m, Number(r.NEXT_GLOBAL_ROW_ID) || 0);
      m += TIDB_MARGIN;
    }
    return m;
  };
  const ids = {
    att: await maxId('Attendants', 'AttendantID'), user: await maxId('Users', 'UserID'),
    acct: await maxId('Accounts', 'AccountID'), veh: await maxId('Vehicles', 'VehicleID'),
    shift: await maxId('Shifts', 'ShiftID'), waiver: await maxId('Waivers', 'WaiverID'),
    topup: await maxId('TopUps', 'TopUpID'), tx: await maxId('Transactions', 'TransactionID'),
    cash: await maxId('CashTolls', 'CashTollID'),
  };
  const plates = new Set((await query('SELECT LicencePlate FROM Vehicles')).map(r => r.LicencePlate));
  const LETTERS = 'ABCDEFGHJKLMNPRSTUVWXYZ';
  const newPlate = () => {
    for (;;) {
      const p = `${LETTERS[R.int(0, 22)]}${LETTERS[R.int(0, 22)]}${LETTERS[R.int(0, 22)]} ${R.int(1000, 9999)} ZM`;
      if (!plates.has(p)) { plates.add(p); return p; }
    }
  };
  const phone = () => `+260${R.pick(['95', '96', '97', '76', '77'])}${R.int(1000000, 9999999)}`;
  const gatePairs = gates.map(g => [g, g.mult]);
  const timeInHour = (dayStart, hour) => new Date(dayStart.getTime() + hour * HOUR + R.int(0, 59) * MIN + R.int(0, 59) * 1000);

  console.log(`Generating ${DAYS} days ending ${fmt(now)} for ${gates.length} gates…${tidb ? ` (TiDB: IDs from ${ids.user + 1} for users, ${ids.tx + 1} for transactions)` : ''}`);
  const hash = await bcrypt.hash(LOADTEST_PASSWORD, 10);

  // ── Attendants: top each gate up to ATTENDANTS_PER_GATE ──
  const existingAtt = new Map((await query(
    'SELECT AssignedGateID AS g, COUNT(*) AS n FROM Attendants WHERE IsActive = TRUE AND AssignedGateID IS NOT NULL GROUP BY AssignedGateID'
  )).map(r => [r.g, Number(r.n)]));
  const attendantRows = [];
  const gateAttendants = new Map();
  for (const g of gates) {
    const list = [];
    const need = Math.max(0, ATTENDANTS_PER_GATE - (existingAtt.get(g.id) || 0));
    for (let i = 1; i <= need; i += 1) {
      const id = ++ids.att;
      list.push(id);
      attendantRows.push([id, `LT-${String(g.id).padStart(2, '0')}-${i}`, R.pick(FIRST), R.pick(LAST),
        `att.g${g.id}.${i}@${DOMAIN}`, hash, phone(), g.id, 1, fmt(new Date(start.getTime() - 30 * DAY))]);
    }
    gateAttendants.set(g.id, list);
  }

  // ── Shifts: three a day, two attendants each, rotating through the gate's team ──
  const shiftRows = [];
  const shiftSlots = new Map();   // gateId -> Map(slotIndex -> [shift])
  const slotIndex = (t) => Math.floor((t.getTime() - start.getTime() - SHIFT_STARTS[0] * HOUR) / (SHIFT_HOURS * HOUR));
  for (const g of gates) {
    const team = gateAttendants.get(g.id);
    const slots = new Map();
    shiftSlots.set(g.id, slots);
    if (!team.length) continue;
    for (let d = 0; d <= DAYS; d += 1) {
      for (let k = 0; k < SHIFT_STARTS.length; k += 1) {
        const slotStart = new Date(start.getTime() + d * DAY + SHIFT_STARTS[k] * HOUR);
        if (slotStart > last) continue;
        const slotEnd = new Date(slotStart.getTime() + SHIFT_HOURS * HOUR);
        const idx = d * 3 + k;
        const crew = team.length >= 2 ? [team[(idx * 2) % team.length], team[(idx * 2 + 1) % team.length]] : [team[0]];
        const list = [];
        for (const att of crew) {
          const open = slotEnd > now;
          const clockIn = new Date(slotStart.getTime() + R.int(-10, 5) * MIN);
          const clockOut = open ? null : new Date(slotEnd.getTime() + R.int(0, 15) * MIN);
          const s = { id: ++ids.shift, att, gate: g.id, in: clockIn, out: clockOut };
          list.push(s);
          shiftRows.push([s.id, att, g.id, fmt(clockIn), clockOut ? fmt(clockOut) : null, open ? null : 'Logout', fmt(open ? now : clockOut)]);
        }
        slots.set(idx, list);
      }
    }
  }
  const onDuty = (gateId, t) => {
    const slots = shiftSlots.get(gateId);
    const i = slotIndex(t);
    const out = [];
    for (const j of [i - 1, i, i + 1]) {
      for (const s of slots.get(j) || []) if (s.in <= t && t <= (s.out || now)) out.push(s);
    }
    return out;
  };
  const nextShift = (gateId, t) => {
    const slots = shiftSlots.get(gateId);
    for (let j = slotIndex(t); j <= slotIndex(t) + 2; j += 1) {
      const s = (slots.get(j) || []).filter(x => x.in > t).sort((a, b) => a.in - b.in)[0];
      if (s) return s;
    }
    return null;
  };

  // ── Road users, wallets, vehicles ──
  const userRows = []; const accountRows = []; const vehicleRows = [];
  const users = [];
  for (const g of gates) {
    for (let n = 1; n <= USERS_PER_GATE; n += 1) {
      const u = {
        id: ++ids.user, acct: ++ids.acct, home: g,
        type: R.weighted([['commuter', 10], ['regular', 30], ['occasional', 60]]),
        lowFunder: R.chance(0.15), phone: phone(), vehicles: [],
      };
      const first = R.pick(FIRST); const lastName = R.pick(LAST);
      userRows.push([u.id, first, lastName, `g${g.id}.u${n}@${DOMAIN}`, hash, u.phone,
        fmt(new Date(start.getTime() - R.int(1, 300) * DAY)), 1]);
      const vcount = R.chance(0.08) ? 2 : 1;
      for (let v = 0; v < vcount; v += 1) {
        const cls = R.weighted(CLASS_MIX);
        const [make, model] = R.pick(MAKES[cls]);
        const veh = { id: ++ids.veh, cls, plate: newPlate(), primary: v === 0 };
        u.vehicles.push(veh);
        vehicleRows.push([veh.id, u.id, veh.plate, make, model, R.int(2008, 2024), cls, fmt(new Date(start.getTime() - R.int(1, 200) * DAY)), 1]);
      }
      users.push(u);
    }
  }

  // ── Trip plans ──
  const tripsFor = (u) => {
    const trips = [];
    const add = (t, gate, veh) => { if (t >= start && t <= last) trips.push({ t, gate, veh }); };
    const otherGate = () => R.weighted(gatePairs);
    for (const veh of u.vehicles) {
      const kind = veh.primary ? u.type : 'occasional';
      if (kind === 'commuter') {
        const pDay = 0.55 + 0.4 * R.next(); const pWeekend = 0.1 + 0.3 * R.next();
        for (let d = 0; d <= DAYS; d += 1) {
          const dayStart = new Date(start.getTime() + d * DAY);
          const weekday = ![0, 6].includes(dayStart.getUTCDay());
          if (R.chance(weekday ? pDay : pWeekend)) {
            add(timeInHour(dayStart, R.int(6, 8)), u.home, veh);
            add(timeInHour(dayStart, R.int(16, 18)), u.home, veh);
          }
          if (R.chance(0.04)) add(timeInHour(dayStart, R.weighted(HOUR_PAIRS)), otherGate(), veh);
        }
      } else {
        const perDay = kind === 'regular' ? ((2 + 2 * R.next()) * u.home.mult) / 7 : ((1 + 5 * R.next()) * u.home.mult) / 30;
        const homeShare = kind === 'regular' ? 0.75 : 0.4;
        for (let d = 0; d <= DAYS; d += 1) {
          const dayStart = new Date(start.getTime() + d * DAY);
          for (let k = R.poisson(perDay); k > 0; k -= 1) {
            add(timeInHour(dayStart, R.weighted(HOUR_PAIRS)), R.chance(homeShare) ? u.home : otherGate(), veh);
          }
        }
      }
    }
    return trips.sort((a, b) => a.t - b.t);
  };

  // ── Simulate every user's trips against their wallet ──
  const txs = []; const cashTolls = []; const topups = []; const waivers = []; const notifications = [];
  const stats = { declined: 0, waived: 0, eligibleEpisodes: 0, awarded: 0, notAwarded: 0 };
  const windowMs = WAIVER_RULE.windowDays * DAY;
  const tripsInWindow = (hist, at) => hist.filter(x => x > at - windowMs && x <= at).length;

  for (const u of users) {
    let balance = 0;
    let lastEvent = start;
    const history = new Map();     // vehicle|gate -> [paid trip times]
    const pending = new Map();     // vehicle|gate -> { awardAt }
    const active = new Map();      // vehicle|gate -> { id, from, to }
    const snoozed = new Map();     // vehicle|gate -> time the admin will look again

    const finalize = (key, veh, gateId, upTo) => {
      const p = pending.get(key);
      if (!p || p.awardAt > upTo || p.awardAt > last) return;
      pending.delete(key);
      const count = tripsInWindow(history.get(key) || [], p.awardAt.getTime());
      if (count < WAIVER_RULE.tripThreshold) return;      // dropped below by the time an admin looked
      const w = { id: ++ids.waiver, from: p.awardAt, to: new Date(p.awardAt.getTime() + WAIVER_RULE.durationDays * DAY) };
      active.set(key, w);
      stats.awarded += 1;
      const gateName = gates.find(x => x.id === gateId).name;
      waivers.push([w.id, veh.id, gateId, u.id, count, fmt(w.from), fmt(w.to), 'Active', admin.AdminID, fmt(w.from)]);
      notifications.push([u.id, 'Frequent-Traveller Waiver Awarded',
        `Vehicle ${veh.plate} passes ${gateName} toll-free for the next ${WAIVER_RULE.durationDays} days, after ${count} trips in ${WAIVER_RULE.windowDays} days.`,
        'account', 1, fmt(w.from)]);
    };
    const countTrip = (key, t) => {
      const hist = history.get(key) || [];
      hist.push(t.getTime());
      history.set(key, hist);
      if (pending.has(key) || (active.get(key) && t < active.get(key).to)) return;
      if ((snoozed.get(key) || 0) > t.getTime()) return;
      if (tripsInWindow(hist, t.getTime()) >= WAIVER_RULE.tripThreshold) {
        stats.eligibleEpisodes += 1;
        if (R.chance(0.35)) pending.set(key, { awardAt: new Date(t.getTime() + R.int(60, 72 * 60) * MIN) });
        else { stats.notAwarded += 1; snoozed.set(key, t.getTime() + 7 * DAY); }
      }
    };
    const attribution = (gateId, t) => {
      const crew = onDuty(gateId, t);
      return crew.length ? R.pick(crew) : null;
    };

    for (const trip of tripsFor(u)) {
      const { t, gate, veh } = trip;
      const amount = tariff.get(`${gate.id}|${veh.cls}`);
      if (amount == null) continue;
      const key = `${veh.id}|${gate.id}`;
      finalize(key, veh, gate.id, t);
      const shift = attribution(gate.id, t);
      const w = active.get(key);
      if (w && w.from <= t && t < w.to) {
        txs.push({ t, row: [u.acct, veh.id, gate.id, 0, fmt(t), 'Completed', 'ZMW', balance, shift?.att ?? null, shift?.id ?? null, veh.cls, w.id] });
        stats.waived += 1;
        lastEvent = t;
        continue;
      }
      if (balance < amount && !(u.lowFunder && R.chance(0.35))) {
        let top = R.pick(TOPUP_AMOUNTS) * (amount >= 200 ? 3 : 1);
        while (top < amount) top += 100;
        const lead = R.int(10, 24 * 60) * MIN;
        const at = new Date(Math.max(lastEvent.getTime() + MIN, t.getTime() - lead));
        if (at < t) {
          balance += top;
          topups.push({ t: at, row: [u.acct, top, R.pick(PROVIDERS), u.phone, null, 'Completed', fmt(at), fmt(new Date(at.getTime() + R.int(5, 40) * 1000)), 'ZMW'] });
        }
      }
      if (balance >= amount) {
        balance = Math.round((balance - amount) * 100) / 100;
        txs.push({ t, row: [u.acct, veh.id, gate.id, amount, fmt(t), 'Completed', 'ZMW', balance, shift?.att ?? null, shift?.id ?? null, veh.cls, null] });
        countTrip(key, t);
      } else {
        // Declined at the barrier; the driver pays cash at the booth.
        txs.push({ t, row: [u.acct, veh.id, gate.id, amount, fmt(t), 'Failed', 'ZMW', balance, shift?.att ?? null, shift?.id ?? null, veh.cls, null] });
        stats.declined += 1;
        let paidAt = new Date(t.getTime() + R.int(1, 4) * MIN);
        let cashShift = attribution(gate.id, paidAt);
        if (!cashShift) {
          cashShift = nextShift(gate.id, paidAt);
          if (cashShift) paidAt = new Date(cashShift.in.getTime() + MIN);
        }
        if (cashShift && paidAt <= last) {
          cashTolls.push({ t: paidAt, gate: gate.id, row: [cashShift.id, cashShift.att, gate.id, veh.plate, veh.id, veh.cls, amount,
            Math.ceil(amount / 50) * 50, 'Confirmed', null, fmt(new Date(paidAt.getTime() - MIN)), fmt(paidAt)] });
          countTrip(key, paidAt);
        }
      }
      lastEvent = t;
    }
    for (const [key, p] of pending) {
      const [vehId, gateId] = key.split('|').map(Number);
      finalize(key, u.vehicles.find(v => v.id === vehId), gateId, p.awardAt);
    }
    u.balance = balance;
  }

  // ── Cash tolls from unregistered vehicles during each shift ──
  const unregisteredPlates = () => {
    for (;;) {
      const p = `${LETTERS[R.int(0, 22)]}${LETTERS[R.int(0, 22)]}${LETTERS[R.int(0, 22)]} ${R.int(1000, 9999)}`;
      if (!plates.has(`${p} ZM`)) return p;
    }
  };
  let cancelled = 0;
  for (const g of gates) {
    for (const [, crew] of shiftSlots.get(g.id)) {
      const from = crew.reduce((m, s) => (s.in < m ? s.in : m), crew[0].in);
      const to = crew.reduce((m, s) => ((s.out || now) > m ? (s.out || now) : m), crew[0].out || now);
      for (let h = new Date(from); h < to; h = new Date(h.getTime() + HOUR)) {
        const expected = 3.4 * g.mult * HOUR_WEIGHTS[h.getUTCHours()] / AVG_HOUR_WEIGHT;
        for (let k = R.poisson(expected); k > 0; k -= 1) {
          const t = new Date(h.getTime() + R.int(0, 3599) * 1000);
          if (t > last) continue;
          const shift = onDuty(g.id, t).filter(s => crew.includes(s));
          if (!shift.length) continue;
          const s = R.pick(shift);
          const cls = R.weighted(CLASS_MIX);
          const amount = tariff.get(`${g.id}|${cls}`);
          if (amount == null) continue;
          const isCancelled = R.chance(0.03);
          if (isCancelled) cancelled += 1;
          // Confirmed before the attendant clocks out.
          const resolved = new Date(Math.max(t.getTime(),
            Math.min(t.getTime() + R.int(30, 180) * 1000, s.out ? s.out.getTime() - 1000 : Infinity)));
          cashTolls.push({ t: resolved, gate: g.id, row: [s.id, s.att, g.id, unregisteredPlates(), null, cls, amount,
            isCancelled ? null : Math.ceil(amount / 50) * 50, isCancelled ? 'Cancelled' : 'Confirmed', null, fmt(t), fmt(resolved)] });
        }
      }
    }
  }

  // IDs in time order, like the live system; receipts and references follow the app's formats.
  txs.sort((a, b) => a.t - b.t);
  cashTolls.sort((a, b) => a.t - b.t);
  topups.sort((a, b) => a.t - b.t);
  const txRows = txs.map(x => [++ids.tx, ...x.row]);
  const cashRows = cashTolls.map((x) => {
    const id = ++ids.cash;
    const row = [id, ...x.row];
    if (row[9] === 'Confirmed') row[10] = `CASH-${String(x.gate).padStart(2, '0')}-${String(id).padStart(6, '0')}`;
    return row;
  });
  const topupRows = topups.map((x) => {
    const id = ++ids.topup;
    const row = [id, ...x.row];
    row[5] = `AVTPP-L${id.toString(36).toUpperCase().padStart(7, '0')}`;
    return row;
  });
  for (const u of users) accountRows.push([u.acct, u.id, u.balance, 50]);

  // ── Summary ──
  const walletPaid = txs.filter(x => x.row[5] === 'Completed').reduce((s, x) => s + x.row[3], 0);
  const cashPaid = cashTolls.filter(x => x.row[8] === 'Confirmed').reduce((s, x) => s + x.row[6], 0);
  console.log(`  attendants ${attendantRows.length}, shifts ${shiftRows.length}`);
  console.log(`  road users ${userRows.length}, vehicles ${vehicleRows.length}, top-ups ${topupRows.length}`);
  console.log(`  wallet passages ${txRows.length} (declined ${stats.declined}, waived ${stats.waived}), cash tolls ${cashRows.length} (cancelled ${cancelled})`);
  console.log(`  waiver eligibility reached ${stats.eligibleEpisodes} times: awarded ${stats.awarded}, left for review ${stats.notAwarded}`);
  console.log(`  revenue: wallet K${walletPaid.toFixed(2)} (${((walletPaid / (walletPaid + cashPaid)) * 100).toFixed(1)}%), cash K${cashPaid.toFixed(2)}`);
  if (DRY_RUN) { console.log('DRY_RUN: nothing written.'); return; }

  // ── Write ──
  const t0 = Date.now();
  const step = async (label, table, cols, rows) => {
    process.stdout.write(`  writing ${label} (${rows.length})… `);
    await insertRows(queryRaw, table, cols, rows);
    console.log('done');
  };
  await step('attendants', 'Attendants', ['AttendantID', 'EmployeeNumber', 'FirstName', 'LastName', 'Email', 'PasswordHash', 'PhoneNumber', 'AssignedGateID', 'IsActive', 'DateCreated'], attendantRows);
  await step('users', 'Users', ['UserID', 'FirstName', 'LastName', 'Email', 'PasswordHash', 'PhoneNumber', 'DateRegistered', 'IsActive'], userRows);
  await step('wallets', 'Accounts', ['AccountID', 'UserID', 'Balance', 'LowBalanceThreshold'], accountRows);
  await step('vehicles', 'Vehicles', ['VehicleID', 'UserID', 'LicencePlate', 'Make', 'Model', 'Year', 'VehicleClass', 'DateAdded', 'IsActive'], vehicleRows);
  await step('shifts', 'Shifts', ['ShiftID', 'AttendantID', 'GateID', 'ClockIn', 'ClockOut', 'ClockOutType', 'LastActivity'], shiftRows);
  await step('waivers', 'Waivers', ['WaiverID', 'VehicleID', 'GateID', 'UserID', 'TripsAtAward', 'ValidFrom', 'ValidTo', 'Status', 'AwardedBy', 'AwardedAt'], waivers);
  await step('top-ups', 'TopUps', ['TopUpID', 'AccountID', 'Amount', 'Provider', 'PhoneNumber', 'TransactionRef', 'Status', 'CreatedAt', 'CompletedAt', 'Currency'], topupRows);
  await step('wallet transactions', 'Transactions', ['TransactionID', 'AccountID', 'VehicleID', 'GateID', 'Amount', 'TransactionDateTime', 'Status', 'Currency', 'BalanceAfter', 'AttendantID', 'ShiftID', 'VehicleClass', 'WaiverID'], txRows);
  await step('cash tolls', 'CashTolls', ['CashTollID', 'ShiftID', 'AttendantID', 'GateID', 'LicencePlate', 'VehicleID', 'VehicleClass', 'Amount', 'AmountReceived', 'Status', 'ReceiptNumber', 'InitiatedAt', 'ResolvedAt'], cashRows);
  await step('notifications', 'Notifications', ['UserID', 'Title', 'Message', 'Type', 'IsRead', 'CreatedAt'], notifications);
  await require('./lib/loadtest').analyzeTables(queryRaw);
  console.log(`Written in ${((Date.now() - t0) / 1000).toFixed(1)} s. Sign in as any generated user or attendant with the password in scripts/lib/loadtest.js.`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });
