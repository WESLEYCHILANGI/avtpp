import { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../../services/api';
import Tabs from '../../components/Tabs';
import { DailyRevenueChart, BarList, ProportionBar, Legend, HourlyBars } from '../../components/Charts';
import { formatMoney, formatDate, VEHICLE_CLASS_LABELS } from '../../utils/format';
import FrequentTravellers from './FrequentTravellers';

// Activity tiers come from the server (traffic vs the network average per gate).
// Shape carries the meaning in the monochrome theme; the label always says it.
const TIER_META = {
  busy: { label: 'Busy', cls: 'badge badge-primary' },
  moderate: { label: 'Moderate', cls: 'badge' },
  light: { label: 'Light', cls: 'badge badge-warning' },
  none: { label: 'No activity', cls: 'badge badge-danger' },
};
const TIER_ORDER = ['busy', 'moderate', 'light', 'none'];
const signedPct = (v) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(1)}%`);
const count = (v) => (Number(v) || 0).toLocaleString();
const pad2 = (h) => String(h).padStart(2, '0');

const RANGES = [
  { key: 'today', label: 'Today', days: 1 },
  { key: '7d', label: '7 days', days: 7 },
  { key: '30d', label: '30 days', days: 30 },
  { key: '90d', label: '90 days', days: 90 },
  { key: 'all', label: 'All time' },
  { key: 'custom', label: 'Custom' },
];

function isoLocal(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function rangeDates(key) {
  const r = RANGES.find(x => x.key === key);
  if (!r?.days) return { dateFrom: '', dateTo: '' };
  const to = new Date();
  const from = new Date();
  from.setDate(to.getDate() - (r.days - 1));
  return { dateFrom: isoLocal(from), dateTo: isoLocal(to) };
}
const pct = (v) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`);

