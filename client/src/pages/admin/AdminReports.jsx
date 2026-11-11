import { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../../services/api';
import Tabs from '../../components/Tabs';
import { DailyRevenueChart, BarList, ProportionBar, Legend } from '../../components/Charts';
import { formatMoney, formatDate, VEHICLE_CLASS_LABELS } from '../../utils/format';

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
    count: Number(c.count), revenue: parseFloat(c.revenue) || 0,
  })), [report]);

  const combined = s?.combinedRevenue || 0;
  const tollCount = (s?.completedCount || 0) + (s?.cashTransactions || 0);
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
              <div className="card-header"><div><h3>Revenue by vehicle class</h3><div className="card-subtitle">Wallet payments by tariff class</div></div></div>
              <div className="card-body">
                <BarList items={[...classRows].sort((a, b) => b.revenue - a.revenue).map(c => ({
                  key: c.cls, label: c.label,
                  segments: [{ kind: 'wallet', value: c.revenue }],
                  valueSub: `${c.count} payment attempt${c.count !== 1 ? 's' : ''}`,
                }))} />
              </div>
            </div>
          </div>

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
                    <thead><tr><th>Vehicle class</th><th className="num">Payment attempts</th><th className="num">Wallet revenue</th><th className="num">Share of wallet</th></tr></thead>
                    <tbody>
                      {classRows.map(c => (
                        <tr key={c.cls}>
                          <td className="strong">{c.label}</td>
                          <td className="num">{c.count}</td>
                          <td className="num">{formatMoney(c.revenue)}</td>
                          <td className="num">{s.totalRevenue ? `${((c.revenue / s.totalRevenue) * 100).toFixed(1)}%` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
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
