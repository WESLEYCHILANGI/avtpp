import { useState, useEffect, useCallback } from 'react';
import api from '../services/api';
import './motorist.css';

export default function SimulateToll() {
  const [vehicles, setVehicles] = useState([]);
  const [gates, setGates] = useState([]);
  const [vehicleId, setVehicleId] = useState('');
  const [gateId, setGateId] = useState('');
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [vRes, gRes] = await Promise.all([
        api.get('/vehicles'),
        api.get('/toll/gates'),
      ]);
      setVehicles(vRes.data.vehicles);
      setGates(gRes.data.gates);
    } catch (err) { console.error(err); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleProcess = async (e) => {
    e.preventDefault();
    setError('');
    setResult(null);
    setProcessing(true);

    try {
      // Road users can only pass their own registered vehicles through a gate.
      const res = await api.post('/toll/process', { vehicleId: parseInt(vehicleId), gateId: parseInt(gateId) });
      setResult(res.data);
    } catch (err) {
      if (err.data) {
        setResult({ isError: true, errorMessage: err.data.error || err.message, ...err.data });
      } else {
        setError(err.message || 'Toll processing failed.');
      }
    } finally {
      setProcessing(false);
    }
  };

  const canSubmit = vehicleId && gateId;

  if (loading) return <div className="loading-spinner"><div className="spinner"></div></div>;

  return (
    <div className="mo-page" style={{ maxWidth: '640px', gap: 0 }}>
      <div className="page-head">
        <div>
          <h2>Simulate toll</h2>
          <p>Drive a vehicle through a toll gate and see the wallet charge</p>
        </div>
      </div>

      <div className="alert alert-info" style={{ marginBottom: '16px' }}>
        <strong>Toll simulation:</strong> pass one of your registered vehicles through a toll gate.
      </div>

      <div className="card" data-tour="simulate">
        <div className="card-header">
          <h3>Simulate Toll Passage</h3>
        </div>
        <div className="card-body">
          {error && <div className="alert alert-danger">{error}</div>}

          <form onSubmit={handleProcess}>
            <div className="form-group">
              <label>Select Vehicle</label>
              <select className="form-select" value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} required>
                <option value="">Choose a registered vehicle</option>
                {vehicles.map(v => (
                  <option key={v.VehicleID} value={v.VehicleID}>
                    {v.LicencePlate} · {v.Make} {v.Model} ({v.VehicleClass.replace('Class', 'C').replace('_', ' ')})
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label>Select Toll Gate</label>
              <select className="form-select" value={gateId} onChange={(e) => setGateId(e.target.value)} required>
                <option value="">Choose a toll gate</option>
                {gates.map(g => (
                  <option key={g.GateID} value={g.GateID}>
                    {g.GateName} · {g.Location} ({g.Province})
                  </option>
                ))}
              </select>
            </div>

            <button type="submit" className="btn btn-primary btn-full btn-lg" disabled={processing || !canSubmit} id="process-toll-btn">
              {processing
                ? 'Processing Toll...'
                : 'Process Toll Payment'}
            </button>
          </form>

          {/* Result */}
          {result && (
            <div style={{ marginTop: '24px' }}>
              {result.isError ? (
                <div className="alert alert-danger">
                  <div>
                    <strong>Payment Failed</strong>
                    <p style={{ margin: '6px 0 0', fontSize: '0.85rem' }}>{result.errorMessage}</p>
                    {result.shortfall != null && (
                      <p style={{ fontSize: '0.85rem' }}>Shortfall: K{result.shortfall.toFixed(2)} ZMW</p>
                    )}
                    <p style={{ fontSize: '0.85rem' }}>Barrier: CLOSED</p>
                  </div>
                </div>
              ) : (
                <div className="receipt-card" style={{ padding: '24px 20px 20px', gap: '18px' }}>
                  <div className="receipt-head">
                    <div className="receipt-mark ok">
                      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>
                    </div>
                    <h3 style={{ margin: 0, fontSize: '16px', color: 'var(--ok-fg)' }}>Toll Processed</h3>
                    <p style={{ margin: 0, color: 'var(--muted)', fontSize: '13px' }}>Barrier: RAISED</p>
                  </div>
                  <div className="receipt-rule" />
                  <dl className="receipt-dl">
                    <div><dt>Gate</dt><dd>{result.transaction?.gate}</dd></div>
                    <div><dt>Vehicle</dt><dd className="mono">{result.transaction?.vehicle}</dd></div>
                    <div><dt>Amount</dt><dd className="mono" style={{ color: 'var(--bad-fg)' }}>-K{result.transaction?.amount?.toFixed(2)}</dd></div>
                    <div><dt>New Balance</dt><dd className="mono" style={{ color: 'var(--ok-fg)' }}>K{result.transaction?.newBalance?.toFixed(2)}</dd></div>
                  </dl>
                  <div style={{ textAlign: 'center', fontSize: '12px', color: 'var(--muted)' }}>
                    Processed in {result.processingTimeMs}ms
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
