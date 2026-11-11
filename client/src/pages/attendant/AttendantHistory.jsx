import { useState, useEffect } from 'react';
import api from '../../services/api';
import { formatDateTime, formatDuration, formatMoney } from '../../utils/format';

const CLOCK_OUT_LABELS = { Logout: 'Signed out', Admin: 'Clocked out by admin', Auto: 'Auto clock-out (inactive)' };

export default function AttendantHistory() {
  const [shifts, setShifts] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/attendant/shifts', 'attendant')
      .then(res => setShifts(res.data.shifts))
      .catch(err => console.error('Failed to load shifts:', err))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="loading-spinner"><div className="spinner"></div></div>;

  const t = shifts.reduce((a, s) => ({
    minutes: a.minutes + (s.durationMinutes || 0), online: a.online + s.onlineCollected,
    cash: a.cash + s.cashCollected, tolls: a.tolls + s.completedCount,
  }), { minutes: 0, online: 0, cash: 0, tolls: 0 });

  return (
    <div>
      <div className="page-head">
        <div>
          <h2>My shifts</h2>
          <p>Your last {shifts.length} shift{shifts.length !== 1 ? 's' : ''}, with clock-in/out times and what you collected</p>
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card hero">
          <div className="stat-value">{formatMoney(t.online + t.cash)}</div>
          <div className="stat-label">Total collected</div>
          <div className="stat-meta">{t.tolls} tolls across these shifts</div>
        </div>
        <div className="stat-card key-wallet">
          <div className="stat-value">{formatMoney(t.online)}</div>
          <div className="stat-label">Wallet (online)</div>
        </div>
        <div className="stat-card key-cash">
          <div className="stat-value">{formatMoney(t.cash)}</div>
          <div className="stat-label">Cash</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{formatDuration(t.minutes)}</div>
          <div className="stat-label">Time on shift</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><div><h3>Shift history</h3><div className="card-subtitle">Most recent first</div></div></div>
        <div className="card-body flush">
          {shifts.length > 0 ? (
            <div className="table-container table-scroll">
              <table className="data-table">
                <thead>
                  <tr><th>Gate</th><th>Clock in</th><th>Clock out</th><th className="num">Duration</th><th className="num">Wallet</th><th className="num">Cash</th><th className="num">Total</th></tr>
                </thead>
                <tbody>
                  {shifts.map(s => (
                    <tr key={s.ShiftID}>
                      <td className="strong">{s.GateName}</td>
                      <td>{formatDateTime(s.ClockIn)}</td>
                      <td>
                        {s.isOpen
                          ? <span className="badge badge-success">On shift</span>
                          : <>{formatDateTime(s.ClockOut)}<span className="cell-sub">{CLOCK_OUT_LABELS[s.ClockOutType] || ''}</span></>}
                      </td>
                      <td className="num">{formatDuration(s.durationMinutes)}</td>
                      <td className="num">{formatMoney(s.onlineCollected)}<span className="cell-sub">{s.onlineCount} tolls</span></td>
                      <td className="num">{formatMoney(s.cashCollected)}<span className="cell-sub">{s.cashCount} tolls</span></td>
                      <td className="num strong">{formatMoney(s.collected)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-state"><h3>No shifts recorded yet</h3></div>
          )}
        </div>
      </div>
    </div>
  );
}
