import { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../services/api';
import { formatDateTime, formatMoney, VEHICLE_CLASS_LABELS } from '../../utils/format';
import './transactions.css';

const PAGE_SIZE = 25;
const EXPORT_MAX = 1000;
const FILTER_KEYS = ['q', 'dateFrom', 'dateTo', 'gateId', 'method', 'status'];
const STATUSES = ['Paid', 'Declined', 'Awaiting cash', 'Cancelled'];
const STATUS_PILL = { Paid: 'pill-ok', Declined: 'pill-bad', 'Awaiting cash': 'pill-warn', Cancelled: 'pill-neutral' };
const METHOD_LABEL = { wallet: 'Wallet', cash: 'Cash' };

// Compact table timestamp ("28 Oct · 23:51"); the detail panel shows the full one.
const shortTime = (v) => {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} · ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};

const rowKey = (t) => `${t.method}-${t.refId}`;

function filtersFrom(params) {
  const f = {};
  for (const k of FILTER_KEYS) f[k] = params.get(k) || '';
  return f;
}

function queryString(filters, page, limit) {
  const p = new URLSearchParams();
  for (const k of FILTER_KEYS) if (filters[k]) p.set(k, filters[k].trim());
  p.set('page', String(page));
  p.set('limit', String(limit));
  return p.toString();
}

function longDate(iso) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function pad(n) { return String(n).padStart(2, '0'); }

