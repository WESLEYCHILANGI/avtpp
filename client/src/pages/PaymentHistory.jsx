import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../services/api';
import Tabs from '../components/Tabs';
import { formatDateTime, formatMoney, VEHICLE_CLASS_LABELS } from '../utils/format';
import './motorist.css';

const receiptNo = (id) => `TX-${String(id).padStart(6, '0')}`;

// "Wed 28 Oct 2026 · 14:32:06" — the receipt's long form.
function receiptWhen(value) {
  const d = new Date(value);
  if (!value || isNaN(d.getTime())) return '';
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).replace(/,/g, '');
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  return `${day} · ${time}`;
}

function printReceipt() {
  const body = document.body;
  const done = () => { body.classList.remove('mo-printing'); window.removeEventListener('afterprint', done); };
  body.classList.add('mo-printing');
  window.addEventListener('afterprint', done);
  window.print();
  // Some browsers return from print() without firing afterprint.
  setTimeout(done, 1000);
}

function Receipt({ tx, onClose }) {
  const ok = tx.Status === 'Completed';
  const place = [tx.Location, tx.Province].filter(Boolean).join(', ');
  return (
    <>
      <div className="mo-receipt-bar">
        <h2 id="mo-receipt-title">Toll receipt</h2>
        <button type="button" className="mo-close" onClick={onClose} aria-label="Close receipt">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </div>

      <section className="receipt-card mo-print-area" aria-labelledby="mo-receipt-title">
        <div className="receipt-head">
          <div className={`receipt-mark ${ok ? 'ok' : 'bad'}`}>
            {ok ? (
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>
            ) : (
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17" /></svg>
            )}
          </div>
          <div style={{ fontSize: '14px', color: ok ? 'var(--muted)' : 'var(--bad-fg)', fontWeight: ok ? 400 : 600 }}>
            {ok ? 'Toll paid' : 'Payment declined'}
          </div>
          <div className="receipt-amount">{formatMoney(tx.Amount)}</div>
          <div style={{ fontSize: '13px', color: 'var(--muted)' }}>{receiptWhen(tx.TransactionDateTime)}</div>
        </div>

        <div className="receipt-rule" />

        <dl className="receipt-dl">
          <div><dt>Vehicle</dt><dd className="mono">{tx.LicencePlate}</dd></div>
          {(tx.Make || tx.Model) && <div><dt>Make / model</dt><dd>{[tx.Make, tx.Model].filter(Boolean).join(' ')}</dd></div>}
          <div><dt>Class</dt><dd>{VEHICLE_CLASS_LABELS[tx.VehicleClass] || tx.VehicleClass}</dd></div>
          <div><dt>Toll gate</dt><dd>{tx.GateName}</dd></div>
          {place && <div><dt>Location</dt><dd>{place}</dd></div>}
          <div><dt>Paid with</dt><dd>Toll wallet</dd></div>
          <div><dt>Balance after</dt><dd className="mono">{tx.BalanceAfter != null ? formatMoney(tx.BalanceAfter) : '—'}</dd></div>
        </dl>

        <div className="receipt-rule" />

        <div className="mo-receipt-no">
          <span className="k">Receipt no.</span>
          <span className="v">{receiptNo(tx.TransactionID)}</span>
        </div>
      </section>

      <div className="mo-receipt-actions">
        <button type="button" className="btn btn-outline" onClick={onClose}>Close</button>
        <button type="button" className="btn btn-primary" onClick={printReceipt}>Print</button>
      </div>
    </>
  );
}

