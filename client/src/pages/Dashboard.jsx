import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { formatDateTime, formatMoney, VEHICLE_CLASS_LABELS } from '../utils/format';
import './motorist.css';

function greetingFor(hour) {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function GateIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <path d="M8 3 5 21M16 3l3 18M12 5v3M12 11v3M12 17v3" />
    </svg>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const [greeting] = useState(() => greetingFor(new Date().getHours()));
  const [wallet, setWallet] = useState(null);
  const [summary, setSummary] = useState(null);
  const [vehicles, setVehicles] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    try {
      const [walletRes, summaryRes, vehiclesRes] = await Promise.all([
        api.get('/wallet/balance'),
        api.get('/transactions/summary'),
        // The vehicle chips are secondary: a failure here must not blank the page.
        api.get('/vehicles').catch(() => null),
      ]);
      setWallet(walletRes.data);
      setSummary(summaryRes.data);
      setVehicles(vehiclesRes?.data?.vehicles || []);
    } catch (err) {
      console.error('Dashboard load error:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (loading) return <div className="loading-spinner"><div className="spinner"></div></div>;

  const trips = summary?.recentTransactions || [];

  return (
    <div className="mo-page">
      {/* Greeting */}
      <div className="mo-greet">
        <div>
          <div className="hello">{greeting}</div>
          <h1>{user?.firstName || 'Welcome'}</h1>
        </div>
      </div>

      <div className="mo-cols">
        <div className="mo-stack">
          {/* Wallet */}
          <section className="wallet-hero" aria-label="Toll wallet">
            <div className="mo-hero-top">
              <span className="k">Toll wallet</span>
              {wallet?.isLowBalance ? (
                <span className="mo-low" role="status">
                  Low balance · below {formatMoney(wallet.lowBalanceThreshold)}
                </span>
              ) : (
                <span className="mo-hero-meta">Auto-pay at toll gates</span>
              )}
            </div>
            <div>
              <div className="v">{formatMoney(wallet?.balance)}</div>
              <div className="mo-hero-meta" style={{ marginTop: '6px' }}>
                {summary?.totalTransactions || 0} toll payments · {formatMoney(summary?.totalSpent)} spent to date
              </div>
            </div>
            <div className="actions">
              <Link to="/topup" className="solid" id="qa-topup">Top up</Link>
              <Link to="/history" className="ghost" id="qa-history">Statement</Link>
            </div>
          </section>

          {/* Vehicles */}
          <section className="mo-sec" aria-labelledby="mo-vehicles-h">
            <div className="mo-sec-head">
              <h2 id="mo-vehicles-h">My vehicles</h2>
              <Link to="/vehicles">Add</Link>
            </div>
            {vehicles.length > 0 ? (
              <div className="chip-grid">
                {vehicles.map((v) => (
                  <div className="chip-card" key={v.VehicleID}>
                    <span className="plate">{v.LicencePlate}</span>
                    <span className="sub">
                      {(VEHICLE_CLASS_LABELS[v.VehicleClass] || v.VehicleClass || '').split(' · ')[0]} · {v.Model || v.Make}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mo-empty-card">
                No vehicles yet. <Link to="/vehicles">Register a vehicle</Link> so tolls can be charged to this wallet.
              </div>
            )}
          </section>

          {/* Secondary actions (kept from the earlier quick-action row) */}
          <div className="mo-links">
            <Link to="/vehicles" className="mo-link" id="qa-vehicles">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 17h14M6 17l1.5-6h9L18 17M7 17v2M17 17v2" /></svg>
              Manage vehicles
            </Link>
            <Link to="/simulate" className="mo-link" id="qa-simulate">
              <GateIcon />
              Simulate toll
            </Link>
          </div>
        </div>

        {/* Recent trips */}
        <section className="mo-list-card" aria-labelledby="mo-trips-h">
          <div className="mo-sec-head">
            <h2 id="mo-trips-h">Recent trips</h2>
            <Link to="/history">See all</Link>
          </div>
          {trips.length > 0 ? (
            trips.map((tx) => {
              const failed = tx.Status !== 'Completed';
              return (
                <Link key={tx.TransactionID} to={`/history?tx=${tx.TransactionID}`} className="trip-row">
                  <span className="trip-icon"><GateIcon /></span>
                  <span className="main">
                    <span className="t1" style={{ display: 'block' }}>{tx.GateName}</span>
                    <span className="t2" style={{ display: 'block' }}>
                      {formatDateTime(tx.TransactionDateTime)} · <span className="mono">{tx.LicencePlate}</span>
                    </span>
                  </span>
                  <span className="mo-amt-col">
                    <span className={`amt${failed ? ' void' : ''}`}>
                      {failed ? '' : '−'}{formatMoney(tx.Amount)}
                    </span>
                    {failed && <span className="declined">Declined</span>}
                  </span>
                </Link>
              );
            })
          ) : (
            <div className="mo-empty">
              <strong>No trips yet</strong>
              Your toll payment history will appear here.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