function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export default function AdminTransactions() {
  const [searchParams, setSearchParams] = useSearchParams();
  const applied = useMemo(() => filtersFrom(searchParams), [searchParams]);
  const appliedKey = FILTER_KEYS.map(k => applied[k]).join('|');

  const [draft, setDraft] = useState(() => filtersFrom(searchParams));
  const [page, setPage] = useState(1);
  const [gates, setGates] = useState([]);
  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1 });
  const [selectedKey, setSelectedKey] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get('/admin/gates', true);
        if (!cancelled) setGates(res.data.gates || []);
      } catch { /* the plaza filter just stays at "All plazas" */ }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get(`/admin/transactions?${queryString(applied, page, PAGE_SIZE)}`, true);
        if (cancelled) return;
        const list = res.data.transactions || [];
        setRows(list);
        setPagination(res.data.pagination || { page, limit: PAGE_SIZE, total: list.length, totalPages: 1 });
        setSelectedKey(list.length ? rowKey(list[0]) : null);
        setError('');
      } catch (err) {
        if (!cancelled) setError(err.message || 'Failed to load transactions.');
      } finally {
        if (!cancelled) { setLoading(false); setRefreshing(false); }
      }
    })();
    return () => { cancelled = true; };
  }, [applied, page]);

  // URL changed from outside the form (e.g. a sidebar or overview link): sync the form.
  const [seenKey, setSeenKey] = useState(appliedKey);
  if (seenKey !== appliedKey) {
    setSeenKey(appliedKey);
    setDraft(filtersFrom(searchParams));
    setPage(1);
  }

  const setField = (k) => (e) => setDraft(d => ({ ...d, [k]: e.target.value }));

  const onApply = (e) => {
    e.preventDefault();
    const next = {};
    for (const k of FILTER_KEYS) if (draft[k].trim()) next[k] = draft[k].trim();
    const nextKey = FILTER_KEYS.map(k => next[k] || '').join('|');
    if (nextKey === appliedKey && page === 1) return;
    setRefreshing(true);
    setPage(1);
    setSearchParams(next);
  };

  const goPage = (p) => {
    setRefreshing(true);
    setPage(p);
  };

  const gateName = (id) => gates.find(g => String(g.GateID) === String(id))?.GateName;

  // Header summary of the active filter, e.g. "28 Oct 2026 · Shimabala · Declined"
  const summaryParts = [];
  if (applied.dateFrom && applied.dateTo) {
    summaryParts.push(applied.dateFrom === applied.dateTo ? longDate(applied.dateFrom) : `${longDate(applied.dateFrom)} – ${longDate(applied.dateTo)}`);
  } else if (applied.dateFrom) summaryParts.push(`From ${longDate(applied.dateFrom)}`);
  else if (applied.dateTo) summaryParts.push(`Up to ${longDate(applied.dateTo)}`);
  else summaryParts.push('All dates');
  summaryParts.push(applied.gateId ? (gateName(applied.gateId) || 'One plaza') : 'All plazas');
  if (applied.method) summaryParts.push(METHOD_LABEL[applied.method] || applied.method);
  if (applied.status) summaryParts.push(applied.status);
  if (applied.q) summaryParts.push(`“${applied.q}”`);

  const exportCsv = async () => {
    setExporting(true);
    setError('');
    try {
      const all = [];
      for (let p = 1; all.length < EXPORT_MAX; p += 1) {
        const res = await api.get(`/admin/transactions?${queryString(applied, p, 100)}`, true);
        const list = res.data.transactions || [];
        all.push(...list);
        const totalPages = res.data.pagination?.totalPages || 1;
        if (!list.length || p >= totalPages) break;
      }
      const head = ['Receipt', 'Date', 'Time', 'Plate', 'Plaza', 'Province', 'Method', 'Amount', 'Status', 'Owner', 'Attendant'];
      const lines = [head.join(',')];
      for (const t of all.slice(0, EXPORT_MAX)) {
        const d = new Date(t.at);
        const ok = !isNaN(d.getTime());
        lines.push([
          t.receipt,
          ok ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : '',
          ok ? `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` : '',
          t.plate, t.gateName, t.province, METHOD_LABEL[t.method] || t.method,
          (Number(t.amount) || 0).toFixed(2), t.status, t.owner || '', t.attendant || '',
        ].map(csvCell).join(','));
      }
      const blob = new Blob([String.fromCharCode(0xFEFF) + `${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = [applied.dateFrom, applied.dateTo].filter(Boolean).join('_to_') || 'all';
      a.href = url;
      a.download = `avtpp-transactions-${stamp}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err.message || 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  if (loading) return <div className="loading-spinner"><div className="spinner"></div></div>;

  const total = pagination.total || 0;
  const first = total ? (pagination.page - 1) * pagination.limit + 1 : 0;
  const last = total ? first + rows.length - 1 : 0;
  const selected = rows.find(r => rowKey(r) === selectedKey) || null;

  const onRowKey = (e, t) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedKey(rowKey(t)); }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">{total.toLocaleString('en-US')} {total === 1 ? 'transaction' : 'transactions'} · {summaryParts.join(' · ')}</div>
          <h2>Transactions</h2>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn-outline" onClick={exportCsv} disabled={exporting || total === 0}
            title={total > EXPORT_MAX ? `Exports the first ${EXPORT_MAX.toLocaleString('en-US')} rows of this filter` : undefined}>
            {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
        </div>
      </div>

      <form className="toolbar txl-toolbar" onSubmit={onApply} role="search" aria-label="Filter transactions">
        <div className="form-group grow-2">
          <label htmlFor="t-search">Plate or receipt no.</label>
          <input id="t-search" type="search" className="form-input" placeholder="e.g. BAD 4471 or TX-000123"
            value={draft.q} onChange={setField('q')} />
        </div>
        <div className="form-group grow-1">
          <label htmlFor="t-from">From</label>
          <input id="t-from" type="date" className="form-input" value={draft.dateFrom} onChange={setField('dateFrom')}
            max={draft.dateTo || undefined} />
        </div>
        <div className="form-group grow-1">
          <label htmlFor="t-to">To</label>
          <input id="t-to" type="date" className="form-input" value={draft.dateTo} onChange={setField('dateTo')}
            min={draft.dateFrom || undefined} />
        </div>
        <div className="form-group grow-1">
          <label htmlFor="t-plaza">Plaza</label>
          <select id="t-plaza" className="form-select" value={draft.gateId} onChange={setField('gateId')}>
            <option value="">All plazas</option>
            {gates.map(g => <option key={g.GateID} value={String(g.GateID)}>{g.GateName}</option>)}
          </select>
        </div>
        <div className="form-group grow-1">
          <label htmlFor="t-method">Method</label>
          <select id="t-method" className="form-select" value={draft.method} onChange={setField('method')}>
            <option value="">Any</option>
            <option value="wallet">Wallet</option>
            <option value="cash">Cash</option>
          </select>
        </div>
        <div className="form-group grow-1">
          <label htmlFor="t-status">Status</label>
          <select id="t-status" className="form-select" value={draft.status} onChange={setField('status')}>
            <option value="">Any</option>
            {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <button type="submit" className="btn btn-primary">Apply</button>
      </form>

      {error && <div className="alert alert-danger section-gap">{error}</div>}

      <div className="txl-layout">
        <section className={`card txl-table${refreshing ? ' is-refreshing' : ''}`} aria-busy={refreshing} aria-label="Transaction log">
          {rows.length === 0 ? (
            <div className="empty-state">
              <h3>No transactions match</h3>
              <p>Try a wider date range or clear some filters.</p>
            </div>
          ) : (
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Receipt</th><th>Time</th><th>Plate</th><th>Plaza</th><th>Method</th>
                    <th className="num" style={{ textAlign: 'right' }}>Amount</th><th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(t => {
                    const k = rowKey(t);
                    const isSel = k === selectedKey;
                    return (
                      <tr key={k} className={`clickable${isSel ? ' is-selected' : ''}`} tabIndex={0}
                        aria-selected={isSel} onClick={() => setSelectedKey(k)} onKeyDown={(e) => onRowKey(e, t)}>
                        <td className="receipt-id">{t.receipt}</td>
                        <td className="muted" style={{ whiteSpace: 'nowrap' }} title={formatDateTime(t.at)}>{shortTime(t.at)}</td>
                        <td className="mono strong" style={{ whiteSpace: 'nowrap' }}>{t.plate}</td>
                        <td title={t.gateName}>{(t.gateName || '').replace(/\s+Toll Plaza$/i, '')}</td>
                        <td>{METHOD_LABEL[t.method] || t.method}</td>
                        <td className="num" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatMoney(t.amount)}</td>
                        <td><span className={`pill ${STATUS_PILL[t.status] || 'pill-neutral'}`}>{t.status}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="table-foot">
            <span>Showing {first.toLocaleString('en-US')}–{last.toLocaleString('en-US')} of {total.toLocaleString('en-US')}</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="btn btn-outline btn-sm" disabled={pagination.page <= 1 || refreshing}
                onClick={() => goPage(pagination.page - 1)}>Previous</button>
              <button type="button" className="btn btn-outline btn-sm" disabled={pagination.page >= pagination.totalPages || refreshing}
                onClick={() => goPage(pagination.page + 1)}>Next</button>
            </div>
          </div>
        </section>

        <aside className="card txl-detail" aria-label="Selected transaction" aria-live="polite">
          {!selected ? (
            <p className="empty">Select a transaction to see its details.</p>
          ) : (
            <>
              <div className="head">
                <div>
                  <div className="label">Receipt</div>
                  <div className="receipt">{selected.receipt}</div>
                </div>
                <span className={`pill ${STATUS_PILL[selected.status] || 'pill-neutral'}`}>{selected.status}</span>
              </div>
              <div className="plate-block md">{selected.plate}</div>
              <dl className="dl-grid">
                <div><dt>Plaza</dt><dd>{selected.gateName}{selected.province ? ` · ${selected.province}` : ''}</dd></div>
                <div><dt>Date &amp; time</dt><dd>{formatDateTime(selected.at)}</dd></div>
                <div><dt>Vehicle class</dt><dd>{VEHICLE_CLASS_LABELS[selected.vehicleClass] || selected.vehicleClass || '—'}</dd></div>
                {(selected.make || selected.model) && (
                  <div><dt>Vehicle</dt><dd>{[selected.make, selected.model].filter(Boolean).join(' ')}</dd></div>
                )}
                <div><dt>Owner</dt><dd>{selected.owner || 'Unregistered'}</dd></div>
                <div><dt>Toll</dt><dd className="mono">{formatMoney(selected.amount)}</dd></div>
                <div><dt>Payment method</dt><dd>{METHOD_LABEL[selected.method] || selected.method}</dd></div>
                {selected.method === 'wallet' && selected.balanceAfter != null && (
                  <div><dt>Wallet balance after</dt><dd className="mono">{formatMoney(selected.balanceAfter)}</dd></div>
                )}
                {selected.method === 'cash' && selected.amountReceived != null && (
                  <>
                    <div><dt>Cash received</dt><dd className="mono">{formatMoney(selected.amountReceived)}</dd></div>
                    <div><dt>Change</dt><dd className="mono">{formatMoney(Math.max(0, selected.amountReceived - selected.amount))}</dd></div>
                  </>
                )}
                {selected.attendant && <div><dt>Attendant</dt><dd>{selected.attendant}</dd></div>}
                {selected.note && <div className="full"><dt>Note</dt><dd>{selected.note}</dd></div>}
              </dl>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
