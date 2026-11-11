import { useState, useEffect, useCallback } from 'react';
import api from '../../services/api';
import ActionMenu from '../../components/ActionMenu';
import { formatDateTime, formatTime, formatMoney } from '../../utils/format';

const EMPTY_FORM = { employeeNumber: '', firstName: '', lastName: '', email: '', phone: '', gateId: '', password: '' };

export default function AdminAttendants() {
  const [attendants, setAttendants] = useState([]);
  const [gates, setGates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [a, g] = await Promise.all([api.get('/admin/attendants', true), api.get('/admin/gates', true)]);
      setAttendants(a.data.attendants);
      setGates(g.data.gates);
    } catch (err) {
      console.error('Failed to load attendants:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const openAdd = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, gateId: gates.find(g => g.IsActive)?.GateID || '' });
    setError('');
    setShowModal(true);
  };

  const openEdit = (a) => {
    setEditing(a);
    setForm({ employeeNumber: a.EmployeeNumber, firstName: a.FirstName, lastName: a.LastName, email: a.Email, phone: a.PhoneNumber, gateId: a.AssignedGateID || '', password: '' });
    setError('');
    setShowModal(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      if (editing) {
        if (editing.OpenShiftID && String(form.gateId) !== String(editing.AssignedGateID)
            && !confirm(`${editing.FirstName} is on shift. Moving them to another gate will clock them out. Continue?`)) {
          setSaving(false);
          return;
        }
        const res = await api.put(`/admin/attendants/${editing.AttendantID}`,
          { firstName: form.firstName, lastName: form.lastName, phone: form.phone, gateId: form.gateId }, true);
        setNotice(res.data.message);
      } else {
        await api.post('/admin/attendants', form, true);
        setNotice(`Attendant ${form.firstName} ${form.lastName} created. They can now sign in with the password you set.`);
      }
      setShowModal(false);
      load();
    } catch (err) {
      setError(err.message || 'Failed to save attendant.');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (a) => {
    const action = a.IsActive ? 'Deactivate' : 'Activate';
    const extra = a.IsActive && a.OpenShiftID ? ' They are on shift and will be clocked out.' : '';
    if (!confirm(`${action} ${a.FirstName} ${a.LastName}?${extra}`)) return;
    try {
      const res = await api.put(`/admin/attendants/${a.AttendantID}`, { isActive: !a.IsActive }, true);
      setNotice(res.data.message);
      load();
    } catch (err) {
      alert(err.message || 'Failed to update attendant.');
    }
  };

  const resetPassword = async (a) => {
    const pw = prompt(`New password for ${a.FirstName} ${a.LastName} (min. 8 characters):`);
    if (!pw) return;
    try {
      await api.put(`/admin/attendants/${a.AttendantID}/reset-password`, { newPassword: pw }, true);
      setNotice(`Password reset for ${a.FirstName} ${a.LastName}.`);
    } catch (err) {
      alert(err.message || 'Failed to reset password.');
    }
  };

  const clockOut = async (a) => {
    if (!confirm(`Clock ${a.FirstName} ${a.LastName} out of their current shift now?`)) return;
    try {
      await api.post(`/admin/shifts/${a.OpenShiftID}/clock-out`, {}, true);
      setNotice(`${a.FirstName} ${a.LastName} was clocked out.`);
      load();
    } catch (err) {
      alert(err.message || 'Failed to clock out.');
    }
  };

  const update = (field) => (e) => setForm({ ...form, [field]: e.target.value });

  if (loading) return <div className="loading-spinner"><div className="spinner"></div></div>;

  const onDuty = attendants.filter(a => a.OpenShiftID).length;
  const collectedToday = attendants.reduce((t, a) => t + (a.CollectedToday || 0), 0);

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">Staff accounts, gate assignments and today&apos;s collections</div>
          <h2>Attendants</h2>
        </div>
        <div className="page-head-actions">
          <button className="btn btn-primary" onClick={openAdd} id="add-attendant-btn">Add attendant</button>
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-value">{attendants.filter(a => a.IsActive).length}</div>
          <div className="stat-label">Active attendants</div>
          <div className="stat-meta">{attendants.length} accounts in total</div>
        </div>
        <div className="stat-card key-good">
          <div className="stat-value">{onDuty}</div>
          <div className="stat-label">On shift now</div>
        </div>
        <div className="stat-card hero">
          <div className="stat-value">{formatMoney(collectedToday)}</div>
          <div className="stat-label">Collected today</div>
          <div className="stat-meta">
            Wallet <strong>{formatMoney(attendants.reduce((t, a) => t + (a.OnlineToday || 0), 0))}</strong> · Cash <strong>{formatMoney(attendants.reduce((t, a) => t + (a.CashToday || 0), 0))}</strong>
          </div>
        </div>
      </div>

      {notice && <div className="alert alert-success" onClick={() => setNotice('')}>{notice}</div>}

      <div className="card">
        <div className="card-body" style={{ padding: 0 }}>
          {attendants.length > 0 ? (
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Employee No.</th>
                    <th>Name</th>
                    <th>Contact</th>
                    <th>Assigned Gate</th>
                    <th>Status</th>
                    <th className="num">Collected today</th>
                    <th>Last Sign-in</th>
                    <th className="col-actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {attendants.map(a => (
                    <tr key={a.AttendantID}>
                      <td style={{ fontFamily: 'monospace' }}>{a.EmployeeNumber}</td>
                      <td style={{ fontWeight: 600 }}>{a.FirstName} {a.LastName}</td>
                      <td style={{ fontSize: '0.82rem' }}>{a.Email}<div style={{ color: 'var(--gray-500)' }}>{a.PhoneNumber}</div></td>
                      <td>{a.GateName || <span style={{ color: 'var(--danger-600)' }}>Not assigned</span>}</td>
                      <td>
                        {!a.IsActive
                          ? <span className="badge badge-danger">Inactive</span>
                          : a.OpenShiftID
                            ? <span className="badge badge-success">On shift since {formatTime(a.OnShiftSince)}</span>
                            : <span className="badge badge-primary">Off duty</span>}
                      </td>
                      <td className="num strong">
                        {formatMoney(a.CollectedToday)}
                        <span className="cell-sub">Wallet {formatMoney(a.OnlineToday)} · Cash {formatMoney(a.CashToday)}</span>
                      </td>
                      <td style={{ fontSize: '0.82rem' }}>{a.LastLogin ? formatDateTime(a.LastLogin) : 'Never'}</td>
                      <td>
                        <ActionMenu items={[
                          { label: 'Edit / Reassign Gate', onClick: () => openEdit(a) },
                          { label: 'Reset Password', onClick: () => resetPassword(a) },
                          ...(a.OpenShiftID ? [{ label: 'Clock Out Now', danger: true, onClick: () => clockOut(a) }] : []),
                          { label: a.IsActive ? 'Deactivate' : 'Activate', danger: a.IsActive, onClick: () => toggleActive(a) },
                        ]} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-state">
              <h3>No toll attendants yet</h3>
              <p>Add an attendant and assign them to a toll gate.</p>
            </div>
          )}
        </div>
      </div>

      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{editing ? 'Edit Toll Attendant' : 'Add Toll Attendant'}</h3>
              <button className="modal-close" onClick={() => setShowModal(false)}>×</button>
            </div>
            <form onSubmit={handleSave}>
              <div className="modal-body">
                {error && <div className="alert alert-danger">{error}</div>}
                <div className="form-row">
                  <div className="form-group">
                    <label>First Name</label>
                    <input className="form-input" value={form.firstName} onChange={update('firstName')} required />
                  </div>
                  <div className="form-group">
                    <label>Last Name</label>
                    <input className="form-input" value={form.lastName} onChange={update('lastName')} required />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Employee Number</label>
                    <input className="form-input" placeholder="e.g. NRFA-ATT-002" value={form.employeeNumber} onChange={update('employeeNumber')} required disabled={Boolean(editing)} />
                  </div>
                  <div className="form-group">
                    <label>Phone</label>
                    <input className="form-input" placeholder="+260..." value={form.phone} onChange={update('phone')} required />
                  </div>
                </div>
                <div className="form-group">
                  <label>Email (used to sign in)</label>
                  <input type="email" className="form-input" value={form.email} onChange={update('email')} required disabled={Boolean(editing)} />
                </div>
                <div className="form-group">
                  <label>Assigned Toll Gate</label>
                  <select className="form-select" value={form.gateId} onChange={update('gateId')} required>
                    <option value="">— Choose a gate —</option>
                    {gates.map(g => <option key={g.GateID} value={g.GateID}>{g.GateName}{g.IsActive ? '' : ' (inactive)'}</option>)}
                  </select>
                </div>
                {!editing && (
                  <div className="form-group">
                    <label>Initial Password</label>
                    <input type="text" className="form-input" minLength={8} value={form.password} onChange={update('password')} required />
                    <p className="field-hint">At least 8 characters. Share it with the attendant securely.</p>
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setShowModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Attendant'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
