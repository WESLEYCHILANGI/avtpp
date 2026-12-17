import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import api from '../../services/api';
import Tabs from '../../components/Tabs';
import TrendArea from '../../components/TrendArea';
import { formatMoney } from '../../utils/format';
import './overview.css';

const RANGES = [
  { key: 'today', label: 'Today', days: 1, caption: 'Today' },
  { key: '7d', label: '7 days', days: 7, caption: 'Last 7 days' },
  { key: '30d', label: '30 days', days: 30, caption: 'Last 30 days' },
];

function isoLocal(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// [from, to] in local dates covering the last `days` days including today.
function spanFor(days) {
  const to = new Date();
  const from = new Date(to);
  from.setDate(to.getDate() - (days - 1));
  return [isoLocal(from), isoLocal(to)];
}

function reportUrl(days) {
  const [from, to] = spanFor(days);
  return `/admin/reports?dateFrom=${from}&dateTo=${to}`;
}

function shortDay(iso) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const count = (n) => (Number(n) || 0).toLocaleString('en-US');

export default function AdminDashboard() {
  // Clock-derived display values are computed once per mount (keeps render pure).
  const [clock] = useState(() => {
    const now = new Date();
    const h = now.getHours();
    return {
      dateLine: now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      greeting: h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening',
      todayIso: isoLocal(now),
    };
  });
  const [range, setRange] = useState('today');
  const [dash, setDash] = useState(null);
  const [report, setReport] = useState(null);
  const [trendDays, setTrendDays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  // Network snapshot (not range dependent) — loaded once.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const d = await api.get('/admin/dashboard', true);
        if (!cancelled) setDash(d.data);
      } catch (err) {
        if (!cancelled) setError(err.message || 'Failed to load dashboard data.');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Range figures from the reports endpoint. "Today" plots the last 7 days.
  useEffect(() => {
    let cancelled = false;
    const cfg = RANGES.find(r => r.key === range) || RANGES[0];
    (async () => {
      try {
        const [r, t] = await Promise.all([
          api.get(reportUrl(cfg.days), true),
          cfg.days === 1 ? api.get(reportUrl(7), true) : Promise.resolve(null),
        ]);
        if (cancelled) return;
        setReport(r.data);
        setTrendDays((t ? t.data : r.data)?.daily?.days || []);
        setError('');
      } catch (err) {
        if (!cancelled) setError(err.message || 'Failed to load revenue figures.');
      } finally {
        if (!cancelled) { setLoading(false); setRefreshing(false); }
      }
    })();
    return () => { cancelled = true; };
  }, [range]);

  const changeRange = (key) => {
    if (key === range) return;
    setRefreshing(true);
    setRange(key);
  };

  if (loading && !report) return <div className="loading-spinner"><div className="spinner"></div></div>;
  if (!dash && !report) return <div className="alert alert-danger">{error || 'Failed to load dashboard data.'}</div>;

  const cfg = RANGES.find(r => r.key === range) || RANGES[0];
  const s = report?.summary || {};
  const wallet = Number(s.totalRevenue) || 0;
  const cash = Number(s.cashRevenue) || 0;
  const gross = Number(s.combinedRevenue) || wallet + cash;
  const walletTolls = Number(s.completedCount) || 0;
  const cashTolls = Number(s.cashTransactions) || 0;
  const tolls = walletTolls + cashTolls;
  const declined = Number(s.failedCount) || 0;
  const successRate = s.successRate;

  const days = report?.daily?.days || [];
  const busiest = days.length > 1
    ? days.reduce((best, d) => {
      const v = (d.completed || 0) + (d.cashCount || 0);
      return v > best.v ? { day: d.day, v } : best;
    }, { day: null, v: 0 })
    : null;

  // Revenue by plaza: wallet (revenueByGate) + cash (cashByGate), top 5.
  const plazaMap = new Map();
  for (const g of report?.revenueByGate || []) {
    plazaMap.set(g.GateName, { name: g.GateName, total: parseFloat(g.revenue) || 0 });
  }
  for (const c of report?.cashByGate || []) {
    const cur = plazaMap.get(c.GateName) || { name: c.GateName, total: 0 };
    cur.total += parseFloat(c.cashRevenue) || 0;
    plazaMap.set(c.GateName, cur);
  }
  const plazas = [...plazaMap.values()].filter(p => p.total > 0).sort((a, b) => b.total - a.total).slice(0, 5);
  const plazaMax = plazas[0]?.total || 0;

  const att = dash?.attendants || {};
  const attention = dash?.attention || {};
  const declinedToday = Number(attention.declinedToday) || 0;
  const pendingCash = Number(attention.pendingCash) || 0;
  const recent = dash?.recentTransactions || [];

  const rowTime = (value) => {
    const d = new Date(value);
    if (isNaN(d.getTime())) return '';
    return isoLocal(d) === clock.todayIso
      ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">{clock.dateLine} · All plazas</div>
          <h2>{clock.greeting}. Here is today so far.</h2>
        </div>
        <div className="page-head-actions">
          <Tabs items={RANGES.map(r => ({ key: r.key, label: r.label }))} value={range} onChange={changeRange}
            label="Range" id="ov-range" />
          <Link to="/admin/reports" className="btn btn-primary">Generate report</Link>
        </div>
      </div>

      {error && <div className="alert alert-danger section-gap">{error}</div>}

      <div className={`ov-grid${refreshing ? ' is-refreshing' : ''}`} aria-busy={refreshing}>
        {/* Gross toll revenue */}
        <section className="card ov-card ov-span2" style={{ minHeight: 300 }}>
          <div className="ov-head">
            <div>
              <h3 className="panel-title">Gross toll revenue · {cfg.caption}</h3>
              <div className="ov-figure">{formatMoney(gross)}</div>
              <div className="ov-meta">Wallet {formatMoney(wallet)} · Cash {formatMoney(cash)}</div>
            </div>
            {successRate != null && (
              <span className={`pill ${successRate >= 0.9 ? 'pill-ok' : 'pill-warn'}`}
                title="Share of wallet payments that completed">
                {(successRate * 100).toFixed(1)}% wallet success
              </span>
            )}
          </div>
          <div style={{ flex: '1 1 auto' }}>
            <TrendArea days={trendDays} height={170} />
          </div>
          {cfg.days === 1 && <div className="ov-caption">Trend: last 7 days</div>}
        </section>

        {/* Payment mix */}
        <section className="card ov-card">
          <h3 className="panel-title">Payment mix</h3>
          <div className={`propbar${gross === 0 ? ' empty' : ''}`} role="img"
            aria-label={`Wallet ${pct(wallet, gross)}%, cash ${pct(cash, gross)}% of revenue`}>
            {wallet > 0 && <span className="wallet" style={{ width: `${(wallet / gross) * 100}%` }} />}
            {cash > 0 && <span className="cash" style={{ width: `${(cash / gross) * 100}%` }} />}
          </div>
          <dl className="ov-dl">
            <div><dt><span className="ov-key wallet" aria-hidden="true" />Wallet</dt><dd>{gross > 0 ? `${pct(wallet, gross)}%` : '—'}</dd></div>
            <div><dt><span className="ov-key cash" aria-hidden="true" />Cash</dt><dd>{gross > 0 ? `${pct(cash, gross)}%` : '—'}</dd></div>
          </dl>
          <div className="ov-meta">Share of revenue · {cfg.caption.toLowerCase()}</div>
        </section>

        {/* Vehicles processed */}
        <section className="card ov-card tight">
          <h3 className="panel-title">Vehicles processed</h3>
          <div className="ov-figure md">{count(tolls)}</div>
          <div className="ov-meta">
            {busiest && busiest.day
              ? `Busiest ${shortDay(busiest.day)} · ${count(busiest.v)} vehicles`
              : `${count(walletTolls)} wallet · ${count(cashTolls)} cash · ${count(declined)} declined`}
          </div>
        </section>

        {/* Average toll */}
        <section className="card ov-card tight">
          <h3 className="panel-title">Average toll</h3>
          <div className="ov-figure md">{formatMoney(tolls > 0 ? gross / tolls : 0)}</div>
          <div className="ov-meta">
            Wallet {formatMoney(walletTolls > 0 ? wallet / walletTolls : 0)} · Cash {formatMoney(cashTolls > 0 ? cash / cashTolls : 0)}
          </div>
        </section>

        {/* Needs attention */}
        <section className="card dark ov-card" style={{ gap: 10 }}>
          <h3 className="panel-title">Needs attention</h3>
          <div className="ov-figure md">{count(declinedToday + pendingCash)}</div>
          <div className="ov-meta">
            {count(declinedToday)} declined today · {count(pendingCash)} cash {pendingCash === 1 ? 'toll' : 'tolls'} awaiting confirmation
          </div>
          <Link className="ov-link" to="/admin/transactions?status=Declined">Review declined payments →</Link>
        </section>

        {/* Revenue by plaza */}
        <section className="card ov-card ov-span2">
          <h3 className="panel-title">Revenue by plaza · {cfg.caption}</h3>
          {plazas.length === 0 && <p className="ov-empty">No revenue in this period</p>}
          {plazas.map(p => (
            <div className="ov-plaza" key={p.name}>
              <span className="name" title={p.name}>{p.name}</span>
              <span className="track" aria-hidden="true">
                <span className="fill" style={{ width: `${(p.total / plazaMax) * 100}%` }} />
              </span>
              <span className="val">{formatMoney(p.total)}</span>
            </div>
          ))}
        </section>

        {/* Network snapshot */}
        <section className="card ov-card">
          <h3 className="panel-title">Network</h3>
          <div className="kv">
            <div className="kv-row">
              <span className="k"><Link to="/admin/attendants">Attendants on shift</Link></span>
              <span className="v">{count(att.onDuty)} / {count(att.active)}</span>
            </div>
            <div className="kv-row"><span className="k">Registered users</span><span className="v">{count(dash?.users?.total)}</span></div>
            <div className="kv-row"><span className="k">Registered vehicles</span><span className="v">{count(dash?.vehicles?.total)}</span></div>
            <div className="kv-row"><span className="k">Active gates</span><span className="v">{count(dash?.gates?.active)}</span></div>
          </div>
        </section>

        {/* Latest transactions */}
        <section className="card ov-card flush ov-span2">
          <div className="ov-head baseline">
            <h3 className="panel-title">Latest transactions</h3>
            <Link to="/admin/transactions">Open log</Link>
          </div>
          {recent.length === 0 ? <p className="ov-empty pad">No transactions yet</p> : (
            <ul className="list-rows">
              {recent.map(tx => {
                const isDeclined = tx.Status !== 'Completed';
                return (
                  <li className="list-row" key={tx.TransactionID}>
                    <span className="t">{rowTime(tx.TransactionDateTime)}</span>
                    <span className="p">{tx.LicencePlate}</span>
                    <span className="d">{tx.GateName} · Wallet{isDeclined ? ' · Declined' : ''}</span>
                    <span className={`a${isDeclined ? ' ov-amt-bad' : ''}`}>{formatMoney(tx.Amount)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Wallet revenue */}
        <section className="card ov-card">
          <h3 className="panel-title">Wallet revenue</h3>
          <div className="kv">
            <div className="kv-row"><span className="k">Today</span><span className="v">{formatMoney(dash?.revenue?.today)}</span></div>
            <div className="kv-row"><span className="k">This month</span><span className="v">{formatMoney(dash?.revenue?.monthly)}</span></div>
            <div className="kv-row"><span className="k">All time</span><span className="v">{formatMoney(dash?.revenue?.total)}</span></div>
            <div className="kv-row"><span className="k">Wallet tolls today</span><span className="v">{count(dash?.transactions?.today)}</span></div>
            <div className="kv-row"><span className="k">Cash collected today</span><span className="v">{formatMoney(att.cashToday)}</span></div>
          </div>
        </section>
      </div>
    </div>
  );
}
