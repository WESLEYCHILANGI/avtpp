import { useState, useEffect, useCallback, useRef } from 'react';
import api from '../../services/api';
import Tabs from '../../components/Tabs';
import { formatTime, formatDuration, formatMoney, VEHICLE_CLASS_LABELS } from '../../utils/format';
import { playAlert } from '../../utils/alerts';
import './lane.css';

const FEED_POLL_MS = 4000;
const TOAST_MS = 15000;

const toMs = (v) => (v ? new Date(v).getTime() || 0 : 0);

// 24-hour lane clock: "14:32" or "14:32:06"
const laneClock = (v, seconds = false) => {
  if (!v) return '';
  const d = new Date(v);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
};

const classShort = (cls) => (VEHICLE_CLASS_LABELS[cls] || cls || '').split(' · ')[0];

const ICONS = {
  ok: 'm5 12 5 5 9-10',
  bad: 'M6 6l12 12M18 6 6 18',
  warn: 'M12 7v6M12 17h.01',
  neutral: 'M5 12h14',
};
const BannerIcon = ({ tone }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}>
    <path d={ICONS[tone]} />
  </svg>
);

const openLaneDisplay = () => window.open('/attendant/display', 'avtpp-lane-display');

export default function AttendantConsole() {
  const [shift, setShift] = useState(null);
  const [payments, setPayments] = useState([]);       // online (wallet) tolls this shift
  const [cashTolls, setCashTolls] = useState([]);
  const [toasts, setToasts] = useState([]);           // live online-payment confirmations
  const [dismissed, setDismissed] = useState(() => new Set());
  const [delta, setDelta] = useState(null);           // "+K40.00" next to the total, briefly
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const [activityTab, setActivityTab] = useState('all');
  const lastSeenId = useRef(null);                     // highest online TransactionID already shown

  // cash-toll form
  const [plate, setPlate] = useState('');
  const [lookup, setLookup] = useState(null);         // verified vehicle (or { registered:false })
  const [cashClass, setCashClass] = useState('');
  const [pendingCash, setPendingCash] = useState(null);
  const [received, setReceived] = useState('');
  const [receipt, setReceipt] = useState(null);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState('');

  const loadCash = useCallback(async () => {
    const res = await api.get('/attendant/cash-tolls', 'attendant');
    setCashTolls(res.data.cashTolls);
  }, []);

  // Poll for online payments credited to this shift. The first load fills the
  // list silently; later loads announce each new payment.
  const pollFeed = useCallback(async () => {
    try {
      const firstLoad = lastSeenId.current === null;
      const since = lastSeenId.current ?? 0;
      const res = await api.get(`/attendant/feed?sinceId=${since}`, 'attendant');
      const fresh = res.data.payments;
      const shiftNow = res.data.shift;
      if (fresh.length) {
        lastSeenId.current = Math.max(since, ...fresh.map(p => p.TransactionID));
        setPayments(prev => [...fresh, ...prev]);
        if (!firstLoad) {
          const added = fresh.filter(p => p.Status === 'Completed').reduce((t, p) => t + parseFloat(p.Amount), 0);
          setToasts(prev => [
            ...fresh.map(p => ({ ...p, collectedAfter: shiftNow.collected, shownAt: Date.now() })),
            ...prev,
          ].slice(0, 5));
          if (added > 0) setDelta({ amount: added, at: Date.now() });
          playAlert(fresh.some(p => p.Status !== 'Completed') ? 'declined' : 'paid');
        }
      } else if (lastSeenId.current === null) {
        lastSeenId.current = 0;
      }
      setShift(shiftNow);
    } catch (err) {
      console.error('Failed to load online payments:', err);
    }
  }, []);

  useEffect(() => {
    Promise.all([pollFeed(), loadCash()]).finally(() => setLoading(false));
    const feed = setInterval(pollFeed, FEED_POLL_MS);
    const clock = setInterval(() => setNow(Date.now()), 5000);
    return () => { clearInterval(feed); clearInterval(clock); };
  }, [pollFeed, loadCash]);

  const visibleToasts = toasts.filter(t => now - t.shownAt < TOAST_MS && !dismissed.has(t.TransactionID));
  const showDelta = delta && now - delta.at < 8000;
  const dismiss = (id) => setDismissed(prev => new Set(prev).add(id));

  const resetForm = () => {
    setPlate(''); setLookup(null); setCashClass(''); setPendingCash(null); setReceived(''); setFormError('');
  };

  const verify = async (e, plateOverride) => {
    e?.preventDefault();
    const p = (plateOverride ?? plate).trim();
    if (!p) return;
    setBusy('lookup'); setLookup(null); setPendingCash(null); setReceipt(null); setFormError('');
    try {
      const res = await api.get(`/attendant/vehicles/lookup?plate=${encodeURIComponent(p)}`, 'attendant');
      setLookup(res.data);
      setCashClass(res.data.vehicle.vehicleClass);
    } catch (err) {
      if (err.status === 404 && err.data?.registered === false) {
        setLookup({ registered: false, licencePlate: err.data.licencePlate });
        setCashClass('');
      } else {
        setFormError(err.message || 'Vehicle lookup failed.');
      }
    } finally {
      setBusy('');
    }
  };

  const collectCashFor = (p) => {
    setPlate(p);
    verify(null, p);
    document.getElementById('cash-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Generic "Record cash toll": jump to the cash panel and focus the plate field.
  const focusPlateInput = () => {
    document.getElementById('cash-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    document.getElementById('attendant-plate')?.focus({ preventScroll: true });
  };

  const initiateCash = async () => {
    setBusy('initiate'); setFormError('');
    try {
      const res = await api.post('/attendant/cash-tolls', {
        licencePlate: lookup.registered ? lookup.vehicle.licencePlate : lookup.licencePlate,
        vehicleClass: cashClass,
      }, 'attendant');
      setPendingCash(res.data.cashToll);
      setReceived('');
      await loadCash();
    } catch (err) {
      setFormError(err.message || 'Failed to initiate cash toll.');
      if (err.data?.cashTollId) {
        const existing = cashTolls.find(c => c.CashTollID === err.data.cashTollId);
        if (existing) setPendingCash({ cashTollId: existing.CashTollID, licencePlate: existing.LicencePlate, vehicleClass: existing.VehicleClass, amount: parseFloat(existing.Amount) });
      }
    } finally {
      setBusy('');
    }
  };

  const confirmCash = async (toll, amountReceived) => {
    setBusy(`confirm-${toll.cashTollId}`); setFormError('');
    try {
      const res = await api.post(`/attendant/cash-tolls/${toll.cashTollId}/confirm`,
        amountReceived !== '' && amountReceived != null ? { amountReceived } : {}, 'attendant');
      setReceipt(res.data.receipt);
      resetForm();
    } catch (err) {
      setFormError(err.message || 'Failed to confirm cash toll.');
    } finally {
      setBusy('');
      await Promise.all([loadCash(), pollFeed()]);
    }
  };

  const cancelCash = async (cashTollId) => {
    const reason = prompt('Reason for cancelling this cash toll (optional):', '');
    if (reason === null) return;
    setBusy(`cancel-${cashTollId}`);
    try {
      await api.post(`/attendant/cash-tolls/${cashTollId}/cancel`, { reason }, 'attendant');
      if (pendingCash?.cashTollId === cashTollId) resetForm();
    } catch (err) {
      setFormError(err.message || 'Failed to cancel cash toll.');
    } finally {
      setBusy('');
      await Promise.all([loadCash(), pollFeed()]);
    }
  };

  if (loading) return <div className="loading-spinner"><div className="spinner"></div></div>;
  if (!shift) return <div className="alert alert-danger">Could not load your shift. Please sign in again.</div>;

  const awaitingCash = cashTolls.filter(c => c.Status === 'Initiated' || c.Status === 'Processing');
  const elapsedMinutes = (now - new Date(shift.ClockIn).getTime()) / 60000;
  const receivedNum = parseFloat(received);
  const change = pendingCash && !isNaN(receivedNum) ? receivedNum - pendingCash.amount : null;

  // Every lane event this shift (wallet attempts + cash tolls), newest first.
  const events = [
    ...payments.map(p => ({ kind: 'online', key: `o-${p.TransactionID}`, at: toMs(p.TransactionDateTime), row: p })),
    ...cashTolls.map(c => ({ kind: 'cash', key: `c-${c.CashTollID}`, at: toMs(c.ResolvedAt || c.InitiatedAt), row: c })),
  ].sort((a, b) => b.at - a.at);

  /* ── Vehicle at barrier: the most recent lane event ── */
  const renderBarrier = () => {
    const e = events[0];
    if (!e) {
      return (
        <>
          <div className="lc-barrier-head">
            <h2 className="panel-title caps">Vehicle at barrier</h2>
          </div>
          <div className="lc-waiting">
            <strong>Waiting for the next vehicle</strong>
            <span>Wallet payments confirm here automatically when a vehicle is scanned. Drivers paying cash can be recorded below.</span>
          </div>
          <div className="lc-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={focusPlateInput}>Record cash toll</button>
            <button type="button" className="btn btn-outline btn-lg lc-push" onClick={openLaneDisplay}>Open lane display</button>
          </div>
        </>
      );
    }

    const r = e.row;
    const known = e.kind === 'online' ? r : payments.find(p => p.LicencePlate === r.LicencePlate);
    const makeModel = known ? [known.Make, known.Model].filter(Boolean).join(' ') : '';
    const owner = known ? `${known.FirstName} ${known.LastName}`.trim() : (e.kind === 'cash' && !r.VehicleID ? 'Not registered' : '—');
    const vehicleLine = [VEHICLE_CLASS_LABELS[r.VehicleClass] || r.VehicleClass, makeModel].filter(Boolean).join(' · ');

    let tone; let message;
    if (e.kind === 'online') {
      if (r.Status === 'Completed') { tone = 'ok'; message = `Wallet charged ${formatMoney(r.Amount)}. Barrier raised.`; }
      else { tone = 'bad'; message = `Wallet declined. Collect ${formatMoney(r.Amount)} in cash.`; }
    } else if (r.Status === 'Confirmed') { tone = 'ok'; message = `Cash received ${formatMoney(r.AmountReceived ?? r.Amount)} · receipt ${r.ReceiptNumber}`; }
    else if (r.Status === 'Cancelled') { tone = 'neutral'; message = 'Cash toll cancelled'; }
    else { tone = 'warn'; message = `Cash toll ${r.Status === 'Processing' ? 'processing' : 'awaiting confirmation'} · ${formatMoney(r.Amount)}`; }

    const needsCash = (e.kind === 'online' && r.Status !== 'Completed') || (e.kind === 'cash' && r.Status === 'Cancelled');
    const awaiting = e.kind === 'cash' && r.Status === 'Initiated';

    return (
      <>
        <div className="lc-barrier-head">
          <h2 className="panel-title caps">Vehicle at barrier</h2>
          <span className="muted text-sm">Detected <span className="mono">{laneClock(e.at, true)}</span></span>
        </div>
        <div className="lc-barrier-main">
          <div className="lc-barrier-id">
            <div className="plate-block">{r.LicencePlate}</div>
            <div className="lc-vehicle-line">{vehicleLine}</div>
            <div className={`result-banner ${tone}`} role="status"><BannerIcon tone={tone} />{message}</div>
          </div>
          <div className="lc-barrier-facts">
            <div className="kv">
              <div className="kv-row"><span className="k">Payment</span><span className="v">{e.kind === 'online' ? 'Wallet' : 'Cash'}</span></div>
              <div className="kv-row"><span className="k">Toll</span><span className="v">{formatMoney(r.Amount)}</span></div>
              <div className="kv-row"><span className="k">Owner</span><span className="v" style={{ fontFamily: 'inherit' }}>{owner}</span></div>
              {e.kind === 'cash' && r.Note && r.Status === 'Cancelled' && (
                <div className="kv-row"><span className="k">Note</span><span className="v" style={{ fontFamily: 'inherit' }}>{r.Note}</span></div>
              )}
            </div>
          </div>
        </div>
        <div className="lc-actions">
          {needsCash ? (
            <button type="button" className="btn btn-primary btn-lg" onClick={() => collectCashFor(r.LicencePlate)}>Initiate cash toll</button>
          ) : awaiting ? (
            <>
              <button type="button" className="btn btn-success btn-lg" disabled={Boolean(busy)}
                onClick={() => confirmCash({ cashTollId: r.CashTollID }, '')}>Confirm cash received</button>
              <button type="button" className="btn btn-outline btn-lg" disabled={Boolean(busy)}
                onClick={() => cancelCash(r.CashTollID)}>Cancel cash toll</button>
            </>
          ) : (
            <button type="button" className="btn btn-primary btn-lg" onClick={focusPlateInput}>Record cash toll</button>
          )}
          <button type="button" className="btn btn-outline btn-lg lc-push" onClick={openLaneDisplay}>Open lane display</button>
        </div>
      </>
    );
  };

  /* ── Lane activity rows ── */
  const cashActions = (c) => c.Status === 'Initiated' && (
    <>
      <button className="btn btn-success btn-sm" disabled={Boolean(busy)}
        onClick={() => confirmCash({ cashTollId: c.CashTollID }, '')}>Confirm</button>
      <button className="btn btn-outline btn-sm" disabled={Boolean(busy)} onClick={() => cancelCash(c.CashTollID)}>Cancel</button>
    </>
  );

  const onlineRow = (p) => (
    <li key={`o-${p.TransactionID}`} className="list-row">
      <span className="t">{laneClock(p.TransactionDateTime, true)}</span>
      <span className="p">{p.LicencePlate}</span>
      <span className="d">
        {p.Status === 'Completed'
          ? `Wallet toll · ${classShort(p.VehicleClass)} · Paid`
          : 'Wallet declined · collect cash'}
      </span>
      <span className="a lc-amt">
        {formatMoney(p.Amount)}
        {p.Status !== 'Completed' && (
          <button className="btn btn-outline btn-sm lc-tag" onClick={() => collectCashFor(p.LicencePlate)}>Collect cash</button>
        )}
      </span>
    </li>
  );

  const cashDescription = (c) => {
    const cls = classShort(c.VehicleClass);
    const reg = c.VehicleID ? '' : ' · unregistered';
    if (c.Status === 'Confirmed') return `Cash toll confirmed · ${cls}${reg} · receipt ${c.ReceiptNumber}`;
    if (c.Status === 'Cancelled') return `Cash toll cancelled${c.Note ? ` · ${c.Note}` : ''}`;
    if (c.Status === 'Processing') return `Cash toll processing · ${cls}${reg}`;
    return `Cash toll awaiting confirmation · ${cls}${reg}`;
  };

  const cashRow = (c) => (
    <li key={`c-${c.CashTollID}`} className="list-row">
      <span className="t">{laneClock(c.ResolvedAt || c.InitiatedAt, true)}</span>
      <span className="p">{c.LicencePlate}</span>
      <span className="d" title={cashDescription(c)}>{cashDescription(c)}</span>
      <span className="a lc-amt">
        {formatMoney(c.Status === 'Confirmed' ? (c.AmountReceived ?? c.Amount) : c.Amount)}
        {cashActions(c)}
      </span>
    </li>
  );

  const emptyActivity = {
    all: ['No lane activity yet', 'Wallet payments and cash tolls at your gate appear here as they happen.'],
    online: ['No online payments yet', 'When a registered vehicle is scanned at your gate and its wallet is charged, it appears here and you are notified.'],
    cash: ['No cash tolls this shift', 'Cash tolls you record appear here with their receipt numbers.'],
    awaiting: ['Nothing awaiting cash', 'Initiated cash tolls wait here until you confirm or cancel them.'],
  };

  const renderActivity = () => {
    let id; let rows;
    if (activityTab === 'all') { id = 'online-payments'; rows = events.map(e => (e.kind === 'online' ? onlineRow(e.row) : cashRow(e.row))); }
    else if (activityTab === 'online') { id = 'online-payments'; rows = payments.map(onlineRow); }
    else if (activityTab === 'cash') { id = 'cash-tolls'; rows = cashTolls.map(cashRow); }
    else { id = 'cash-tolls'; rows = awaitingCash.map(cashRow); }
    if (!rows.length) {
      const [title, text] = emptyActivity[activityTab];
      return <div className="empty-state"><h3>{title}</h3><p>{text}</p></div>;
    }
    return <div className="lc-scroll"><ol className="list-rows" id={id}>{rows}</ol></div>;
  };

  return (
    <div>
      {/* Live online-payment confirmations */}
      <div className="toast-stack" aria-live="polite">
        {visibleToasts.map(t => (
          <div key={t.TransactionID} className={`toast ${t.Status === 'Completed' ? 'good' : 'critical'}`} data-testid="online-toast">
            <span className="toast-icon" aria-hidden="true">{t.Status === 'Completed' ? '✓' : '!'}</span>
            <div style={{ minWidth: 0 }}>
              {t.Status === 'Completed' ? (
                <>
                  <div className="toast-title">Online payment confirmed · barrier raised</div>
                  <div className="toast-body">
                    {t.LicencePlate} ({t.FirstName} {t.LastName}) paid <strong>{formatMoney(t.Amount)}</strong> from their wallet at {formatTime(t.TransactionDateTime)}.
                    Shift total now <strong>{formatMoney(t.collectedAfter)}</strong>.
                  </div>
                </>
              ) : (
                <>
                  <div className="toast-title">Online payment declined · barrier closed</div>
                  <div className="toast-body">{t.LicencePlate} has insufficient wallet balance for the {formatMoney(t.Amount)} toll. Collect it in cash.</div>
                  <div className="toast-actions">
                    <button className="btn btn-primary btn-sm" onClick={() => { dismiss(t.TransactionID); collectCashFor(t.LicencePlate); }}>Collect cash</button>
                  </div>
                </>
              )}
            </div>
            <button className="toast-close" aria-label="Dismiss" onClick={() => dismiss(t.TransactionID)}>×</button>
          </div>
        ))}
      </div>

      <div className="lc-layout">
        <div className="lc-main">
          {/* Vehicle at barrier */}
          <section className="card lc-barrier" aria-label="Vehicle at barrier">
            {renderBarrier()}
          </section>

          {/* Cash toll */}
          <section className="card" id="cash-panel" aria-labelledby="cash-panel-title">
            <div className="card-header">
              <div><h3 id="cash-panel-title">Collect cash toll</h3><div className="card-subtitle">Verify the vehicle, collect cash, then confirm to raise the barrier</div></div>
            </div>
            <div className="card-body">
              {receipt && (
                <div className="lc-receipt" id="cash-receipt">
                  <div className="result-banner ok" role="status"><BannerIcon tone="ok" />Cash received · barrier raised</div>
                  <div className="kv">
                    <div className="kv-row"><span className="k">Receipt</span><span className="v">{receipt.receiptNumber}</span></div>
                    <div className="kv-row"><span className="k">Vehicle</span><span className="v">{receipt.licencePlate} · <span style={{ fontFamily: 'Inter, system-ui, sans-serif' }}>{VEHICLE_CLASS_LABELS[receipt.vehicleClass]}</span></span></div>
                    <div className="kv-row"><span className="k">Toll</span><span className="v">{formatMoney(receipt.amount)}</span></div>
                    <div className="kv-row"><span className="k">Received</span><span className="v">{formatMoney(receipt.amountReceived)}</span></div>
                    <div className="kv-row"><span className="k">Change</span><span className="v">{formatMoney(receipt.change)}</span></div>
                  </div>
                </div>
              )}

              <form onSubmit={verify} className="lc-plate-form">
                <div className="form-group">
                  <label htmlFor="attendant-plate">Licence plate</label>
                  <input id="attendant-plate" className="form-input lc-plate-input" placeholder="e.g. BAA 1234 ZM" value={plate}
                    onChange={(e) => setPlate(e.target.value)} autoComplete="off" required disabled={Boolean(pendingCash)} />
                </div>
                <button type="submit" className="btn btn-primary btn-lg" disabled={busy === 'lookup' || !plate.trim() || Boolean(pendingCash)} id="verify-vehicle-btn">
                  {busy === 'lookup' ? 'Checking…' : 'Verify vehicle'}
                </button>
              </form>

              {formError && <div className="alert alert-danger" style={{ marginTop: 14 }}>{formError}</div>}

              {lookup && !pendingCash && (
                <div className="lc-section" id="vehicle-details">
                  <div className="lc-vehicle-head">
                    <span className="plate-block sm">{lookup.registered ? lookup.vehicle.licencePlate : lookup.licencePlate}</span>
                    <span className={`pill dot ${lookup.registered ? 'pill-ok' : 'pill-warn'}`}>
                      {lookup.registered ? 'Registered' : 'Not registered'}
                    </span>
                  </div>
                  {lookup.registered ? (
                    <>
                      <div className="kv">
                        <div className="kv-row"><span className="k">Vehicle</span><span className="v">{lookup.vehicle.make} {lookup.vehicle.model} ({lookup.vehicle.year})</span></div>
                        <div className="kv-row"><span className="k">Class</span><span className="v">{VEHICLE_CLASS_LABELS[lookup.vehicle.vehicleClass]}</span></div>
                        <div className="kv-row"><span className="k">Owner</span><span className="v">{lookup.owner.name}</span></div>
                        <div className="kv-row"><span className="k">Toll here</span><span className="v">{lookup.tariff != null ? formatMoney(lookup.tariff) : '—'}</span></div>
                        <div className="kv-row">
                          <span className="k">Wallet</span>
                          <span className="v"><span className={`pill ${lookup.walletSufficient ? 'pill-ok' : 'pill-bad'}`}>{lookup.walletSufficient ? 'Covers the toll' : 'Insufficient'}</span></span>
                        </div>
                      </div>
                      {lookup.onlineReady && (
                        <div className="alert alert-info" style={{ marginTop: 12 }}>
                          Pays online: the wallet is charged automatically at the gate scan and confirmed on this screen. Record cash only if the driver chooses to pay cash.
                        </div>
                      )}
                      {lookup.notes?.length > 0 && <div className="alert alert-warning" style={{ marginTop: 12 }}>{lookup.notes.join(' ')}</div>}
                    </>
                  ) : (
                    <div className="form-group" style={{ marginTop: 8 }}>
                      <label htmlFor="cash-class">Vehicle class</label>
                      <select id="cash-class" className="form-select" style={{ minHeight: 44 }} value={cashClass} onChange={(e) => setCashClass(e.target.value)} required>
                        <option value="">Select the vehicle class</option>
                        {Object.entries(VEHICLE_CLASS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    </div>
                  )}
                  <div className="lc-row-btns">
                    <button className="btn btn-primary btn-lg" onClick={initiateCash} id="initiate-cash-btn"
                      disabled={busy === 'initiate' || !cashClass || (lookup.registered && !lookup.vehicle.isActive)}>
                      {busy === 'initiate' ? 'Initiating…' : 'Initiate cash toll'}
                    </button>
                    <button className="btn btn-outline btn-lg" onClick={resetForm}>Clear</button>
                  </div>
                </div>
              )}

              {pendingCash && (
                <div className="lc-section" id="pending-cash">
                  <div className="amount-due">
                    <div className="k">Collect in cash · <span className="mono">{pendingCash.licencePlate}</span> · {VEHICLE_CLASS_LABELS[pendingCash.vehicleClass]}</div>
                    <div className="v mono">{formatMoney(pendingCash.amount)}</div>
                  </div>
                  <div className="form-group">
                    <label htmlFor="cash-received">Cash received (optional)</label>
                    <input id="cash-received" type="number" min={pendingCash.amount} step="0.01" className="form-input mono"
                      style={{ minHeight: 48, fontSize: 16 }}
                      value={received} onChange={(e) => setReceived(e.target.value)} placeholder={pendingCash.amount.toFixed(2)} />
                    {change != null && (
                      <p className={`lc-change ${change < 0 ? 'short' : 'ok'}`} role="status">
                        {change < 0 ? `Short by ${formatMoney(-change)}` : `Change due ${formatMoney(change)}`}
                      </p>
                    )}
                  </div>
                  <div className="lc-row-btns">
                    <button className="btn btn-success btn-lg lc-grow" id="confirm-cash-btn"
                      disabled={busy.startsWith('confirm') || (change != null && change < 0)}
                      onClick={() => confirmCash(pendingCash, received)}>
                      {busy.startsWith('confirm') ? 'Confirming…' : 'Confirm cash received'}
                    </button>
                    <button className="btn btn-outline btn-lg" onClick={() => cancelCash(pendingCash.cashTollId)} disabled={Boolean(busy)}>Cancel</button>
                  </div>
                </div>
              )}

              {!lookup && !pendingCash && !formError && (
                <p className="muted text-sm" style={{ margin: '14px 0 0' }}>
                  Enter a plate to check the vehicle. Unregistered vehicles can pay cash at the tariff for their class.
                </p>
              )}
            </div>
          </section>

          {/* Lane activity */}
          <section className="card" aria-labelledby="lane-activity-title">
            <div className="card-header lc-activity-head">
              <h3 id="lane-activity-title">Lane activity</h3>
              <Tabs value={activityTab} onChange={setActivityTab} label="Lane activity" id="activity-tabs" items={[
                { key: 'all', label: 'All activity', count: events.length },
                { key: 'online', label: 'Online payments', count: payments.length },
                { key: 'cash', label: 'Cash tolls', count: cashTolls.length },
                { key: 'awaiting', label: 'Awaiting cash', count: awaitingCash.length, attention: true },
              ]} />
            </div>
            <div className="card-body flush">
              {renderActivity()}
            </div>
          </section>
        </div>

        <aside className="lc-aside">
          {/* Shift summary */}
          <section className="card lc-summary" aria-labelledby="shift-summary-title">
            <h3 className="lc-h" id="shift-summary-title">Shift summary</h3>
            <div className="lc-total">
              <div className="stat-label">Collected this shift</div>
              <div className="stat-value" id="stat-collected">
                {formatMoney(shift.collected)}
                {showDelta && <span className="delta-flash">+{formatMoney(delta.amount)}</span>}
              </div>
              <div className="lc-sub">On shift {formatDuration(elapsedMinutes)} · since {laneClock(shift.ClockIn)}</div>
            </div>
            <div className="lc-grid">
              <div>
                <div className="stat-label">Vehicles</div>
                <div className="stat-value">{shift.completedCount}</div>
                <div className="lc-sub">tolls paid</div>
              </div>
              <div>
                <div className="stat-label">Declined online</div>
                <div className="stat-value">{shift.failedCount}</div>
                <div className="lc-sub">collect in cash</div>
              </div>
              <div>
                <div className="stat-label">Wallet tolls</div>
                <div className="stat-value" id="stat-online">{formatMoney(shift.onlineCollected)}</div>
                <div className="lc-sub">{shift.onlineCount} payment{shift.onlineCount !== 1 ? 's' : ''}</div>
              </div>
              <div>
                <div className="stat-label">Cash collected</div>
                <div className="stat-value" id="stat-cash">{formatMoney(shift.cashCollected)}</div>
                <div className="lc-sub">{shift.cashCount} toll{shift.cashCount !== 1 ? 's' : ''}{awaitingCash.length ? ` · ${awaitingCash.length} awaiting` : ''}</div>
              </div>
            </div>
            <div className="lc-note">Cash in drawer must match at hand-over.</div>
          </section>

          {/* Awaiting cash (stands in for the template's "Approaching" queue) */}
          <section className="card lc-queue" aria-labelledby="awaiting-title">
            <h3 className="lc-h" id="awaiting-title" style={{ marginBottom: 8 }}>Awaiting cash</h3>
            {awaitingCash.length === 0 ? (
              <p className="muted text-sm" style={{ margin: 0, padding: '10px 0', borderTop: '1px solid var(--line-2)' }}>Nothing awaiting cash</p>
            ) : awaitingCash.map(c => (
              <div className="lc-queue-row" key={c.CashTollID}>
                <span>
                  <span className="plate">{c.LicencePlate}</span>{' '}
                  <span className="amt">{formatMoney(c.Amount)}</span>
                </span>
                {c.Status === 'Initiated' ? (
                  <span className="lc-queue-btns">
                    <button className="btn btn-success btn-sm" disabled={Boolean(busy)}
                      onClick={() => confirmCash({ cashTollId: c.CashTollID }, '')}>Confirm</button>
                    <button className="btn btn-outline btn-sm" disabled={Boolean(busy)} onClick={() => cancelCash(c.CashTollID)}>Cancel</button>
                  </span>
                ) : (
                  <span className="pill pill-warn">Processing</span>
                )}
              </div>
            ))}
          </section>
        </aside>
      </div>
    </div>
  );
}