export default function AdminReports() {
  const [range, setRange] = useState('30d');
  const [custom, setCustom] = useState(() => rangeDates('30d'));
  const [gateId, setGateId] = useState('');
  const [gates, setGates] = useState([]);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [trendView, setTrendView] = useState('chart');
  const [tableView, setTableView] = useState('gate');

  const params = useMemo(() => {
    const dates = range === 'custom' ? custom : rangeDates(range);
    const p = new URLSearchParams();
    if (dates.dateFrom) p.append('dateFrom', dates.dateFrom);
    if (dates.dateTo) p.append('dateTo', dates.dateTo);
    if (gateId) p.append('gateId', gateId);
    return p.toString();
  }, [range, custom, gateId]);

  const load = useCallback(async (qs) => {
    setLoading(true);
    try {
      const res = await api.get(`/admin/reports?${qs}`, true);
      setReport(res.data);
    } catch (err) {
      console.error('Failed to load report:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    api.get('/admin/gates', true).then(res => setGates(res.data.gates)).catch(err => console.error(err));
  }, []);
  // Presets and the gate filter apply immediately; a custom range applies on "Apply".
  useEffect(() => { if (range !== 'custom') load(params); }, [range, gateId]); // eslint-disable-line react-hooks/exhaustive-deps

  const s = report?.summary;
  const gateName = gates.find(g => String(g.GateID) === String(gateId))?.GateName;

  // Merge wallet revenue by gate with cash by gate.
  const gateRows = useMemo(() => {
    if (!report) return [];
    const map = new Map();
    for (const g of report.revenueByGate) {
      map.set(g.GateName, {
        gate: g.GateName, province: g.Province, transactions: Number(g.transactionCount),
        completed: Number(g.successCount), failed: Number(g.failedCount),
        wallet: parseFloat(g.revenue) || 0, cash: 0, cashCount: 0,
      });
    }
    for (const c of report.cashByGate) {
      const row = map.get(c.GateName) || { gate: c.GateName, province: '', transactions: 0, completed: 0, failed: 0, wallet: 0, cash: 0, cashCount: 0 };
      row.cash = c.cashRevenue; row.cashCount = Number(c.cashCount);
      map.set(c.GateName, row);
    }
    return [...map.values()].map(r => ({ ...r, total: r.wallet + r.cash })).sort((a, b) => b.total - a.total);
  }, [report]);

  const classRows = useMemo(() => (report?.revenueByClass || []).map(c => ({
    cls: c.VehicleClass, label: VEHICLE_CLASS_LABELS[c.VehicleClass] || c.VehicleClass,
    vehicles: c.vehiclesCharged, walletCharged: c.walletCharged, cashCharged: c.cashCharged,
    waived: c.waived, declined: c.declined,
    wallet: c.walletRevenue, cash: c.cashRevenue, revenue: c.revenue,
    rate: c.rateMin == null ? '—' : c.rateMin === c.rateMax ? formatMoney(c.rateMin) : `${formatMoney(c.rateMin)}–${formatMoney(c.rateMax)}`,
  })), [report]);
  const classTotals = useMemo(() => classRows.reduce((t, c) => ({
    vehicles: t.vehicles + c.vehicles, waived: t.waived + c.waived, declined: t.declined + c.declined,
    wallet: t.wallet + c.wallet, cash: t.cash + c.cash, revenue: t.revenue + c.revenue,
  }), { vehicles: 0, waived: 0, declined: 0, wallet: 0, cash: 0, revenue: 0 }), [classRows]);

  const perf = report?.performance;
  const selectedPerf = gateId ? perf?.gates.find(g => String(g.gateId) === String(gateId)) : null;
  const peakHour = report?.hourly?.reduce((a, b) => (b.vehicles > a.vehicles ? b : a), { hour: 0, vehicles: 0 });
  const prevLabel = perf?.previousPeriod
    ? `vs ${formatDate(`${perf.previousPeriod.from}T00:00:00`)} – ${formatDate(`${perf.previousPeriod.to}T00:00:00`)}`
    : 'No earlier period to compare';

  const combined = s?.combinedRevenue || 0;
  const tollCount = (s?.chargedCount ?? s?.completedCount ?? 0) + (s?.cashTransactions || 0);
  const busiest = gateRows[0];
  const periodLabel = report?.daily
    ? (range === 'all' ? `All time · daily chart shows ${formatDate(`${report.daily.from}T00:00:00`)} – ${formatDate(`${report.daily.to}T00:00:00`)}`
      : `${formatDate(`${report.daily.from}T00:00:00`)} – ${formatDate(`${report.daily.to}T00:00:00`)}`)
    : '';

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">{periodLabel}{gateName ? ` · ${gateName}` : ' · All toll gates'}</div>
          <h2>Revenue analytics</h2>
        </div>
      </div>

      <div className="toolbar">
        <div className="form-group" style={{ minWidth: 0 }}>
          <label>Period</label>
          <Tabs items={RANGES.map(r => ({ key: r.key, label: r.label }))} value={range} onChange={setRange} label="Report period" id="range-tabs" />
        </div>
        {range === 'custom' && (
          <>
            <div className="form-group">
              <label htmlFor="rep-from">From</label>
              <input id="rep-from" type="date" className="form-input" value={custom.dateFrom} onChange={e => setCustom({ ...custom, dateFrom: e.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="rep-to">To</label>
              <input id="rep-to" type="date" className="form-input" value={custom.dateTo} onChange={e => setCustom({ ...custom, dateTo: e.target.value })} />
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => load(params)} id="apply-custom-range">Apply</button>
          </>
        )}
        <div className="toolbar-spacer" />
        <div className="form-group">
          <label htmlFor="rep-gate">Toll gate</label>
          <select id="rep-gate" className="form-select" value={gateId} onChange={e => setGateId(e.target.value)}>
            <option value="">All gates</option>
            {gates.map(g => <option key={g.GateID} value={g.GateID}>{g.GateName}</option>)}
          </select>
        </div>
      </div>

      {!report && loading ? (
        <div className="loading-spinner"><div className="spinner"></div></div>
      ) : report ? (
        <div style={{ opacity: loading ? 0.55 : 1, transition: 'opacity 0.2s' }}>
          <div className="stats-grid kpi-6">
            <div className="stat-card hero">
              <div className="stat-value" id="kpi-combined">{formatMoney(combined)}</div>
              <div className="stat-label">Total revenue</div>
              <div className="stat-meta">{tollCount.toLocaleString()} tolls collected</div>
            </div>
            <div className="stat-card key-wallet">
              <div className="stat-value">{formatMoney(s.totalRevenue)}</div>
              <div className="stat-label">Wallet (online)</div>
              <div className="stat-meta">{(s.completedCount || 0).toLocaleString()} payments · {combined ? Math.round((s.totalRevenue / combined) * 100) : 0}% of total</div>
            </div>
            <div className="stat-card key-cash">
              <div className="stat-value">{formatMoney(s.cashRevenue)}</div>
              <div className="stat-label">Cash</div>
              <div className="stat-meta">{(s.cashTransactions || 0).toLocaleString()} cash tolls · {combined ? Math.round((s.cashRevenue / combined) * 100) : 0}% of total</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{pct(s.successRate)}</div>
              <div className="stat-label">Wallet payment success</div>
              <div className="stat-meta"><strong>{s.failedCount || 0}</strong> declined for insufficient funds</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{formatMoney(tollCount ? combined / tollCount : 0)}</div>
              <div className="stat-label">Average toll</div>
              <div className="stat-meta">Across wallet and cash</div>
            </div>
            <div className="stat-card">
              <div className="stat-value wrap" style={{ fontSize: '1.05rem', lineHeight: 1.35 }}>{busiest ? busiest.gate : '—'}</div>
              <div className="stat-label">Highest-earning gate</div>
              <div className="stat-meta">{busiest ? `${formatMoney(busiest.total)} · ${combined ? Math.round((busiest.total / combined) * 100) : 0}% of total` : 'No tolls yet'}</div>
            </div>
          </div>

          <div className="grid-main-side">
            <div className="card">
              <div className="card-header">
                <div>
                  <h3>Daily revenue</h3>
                  <div className="card-subtitle">Wallet and cash collections per day</div>
                </div>
                <Tabs items={[{ key: 'chart', label: 'Chart' }, { key: 'table', label: 'Table' }]} value={trendView} onChange={setTrendView} label="Daily revenue view" />
              </div>
              <div className="card-body">
                {trendView === 'chart' ? (
                  <>
                    <Legend items={[{ kind: 'wallet', label: 'Wallet (online)' }, { kind: 'cash', label: 'Cash' }]} />
                    <div style={{ marginTop: 12 }}><DailyRevenueChart days={report.daily.days} /></div>
                  </>
                ) : (
                  <div className="table-container table-scroll" style={{ margin: '-20px' }}>
                    <table className="data-table">
                      <thead><tr><th>Date</th><th className="num">Wallet</th><th className="num">Cash</th><th className="num">Total</th><th className="num">Tolls</th><th className="num">Failed</th></tr></thead>
                      <tbody>
                        {[...report.daily.days].reverse().map(d => (
                          <tr key={d.day}>
                            <td>{formatDate(`${d.day}T00:00:00`)}</td>
                            <td className="num">{formatMoney(d.walletRevenue)}</td>
                            <td className="num">{formatMoney(d.cashRevenue)}</td>
                            <td className="num strong">{formatMoney(d.walletRevenue + d.cashRevenue)}</td>
                            <td className="num">{d.completed + d.cashCount}</td>
                            <td className="num">{d.failed}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            <div className="card">
              <div className="card-header"><div><h3>Payment mix</h3><div className="card-subtitle">Share of revenue and wallet outcomes</div></div></div>
              <div className="card-body">
                <div className="eyebrow">Revenue by payment method</div>
                <ProportionBar ariaLabel="Revenue by payment method" format={formatMoney} parts={[
                  { kind: 'wallet', label: 'Wallet (online)', value: s.totalRevenue || 0 },
                  { kind: 'cash', label: 'Cash', value: s.cashRevenue || 0 },
                ]} />
                <div className="eyebrow" style={{ marginTop: 18 }}>Wallet payment outcomes</div>
                <ProportionBar ariaLabel="Wallet payment outcomes" format={(v) => v.toLocaleString()} parts={[
                  { kind: 'good', label: 'Completed', value: s.completedCount || 0 },
                  { kind: 'critical', label: 'Declined (insufficient funds)', value: s.failedCount || 0 },
                ]} />
              </div>
            </div>
          </div>

          {perf && (
            <div className="card section-gap" id="gate-performance">
              <div className="card-header">
                <div>
                  <h3>Toll gate performance</h3>
                  <div className="card-subtitle">
                    Vehicles passed per gate against the network average of {count(Math.round(perf.network.averagePerGate))} per active gate.
                    Busy is {Math.round(perf.network.thresholds.busyAtOrAbove * 100)}% of the average or more; light is below {Math.round(perf.network.thresholds.lightBelow * 100)}%.
                  </div>
                </div>
                <div className="tier-summary" aria-label="Gates per activity tier">
                  {TIER_ORDER.map(t => <span key={t} className={TIER_META[t].cls}>{TIER_META[t].label} · {perf.network.tierCounts[t]}</span>)}
                </div>
              </div>

              {selectedPerf && (
                <div className="card-body">
                  <div className="stats-grid kpi-6" style={{ marginBottom: 0 }}>
                    <div className="stat-card hero">
                      <div className="stat-value"><span className={TIER_META[selectedPerf.tier].cls}>{TIER_META[selectedPerf.tier].label}</span></div>
                      <div className="stat-label">Activity level</div>
                      <div className="stat-meta">#{selectedPerf.rank} of {perf.gates.length} gates by traffic</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-value">{count(selectedPerf.vehicles)}</div>
                      <div className="stat-label">Vehicles passed</div>
                      <div className="stat-meta">{selectedPerf.vsAverage == null ? '—' : `${selectedPerf.vsAverage.toFixed(2)}× the network average`}</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-value">{signedPct(selectedPerf.change)}</div>
                      <div className="stat-label">Traffic trend</div>
                      <div className="stat-meta">{prevLabel}</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-value">{pct(selectedPerf.heavyShare)}</div>
                      <div className="stat-label">Heavy vehicles (Class 4–6)</div>
                      <div className="stat-meta">Network: {pct(perf.network.heavyShare)}</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-value">{peakHour?.vehicles ? `${pad2(peakHour.hour)}:00` : '—'}</div>
                      <div className="stat-label">Busiest hour</div>
                      <div className="stat-meta">{peakHour?.vehicles ? `${count(peakHour.vehicles)} vehicles in that hour` : 'No traffic in this period'}</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-value">{formatMoney(selectedPerf.revenue)}</div>
                      <div className="stat-label">Revenue</div>
                      <div className="stat-meta">{pct(selectedPerf.share)} of network traffic</div>
                    </div>
                  </div>
                </div>
              )}

              <div className="card-body flush">
                <div className="table-container table-scroll">
                  <table className="data-table perf-table">
                    <thead><tr>
                      <th className="num">#</th><th>Toll gate</th><th>Activity</th><th className="num">Vehicles</th>
                      <th className="num">Share</th><th className="num">vs average</th><th className="num">Trend</th>
                      <th className="num">Heavy</th><th className="num">Declined</th><th className="num">Revenue</th><th></th>
                    </tr></thead>
                    <tbody>
                      {perf.gates.map(g => (
                        <tr key={g.gateId} className={String(g.gateId) === String(gateId) ? 'is-selected' : undefined}>
                          <td className="num">{g.rank}</td>
                          <td className="strong">{g.gate}<span className="cell-sub">{g.province} · {g.route}{g.isActive ? '' : ' · inactive'}</span></td>
                          <td><span className={TIER_META[g.tier].cls}>{TIER_META[g.tier].label}</span></td>
                          <td className="num strong">{count(g.vehicles)}</td>
                          <td className="num">{pct(g.share)}</td>
                          <td className="num">{g.vsAverage == null ? '—' : `${g.vsAverage.toFixed(2)}×`}</td>
                          <td className="num">{signedPct(g.change)}</td>
                          <td className="num">{pct(g.heavyShare)}</td>
                          <td className="num">{pct(g.declineRate)}</td>
                          <td className="num">{formatMoney(g.revenue)}</td>
                          <td className="num">
                            {String(g.gateId) === String(gateId)
                              ? <button type="button" className="btn btn-outline btn-sm" onClick={() => setGateId('')}>All gates</button>
                              : <button type="button" className="btn btn-outline btn-sm" onClick={() => setGateId(String(g.gateId))} aria-label={`View ${g.gate}`}>View</button>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot><tr>
                      <td></td><td>All toll gates</td><td></td>
                      <td className="num">{count(perf.network.totalVehicles)}</td><td className="num">100%</td><td></td>
                      <td className="num">{perf.network.previousVehicles ? signedPct((perf.network.totalVehicles - perf.network.previousVehicles) / perf.network.previousVehicles) : '—'}</td>
                      <td className="num">{pct(perf.network.heavyShare)}</td><td></td>
                      <td className="num">{formatMoney(perf.gates.reduce((t, g) => t + g.revenue, 0))}</td><td></td>
                    </tr></tfoot>
                  </table>
                </div>
              </div>
            </div>
          )}

          <div className="card section-gap">
            <div className="card-header">
              <div>
                <h3>Traffic by hour of day</h3>
                <div className="card-subtitle">Vehicles passed {gateName ? `at ${gateName}` : 'across all toll gates'} in the period. Quiet hours suit maintenance work.</div>
              </div>
            </div>
            <div className="card-body"><HourlyBars hours={report.hourly} /></div>
          </div>

          <div className="grid-halves">
            <div className="card">
              <div className="card-header">
                <div><h3>Revenue by toll gate</h3><div className="card-subtitle">Top gates in the period</div></div>
                <Legend items={[{ kind: 'wallet', label: 'Wallet' }, { kind: 'cash', label: 'Cash' }]} />
              </div>
              <div className="card-body">
                <BarList limit={8} items={gateRows.map(g => ({
                  key: g.gate, label: g.gate, sub: g.province,
                  segments: [{ kind: 'wallet', value: g.wallet }, { kind: 'cash', value: g.cash }],
                  valueSub: `${g.completed + g.cashCount} tolls`,
                }))} />
              </div>
            </div>
            <div className="card">
              <div className="card-header">
                <div><h3>Revenue by vehicle class</h3><div className="card-subtitle">Vehicles charged in each class and what they paid</div></div>
                <Legend items={[{ kind: 'wallet', label: 'Wallet' }, { kind: 'cash', label: 'Cash' }]} />
              </div>
              <div className="card-body">
                <BarList items={[...classRows].sort((a, b) => b.revenue - a.revenue).map(c => ({
                  key: c.cls, label: c.label, sub: `Tariff ${c.rate}`,
                  segments: [{ kind: 'wallet', value: c.wallet }, { kind: 'cash', value: c.cash }],
                  valueSub: `${count(c.vehicles)} vehicle${c.vehicles !== 1 ? 's' : ''} charged`,
                }))} />
              </div>
            </div>
          </div>

          <FrequentTravellers gateId={gateId} />

          <div className="card section-gap">
            <div className="card-header">
              <div><h3>Collections by toll attendant</h3><div className="card-subtitle">Wallet tolls charged while on duty, plus cash they collected</div></div>
              <Legend items={[{ kind: 'wallet', label: 'Wallet' }, { kind: 'cash', label: 'Cash' }]} />
            </div>
            <div className="card-body">
              <BarList limit={10} emptyText="No attendant collections in this period" items={report.byAttendant.map(a => ({
                key: a.attendantId, label: a.name, sub: a.employeeNumber,
                segments: [{ kind: 'wallet', value: a.online }, { kind: 'cash', value: a.cash }],
                valueSub: `${a.onlineCount} online · ${a.cashCount} cash`,
              }))} />
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div><h3>Detailed breakdown</h3><div className="card-subtitle">Exact figures behind the charts</div></div>
              <Tabs value={tableView} onChange={setTableView} label="Breakdown table" id="breakdown-tabs" items={[
                { key: 'gate', label: 'By gate', count: gateRows.length },
                { key: 'class', label: 'By vehicle class', count: classRows.length },
                { key: 'attendant', label: 'By attendant', count: report.byAttendant.length },
              ]} />
            </div>
            <div className="card-body flush">
              <div className="table-container table-scroll">
                {tableView === 'gate' && (
                  <table className="data-table">
                    <thead><tr><th>Toll gate</th><th>Province</th><th className="num">Wallet txns</th><th className="num">Failed</th><th className="num">Wallet</th><th className="num">Cash tolls</th><th className="num">Cash</th><th className="num">Total</th><th className="num">Share</th></tr></thead>
                    <tbody>
                      {gateRows.map(g => (
                        <tr key={g.gate}>
                          <td className="strong">{g.gate}</td>
                          <td>{g.province}</td>
                          <td className="num">{g.completed}</td>
                          <td className="num">{g.failed}</td>
                          <td className="num">{formatMoney(g.wallet)}</td>
                          <td className="num">{g.cashCount}</td>
                          <td className="num">{formatMoney(g.cash)}</td>
                          <td className="num strong">{formatMoney(g.total)}</td>
                          <td className="num">{combined ? `${((g.total / combined) * 100).toFixed(1)}%` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                    {gateRows.length > 0 && (
                      <tfoot><tr><td>Total</td><td></td>
                        <td className="num">{s.completedCount}</td><td className="num">{s.failedCount}</td>
                        <td className="num">{formatMoney(s.totalRevenue)}</td><td className="num">{s.cashTransactions}</td>
                        <td className="num">{formatMoney(s.cashRevenue)}</td><td className="num">{formatMoney(combined)}</td><td className="num">100%</td>
                      </tr></tfoot>
                    )}
                  </table>
                )}
                {tableView === 'class' && (
                  <table className="data-table">
                    <thead><tr>
                      <th>Vehicle class</th><th className="num">Tariff</th><th className="num">Vehicles charged</th>
                      <th className="num">Wallet</th><th className="num">Cash</th><th className="num">Revenue</th><th className="num">Share</th>
                      <th className="num">Waived</th><th className="num">Declined</th>
                    </tr></thead>
                    <tbody>
                      {classRows.map(c => (
                        <tr key={c.cls}>
                          <td className="strong">{c.label}</td>
                          <td className="num">{c.rate}</td>
                          <td className="num strong">{count(c.vehicles)}<span className="cell-sub">{count(c.walletCharged)} wallet · {count(c.cashCharged)} cash</span></td>
                          <td className="num">{formatMoney(c.wallet)}</td>
                          <td className="num">{formatMoney(c.cash)}</td>
                          <td className="num strong">{formatMoney(c.revenue)}</td>
                          <td className="num">{classTotals.revenue ? `${((c.revenue / classTotals.revenue) * 100).toFixed(1)}%` : '—'}</td>
                          <td className="num">{count(c.waived)}</td>
                          <td className="num">{count(c.declined)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot><tr>
                      <td>Total</td><td></td>
                      <td className="num">{count(classTotals.vehicles)}</td>
                      <td className="num">{formatMoney(classTotals.wallet)}</td><td className="num">{formatMoney(classTotals.cash)}</td>
                      <td className="num">{formatMoney(classTotals.revenue)}</td><td className="num">100%</td>
                      <td className="num">{count(classTotals.waived)}</td><td className="num">{count(classTotals.declined)}</td>
                    </tr></tfoot>
                  </table>
                )}
                {tableView === 'attendant' && (
                  <table className="data-table">
                    <thead><tr><th>Attendant</th><th className="num">Online tolls</th><th className="num">Online</th><th className="num">Cash tolls</th><th className="num">Cash</th><th className="num">Total</th></tr></thead>
                    <tbody>
                      {report.byAttendant.map(a => (
                        <tr key={a.attendantId}>
                          <td className="strong">{a.name}<span className="cell-sub">{a.employeeNumber}</span></td>
                          <td className="num">{a.onlineCount}</td>
                          <td className="num">{formatMoney(a.online)}</td>
                          <td className="num">{a.cashCount}</td>
                          <td className="num">{formatMoney(a.cash)}</td>
                          <td className="num strong">{formatMoney(a.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {((tableView === 'gate' && !gateRows.length) || (tableView === 'class' && !classRows.length) || (tableView === 'attendant' && !report.byAttendant.length)) && (
                  <div className="empty-state"><h3>No data for this period</h3></div>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="alert alert-danger">Failed to load the report.</div>
      )}
    </div>
  );
}
