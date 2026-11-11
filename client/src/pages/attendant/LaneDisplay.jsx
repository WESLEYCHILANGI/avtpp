import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { formatMoney } from '../../utils/format';
import './lane.css';

// Roadside screen facing drivers at the barrier. Shows the outcome of the most
// recent lane event (wallet payment or cash toll) at this attendant's gate.

const POLL_MS = 3000;
const IDLE_AFTER_MS = 2 * 60 * 1000;

// Fixed roadside palette (the screen is always dark, independent of app theme).
const COLORS = { paid: '#32D583', cash: '#FDB022', stop: '#F97066', idle: '#AEB5BF' };

const ICON_PATHS = {
  paid: <path d="m5 12 5 5 9-10" />,
  stop: <path d="M6 6l12 12M18 6 6 18" />,
  cash: <><rect x="2.5" y="6" width="19" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></>,
  idle: <path d="M12 19V5M5 12l7-7 7 7" />,
};

const toMs = (v) => (v ? new Date(v).getTime() || 0 : 0);

function describe(event, now) {
  const idle = { state: 'idle', plate: null, headline: 'Welcome', detail: 'Drive up slowly to the barrier' };
  if (!event) return idle;
  const r = event.row;
  const awaitingCash = event.kind === 'cash' && (r.Status === 'Initiated' || r.Status === 'Processing');
  // A cash toll still awaiting payment keeps the driver at the booth, so it does
  // not time out; everything else returns to the welcome screen after a while.
  if (!awaitingCash && now - event.at > IDLE_AFTER_MS) return idle;

  if (event.kind === 'online') {
    return r.Status === 'Completed'
      ? { state: 'paid', plate: r.LicencePlate, headline: `Paid · ${formatMoney(r.Amount)}`, detail: 'Wallet payment accepted' }
      : { state: 'stop', plate: r.LicencePlate, headline: 'Stop · Low balance', detail: 'Top up in the app or pay cash' };
  }
  if (awaitingCash) return { state: 'cash', plate: r.LicencePlate, headline: `Pay cash · ${formatMoney(r.Amount)}`, detail: 'Please stop at the booth' };
  if (r.Status === 'Confirmed') return { state: 'paid', plate: r.LicencePlate, headline: `Paid cash · ${formatMoney(r.Amount)}`, detail: `Receipt ${r.ReceiptNumber}` };
  return idle; // Cancelled
}

export default function LaneDisplay() {
  const { attendant } = useAuth();
  const [payments, setPayments] = useState([]);
  const [cashTolls, setCashTolls] = useState([]);
  const [offline, setOffline] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const poll = useCallback(async () => {
    try {
      const [feed, cash] = await Promise.all([
        api.get('/attendant/feed?sinceId=0', 'attendant'),
        api.get('/attendant/cash-tolls', 'attendant'),
      ]);
      setPayments(feed.data.payments || []);
      setCashTolls(cash.data.cashTolls || []);
      setOffline(false);
    } catch (err) {
      // 401/403: the api helper clears the session and redirects to sign-in.
      if (err?.status !== 401 && err?.status !== 403) setOffline(true);
    }
  }, []);

  useEffect(() => {
    poll();
    const timer = setInterval(poll, POLL_MS);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(timer); clearInterval(clock); };
  }, [poll]);

  const latestOnline = payments.reduce((best, p) => {
    const at = toMs(p.TransactionDateTime);
    return !best || at > best.at ? { kind: 'online', at, row: p } : best;
  }, null);
  const latestCash = cashTolls.reduce((best, c) => {
    const at = toMs(c.ResolvedAt || c.InitiatedAt);
    return !best || at > best.at ? { kind: 'cash', at, row: c } : best;
  }, null);
  const latest = [latestOnline, latestCash].filter(Boolean).sort((a, b) => b.at - a.at)[0] || null;

  const view = describe(latest, now);
  const color = COLORS[view.state];
  const clock = new Date(now).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const gateName = attendant?.gate?.name || 'Toll lane';

  return (
    <div className="gate-display lc-display" data-state={view.state}>
      <div className="state-bar" style={{ background: color }} />
      <div className="body">
        <div className="top">
          <span>
            {gateName}
            {offline && <span className="lc-offline">· Reconnecting…</span>}
          </span>
          <span className="mono">{clock}</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }} aria-live="polite">
          <div className={`plate${view.plate ? '' : ' lc-idle-plate'}`}>{view.plate || '— — —'}</div>
          <div className="headline">
            <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.6"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}>
              {ICON_PATHS[view.state]}
            </svg>
            <span>{view.headline}</span>
          </div>
        </div>
        <div className="foot">
          <span className="detail">{view.detail}</span>
          <span style={{ fontWeight: 600 }}>Drive safely</span>
        </div>
      </div>
      <Link to="/attendant" className="lc-back">Back to console</Link>
    </div>
  );
}
