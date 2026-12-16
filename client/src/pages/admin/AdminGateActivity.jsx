import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import api from '../../services/api';
import Tabs from '../../components/Tabs';
import { DailyRevenueChart, BarList, ProportionBar, Legend, HourlyBars } from '../../components/Charts';
import { formatMoney, formatDate, formatDateTime, formatDuration, VEHICLE_CLASS_LABELS } from '../../utils/format';
import { RANGES, rangeDates, pct, signedPct, count, TIER_META } from '../../utils/reportRanges';
import FrequentTravellers from './FrequentTravellers';

const pad2 = (h) => String(h).padStart(2, '0');
const OUTCOME_BADGE = { Paid: 'badge badge-success', Waived: 'badge badge-primary', Declined: 'badge badge-danger', Cancelled: 'badge badge-warning' };

// Full activity of one toll gate: traffic and revenue against the network,
// payment split, class mix, daily and hourly patterns, attendants and shifts,
// frequent vehicles, waivers and a log of recent passages.
export default function AdminGateActivity() {
  const { gateId } = useParams();
  const navigate = useNavigate();
  const [range, setRange] = useState('30d');
  const [custom, setCustom] = useState(() => rangeDates('30d'));
  const [gates, setGates] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [staffView, setStaffView] = useState('attendants');

  const params = useMemo(() => {
    const dates = range === 'custom' ? custom : rangeDates(range);
    const p = new URLSearchParams();
    if (dates.dateFrom) p.append('dateFrom', dates.dateFrom);
    if (dates.dateTo) p.append('dateTo', dates.dateTo);
    return p.toString();
  }, [range, custom]);

  const load = useCallback(async (qs) => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get(`/admin/gates/${gateId}/activity?${qs}`, true);
      setData(res.data);
    } catch (err) {
      setError(err.message || 'Failed to load toll gate activity.');
    } finally {
      setLoading(false);
    }
  }, [gateId]);

  useEffect(() => {
    api.get('/admin/gates', true).then(res => setGates(res.data.gates)).catch(() => {});
  }, []);
  useEffect(() => { if (range !== 'custom') load(params); }, [range, gateId]); // eslint-disable-line react-hooks/exhaustive-deps

  const g = data?.gate;
  const st = data?.standing;
  const pay = data?.payments;
  const revenue = pay ? pay.walletPaid.amount + pay.cash.amount : 0;
  const peak = data?.hourly?.reduce((a, b) => (b.vehicles > a.vehicles ? b : a), { hour: 0, vehicles: 0 });
  const periodLabel = data?.daily
    ? `${formatDate(`${data.daily.from}T00:00:00`)} – ${formatDate(`${data.daily.to}T00:00:00`)}${range === 'all' ? ' (chart) · totals: all time' : ''}`
    : '';
  const prevLabel = data?.previousPeriod
    ? `vs ${formatDate(`${data.previousPeriod.from}T00:00:00`)} – ${formatDate(`${data.previousPeriod.to}T00:00:00`)}`
    : 'No earlier period to compare';
  const classRows = (data?.classes || []).filter(c => c.vehiclesCharged || c.waived || c.declined);
  const onDuty = (data?.attendants || []).filter(a => a.onDutySince);

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow"><Link to="/admin/reports">Revenue analytics</Link> · {periodLabel}</div>
          <h2>{g ? g.name : 'Toll gate activity'}</h2>
          {g && <p className="muted text-sm" style={{ margin: '4px 0 0' }}>{g.location} · {g.route} · {g.province} Province{g.isActive ? '' : ' · inactive'}</p>}
        </div>
      </div>

      <div className="toolbar">
        <div className="form-group" style={{ minWidth: 0 }}>
          <label>Period</label>
          <Tabs items={RANGES.map(r => ({ key: r.key, label: r.label }))} value={range} onChange={setRange} label="Report period" id="gate-range-tabs" />
        </div>
        {range === 'custom' && (
          <>
            <div className="form-group">
              <label htmlFor="ga-from">From</label>
              <input id="ga-from" type="date" className="form-input" value={custom.dateFrom} onChange={e => setCustom({ ...custom, dateFrom: e.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="ga-to">To</label>
              <input id="ga-to" type="date" className="form-input" value={custom.dateTo} onChange={e => setCustom({ ...custom, dateTo: e.target.value })} />
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => load(params)}>Apply</button>
          </>
        )}
        <div className="toolbar-spacer" />
        <div className="form-group">
          <label htmlFor="ga-gate">Toll gate</label>
          <select id="ga-gate" className="form-select" value={gateId} onChange={e => navigate(`/admin/reports/gates/${e.target.value}`)}>
            {gates.map(x => <option key={x.GateID} value={x.GateID}>{x.GateName}</option>)}
          </select>
        </div>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}
      {!data && loading ? (
        <div className="loading-spinner"><div className="spinner"></div></div>
      ) : data ? (
        <div style={{ opacity: loading ? 0.55 : 1, transition: 'opacity 0.2s' }}>
          <div className="stats-grid kpi-6">
            <div className="stat-card hero">
              <div className="stat-value">{formatMoney(revenue)}</div>
              <div className="stat-label">Revenue collected</div>
              <div className="stat-meta">{count(pay.walletPaid.count + pay.cash.count)} tolls paid</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{count(st?.vehicles)}</div>
              <div className="stat-label">Vehicles passed</div>
              <div className="stat-meta">{st?.vsAverage == null ? '—' : `${st.vsAverage.toFixed(2)}× the network average`}</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{st ? <span className={TIER_META[st.tier].cls}>{TIER_META[st.tier].label}</span> : '—'}</div>
              <div className="stat-label">Activity level</div>
              <div className="stat-meta">{st ? `#${st.rank} of ${data.gateCount} gates by traffic` : 'Not ranked'}</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{signedPct(st?.change)}</div>
              <div className="stat-label">Traffic trend</div>
              <div className="stat-meta">{prevLabel}</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{peak?.vehicles ? `${pad2(peak.hour)}:00` : '—'}</div>
              <div className="stat-label">Busiest hour</div>
              <div className="stat-meta">{peak?.vehicles ? `${count(peak.vehicles)} vehicles in that hour` : 'No traffic in this period'}</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{onDuty.length}</div>
              <div className="stat-label">Attendants on duty now</div>
              <div className="stat-meta">{data.attendants.filter(a => a.assignedHere && a.isActive).length} assigned to this gate</div>
            </div>
          </div>

          <div className="grid-main-side">
            <div className="card">
              <div className="card-header"><div><h3>Daily revenue</h3><div className="card-subtitle">Wallet and cash collected at this gate per day</div></div></div>
              <div className="card-body">
                <Legend items={[{ kind: 'wallet', label: 'Wallet (online)' }, { kind: 'cash', label: 'Cash' }]} />
                <div style={{ marginTop: 12 }}><DailyRevenueChart days={data.daily.days} /></div>
              </div>
            </div>
            <div className="card">
              <div className="card-header"><div><h3>Payment split</h3><div className="card-subtitle">How vehicles at this gate paid</div></div></div>
              <div className="card-body">
                <div className="eyebrow">Revenue by payment method</div>
                <ProportionBar ariaLabel="Revenue by payment method" format={formatMoney} parts={[
                  { kind: 'wallet', label: 'Wallet (online)', value: pay.walletPaid.amount },
                  { kind: 'cash', label: 'Cash', value: pay.cash.amount },
                ]} />
                <div className="eyebrow" style={{ marginTop: 18 }}>Passages by outcome</div>
                <ProportionBar ariaLabel="Passages by outcome" format={(v) => v.toLocaleString()} parts={[
                  { kind: 'wallet', label: 'Wallet paid', value: pay.walletPaid.count },
                  { kind: 'cash', label: 'Cash paid', value: pay.cash.count },
                  { kind: 'good', label: 'Waived (frequent traveller)', value: pay.waived.count },
                  { kind: 'critical', label: 'Declined (insufficient funds)', value: pay.declined.count },
                ]} />
                <div className="kv" style={{ marginTop: 14 }}>
                  <div className="kv-row"><span className="k">Cash tolls cancelled</span><span className="v">{count(pay.cashCancelled.count)}</span></div>
                  <div className="kv-row"><span className="k">Cash from unregistered vehicles</span><span className="v">{count(pay.cashUnregistered.count)}</span></div>
                  <div className="kv-row"><span className="k">Heavy vehicles (Class 4–6)</span><span className="v">{pct(st?.heavyShare)}</span></div>
                </div>
              </div>
            </div>
          </div>

          <div className="grid-halves">
            <div className="card">
              <div className="card-header"><div><h3>Traffic by hour of day</h3><div className="card-subtitle">Quiet hours suit maintenance work</div></div></div>
              <div className="card-body"><HourlyBars hours={data.hourly} /></div>
            </div>
            <div className="card">
              <div className="card-header">
                <div><h3>Revenue by vehicle class</h3><div className="card-subtitle">Vehicles charged at this gate and the tariff</div></div>
                <Legend items={[{ kind: 'wallet', label: 'Wallet' }, { kind: 'cash', label: 'Cash' }]} />
              </div>
              <div className="card-body">
                <BarList items={[...classRows].sort((a, b) => b.revenue - a.revenue).map(c => ({
                  key: c.VehicleClass, label: VEHICLE_CLASS_LABELS[c.VehicleClass] || c.VehicleClass,
                  sub: `Tariff ${c.rateMin == null ? '—' : formatMoney(c.rateMin)}`,
                  segments: [{ kind: 'wallet', value: c.walletRevenue }, { kind: 'cash', value: c.cashRevenue }],
                  valueSub: `${count(c.vehiclesCharged)} charged · ${count(c.waived)} waived`,
                }))} />
              </div>
            </div>
          </div>

          <div className="card section-gap">
            <div className="card-header">
              <div><h3>Staff</h3><div className="card-subtitle">Attendants at this gate and their shifts in the period</div></div>
              <Tabs value={staffView} onChange={setStaffView} label="Staff view" id="staff-tabs" items={[
                { key: 'attendants', label: 'Attendants', count: data.attendants.length },
                { key: 'shifts', label: 'Recent shifts', count: data.recentShifts.length },
              ]} />
            </div>
            <div className="card-body flush">
              <div className="table-container table-scroll">
                {staffView === 'attendants' ? (
                  data.attendants.length === 0 ? <div className="empty-state"><h3>No attendants at this gate</h3></div> : (
                    <table className="data-table">
                      <thead><tr><th>Attendant</th><th>Status</th><th className="num">Shifts</th><th className="num">Hours</th><th className="num">Online tolls</th><th className="num">Cash tolls</th><th className="num">Online</th><th className="num">Cash</th><th className="num">Total</th></tr></thead>
                      <tbody>
                        {data.attendants.map(a => (
                          <tr key={a.attendantId}>
                            <td className="strong">{a.name}<span className="cell-sub">{a.employeeNumber}{a.assignedHere ? '' : ' · assigned elsewhere'}</span></td>
                            <td>{!a.isActive ? <span className="badge badge-danger">Deactivated</span>
                              : a.onDutySince ? <span className="badge badge-primary">On duty since {formatDateTime(a.onDutySince)}</span>
                              : <span className="badge">Off duty</span>}</td>
                            <td className="num">{count(a.shifts)}</td>
                            <td className="num">{formatDuration(a.minutes)}</td>
                            <td className="num">{count(a.onlineCount)}</td>
                            <td className="num">{count(a.cashCount)}</td>
                            <td className="num">{formatMoney(a.online)}</td>
                            <td className="num">{formatMoney(a.cash)}</td>
                            <td className="num strong">{formatMoney(a.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )
                ) : data.recentShifts.length === 0 ? <div className="empty-state"><h3>No shifts in this period</h3></div> : (
                  <table className="data-table">
                    <thead><tr><th>Attendant</th><th>Clock in</th><th>Clock out</th><th className="num">Duration</th><th className="num">Tolls</th><th className="num">Online</th><th className="num">Cash</th><th className="num">Total</th></tr></thead>
                    <tbody>
                      {data.recentShifts.map(s => (
                        <tr key={s.ShiftID}>
                          <td className="strong">{s.FirstName} {s.LastName}<span className="cell-sub">{s.EmployeeNumber}</span></td>
                          <td>{formatDateTime(s.ClockIn)}</td>
                          <td>{s.ClockOut ? formatDateTime(s.ClockOut) : <span className="badge badge-primary">On duty</span>}</td>
                          <td className="num">{formatDuration(s.durationMinutes)}</td>
                          <td className="num">{count(s.completedCount)}</td>
                          <td className="num">{formatMoney(s.onlineCollected)}</td>
                          <td className="num">{formatMoney(s.cashCollected)}</td>
                          <td className="num strong">{formatMoney(s.collected)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>

          <FrequentTravellers gateId={gateId} />

          <div className="grid-halves">
            <div className="card">
              <div className="card-header"><div><h3>Most frequent vehicles</h3><div className="card-subtitle">Passages through this gate in the period</div></div></div>
              <div className="card-body flush">
                <div className="table-container table-scroll">
                  {data.topVehicles.length === 0 ? <div className="empty-state"><h3>No vehicles in this period</h3></div> : (
                    <table className="data-table">
                      <thead><tr><th>Vehicle</th><th>Owner</th><th className="num">Trips</th><th className="num">Paid</th><th>Last trip</th></tr></thead>
                      <tbody>
                        {data.topVehicles.map(v => (
                          <tr key={v.vehicleId}>
                            <td className="strong">{v.plate}<span className="cell-sub">{VEHICLE_CLASS_LABELS[v.vehicleClass] || v.vehicleClass}</span></td>
                            <td>{v.owner}</td>
                            <td className="num strong">{count(v.trips)}</td>
                            <td className="num">{formatMoney(v.paid)}</td>
                            <td>{formatDateTime(v.lastTrip)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
            <div className="card">
              <div className="card-header"><div><h3>Tariffs at this gate</h3><div className="card-subtitle">Current rate per vehicle class</div></div></div>
              <div className="card-body">
                <div className="kv">
                  {data.tariffs.map(t => (
                    <div className="kv-row" key={t.vehicleClass}>
                      <span className="k">{VEHICLE_CLASS_LABELS[t.vehicleClass] || t.vehicleClass}</span>
                      <span className="v">{formatMoney(t.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="card section-gap">
            <div className="card-header"><div><h3>Recent activity</h3><div className="card-subtitle">The latest 50 passages at this gate, wallet and cash</div></div></div>
            <div className="card-body flush">
              <div className="table-container table-scroll">
                {data.recent.length === 0 ? <div className="empty-state"><h3>No activity in this period</h3></div> : (
                  <table className="data-table">
                    <thead><tr><th>Time</th><th>Vehicle</th><th>Method</th><th>Outcome</th><th className="num">Amount</th><th>Attendant</th></tr></thead>
                    <tbody>
                      {data.recent.map(r => (
                        <tr key={`${r.method}-${r.id}`}>
                          <td>{formatDateTime(r.at)}</td>
                          <td className="strong">{r.plate}<span className="cell-sub">{VEHICLE_CLASS_LABELS[r.vehicleClass] || r.vehicleClass}</span></td>
                          <td>{r.method === 'wallet' ? 'Wallet' : 'Cash'}</td>
                          <td><span className={OUTCOME_BADGE[r.outcome] || 'badge'}>{r.outcome}</span></td>
                          <td className="num">{formatMoney(r.amount)}</td>
                          <td>{r.attendant || <span className="muted">No attendant on duty</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
