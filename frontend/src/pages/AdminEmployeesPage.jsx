import { useState, useEffect, useCallback } from 'react';
import { getUrlQueryParam } from '../lib/globalSearchService';
import {
  Users,
  UserPlus,
  Search,
  Download,
  Upload,
  Eye,
  Edit2,
  KeyRound,
  PauseCircle,
  PlayCircle,
  Ban,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { useAuth } from '../context/useAuth';
import { ROLES, normalizeRole, isAdminOrSuperAdmin } from '../lib/roleUtils';
import {
  fetchAdminEmployees,
  createAdminEmployee,
  updateAdminEmployee,
  resetAdminEmployeePassword,
  bulkImportEmployees,
  fetchDepartments,
  fetchTeams,
  fetchShifts,
  downloadAdminCsv,
} from '../lib/adminService';
import {
  suspendUserAccount,
  reinstateUserAccount,
  rejectUserAccount,
  approveUserAccount,
  getUserApprovalStatus,
  formatDateTimeIST,
} from '../lib/userApprovalService';
import { istDateTimeLocalToIso } from '../lib/attendanceService';

const PAGE_SIZE = 20;

const ROLE_OPTIONS = [
  { value: 'employee', label: 'Employee' },
  { value: 'team_lead', label: 'Team Lead' },
  { value: 'hr', label: 'Human Resources' },
  { value: 'manager', label: 'Manager' },
  { value: 'admin', label: 'Administrator' },
  { value: 'super_admin', label: 'Super Admin' },
];

const EMPLOYMENT_STATUSES = [
  { value: 'full_time', label: 'Full-Time' },
  { value: 'probation', label: 'Probation' },
  { value: 'contract', label: 'Contract' },
  { value: 'intern', label: 'Intern' },
  { value: 'part_time', label: 'Part-Time' },
  { value: 'on_notice', label: 'On Notice' },
  { value: 'resigned', label: 'Resigned' },
  { value: 'terminated', label: 'Terminated' },
];

export function AdminEmployeesPage() {
  const { user, profile } = useAuth();
  const isCurrentSuperAdmin = normalizeRole(profile?.role || user?.role) === ROLES.SUPER_ADMIN;
  const assignableRoleOptions = isCurrentSuperAdmin
    ? ROLE_OPTIONS
    : ROLE_OPTIONS.filter((r) => !['admin', 'super_admin'].includes(r.value));
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState(() => getUrlQueryParam('search'));
  const [statusFilter, setStatusFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState('all');
  const [empStatusFilter, setEmpStatusFilter] = useState('all');

  const [departments, setDepartments] = useState([]);
  const [teams, setTeams] = useState([]);
  const [shifts, setShifts] = useState([]);
  const [allManagers, setAllManagers] = useState([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Modals
  const [detailUser, setDetailUser] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [form, setForm] = useState({
    full_name: '',
    email: '',
    employee_code: '',
    phone: '',
    designation: '',
    department_id: '',
    department: '',
    team_id: '',
    reporting_manager_id: '',
    hr_id: '',
    team_lead_id: '',
    shift_id: '',
    employment_status: 'full_time',
    role: 'employee',
    temporary_password: '',
  });
  const [savingForm, setSavingForm] = useState(false);

  const [pwdTarget, setPwdTarget] = useState(null);
  const [newTempPwd, setNewTempPwd] = useState('');
  const [suspendTarget, setSuspendTarget] = useState(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [suspendUntil, setSuspendUntil] = useState('');
  const [suspendIndefinite, setSuspendIndefinite] = useState(true);
  const [suspendError, setSuspendError] = useState('');
  const [savingSuspend, setSavingSuspend] = useState(false);
  const [actionBusyId, setActionBusyId] = useState(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('Full Name,Email,Code,Department,Designation,Role,Password\nJane Doe,jane.doe@example.com,EMP101,Engineering,Software Engineer,employee,Welcome@123');
  const [bulkResult, setBulkResult] = useState(null);

  const loadEmployees = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchAdminEmployees({
        search: search || undefined,
        account_status: statusFilter,
        role: roleFilter,
        department: deptFilter,
        employment_status: empStatusFilter,
        limit: PAGE_SIZE,
        offset,
      });
      setItems(res?.items || []);
      setTotal(res?.total || 0);
    } catch (err) {
      setError(err?.message || 'Failed to load employees.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, roleFilter, deptFilter, empStatusFilter, offset]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchDepartments(),
      fetchTeams(),
      fetchShifts(),
      fetchAdminEmployees({ limit: 100, offset: 0, account_status: 'active' }),
    ])
      .then(([dRes, tRes, sRes, mRes]) => {
        if (cancelled) return;
        setDepartments(dRes?.data || []);
        setTeams(tRes?.data || []);
        setShifts(sRes?.data || []);
        setAllManagers(mRes?.items || []);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchAdminEmployees({
      search: search || undefined,
      account_status: statusFilter,
      role: roleFilter,
      department: deptFilter,
      employment_status: empStatusFilter,
      limit: PAGE_SIZE,
      offset,
    })
      .then((res) => {
        if (cancelled) return;
        setItems(res?.items || []);
        setTotal(res?.total || 0);
        setError('');
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load employees.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [search, statusFilter, roleFilter, deptFilter, empStatusFilter, offset]);

  const openCreate = () => {
    setEditingUser(null);
    setForm({
      full_name: '',
      email: '',
      employee_code: '',
      phone: '',
      designation: '',
      department_id: '',
      department: '',
      team_id: '',
      reporting_manager_id: '',
      hr_id: '',
      team_lead_id: '',
      shift_id: shifts.find((s) => s.is_default)?.id || '',
      employment_status: 'full_time',
      role: 'employee',
      temporary_password: '',
    });
    setFormOpen(true);
  };

  const openEdit = (u) => {
    setEditingUser(u);
    setForm({
      full_name: u.full_name || '',
      email: u.email || '',
      employee_code: u.employee_code || '',
      phone: u.phone || '',
      designation: u.designation || '',
      department_id: u.department_id || '',
      department: u.department || '',
      team_id: u.team_id || '',
      reporting_manager_id: u.reporting_manager_id || '',
      hr_id: u.hr_id || '',
      team_lead_id: u.team_lead_id || '',
      shift_id: u.shift_id || '',
      employment_status: u.employment_status || 'full_time',
      role: u.role || 'employee',
      temporary_password: '',
    });
    setFormOpen(true);
  };

  const handleSaveEmployee = async (e) => {
    e.preventDefault();
    setSavingForm(true);
    setError('');
    try {
      const selectedDept = departments.find((d) => d.id === form.department_id);
      const payload = {
        full_name: form.full_name,
        employee_code: form.employee_code || null,
        phone: form.phone || null,
        designation: form.designation || null,
        department_id: form.department_id || null,
        department: selectedDept ? selectedDept.name : form.department || null,
        team_id: form.team_id || null,
        reporting_manager_id: form.reporting_manager_id || null,
        hr_id: form.hr_id || null,
        team_lead_id: form.team_lead_id || null,
        shift_id: form.shift_id || null,
        employment_status: form.employment_status || 'full_time',
        role: form.role,
      };
      if (editingUser) {
        await updateAdminEmployee(editingUser.id, payload);
        setNotice(`Updated employee ${form.full_name}.`);
      } else {
        await createAdminEmployee({
          ...payload,
          email: form.email,
          temporary_password: form.temporary_password,
        });
        setNotice(`Created employee ${form.full_name}.`);
      }
      setFormOpen(false);
      await loadEmployees();
    } catch (err) {
      setError(err?.message || 'Failed to save employee.');
    } finally {
      setSavingForm(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    try {
      await resetAdminEmployeePassword(pwdTarget.id, newTempPwd);
      setNotice(`Temporary password updated for ${pwdTarget.full_name}.`);
      setPwdTarget(null);
      setNewTempPwd('');
    } catch (err) {
      setError(err?.message || 'Password reset failed.');
    }
  };

  const openSuspendModal = (target) => {
    setSuspendTarget(target);
    setSuspendReason('');
    setSuspendUntil('');
    setSuspendIndefinite(true);
    setSuspendError('');
  };

  const handleSuspend = async (e) => {
    e.preventDefault();
    if (!suspendTarget || savingSuspend) return;

    const cleanReason = suspendReason.trim();
    if (cleanReason.length < 3) {
      setSuspendError('Please provide a suspension reason (at least 3 characters).');
      return;
    }

    let untilIso = null;
    if (!suspendIndefinite) {
      untilIso = istDateTimeLocalToIso(suspendUntil);
      if (!untilIso || Date.parse(untilIso) <= Date.now()) {
        setSuspendError('Suspend Until must be a valid future date and time in IST.');
        return;
      }
    }

    setSavingSuspend(true);
    setSuspendError('');
    setError('');
    setNotice('');

    try {
      const res = await suspendUserAccount({
        userId: suspendTarget.id,
        until: untilIso,
        reason: cleanReason,
      });
      if (res.error) {
        setSuspendError(res.error.message || 'Failed to suspend employee account.');
        return;
      }

      const targetName = suspendTarget.full_name || suspendTarget.email || 'Employee';
      setNotice(
        untilIso
          ? `Suspended ${targetName} until ${formatDateTimeIST(untilIso)}.`
          : `Suspended ${targetName} indefinitely.`
      );
      setSuspendTarget(null);
      setSuspendReason('');
      setSuspendUntil('');
      setSuspendIndefinite(true);
      setSuspendError('');
      await loadEmployees();
    } catch (err) {
      setSuspendError(err?.message || 'Unexpected error while suspending account.');
    } finally {
      setSavingSuspend(false);
    }
  };

  const handleReinstate = async (u) => {
    if (!u || actionBusyId) return;
    setActionBusyId(u.id);
    setError('');
    setNotice('');
    try {
      const res = await reinstateUserAccount(u.id);
      if (res.error) {
        setError(res.error.message || 'Failed to reinstate employee account.');
      } else {
        setNotice(`Reinstated ${u.full_name}. Login access restored.`);
        await loadEmployees();
      }
    } finally {
      setActionBusyId(null);
    }
  };

  const handleActivate = async (u) => {
    if (!u || actionBusyId) return;
    setActionBusyId(u.id);
    setError('');
    setNotice('');
    try {
      const res = await approveUserAccount({ userId: u.id, role: u.role });
      if (res.error) {
        setError(res.error.message || 'Failed to activate account.');
      } else {
        setNotice(`Activated ${u.full_name}.`);
        await loadEmployees();
      }
    } finally {
      setActionBusyId(null);
    }
  };

  const handleDisable = async (u) => {
    if (!u || actionBusyId) return;
    setActionBusyId(u.id);
    setError('');
    setNotice('');
    try {
      const res = await rejectUserAccount(u.id);
      if (res.error) {
        setError(res.error.message || 'Failed to disable account.');
      } else {
        setNotice(`Disabled ${u.full_name}.`);
        await loadEmployees();
      }
    } finally {
      setActionBusyId(null);
    }
  };

  const handleBulkImport = async () => {
    setError('');
    try {
      const lines = bulkText.trim().split(/\r?\n/).filter(Boolean);
      const dataLines = lines[0]?.toLowerCase().includes('email') ? lines.slice(1) : lines;
      const rows = dataLines.map((line) => {
        const cols = line.split(',').map((c) => c.trim());
        return {
          full_name: cols[0] || '',
          email: cols[1] || '',
          employee_code: cols[2] || null,
          department: cols[3] || null,
          designation: cols[4] || null,
          role: cols[5] || 'employee',
          temporary_password: cols[6] || 'Welcome@123',
        };
      });
      const res = await bulkImportEmployees(rows);
      setBulkResult(res);
      loadEmployees();
    } catch (err) {
      setError(err?.message || 'Bulk import failed.');
    }
  };

  const lookupName = (id) => allManagers.find((m) => m.id === id)?.full_name || '—';

  return (
    <div className="space-y-5 text-ink">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display flex items-center gap-2">
            <Users className="w-6 h-6 text-accent" />
            Employee Directory & Lifecycle Management
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Create, organize, assign managers/teams/shifts, bulk import, export, and manage account status
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" icon={Upload} onClick={() => { setBulkResult(null); setBulkOpen(true); }}>
            Bulk Import
          </Button>
          <Button variant="secondary" size="sm" icon={Download} onClick={() => downloadAdminCsv('/admin/employees/export', 'employees_export.csv')}>
            Export CSV
          </Button>
          <Button variant="primary" size="sm" icon={UserPlus} onClick={openCreate}>
            Add Employee
          </Button>
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-xl bg-good/10 border border-good/30 text-good text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4" />
          <span>{error}</span>
        </div>
      )}

      {/* Filters */}
      <div className="card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => { setOffset(0); setSearch(e.target.value); }}
            placeholder="Search name, email, code, designation..."
            className="w-full bg-surface2 border border-line rounded-lg pl-9 pr-3 py-2 text-ink"
          />
        </div>
        <select value={statusFilter} onChange={(e) => { setOffset(0); setStatusFilter(e.target.value); }} className="bg-surface2 border border-line rounded-lg px-2.5 py-2 text-ink">
          <option value="all">All Account Status</option>
          <option value="active">Active</option>
          <option value="pending">Pending Approval</option>
          <option value="suspended">Suspended</option>
          <option value="disabled">Disabled</option>
        </select>
        <select value={roleFilter} onChange={(e) => { setOffset(0); setRoleFilter(e.target.value); }} className="bg-surface2 border border-line rounded-lg px-2.5 py-2 text-ink">
          <option value="all">All Roles</option>
          {ROLE_OPTIONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
        <select value={deptFilter} onChange={(e) => { setOffset(0); setDeptFilter(e.target.value); }} className="bg-surface2 border border-line rounded-lg px-2.5 py-2 text-ink">
          <option value="all">All Departments</option>
          {departments.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
        </select>
        <select value={empStatusFilter} onChange={(e) => { setOffset(0); setEmpStatusFilter(e.target.value); }} className="bg-surface2 border border-line rounded-lg px-2.5 py-2 text-ink">
          <option value="all">All Employment</option>
          {EMPLOYMENT_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </div>

      {/* Table */}
      <div className="card p-5">
        <div className="flex items-center justify-between mb-3 text-xs text-muted">
          <span>Showing {items.length} of {total} employees</span>
          <Button variant="ghost" size="sm" icon={RefreshCw} onClick={loadEmployees}>Refresh</Button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-line text-muted uppercase text-[10px] tracking-wider bg-surface2/40">
                <th className="py-2.5 px-3">Employee</th>
                <th className="py-2.5 px-3">Role & Dept</th>
                <th className="py-2.5 px-3">Team & Shift</th>
                <th className="py-2.5 px-3">Employment</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dashed divide-line">
              {loading ? (
                <tr><td colSpan={6} className="py-10 text-center text-muted">Loading employees from MySQL...</td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={6} className="py-10 text-center text-muted">No matching employees found.</td></tr>
              ) : (
                items.map((u) => {
                  const st = getUserApprovalStatus(u);
                  const teamObj = teams.find((t) => t.id === u.team_id);
                  const shiftObj = shifts.find((s) => s.id === u.shift_id);
                  const isSelf = u.id === user?.id;
                  const canManageTarget = isCurrentSuperAdmin || !isAdminOrSuperAdmin(u.role);
                  return (
                    <tr key={u.id} className="hover:bg-surface-hover transition-colors">
                      <td className="py-3 px-3">
                        <div className="font-semibold text-ink">{u.full_name}</div>
                        <div className="text-[11px] text-muted">{u.email} • <span className="font-mono">{u.employee_code || 'NO-CODE'}</span></div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-ink capitalize">{u.role.replace('_', ' ')}</div>
                        <div className="text-[11px] text-muted">{u.department || 'Unassigned'} {u.designation ? `• ${u.designation}` : ''}</div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="text-ink">{teamObj?.name || 'No Team'}</div>
                        <div className="text-[11px] text-muted">{shiftObj?.name || 'Default Shift'}</div>
                      </td>
                      <td className="py-3 px-3 capitalize text-muted">
                        {(u.employment_status || 'full_time').replace('_', ' ')}
                      </td>
                      <td className="py-3 px-3">
                        <Badge variant={st === 'active' ? 'active' : st === 'suspended' ? 'warn' : st === 'pending' ? 'info' : 'offline'} size="sm">
                          {st}
                        </Badge>
                        {st === 'suspended' && (
                          <div className="text-[10px] text-warn mt-1">
                            {u.suspended_until ? `Until ${formatDateTimeIST(u.suspended_until)}` : 'Indefinite'}
                            {u.suspension_reason ? ` • ${u.suspension_reason}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center justify-end gap-1">
                          <Button variant="ghost" size="sm" icon={Eye} onClick={() => setDetailUser(u)} title="View Details" />
                          {canManageTarget ? (
                            <>
                              <Button variant="ghost" size="sm" icon={Edit2} onClick={() => openEdit(u)} title="Edit Employee" />
                              <Button variant="ghost" size="sm" icon={KeyRound} onClick={() => { setPwdTarget(u); setNewTempPwd(''); }} title="Reset Password" />
                              {!isSelf && st === 'active' && (
                                <>
                                  <Button variant="ghost" size="sm" icon={PauseCircle} onClick={() => openSuspendModal(u)} title="Suspend" disabled={actionBusyId === u.id} />
                                  <Button variant="ghost" size="sm" icon={Ban} onClick={() => handleDisable(u)} title="Disable" disabled={actionBusyId === u.id} />
                                </>
                              )}
                              {!isSelf && st === 'suspended' && (
                                <Button variant="secondary" size="sm" icon={PlayCircle} onClick={() => handleReinstate(u)} disabled={actionBusyId === u.id}>
                                  {actionBusyId === u.id ? 'Reinstating...' : 'Reinstate'}
                                </Button>
                              )}
                              {!isSelf && (st === 'disabled' || st === 'pending') && (
                                <Button variant="primary" size="sm" icon={PlayCircle} onClick={() => handleActivate(u)} disabled={actionBusyId === u.id}>
                                  {actionBusyId === u.id ? 'Activating...' : 'Activate'}
                                </Button>
                              )}
                            </>
                          ) : (
                            <span className="text-[10px] text-muted px-2 py-0.5 rounded-md border border-line bg-surface2/50">
                              Super Admin Only
                            </span>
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

        {/* Pagination */}
        <div className="flex items-center justify-between mt-4 pt-3 border-t border-line text-xs">
          <span className="text-muted">Page {Math.floor(offset / PAGE_SIZE) + 1} of {Math.max(1, Math.ceil(total / PAGE_SIZE))}</span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" icon={ChevronLeft} disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>Prev</Button>
            <Button variant="secondary" size="sm" icon={ChevronRight} disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>Next</Button>
          </div>
        </div>
      </div>

      {/* Details Modal */}
      <Modal isOpen={Boolean(detailUser)} onClose={() => setDetailUser(null)} title={detailUser?.full_name || 'Employee Details'} subtitle={detailUser?.email || ''} maxWidth="max-w-lg">
        {detailUser && (
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-2.5 rounded-lg bg-surface2/60 border border-line"><span className="text-muted block">Employee Code</span><strong>{detailUser.employee_code || '—'}</strong></div>
            <div className="p-2.5 rounded-lg bg-surface2/60 border border-line"><span className="text-muted block">Phone</span><strong>{detailUser.phone || '—'}</strong></div>
            <div className="p-2.5 rounded-lg bg-surface2/60 border border-line"><span className="text-muted block">Department</span><strong>{detailUser.department || '—'}</strong></div>
            <div className="p-2.5 rounded-lg bg-surface2/60 border border-line"><span className="text-muted block">Designation</span><strong>{detailUser.designation || '—'}</strong></div>
            <div className="p-2.5 rounded-lg bg-surface2/60 border border-line"><span className="text-muted block">Reporting Manager</span><strong>{lookupName(detailUser.reporting_manager_id)}</strong></div>
            <div className="p-2.5 rounded-lg bg-surface2/60 border border-line"><span className="text-muted block">Assigned HR</span><strong>{lookupName(detailUser.hr_id)}</strong></div>
            <div className="p-2.5 rounded-lg bg-surface2/60 border border-line"><span className="text-muted block">Assigned Team Lead</span><strong>{lookupName(detailUser.team_lead_id)}</strong></div>
            <div className="p-2.5 rounded-lg bg-surface2/60 border border-line"><span className="text-muted block">Employment Status</span><strong className="capitalize">{(detailUser.employment_status || 'full_time').replace('_', ' ')}</strong></div>
          </div>
        )}
      </Modal>

      {/* Create / Edit Modal */}
      <Modal isOpen={formOpen} onClose={() => !savingForm && setFormOpen(false)} title={editingUser ? `Edit ${editingUser.full_name}` : 'Add Employee'} maxWidth="max-w-2xl">
        <form onSubmit={handleSaveEmployee} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="text-muted block mb-1">Full Name *</label>
            <input required value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          </div>
          {!editingUser && (
            <div>
              <label className="text-muted block mb-1">Email *</label>
              <input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
            </div>
          )}
          <div>
            <label className="text-muted block mb-1">Employee Code</label>
            <input value={form.employee_code} onChange={(e) => setForm({ ...form, employee_code: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          </div>
          <div>
            <label className="text-muted block mb-1">Phone</label>
            <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          </div>
          <div>
            <label className="text-muted block mb-1">Designation</label>
            <input value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          </div>
          <div>
            <label className="text-muted block mb-1">Role</label>
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
              {assignableRoleOptions.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
          <div>
            <label className="text-muted block mb-1">Department</label>
            <select value={form.department_id} onChange={(e) => setForm({ ...form, department_id: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
              <option value="">Select Department</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <div>
            <label className="text-muted block mb-1">Team</label>
            <select value={form.team_id} onChange={(e) => setForm({ ...form, team_id: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
              <option value="">No Team Assigned</option>
              {teams.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.department_name})</option>)}
            </select>
          </div>
          <div>
            <label className="text-muted block mb-1">Reporting Manager</label>
            <select value={form.reporting_manager_id} onChange={(e) => setForm({ ...form, reporting_manager_id: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
              <option value="">None</option>
              {allManagers.map((m) => <option key={m.id} value={m.id}>{m.full_name} ({m.role})</option>)}
            </select>
          </div>
          <div>
            <label className="text-muted block mb-1">Assign HR</label>
            <select value={form.hr_id} onChange={(e) => setForm({ ...form, hr_id: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
              <option value="">None</option>
              {allManagers.filter((m) => ['hr', 'admin', 'super_admin'].includes(m.role)).map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
            </select>
          </div>
          <div>
            <label className="text-muted block mb-1">Assign Team Lead</label>
            <select value={form.team_lead_id} onChange={(e) => setForm({ ...form, team_lead_id: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
              <option value="">None</option>
              {allManagers.filter((m) => ['team_lead', 'manager', 'admin', 'super_admin'].includes(m.role)).map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
            </select>
          </div>
          <div>
            <label className="text-muted block mb-1">Assigned Shift</label>
            <select value={form.shift_id} onChange={(e) => setForm({ ...form, shift_id: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
              <option value="">Default Shift</option>
              {shifts.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.start_time}-{s.end_time})</option>)}
            </select>
          </div>
          <div>
            <label className="text-muted block mb-1">Employment Status</label>
            <select value={form.employment_status} onChange={(e) => setForm({ ...form, employment_status: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
              {EMPLOYMENT_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
          {!editingUser && (
            <div>
              <label className="text-muted block mb-1">Temporary Password (min 8 chars) *</label>
              <input required minLength={8} type="password" value={form.temporary_password} onChange={(e) => setForm({ ...form, temporary_password: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
            </div>
          )}
          <div className="sm:col-span-2 flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="secondary" size="sm" onClick={() => setFormOpen(false)} disabled={savingForm}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" disabled={savingForm}>{savingForm ? 'Saving...' : 'Save Employee'}</Button>
          </div>
        </form>
      </Modal>

      {/* Password Reset Modal */}
      <Modal isOpen={Boolean(pwdTarget)} onClose={() => setPwdTarget(null)} title={`Reset Password: ${pwdTarget?.full_name || ''}`} maxWidth="max-w-sm">
        <form onSubmit={handleResetPassword} className="space-y-3 text-xs">
          <p className="text-muted">User will be required to change this temporary password on next login.</p>
          <input required minLength={8} type="password" placeholder="New temporary password" value={newTempPwd} onChange={(e) => setNewTempPwd(e.target.value)} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={() => setPwdTarget(null)}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm">Reset Password</Button>
          </div>
        </form>
      </Modal>

      {/* Suspend Modal */}
      <Modal
        isOpen={Boolean(suspendTarget)}
        onClose={() => { if (!savingSuspend) setSuspendTarget(null); }}
        title={`Suspend ${suspendTarget?.full_name || ''}`}
        subtitle={suspendTarget?.email || ''}
        maxWidth="max-w-sm"
      >
        <form onSubmit={handleSuspend} className="space-y-3 text-xs" noValidate>
          <p className="text-[11px] text-muted leading-relaxed">
            Suspending immediately closes any open shift, blocks login, and revokes active Desktop Agent, Chrome Extension, and portal sessions.
          </p>
          <div>
            <label className="text-muted block mb-1">Suspension Reason *</label>
            <textarea
              rows={2}
              required
              disabled={savingSuspend}
              value={suspendReason}
              onChange={(e) => {
                setSuspendReason(e.target.value);
                if (suspendError) setSuspendError('');
              }}
              placeholder="Enter reason for account suspension (min 3 chars)"
              className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-ink cursor-pointer select-none">
            <input
              type="checkbox"
              checked={suspendIndefinite}
              disabled={savingSuspend}
              onChange={(e) => {
                const checked = e.target.checked;
                setSuspendIndefinite(checked);
                if (checked) setSuspendUntil('');
                if (suspendError) setSuspendError('');
              }}
            />
            Indefinite suspension (until reinstated manually)
          </label>
          {!suspendIndefinite && (
            <div>
              <label className="text-muted block mb-1">Suspend Until (IST) *</label>
              <input
                type="datetime-local"
                required={!suspendIndefinite}
                disabled={savingSuspend}
                value={suspendUntil}
                onChange={(e) => {
                  setSuspendUntil(e.target.value);
                  if (suspendError) setSuspendError('');
                }}
                className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
              />
            </div>
          )}
          {suspendError && (
            <div role="alert" className="p-2.5 rounded-lg bg-bad/15 border border-bad/30 text-bad text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{suspendError}</span>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="secondary" size="sm" disabled={savingSuspend} onClick={() => setSuspendTarget(null)}>Cancel</Button>
            <Button type="submit" variant="danger" size="sm" disabled={savingSuspend}>
              {savingSuspend ? 'Suspending...' : 'Suspend Account'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Bulk Import Modal */}
      <Modal isOpen={bulkOpen} onClose={() => setBulkOpen(false)} title="Bulk Import Employees (CSV)" maxWidth="max-w-xl">
        <div className="space-y-3 text-xs">
          <p className="text-muted">Paste CSV rows formatted as: Full Name, Email, Employee Code, Department, Designation, Role, Temporary Password</p>
          <textarea rows={6} value={bulkText} onChange={(e) => setBulkText(e.target.value)} className="w-full bg-surface2 border border-line rounded-lg p-3 font-mono text-ink" />
          {bulkResult && (
            <div className="p-3 rounded-lg bg-surface2 border border-line">
              Created: <strong>{bulkResult.created_count}</strong> • Skipped: <strong>{bulkResult.skipped_count}</strong>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setBulkOpen(false)}>Close</Button>
            <Button variant="primary" size="sm" onClick={handleBulkImport}>Run Import</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default AdminEmployeesPage;