export default function PaymentHistory() {
  const [transactions, setTransactions] = useState([]);
  const [pagination, setPagination] = useState({});
  const [filters, setFilters] = useState({ dateFrom: '', dateTo: '', vehicleId: '', gateId: '', status: '' });
  const [vehicles, setVehicles] = useState([]);
  const [gates, setGates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const asideRef = useRef(null);

  // The open receipt lives in the URL (?tx=<TransactionID>) so Home can deep-link to it.
  const selectedId = Number(searchParams.get('tx')) || null;
  const selected = selectedId ? transactions.find((t) => t.TransactionID === selectedId) : null;

  const openReceipt = (id) => setSearchParams({ tx: String(id) }, { replace: true });
  const closeReceipt = useCallback(() => setSearchParams({}, { replace: true }), [setSearchParams]);

  const loadFilters = useCallback(async () => {
    try {
      const [vRes, gRes] = await Promise.all([
        api.get('/vehicles'),
        api.get('/toll/gates'),
      ]);
      setVehicles(vRes.data.vehicles);
      setGates(gRes.data.gates);
    } catch (err) { console.error(err); }
  }, []);

  const loadTransactions = useCallback(async (page = 1, override) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page, limit: 15 });
      Object.entries(override || filters).forEach(([k, v]) => { if (v) params.append(k, v); });
      const res = await api.get(`/transactions?${params}`);
      setTransactions(res.data.transactions);
      setPagination(res.data.pagination);
    } catch (err) { console.error(err); }
    finally { setLoading(false); }
  }, [filters]);

  // Load filter options and the initial (unfiltered) page once on mount.
  // Subsequent loads are triggered explicitly via the Filter button / pagination.
  useEffect(() => {
    loadFilters();
    loadTransactions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Bring the receipt into view when it opens below the table (narrow desktop),
  // and let Escape close it.
  const hasSelection = !!selected;
  useEffect(() => {
    if (!hasSelection) return undefined;
    asideRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    const onKey = (e) => { if (e.key === 'Escape') closeReceipt(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasSelection, selectedId, closeReceipt]);

  const handleFilter = (e) => {
    e.preventDefault();
    loadTransactions(1);
  };

  const handleExport = async () => {
    try {
      const params = new URLSearchParams();
      Object.entries(filters).forEach(([k, v]) => { if (v) params.append(k, v); });
      const res = await api.get(`/transactions/export?${params}`);
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'avtpp_transactions.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch { alert('Export failed'); }
  };

  const updateFilter = (field) => (e) => setFilters({ ...filters, [field]: e.target.value });

  // Status tabs apply immediately.
  const setStatus = (key) => {
    const next = { ...filters, status: key === 'all' ? '' : key };
    setFilters(next);
    loadTransactions(1, next);
  };

  const onRowKey = (id) => (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openReceipt(id); }
  };

  const page = pagination.page || 1;
  const limit = pagination.limit || 15;
  const firstRow = pagination.total ? (page - 1) * limit + 1 : 0;
  const lastRow = pagination.total ? Math.min(page * limit, pagination.total) : 0;

  return (
    <div className="mo-page wide">
      <div className="page-head">
        <div>
          <h2>Payment history</h2>
          <p>Every toll charged to your wallet, with where and when it was paid</p>
        </div>
        <div className="page-head-actions">
          <button className="btn btn-outline btn-sm" onClick={handleExport} id="export-csv-btn">Export CSV</button>
        </div>
      </div>

      {/* Filters */}
      <form onSubmit={handleFilter} className="toolbar" style={{ marginBottom: 0 }} data-tour="history">
        <div className="form-group">
          <label htmlFor="ph-from">From Date</label>
          <input id="ph-from" type="date" className="form-input" value={filters.dateFrom} onChange={updateFilter('dateFrom')} />
        </div>
        <div className="form-group">
          <label htmlFor="ph-to">To Date</label>
          <input id="ph-to" type="date" className="form-input" value={filters.dateTo} onChange={updateFilter('dateTo')} />
        </div>
        <div className="form-group">
          <label htmlFor="ph-vehicle">Vehicle</label>
          <select id="ph-vehicle" className="form-select" value={filters.vehicleId} onChange={updateFilter('vehicleId')}>
            <option value="">All Vehicles</option>
            {vehicles.map(v => <option key={v.VehicleID} value={v.VehicleID}>{v.LicencePlate}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label htmlFor="ph-gate">Toll Gate</label>
          <select id="ph-gate" className="form-select" value={filters.gateId} onChange={updateFilter('gateId')}>
            <option value="">All Gates</option>
            {gates.map(g => <option key={g.GateID} value={g.GateID}>{g.GateName}</option>)}
          </select>
        </div>
        <button type="submit" className="btn btn-primary btn-sm">Apply filters</button>
      </form>

      <div className="mo-split">
        {/* Table */}
        <div className="mo-split-main">
          <div className="card">
            <div className="card-header">
              <div>
                <h3>Transactions</h3>
                <div className="card-subtitle">{pagination.total != null ? `${pagination.total} record${pagination.total !== 1 ? 's' : ''}` : ''}</div>
              </div>
              <Tabs value={filters.status || 'all'} onChange={setStatus} label="Transaction status" id="status-tabs" items={[
                { key: 'all', label: 'All' },
                { key: 'Completed', label: 'Completed' },
                { key: 'Failed', label: 'Declined' },
              ]} />
            </div>
            <div className="card-body flush">
              {loading ? (
                <div className="loading-spinner"><div className="spinner"></div></div>
              ) : transactions.length > 0 ? (
                <div className="table-container">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Receipt</th>
                        <th>Date & Time</th>
                        <th>Toll Gate</th>
                        <th>Province</th>
                        <th>Vehicle</th>
                        <th>Class</th>
                        <th className="num" style={{ textAlign: 'right' }}>Amount</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {transactions.map((tx) => {
                        const isSel = tx.TransactionID === selectedId;
                        return (
                          <tr key={tx.TransactionID}
                            className={`clickable${isSel ? ' is-selected' : ''}`}
                            tabIndex={0}
                            aria-selected={isSel}
                            aria-label={`Open receipt ${receiptNo(tx.TransactionID)}`}
                            onClick={() => openReceipt(tx.TransactionID)}
                            onKeyDown={onRowKey(tx.TransactionID)}>
                            <td className="receipt-id">{receiptNo(tx.TransactionID)}</td>
                            <td style={{ color: 'var(--muted)', whiteSpace: 'nowrap' }}>{formatDateTime(tx.TransactionDateTime)}</td>
                            <td className="strong">{tx.GateName}</td>
                            <td>{tx.Province}</td>
                            <td><span className="vehicle-plate">{tx.LicencePlate}</span></td>
                            <td className="text-sm">{VEHICLE_CLASS_LABELS[tx.VehicleClass] || tx.VehicleClass}</td>
                            <td className="num" style={{ textAlign: 'right' }}>{formatMoney(tx.Amount)}</td>
                            <td><span className={`pill ${tx.Status === 'Completed' ? 'pill-ok' : 'pill-bad'}`}>{tx.Status === 'Completed' ? 'Completed' : 'Declined'}</span></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty-state">
                  <h3>No transactions found</h3>
                  <p>Adjust your filters or make a toll payment to see records here.</p>
                </div>
              )}
            </div>

            {/* Pagination */}
            {!loading && pagination.total > 0 && (
              <div className="table-foot">
                <span>Showing {firstRow}–{lastRow} of {pagination.total}</span>
                {pagination.totalPages > 1 && (
                  <div className="pagination">
                    <button disabled={pagination.page <= 1} onClick={() => loadTransactions(pagination.page - 1)}>Prev</button>
                    {Array.from({ length: Math.min(pagination.totalPages, 7) }, (_, i) => {
                      const p = pagination.totalPages <= 7 ? i + 1 : Math.max(1, Math.min(pagination.page - 3, pagination.totalPages - 6)) + i;
                      return (
                        <button key={p} className={p === pagination.page ? 'active' : ''} onClick={() => loadTransactions(p)}>{p}</button>
                      );
                    })}
                    <button disabled={pagination.page >= pagination.totalPages} onClick={() => loadTransactions(pagination.page + 1)}>Next</button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Receipt: side panel on desktop, full-screen sheet on phones */}
        <aside
          ref={asideRef}
          className={`mo-split-aside${selected ? ' open' : ''}`}
          aria-label="Selected transaction receipt"
        >
          {selected ? (
            <Receipt tx={selected} onClose={closeReceipt} />
          ) : (
            <div className="mo-aside-placeholder">
              <strong>Toll receipt</strong>
              Select a transaction to see its receipt.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
