import { useState, useEffect, useCallback } from 'react';
import {
  UserCog,
  UserPlus,
  Crown,
  Edit2,
  KeyRound,
  PauseCircle,
  PlayCircle,
  Ban,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Search,
} from 'lucide-react';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { useAuth } from '../context/useAuth';
import {
  fetchPrivilegedAdmins,
  createPrivilegedAdmin,
  updatePrivilegedAdmin,
  suspendPrivilegedAdmin,
  reinstatePrivilegedAdmin,
  disablePrivilegedAdmin,
  resetPrivilegedAdminPassword,
  fetchDepartments,
  fetchShifts,
} from '../lib/adminService';
import { getUserApprovalStatus, formatDateTimeIST } from '../lib/userApprovalService';
import { istDateTimeLocalToIso } from '../lib/attendanceService';

const PRIVILEGED_ROLE_OPTIONS = [
  { value: 'admin', label: 'Administrator' },
  { value: 'super_admin', label: 'Super Administrator' },
];

const ALL_DEMOTE_ROLES = [
  { value: 'super_admin', label: 'Super Administrator' },
  { value: 'admin', label: 'Administrator' },
  { value: 'hr', label: 'Human Resources' },
  { value: 'manager', label: 'Manager' },
  { value: 'team_lead', label: 'Team Lead' },
  { value: 'employee', label: 'Employee' },
];

