import { useState, useEffect, useCallback } from 'react';
import api from '../../services/api';
import Tabs from '../../components/Tabs';
import { formatDate, formatDateTime, VEHICLE_CLASS_LABELS } from '../../utils/format';

const STATUS_BADGE = { Active: 'badge badge-primary', Expired: 'badge', Revoked: 'badge badge-warning' };

// Frequent-traveller waivers on the revenue page: vehicles at or near the trip
// threshold at a plaza, and the waivers administrators have awarded. The server
// re-checks eligibility when a waiver is awarded.
export default function FrequentTravellers({ gateId }) {
  const [data, setData] = useState(null);
  const [waivers, setWaivers] = useState([]);
  const [view, setView] = useState('eligible');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const load = useCallback(async () => {
    try {
      const qs = gateId ? `?gateId=${gateId}` : '';
      const [ft, wv] = await Promise.all([
        api.get(`/admin/frequent-travellers${qs}`, true),
        api.get('/admin/waivers?status=all', true),
      ]);
      setData(ft.data);
      setWaivers(wv.data.waivers);
    } catch (err) {
      setMessage({ kind: 'danger', text: err.message || 'Failed to load frequent travellers.' });
    }
  }, [gateId]);

  useEffect(() => { load(); }, [load]);

  const rule = data?.rule;
  const travellers = data?.travellers || [];
  const eligible = travellers.filter(t => t.standing === 'eligible');
  const approaching = travellers.filter(t => t.standing === 'approaching');
  const waiverRows = gateId ? waivers.filter(w => String(w.gateId) === String(gateId)) : waivers;

  const act = async (confirmText, call, doneText) => {
    if (!window.confirm(confirmText)) return;
    setBusy(true);
    setMessage(null);
    try {
      await call();
      setMessage({ kind: 'success', text: doneText });
      await load();
    } catch (err) {
      setMessage({ kind: 'danger', text: err.message || 'Request failed.' });
    } finally {
      setBusy(false);
    }
  };

  const award = (t) => act(
    `Award ${t.plate} toll-free passage at ${t.gate} for ${rule.durationDays} days?`,
    () => api.post('/admin/waivers', { vehicleId: t.vehicleId, gateId: t.gateId }, true),
    `Waiver awarded to ${t.plate} at ${t.gate}. The owner has been notified.`
  );
  const revoke = (w) => act(
    `End the waiver for ${w.plate} at ${w.gate}? Normal tolls will apply from now.`,
    () => api.put(`/admin/waivers/${w.waiverId}/revoke`, {}, true),
    `Waiver for ${w.plate} at ${w.gate} ended.`
  );

  const progress = (t) => (
    <div className="trip-progress">
      <div className="barlist-track" aria-hidden="true">
        <span className="barlist-fill wallet" style={{ width: `${Math.min(100, (t.trips / rule.tripThreshold) * 100)}%` }} />
      </div>
      <span className="mono">{t.trips}/{rule.tripThreshold}</span>
    </div>
  );

  const travellerTable = (rows, emptyText, actionCell) => (
    rows.length === 0 ? (
      <div className="empty-state"><h3>{emptyText}</h3></div>
    ) : (
      <table className="data-table">
        <thead><tr><th>Vehicle</th><th>Owner</th><th>Toll gate</th><th>Trips in {rule.windowDays} days</th><th>Last trip</th><th></th></tr></thead>
        <tbody>
          {rows.map(t => (
            <tr key={`${t.vehicleId}:${t.gateId}`}>
              <td className="strong">{t.plate}<span className="cell-sub">{VEHICLE_CLASS_LABELS[t.vehicleClass] || t.vehicleClass}</span></td>
              <td>{t.owner}</td>
              <td>{t.gate}</td>
              <td>{progress(t)}</td>
              <td>{formatDateTime(t.lastTrip)}</td>
              <td className="num">{actionCell(t)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )
  );

  return (
    <div className="card section-gap">
      <div className="card-header">
        <div>
          <h3>Frequent travellers</h3>
          <div className="card-subtitle">Road users who keep using the same plaza, and the toll waivers awarded to them</div>
        </div>
        <Tabs value={view} onChange={setView} label="Frequent travellers view" id="traveller-tabs" items={[
          { key: 'eligible', label: 'Eligible', count: eligible.length, attention: eligible.some(t => !t.activeWaiver) },
          { key: 'approaching', label: 'Approaching', count: approaching.length },
          { key: 'waivers', label: 'Waivers', count: waiverRows.length },
        ]} />
      </div>
      <div className="card-body">
        {rule && (
          <p className="rule-note">
            Rule: {rule.tripThreshold} paid trips by one vehicle through one plaza in the last {rule.windowDays} days
            qualifies for {rule.durationDays} days of toll-free passage at that plaza. Waived trips do not count toward the next waiver.
          </p>
        )}
        {message && <div className={`alert alert-${message.kind}`} role="status">{message.text}</div>}
      </div>
      <div className="card-body flush">
        <div className="table-container table-scroll">
          {!data ? (
            <div className="loading-spinner"><div className="spinner"></div></div>
          ) : view === 'eligible' ? (
            travellerTable(eligible, 'No vehicles have reached the threshold', (t) => (
              t.activeWaiver
                ? <span className="badge badge-primary">Waived until {formatDate(t.activeWaiver.validTo)}</span>
                : <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => award(t)}>Award waiver</button>
            ))
          ) : view === 'approaching' ? (
            travellerTable(approaching, 'No vehicles are close to the threshold', (t) => (
              <span className="muted">{rule.tripThreshold - t.trips} more trip{rule.tripThreshold - t.trips !== 1 ? 's' : ''}</span>
            ))
          ) : waiverRows.length === 0 ? (
            <div className="empty-state"><h3>No waivers awarded yet</h3></div>
          ) : (
            <table className="data-table">
              <thead><tr><th>Vehicle</th><th>Owner</th><th>Toll gate</th><th>Status</th><th>Valid until</th><th className="num">Trips waived</th><th>Awarded</th><th></th></tr></thead>
              <tbody>
                {waiverRows.map(w => (
                  <tr key={w.waiverId}>
                    <td className="strong">{w.plate}<span className="cell-sub">{VEHICLE_CLASS_LABELS[w.vehicleClass] || w.vehicleClass}</span></td>
                    <td>{w.owner}</td>
                    <td>{w.gate}</td>
                    <td><span className={STATUS_BADGE[w.status]}>{w.status}</span></td>
                    <td>{formatDate(w.validTo)}</td>
                    <td className="num">{w.waivedTrips}</td>
                    <td>{formatDate(w.awardedAt)}<span className="cell-sub">{w.awardedBy ? `by ${w.awardedBy}` : ''} · {w.tripsAtAward} trips</span></td>
                    <td className="num">
                      {w.status === 'Active' && (
                        <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => revoke(w)}>End waiver</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
