import { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../../services/api';
import Tabs from '../../components/Tabs';
import { BarList, Legend } from '../../components/Charts';
import { formatDate, formatDateTime, formatTime, formatDuration, formatMoney } from '../../utils/format';

const CLOCK_OUT_LABELS = { Logout: 'Signed out', Admin: 'By admin', Auto: 'Auto (inactive)' };

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const money = (v, n) => (
  <>{formatMoney(v)}{n != null && <span className="cell-sub">{n} toll{n !== 1 ? 's' : ''}</span>}</>
);

export default function AdminShifts() {
  const [view, setView] = useState('collections');
  const [filters, setFilters] = useState(() => ({ dateFrom: todayISO(), dateTo: todayISO(), gateId: '', attendantId: '' }));
  const [gates, setGates] = useState([]);
  const [attendants, setAttendants] = useState([]);
  const [collections, setCollections] = useState([]);
  const [shiftLog, setShiftLog] = useState({ shifts: [], totals: null });
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (f) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      Object.entries(f).forEach(([k, v]) => { if (v) params.append(k, v); });
      const [c, s] = await Promise.all([
        api.get(`/admin/attendant-collections?${params}`, true),
        api.get(`/admin/shifts?${params}`, true),
      ]);
      // The collections endpoint has no attendant filter; apply it here.
      setCollections(f.attendantId ? c.data.collections.filter(r => String(r.AttendantID) === String(f.attendantId)) : c.data.collections);
      setShiftLog(s.data);
    } catch (err) {
      console.error('Failed to load shift data:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    Promise.all([api.get('/admin/gates', true), api.get('/admin/attendants', true)])
      .then(([g, a]) => { setGates(g.data.gates); setAttendants(a.data.attendants); })
      .catch(err => console.error(err));
    load(filters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateFilter = (field) => (e) => setFilters({ ...filters, [field]: e.target.value });
  const apply = (e) => { e.preventDefault(); load(filters); };

  const clockOut = async (s) => {
    if (!confirm(`Clock ${s.FirstName} ${s.LastName} out of this shift now?`)) return;
    try {
      await api.post(`/admin/shifts/${s.ShiftID}/clock-out`, {}, true);
      load(filters);
    } catch (err) {
      alert(err.message || 'Failed to clock out.');
    }
  };

  const totals = shiftLog.totals || { shifts: 0, open: 0, minutes: 0, completed: 0, online: 0, cash: 0, collected: 0 };

  // Period totals per attendant (collections rows are per attendant per day).
  const perAttendant = useMemo(() => {
    const map = new Map();
    for (const r of collections) {
      const cur = map.get(r.AttendantID) || { id: r.AttendantID, name: `${r.FirstName} ${r.LastName}`, emp: r.EmployeeNumber, online: 0, cash: 0, onlineCount: 0, cashCount: 0, minutes: 0 };
      cur.online += r.onlineCollected; cur.cash += r.cashCollected;
      cur.onlineCount += r.onlineCount; cur.cashCount += r.cashCount; cur.minutes += r.minutesWorked;
      map.set(r.AttendantID, cur);
    }
    return [...map.values()].sort((a, b) => (b.online + b.cash) - (a.online + a.cash));
  }, [collections]);

  const period = filters.dateFrom && filters.dateFrom === filters.dateTo
    ? formatDate(`${filters.dateFrom}T00:00:00`)
    : `${filters.dateFrom ? formatDate(`${filters.dateFrom}T00:00:00`) : 'All time'} – ${filters.dateTo ? formatDate(`${filters.dateTo}T00:00:00`) : 'today'}`;

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">{period} · clock-in/out, wallet tolls while on duty, cash collected</div>
          <h2>Shifts &amp; collections</h2>
        </div>
      </div>

      <form onSubmit={apply} className="toolbar">
        <div className="form-group">
          <label htmlFor="sh-from">From</label>
          <input id="sh-from" type="date" className="form-input" value={filters.dateFrom} onChange={updateFilter('dateFrom')} />
        </div>
        <div className="form-group">
          <label htmlFor="sh-to">To</label>
          <input id="sh-to" type="date" className="form-input" value={filters.dateTo} onChange={updateFilter('dateTo')} />
        </div>
        <div className="form-group">
          <label htmlFor="sh-gate">Toll gate</label>
          <select id="sh-gate" className="form-select" value={filters.gateId} onChange={updateFilter('gateId')}>
            <option value="">All gates</option>
            {gates.map(g => <option key={g.GateID} value={g.GateID}>{g.GateName}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label htmlFor="sh-att">Attendant</label>
          <select id="sh-att" className="form-select" value={filters.attendantId} onChange={updateFilter('attendantId')}>
            <option value="">All attendants</option>
            {attendants.map(a => <option key={a.AttendantID} value={a.AttendantID}>{a.FirstName} {a.LastName}</option>)}
          </select>
        </div>
        <button type="submit" className="btn btn-primary btn-sm" id="apply-shift-filters">Apply</button>
      </form>

      <div className="stats-grid" style={{ opacity: loading ? 0.6 : 1 }}>
        <div className="stat-card hero">
          <div className="stat-value">{formatMoney(totals.collected)}</div>
          <div className="stat-label">Collected at attended gates</div>
          <div className="stat-meta">{totals.completed} tolls in {totals.shifts} shift{totals.shifts !== 1 ? 's' : ''}</div>
        </div>
        <div className="stat-card key-wallet">
          <div className="stat-value">{formatMoney(totals.online)}</div>
          <div className="stat-label">Wallet (online)</div>
          <div className="stat-meta">Charged automatically while on duty</div>
        </div>
        <div className="stat-card key-cash">
          <div className="stat-value">{formatMoney(totals.cash)}</div>
          <div className="stat-label">Cash</div>
          <div className="stat-meta">Confirmed by attendants</div>
        </div>
        <div className="stat-card key-good">
          <div className="stat-value">{totals.open}</div>
          <div className="stat-label">Open shifts</div>
          <div className="stat-meta">{formatDuration(totals.minutes)} worked in total</div>
        </div>
      </div>

      <div className="card section-gap">
        <div className="card-header">
          <div><h3>Collections by attendant</h3><div className="card-subtitle">Totals for the selected period</div></div>
          <Legend items={[{ kind: 'wallet', label: 'Wallet' }, { kind: 'cash', label: 'Cash' }]} />
        </div>
        <div className="card-body">
          <BarList emptyText="No attendant shifts in this period" items={perAttendant.map(a => ({
            key: a.id, label: a.name, sub: `${a.emp} · ${formatDuration(a.minutes)}`,
            segments: [{ kind: 'wallet', value: a.online }, { kind: 'cash', value: a.cash }],
            valueSub: `${a.onlineCount} online · ${a.cashCount} cash`,
          }))} />
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h3>{view === 'collections' ? 'Daily collections' : 'Shift log'}</h3>
            <div className="card-subtitle">{view === 'collections' ? 'One row per attendant per day' : 'Every clock-in and clock-out'}</div>
          </div>
          <Tabs value={view} onChange={setView} label="Shift views" id="shift-tabs" items={[
            { key: 'collections', label: 'Daily collections', count: collections.length },
            { key: 'log', label: 'Shift log', count: shiftLog.shifts.length },
          ]} />
        </div>
        <div className="card-body flush" style={{ opacity: loading ? 0.6 : 1 }}>
          {view === 'collections' ? (
            collections.length > 0 ? (
              <div className="table-container table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date</th><th>Attendant</th><th>Gate</th><th className="num">Shifts</th><th>First in</th><th>Last out</th>
                      <th className="num">Hours</th><th className="num">Wallet</th><th className="num">Cash</th><th className="num">Declined</th><th className="num">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {collections.map(r => (
                      <tr key={`${r.day}-${r.AttendantID}`}>
                        <td>{formatDate(`${r.day}T00:00:00`)}</td>
                        <td className="strong">{r.FirstName} {r.LastName}<span className="cell-sub">{r.EmployeeNumber}</span></td>
                        <td>{r.gates}</td>
                        <td className="num">{r.shifts}</td>
                        <td className="num">{formatTime(r.firstClockIn)}</td>
                        <td>{r.openShifts > 0 ? <span className="badge badge-success">On shift</span> : <span className="num">{formatTime(r.lastClockOut)}</span>}</td>
                        <td className="num">{formatDuration(r.minutesWorked)}</td>
                        <td className="num">{money(r.onlineCollected, r.onlineCount)}</td>
                        <td className="num">{money(r.cashCollected, r.cashCount)}</td>
                        <td className="num">{r.failedCount}</td>
                        <td className="num strong">{formatMoney(r.collected)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-state"><h3>No attendant shifts in this period</h3></div>
            )
          ) : (
            shiftLog.shifts.length > 0 ? (
              <div className="table-container table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Attendant</th><th>Gate</th><th>Clock in</th><th>Clock out</th><th className="num">Duration</th>
                      <th className="num">Wallet</th><th className="num">Cash</th><th className="num">Total</th><th className="col-actions">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shiftLog.shifts.map(s => (
                      <tr key={s.ShiftID}>
                        <td className="strong">{s.FirstName} {s.LastName}<span className="cell-sub">{s.EmployeeNumber}</span></td>
                        <td>{s.GateName}</td>
                        <td>{formatDateTime(s.ClockIn)}</td>
                        <td>
                          {s.isOpen
                            ? <span className="badge badge-success">On shift</span>
                            : <>{formatDateTime(s.ClockOut)}<span className="cell-sub">{CLOCK_OUT_LABELS[s.ClockOutType] || ''}</span></>}
                        </td>
                        <td className="num">{formatDuration(s.durationMinutes)}</td>
                        <td className="num">{money(s.onlineCollected, s.onlineCount)}</td>
                        <td className="num">
                          {money(s.cashCollected, s.cashCount)}
                          {s.pendingCount > 0 && <span className="cell-sub" style={{ color: 'var(--warning-600)' }}>+{s.pendingCount} awaiting cash</span>}
                        </td>
                        <td className="num strong">{formatMoney(s.collected)}</td>
                        <td style={{ textAlign: 'right' }}>
                          {s.isOpen && <button className="btn btn-outline btn-sm" onClick={() => clockOut(s)}>Clock out</button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-state"><h3>No shifts match these filters</h3></div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