export function SuperAdminAdminsPage() {
  const { user } = useAuth();
  const [items, setItems] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [shifts, setShifts] = useState([]);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState(null);

  // Create / Edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [savingForm, setSavingForm] = useState(false);
  const [form, setForm] = useState({
    full_name: '',
    email: '',
    employee_code: '',
    phone: '',
    designation: '',
    department_id: '',
    shift_id: '',
    role: 'admin',
    temporary_password: '',
  });

  // Password reset modal
  const [pwdTarget, setPwdTarget] = useState(null);
  const [newTempPwd, setNewTempPwd] = useState('');

  // Suspend modal
  const [suspendTarget, setSuspendTarget] = useState(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [suspendIndefinite, setSuspendIndefinite] = useState(true);
  const [suspendUntil, setSuspendUntil] = useState('');
  const [suspendError, setSuspendError] = useState('');

  const fetchAllData = useCallback(async () => {
    const [admRes, dRes, sRes] = await Promise.all([
      fetchPrivilegedAdmins(),
      fetchDepartments().catch(() => ({ items: [] })),
      fetchShifts().catch(() => ({ items: [] })),
    ]);
    return {
      admins: admRes?.items || [],
      departments: dRes?.items || [],
      shifts: sRes?.items || [],
    };
  }, []);

  const loadAdmins = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchAllData();
      setItems(data.admins);
      setDepartments(data.departments);
      setShifts(data.shifts);
    } catch (err) {
      setError(err?.message || 'Failed to load Administrator accounts.');
    } finally {
      setLoading(false);
    }
  }, [fetchAllData]);

  useEffect(() => {
    let cancelled = false;
    fetchAllData()
      .then((data) => {
        if (cancelled) return;
        setItems(data.admins);
        setDepartments(data.departments);
        setShifts(data.shifts);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load Administrator accounts.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchAllData]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      full_name: '',
      email: '',
      employee_code: '',
      phone: '',
      designation: 'System Administrator',
      department_id: '',
      shift_id: '',
      role: 'admin',
      temporary_password: '',
    });
    setFormOpen(true);
  };

  const openEdit = (u) => {
    setEditing(u);
    setForm({
      full_name: u.full_name || '',
      email: u.email || '',
      employee_code: u.employee_code || '',
      phone: u.phone || '',
      designation: u.designation || '',
      department_id: u.department_id || '',
      shift_id: u.shift_id || '',
      role: u.role || 'admin',
      temporary_password: '',
    });
    setFormOpen(true);
  };

  const handleSaveForm = async (e) => {
    e.preventDefault();
    setSavingForm(true);
    setError('');
    setNotice('');
    try {
      if (editing) {
        await updatePrivilegedAdmin(editing.id, {
          full_name: form.full_name,
          employee_code: form.employee_code || null,
          phone: form.phone || null,
          designation: form.designation || null,
          department_id: form.department_id || null,
          shift_id: form.shift_id || null,
          role: form.role,
        });
        setNotice(`Updated ${form.full_name} (${form.role}).`);
      } else {
        await createPrivilegedAdmin({
          full_name: form.full_name,
          email: form.email,
          employee_code: form.employee_code || null,
          phone: form.phone || null,
          designation: form.designation || null,
          department_id: form.department_id || null,
          shift_id: form.shift_id || null,
          role: form.role,
          temporary_password: form.temporary_password,
        });
        setNotice(`Created ${form.role} account for ${form.email}.`);
      }
      setFormOpen(false);
      await loadAdmins();
    } catch (err) {
      setError(err?.message || 'Failed to save administrator account.');
    } finally {
      setSavingForm(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    if (!pwdTarget) return;
    setError('');
    setNotice('');
    try {
      await resetPrivilegedAdminPassword(pwdTarget.id, newTempPwd);
      setNotice(`Temporary password reset for ${pwdTarget.email}.`);
      setPwdTarget(null);
      setNewTempPwd('');
    } catch (err) {
      setError(err?.message || 'Password reset failed.');
    }
  };

  const openSuspend = (u) => {
    setSuspendTarget(u);
    setSuspendReason('');
    setSuspendIndefinite(true);
    setSuspendUntil('');
    setSuspendError('');
  };

  const handleSuspendSubmit = async (e) => {
    e.preventDefault();
    if (!suspendTarget) return;
    const reason = suspendReason.trim();
    if (reason.length < 3) {
      setSuspendError('Reason must be at least 3 characters.');
      return;
    }
    let suspendedUntilIso = null;
    if (!suspendIndefinite) {
      if (!suspendUntil) {
        setSuspendError('Select an IST expiration date/time or choose Indefinite.');
        return;
      }
      suspendedUntilIso = istDateTimeLocalToIso(suspendUntil);
    }
    setBusyId(suspendTarget.id);
    try {
      await suspendPrivilegedAdmin(suspendTarget.id, {
        reason,
        indefinite: suspendIndefinite,
        suspended_until: suspendedUntilIso,
      });
      setNotice(`Suspended administrator ${suspendTarget.email} and revoked active sessions.`);
      setSuspendTarget(null);
      await loadAdmins();
    } catch (err) {
      setSuspendError(err?.message || 'Failed to suspend account.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReinstate = async (u) => {
    setBusyId(u.id);
    setError('');
    setNotice('');
    try {
      await reinstatePrivilegedAdmin(u.id);
      setNotice(`Reinstated administrator ${u.email}.`);
      await loadAdmins();
    } catch (err) {
      setError(err?.message || 'Failed to reinstate administrator.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDisable = async (u) => {
    if (!window.confirm(`Disable ${u.full_name} (${u.email}) and revoke all active sessions?`)) return;
    setBusyId(u.id);
    setError('');
    setNotice('');
    try {
      await disablePrivilegedAdmin(u.id);
      setNotice(`Disabled administrator ${u.email}.`);
      await loadAdmins();
    } catch (err) {
      setError(err?.message || 'Failed to disable administrator.');
    } finally {
      setBusyId(null);
    }
  };

  const filtered = items.filter((u) => {
    if (roleFilter !== 'all' && u.role !== roleFilter) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      (u.full_name || '').toLowerCase().includes(q) ||
      (u.email || '').toLowerCase().includes(q) ||
      (u.employee_code || '').toLowerCase().includes(q)
    );
  });

  const superCount = items.filter((u) => u.role === 'super_admin').length;
  const adminCount = items.filter((u) => u.role === 'admin').length;
  const suspendedCount = items.filter((u) => getUserApprovalStatus(u) === 'suspended').length;

  return (
    <div className="space-y-5 text-ink">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display flex items-center gap-2">
            <UserCog className="w-6 h-6 text-accent" />
            Administrator Governance
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Exclusive Super Admin lifecycle control for Administrator & Super Administrator accounts
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" icon={RefreshCw} onClick={loadAdmins} disabled={loading}>
            Refresh
          </Button>
          <Button variant="primary" size="sm" icon={UserPlus} onClick={openCreate}>
            Create Admin
          </Button>
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-xl bg-good/10 border border-good/30 text-good text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="card p-4">
          <div className="text-xs text-muted">Super Administrators</div>
          <div className="text-2xl font-bold font-display mt-1 flex items-center gap-2">
            <span>{superCount}</span>
            <Crown className="w-4 h-4 text-accent" />
          </div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-muted">Administrators</div>
          <div className="text-2xl font-bold font-display mt-1">{adminCount}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-muted">Suspended Privileged</div>
          <div className="text-2xl font-bold font-display text-warn mt-1">{suspendedCount}</div>
        </div>
      </div>

      {/* Filters + Table */}
      <div className="card p-4 space-y-4">
        <div className="flex flex-col sm:flex-row gap-3 justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-muted absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter administrators by name, email or code..."
              className="w-full bg-surface2 border border-line rounded-lg pl-9 pr-3 py-2 text-xs text-ink"
            />
          </div>
          <div className="flex items-center gap-2">
            {['all', 'super_admin', 'admin'].map((rf) => (
              <button
                key={rf}
                type="button"
                onClick={() => setRoleFilter(rf)}
                className={`px-3 py-1.5 rounded-full text-xs border cursor-pointer ${
                  roleFilter === rf
                    ? 'bg-accent text-on-accent border-accent font-semibold'
                    : 'bg-surface2 text-muted border-line hover:text-ink'
                }`}
              >
                {rf === 'all' ? 'All Privileged' : rf === 'super_admin' ? 'Super Admins' : 'Admins'}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-line text-muted uppercase text-[10px] tracking-wider bg-surface2/40">
                <th className="py-2.5 px-3">Account</th>
                <th className="py-2.5 px-3">Privilege Role</th>
                <th className="py-2.5 px-3">Department & Title</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Governance Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dashed divide-line">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-muted">
                    Loading privileged accounts from MySQL...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-muted">
                    No matching administrator accounts found.
                  </td>
                </tr>
              ) : (
                filtered.map((u) => {
                  const st = getUserApprovalStatus(u);
                  const isSelf = u.id === user?.id;
                  return (
                    <tr key={u.id} className="hover:bg-surface-hover transition-colors">
                      <td className="py-3 px-3">
                        <div className="font-semibold text-ink flex items-center gap-1.5">
                          <span>{u.full_name}</span>
                          {isSelf && <Badge variant="info" size="sm">You</Badge>}
                        </div>
                        <div className="text-[11px] text-muted">
                          {u.email} • <span className="font-mono">{u.employee_code || 'NO-CODE'}</span>
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <Badge variant={u.role === 'super_admin' ? 'warn' : 'info'} size="sm">
                          {u.role === 'super_admin' ? 'Super Admin' : 'Administrator'}
                        </Badge>
                      </td>
                      <td className="py-3 px-3 text-muted">
                        <div className="text-ink">{u.department || 'Unassigned'}</div>
                        <div className="text-[11px]">{u.designation || '—'}</div>
                      </td>
                      <td className="py-3 px-3">
                        <Badge
                          variant={st === 'active' ? 'active' : st === 'suspended' ? 'warn' : 'offline'}
                          size="sm"
                        >
                          {st}
                        </Badge>
                        {st === 'suspended' && u.suspended_until && (
                          <div className="text-[10px] text-warn mt-1">
                            Until {formatDateTimeIST(u.suspended_until)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center justify-end gap-1">
                          <Button variant="ghost" size="sm" icon={Edit2} onClick={() => openEdit(u)} title="Edit / Change Role" />
                          <Button
                            variant="ghost"
                            size="sm"
                            icon={KeyRound}
                            onClick={() => {
                              setPwdTarget(u);
                              setNewTempPwd('');
                            }}
                            title="Reset Password"
                          />
                          {!isSelf && st === 'active' && (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                icon={PauseCircle}
                                onClick={() => openSuspend(u)}
                                title="Suspend Admin"
                                disabled={busyId === u.id}
                              />
                              <Button
                                variant="ghost"
                                size="sm"
                                icon={Ban}
                                onClick={() => handleDisable(u)}
                                title="Disable Admin"
                                disabled={busyId === u.id}
                              />
                            </>
                          )}
                          {!isSelf && st === 'suspended' && (
                            <Button
                              variant="secondary"
                              size="sm"
                              icon={PlayCircle}
                              onClick={() => handleReinstate(u)}
                              disabled={busyId === u.id}
                            >
                              Reinstate
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Admin Modal */}
      <Modal
        isOpen={formOpen}
        onClose={() => !savingForm && setFormOpen(false)}
        title={editing ? `Edit Privileged Account: ${editing.full_name}` : 'Create Administrator Account'}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSaveForm} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="text-muted block mb-1">Full Name *</label>
            <input
              required
              value={form.full_name}
              onChange={(e) => setForm({ ...form, full_name: e.target.value })}
              className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
            />
          </div>
          {!editing && (
            <div>
              <label className="text-muted block mb-1">Email *</label>
              <input
                required
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
              />
            </div>
          )}
          <div>
            <label className="text-muted block mb-1">Role *</label>
            <select
              value={form.role}
              disabled={editing?.id === user?.id}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
              className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink disabled:opacity-60"
            >
              {(editing ? ALL_DEMOTE_ROLES : PRIVILEGED_ROLE_OPTIONS).map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-muted block mb-1">Employee Code</label>
            <input
              value={form.employee_code}
              onChange={(e) => setForm({ ...form, employee_code: e.target.value })}
              className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
            />
          </div>
          <div>
            <label className="text-muted block mb-1">Designation</label>
            <input
              value={form.designation}
              onChange={(e) => setForm({ ...form, designation: e.target.value })}
              className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
            />
          </div>
          <div>
            <label className="text-muted block mb-1">Phone</label>
            <input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
            />
          </div>
          <div>
            <label className="text-muted block mb-1">Department</label>
            <select
              value={form.department_id}
              onChange={(e) => setForm({ ...form, department_id: e.target.value })}
              className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
            >
              <option value="">Unassigned</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-muted block mb-1">Shift</label>
            <select
              value={form.shift_id}
              onChange={(e) => setForm({ ...form, shift_id: e.target.value })}
              className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
            >
              <option value="">Default Shift</option>
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          {!editing && (
            <div className="sm:col-span-2">
              <label className="text-muted block mb-1">Temporary Password (min 8 chars) *</label>
              <input
                required
                minLength={8}
                type="password"
                value={form.temporary_password}
                onChange={(e) => setForm({ ...form, temporary_password: e.target.value })}
                className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
              />
            </div>
          )}
          <div className="sm:col-span-2 flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="secondary" size="sm" onClick={() => setFormOpen(false)} disabled={savingForm}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={savingForm}>
              {savingForm ? 'Saving...' : 'Save Account'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Password Reset Modal */}
      <Modal
        isOpen={Boolean(pwdTarget)}
        onClose={() => setPwdTarget(null)}
        title={`Reset Password: ${pwdTarget?.full_name || ''}`}
        maxWidth="max-w-sm"
      >
        <form onSubmit={handleResetPassword} className="space-y-3 text-xs">
          <p className="text-muted">Administrator will be forced to rotate this password on next sign-in.</p>
          <input
            required
            minLength={8}
            type="password"
            placeholder="New temporary password"
            value={newTempPwd}
            onChange={(e) => setNewTempPwd(e.target.value)}
            className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={() => setPwdTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Reset Password
            </Button>
          </div>
        </form>
      </Modal>

      {/* Suspend Modal */}
      <Modal
        isOpen={Boolean(suspendTarget)}
        onClose={() => setSuspendTarget(null)}
        title={`Suspend Administrator: ${suspendTarget?.full_name || ''}`}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSuspendSubmit} className="space-y-3 text-xs">
          <div>
            <label className="text-muted block mb-1">Reason *</label>
            <input
              required
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="Security review / access audit"
              className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
            />
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={suspendIndefinite}
              onChange={(e) => setSuspendIndefinite(e.target.checked)}
              className="accent-accent"
            />
            <span>Indefinite suspension (until manually reinstated)</span>
          </label>
          {!suspendIndefinite && (
            <div>
              <label className="text-muted block mb-1">Suspend Until (IST)</label>
              <input
                type="datetime-local"
                value={suspendUntil}
                onChange={(e) => setSuspendUntil(e.target.value)}
                className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
              />
            </div>
          )}
          {suspendError && <div className="text-bad text-xs">{suspendError}</div>}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={() => setSuspendTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={Boolean(busyId)}>
              Suspend Account
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default SuperAdminAdminsPage;
