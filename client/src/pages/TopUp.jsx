import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../services/api';
import { formatMoney } from '../utils/format';
import './motorist.css';

const PROVIDERS = [
  { value: 'MTN_Money', label: 'MTN Mobile Money', detail: 'Approve with your MoMo PIN' },
  { value: 'Airtel_Money', label: 'Airtel Money', detail: 'Approve with your Airtel Money PIN' },
  { value: 'Zamtel_Kwacha', label: 'Zamtel Kwacha', detail: 'Approve with your Zamtel Kwacha PIN' },
];

const MIN_TOPUP = 10;
const MAX_TOPUP = 50000;
const quickAmounts = [50, 100, 200, 500];

export default function TopUp() {
  const [amount, setAmount] = useState('');
  const [provider, setProvider] = useState('MTN_Money');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [balance, setBalance] = useState(null);
  const navigate = useNavigate();

  // Current balance, used for the "New balance" preview.
  useEffect(() => {
    let alive = true;
    api.get('/wallet/balance')
      .then((res) => { if (alive) setBalance(res.data.balance); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setResult(null);
    setLoading(true);

    try {
      const res = await api.post('/wallet/topup', {
        amount: parseFloat(amount),
        provider,
        phoneNumber,
      });
      setResult(res.data);
      if (res.data?.newBalance != null) setBalance(parseFloat(res.data.newBalance));
    } catch (err) {
      setError(err.message || 'Top-up failed.');
    } finally {
      setLoading(false);
    }
  };

  const value = parseFloat(amount);
  const hasValue = Number.isFinite(value) && value > 0;
  const outOfRange = hasValue && (value < MIN_TOPUP || value > MAX_TOPUP);
  const amountLabel = formatMoney(hasValue ? value : 0);
  const newBalance = balance != null ? formatMoney(balance + (hasValue ? value : 0)) : '—';

  if (result) {
    return (
      <div className="mo-page">
        <div className="mo-result">
          <section className="receipt-card" aria-live="polite">
            <div className="receipt-head">
              <div className="receipt-mark ok">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>
              </div>
              <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: 'var(--ok-fg)' }}>Top-Up Successful!</h2>
              <div className="receipt-amount">{formatMoney(result.amount)}</div>
              <div className="muted" style={{ fontSize: '13px' }}>
                K{parseFloat(result.amount).toFixed(2)} has been added to your wallet
              </div>
            </div>
            <div className="receipt-rule" />
            <dl className="receipt-dl">
              <div><dt>Amount</dt><dd className="mono">K{parseFloat(result.amount).toFixed(2)} ZMW</dd></div>
              <div><dt>Provider</dt><dd>{result.provider?.replace('_', ' ')}</dd></div>
              <div><dt>Reference</dt><dd className="mono">{result.transactionRef}</dd></div>
              <div><dt>New Balance</dt><dd className="mono" style={{ color: 'var(--ok-fg)' }}>K{parseFloat(result.newBalance).toFixed(2)}</dd></div>
            </dl>
          </section>
          {result.mode === 'simulation' && (
            <div className="alert alert-info" style={{ marginBottom: 0 }}>
              This is a simulated transaction (demo mode)
            </div>
          )}
          <div className="actions">
            <button className="btn btn-primary btn-lg" onClick={() => navigate('/dashboard')}>Dashboard</button>
            <button className="btn btn-outline btn-lg" onClick={() => { setResult(null); setAmount(''); }}>Top Up Again</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mo-page">
      <div className="page-head">
        <div>
          <h2>Top up wallet</h2>
          <p>Add money to your toll wallet from mobile money</p>
        </div>
      </div>

      <div className="alert alert-info" style={{ marginBottom: 0 }}>
        Simulation mode — no real charges will be made
      </div>

      {error && <div className="alert alert-danger" role="alert" style={{ marginBottom: 0 }}>{error}</div>}

      <form onSubmit={handleSubmit} className="mo-topup">
        <div className="mo-cols">
          {/* Amount */}
          <div className="mo-stack">
            <div className="amount-hero">
              <span className="k">Amount</span>
              <span className="v" aria-live="polite">{amountLabel}</span>
              <span className="k">New balance <span className="mono">{newBalance}</span></span>
            </div>

            <div className="quick-amounts" role="group" aria-label="Quick amounts">
              {quickAmounts.map((qa) => (
                <button key={qa} type="button" aria-pressed={amount === String(qa)} onClick={() => setAmount(String(qa))}>
                  K{qa}
                </button>
              ))}
            </div>

            <div className="mo-field">
              <label htmlFor="topup-amount">Or enter an amount (ZMW)</label>
              <input id="topup-amount" type="number" inputMode="decimal" className="form-input mono" placeholder="e.g. 150"
                value={amount} onChange={(e) => setAmount(e.target.value)} min={MIN_TOPUP} max={MAX_TOPUP} step="0.01" required />
              <span className={`hint${outOfRange ? ' bad' : ''}`}>Minimum K10.00, maximum K50,000.00 per top-up.</span>
            </div>
          </div>

          {/* Method + number + pay */}
          <div className="mo-stack">
            <fieldset className="mo-methods">
              <legend className="mo-legend">Pay with</legend>
              {PROVIDERS.map((p) => (
                <button key={p.value} type="button" className="method-option" aria-pressed={provider === p.value}
                  onClick={() => setProvider(p.value)}>
                  <span className="ring" aria-hidden="true" />
                  <span style={{ flex: '1 1 auto' }}>
                    <span className="name">{p.label}</span>
                    <span className="detail">{p.detail}</span>
                  </span>
                </button>
              ))}
            </fieldset>

            <div className="mo-field">
              <label htmlFor="topup-phone">Mobile money number</label>
              <input id="topup-phone" type="tel" className="form-input" placeholder="+260 97X XXX XXX" value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)} autoComplete="tel" required />
            </div>

            <div className="mo-pay">
              <button type="submit" className="btn btn-primary btn-xl" disabled={loading || !amount} id="topup-submit">
                {loading ? 'Processing Payment...' : `Pay ${amountLabel}`}
              </button>
              <p className="mo-fine">You will approve the payment on your phone.</p>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}
