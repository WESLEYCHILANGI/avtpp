import { useState, useEffect, useCallback } from 'react';
import api from '../../services/api';
import { formatMoney } from '../../utils/format';

// Emulates the roadside device: sends a licence plate and gate to the server,
// which runs the same automated toll flow a physical gate would trigger.
export default function AdminGateSimulator() {
  const [gates, setGates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [plate, setPlate] = useState('');
  const [gateId, setGateId] = useState('');
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const loadGates = useCallback(async () => {
    try {
      const res = await api.get('/admin/gates', true);
      setGates(res.data.gates.filter(g => g.IsActive));
    } catch (err) {
      console.error('Failed to load gates:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadGates(); }, [loadGates]);

  const handleScan = async (e) => {
    e.preventDefault();
    setError('');
    setResult(null);
    setProcessing(true);
    try {
      const res = await api.post('/admin/gate-simulator', { licencePlate: plate.trim(), gateId: parseInt(gateId) }, true);
      setResult(res.data);
    } catch (err) {
      // 402 (insufficient balance) and 404 (unregistered plate) are scan outcomes, not faults.
      if (err.data?.barrierSignal) setResult({ declined: true, ...err.data });
      else setError(err.message || 'Gate scan failed.');
    } finally {
      setProcessing(false);
    }
  };

  if (loading) return <div className="loading-spinner"><div className="spinner"></div></div>;

  const tx = result?.transaction;

  return (
    <div style={{ maxWidth: '640px' }}>
      <div className="page-head">
        <div>
          <div className="eyebrow">Stands in for the roadside identification device</div>
          <h2>Gate simulator</h2>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h3>Scan a vehicle at a gate</h3>
        </div>
        <div className="card-body">
          {error && <div className="alert alert-danger" role="alert">{error}</div>}

          <form onSubmit={handleScan}>
            <div className="form-group">
              <label htmlFor="sim-plate">Licence plate detected</label>
              <input
                id="sim-plate"
                className="form-input mono"
                placeholder="e.g. BAA 1234 ZM"
                value={plate}
                onChange={(e) => setPlate(e.target.value)}
                style={{ textTransform: 'uppercase' }}
                required
              />
              <p className="field-hint">An unregistered plate keeps the barrier closed.</p>
            </div>

            <div className="form-group">
              <label htmlFor="sim-gate">Toll gate</label>
              <select id="sim-gate" className="form-select" value={gateId} onChange={(e) => setGateId(e.target.value)} required>
                <option value="">Choose a toll gate</option>
                {gates.map(g => (
                  <option key={g.GateID} value={g.GateID}>{g.GateName} ({g.Province})</option>
                ))}
              </select>
            </div>

            <button type="submit" className="btn btn-primary btn-full btn-lg" disabled={processing || !plate.trim() || !gateId} id="sim-scan-btn">
              {processing ? 'Scanning...' : 'Trigger gate scan'}
            </button>
          </form>

          {result && (
            <div style={{ marginTop: '24px' }} id="sim-result" role="status">
              <div className={`result-banner ${result.declined ? 'bad' : 'ok'}`}>
                {result.declined ? `Barrier closed: ${result.error}` : 'Barrier raised: toll paid from wallet'}
              </div>
              {tx && (
                <dl className="receipt-dl" style={{ marginTop: '16px' }}>
                  <div><dt>Gate</dt><dd>{tx.gate}</dd></div>
                  <div><dt>Vehicle</dt><dd className="mono">{tx.vehicle}</dd></div>
                  <div><dt>Toll</dt><dd className="mono">{formatMoney(tx.amount)}</dd></div>
                  <div><dt>Wallet balance after</dt><dd className="mono">{formatMoney(tx.newBalance)}</dd></div>
                  <div><dt>Processing time</dt><dd className="mono">{result.processingTimeMs} ms</dd></div>
                </dl>
              )}
              {result.declined && result.shortfall != null && (
                <dl className="receipt-dl" style={{ marginTop: '16px' }}>
                  <div><dt>Toll</dt><dd className="mono">{formatMoney(result.required)}</dd></div>
                  <div><dt>Wallet balance</dt><dd className="mono">{formatMoney(result.currentBalance)}</dd></div>
                  <div><dt>Shortfall</dt><dd className="mono">{formatMoney(result.shortfall)}</dd></div>
                </dl>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
