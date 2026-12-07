import { useState, useEffect, useCallback, useMemo } from 'react';
import { getUrlQueryParam } from '../lib/globalSearchService';
import {
  UserPlus,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Search,
  AlertCircle,
  Clock,
  Shield,
  Briefcase,
  Building2,
  Hash,
  Edit3,
  Mail,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { ROLES, getRoleDisplayName, normalizeRole, isAdminOrSuperAdmin } from '../lib/roleUtils';
import { istDateTimeLocalToIso } from '../lib/attendanceService';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import {
  ASSIGNABLE_ROLES,
  getUserApprovalStatus,
  listUsersForApproval,
  approveUserAccount,
  rejectUserAccount,
  suspendUserAccount,
  reinstateUserAccount,
  subscribeToProfileChanges,
  formatDateTimeIST,
} from '../lib/userApprovalService';

const DEPARTMENT_SUGGESTIONS = [
  'Engineering',
  'Operations',
  'Human Resources',
  'Design',
  'Sales',
  'Support',
  'Management',
  'Finance',
];

const STATUS_BADGE_MAP = {
  pending: { label: 'Pending Approval', variant: 'warn', pulse: true },
  active: { label: 'Active', variant: 'active', pulse: false },
  suspended: { label: 'Suspended', variant: 'warn', pulse: false },
  disabled: { label: 'Disabled', variant: 'offline', pulse: false },
};

function normalizeUsersTabParam(raw) {
  const val = String(raw || '').toLowerCase();
  if (val === 'approved' || val === 'active') return 'active';
  if (val === 'suspended') return 'suspended';
  if (val === 'rejected' || val === 'disabled') return 'disabled';
  return 'pending';
}

export function AdminUsersPage() {
  const { user, profile, refreshProfile } = useAuth();
  const isCurrentSuperAdmin = normalizeRole(profile?.role) === ROLES.SUPER_ADMIN;
  const [users, setUsers] = useState([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [activeTab, setActiveTab] = useState(() => normalizeUsersTabParam(getUrlQueryParam('tab')));
  const [searchQuery, setSearchQuery] = useState(() => getUrlQueryParam('search'));

  // Approve / Edit Role Modal state
  const [editingUser, setEditingUser] = useState(null);
  const [formRole, setFormRole] = useState(ROLES.EMPLOYEE);
  const [formDesignation, setFormDesignation] = useState('');
  const [formDepartment, setFormDepartment] = useState('');
  const [formEmployeeCode, setFormEmployeeCode] = useState('');
  const [modalError, setModalError] = useState('');
  const [savingApproval, setSavingApproval] = useState(false);

  // Reject / Disable confirmation modal state
  const [rejectingUser, setRejectingUser] = useState(null);
  const [rejectError, setRejectError] = useState('');
  const [savingReject, setSavingReject] = useState(false);

  const [suspensionTarget, setSuspensionTarget] = useState(null);
  const [suspensionReason, setSuspensionReason] = useState('');
  const [suspensionEnd, setSuspensionEnd] = useState('');
  const [indefinite, setIndefinite] = useState(false);
  const [suspensionError, setSuspensionError] = useState('');
  const [savingSuspension, setSavingSuspension] = useState(false);
  const reinstating = getUserApprovalStatus(suspensionTarget) === 'suspended';

  const loadUsers = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    setError('');
    try {
      const { data, error: apiError } = await listUsersForApproval();
      if (apiError || !Array.isArray(data)) {
        setError(apiError?.message || 'Failed to load user approval records.');
        return;
      }
      setUsers(data);
      setHasLoaded(true);
    } catch (err) {
      setError(err?.message || 'Unexpected error loading users.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const { data, error: apiError } = await listUsersForApproval();
        if (cancelled) return;
        if (apiError || !Array.isArray(data)) {
          setError(apiError?.message || 'Failed to load user approval records.');
        } else {
          setUsers(data);
          setHasLoaded(true);
          setError('');
        }
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || 'Unexpected error loading users.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    init();

    const unsubscribe = subscribeToProfileChanges(() => {
      if (!cancelled) {
        loadUsers(false);
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [loadUsers]);

  const counts = useMemo(() => {
    let pending = 0;
    let active = 0;
    let disabled = 0;
    let suspended = 0;
    for (const u of users) {
      const normalizedStatus = getUserApprovalStatus(u);
      if (normalizedStatus === 'pending') pending += 1;
      else if (normalizedStatus === 'active') active += 1;
      else if (normalizedStatus === 'suspended') suspended += 1;
      else if (normalizedStatus === 'disabled') disabled += 1;
    }
    return {
      pending,
      active,
      disabled,
      suspended,
      all: users.length,
    };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (activeTab !== 'all' && getUserApprovalStatus(u) !== activeTab) {
        return false;
      }
      if (!q) return true;
      return (
        (u.full_name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.employee_code || '').toLowerCase().includes(q) ||
        (u.department || '').toLowerCase().includes(q) ||
        (u.designation || '').toLowerCase().includes(q) ||
        (u.role || '').toLowerCase().includes(q)
      );
    });
  }, [users, activeTab, searchQuery]);

  const openApproveModal = (targetUser) => {
    const normalized = normalizeRole(targetUser.role);
    const isTargetActive = getUserApprovalStatus(targetUser) === 'active';
    const defaultRole =
      isTargetActive && isAdminOrSuperAdmin(normalized)
        ? normalized
        : ASSIGNABLE_ROLES.some((r) => r.value === normalized)
        ? normalized
        : ROLES.EMPLOYEE;

    setEditingUser(targetUser);
    setFormRole(defaultRole);
    setFormDesignation(targetUser.designation || '');
    setFormDepartment(targetUser.department || '');
    setFormEmployeeCode(targetUser.employee_code || '');
    setModalError('');
  };

  const closeApproveModal = () => {
    if (savingApproval) return;
    setEditingUser(null);
    setModalError('');
  };

  const handleSaveApproval = async () => {
    if (!editingUser || savingApproval) return;

    const trimmedDesignation = formDesignation.trim();
    const trimmedDepartment = formDepartment.trim();
    const trimmedCode = formEmployeeCode.trim();

    if (!formRole) {
      setModalError('Please select a role.');
      return;
    }
    if (!trimmedDesignation) {
      setModalError('Please enter a designation.');
      return;
    }
    if (!trimmedDepartment) {
      setModalError('Please enter or select a department.');
      return;
    }
    if (!trimmedCode) {
      setModalError('Please enter an employee code.');
      return;
    }

    const isExistingActive = getUserApprovalStatus(editingUser) === 'active';

    setSavingApproval(true);
    setModalError('');
    setNotice('');

    try {
      const { error: apiError } = await approveUserAccount({
        userId: editingUser.id,
        role: formRole,
        designation: trimmedDesignation,
        department: trimmedDepartment,
        employeeCode: trimmedCode,
        isExistingActive,
      });

      if (apiError) {
        setModalError(apiError.message || 'Failed to save user approval.');
        return;
      }

      const targetName = editingUser.full_name || editingUser.email || 'User';
      const actionVerb = isExistingActive ? 'Updated' : 'Approved';
      setNotice(`${actionVerb} ${targetName} as ${getRoleDisplayName(formRole)}.`);
      setEditingUser(null);

      if (editingUser.id === user?.id) {
        await refreshProfile();
      }
    } catch (err) {
      setModalError(err?.message || 'Unexpected error saving approval.');
    } finally {
      setSavingApproval(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectingUser || savingReject) return;

    setSavingReject(true);
    setRejectError('');
    setNotice('');

    try {
      const { error: apiError } = await rejectUserAccount(rejectingUser.id);
      if (apiError) {
        setRejectError(apiError.message || 'Failed to disable user account.');
        return;
      }

      const targetName = rejectingUser.full_name || rejectingUser.email || 'User';
      setNotice(`Disabled access for ${targetName}.`);
      setRejectingUser(null);
    } catch (err) {
      setRejectError(err?.message || 'Unexpected error disabling user.');
    } finally {
      setSavingReject(false);
    }
  };

  const openSuspensionModal = (target) => {
    setSuspensionTarget(target);
    setSuspensionReason('');
    setSuspensionEnd('');
    setIndefinite(false);
    setSuspensionError('');
  };

  const handleConfirmSuspension = async (event) => {
    event.preventDefault();
    if (!suspensionTarget || savingSuspension) return;

    const cleanReason = suspensionReason.trim();
    if (!reinstating && cleanReason.length < 3) {
      setSuspensionError('Please enter a suspension reason (at least 3 characters).');
      return;
    }

    const until = reinstating || indefinite ? null : istDateTimeLocalToIso(suspensionEnd);
    if (!reinstating && !indefinite && (!until || Date.parse(until) <= Date.now())) {
      setSuspensionError('Enter a future date and time in IST.');
      return;
    }

    setSavingSuspension(true);
    setSuspensionError('');
    setNotice('');
    try {
      const { error: apiError } = reinstating
        ? await reinstateUserAccount(suspensionTarget.id)
        : await suspendUserAccount({ userId: suspensionTarget.id, until, reason: cleanReason });
      if (apiError) {
        setSuspensionError(apiError.message || 'Failed to update the account.');
        return;
      }

      const name = suspensionTarget.full_name || suspensionTarget.email || 'User';
      setNotice(`${reinstating ? 'Reinstated' : 'Suspended'} access for ${name}.`);
      setSuspensionTarget(null);
    } finally {
      setSavingSuspension(false);
    }
  };

  const showCounts = hasLoaded && !error;
  const isEditingExistingAdmin =
    getUserApprovalStatus(editingUser) === 'active' &&
    isAdminOrSuperAdmin(editingUser?.role);

  return (
    <div className="space-y-6 text-ink">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-line">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-bold font-display tracking-tight text-ink">
              User Approvals &amp; Access Governance
            </h1>
            {showCounts && counts.pending > 0 && (
              <Badge variant="warn" size="sm" pulse>
                {counts.pending} Pending
              </Badge>
            )}
          </div>
          <p className="text-xs sm:text-sm text-muted mt-1">
            Approve newly registered accounts, assign role, designation, department, and employee code, or reject unauthorized registrations.
          </p>
        </div>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          icon={RefreshCw}
          onClick={() => loadUsers(true)}
          disabled={loading}
        >
          {loading ? 'Refreshing...' : 'Refresh'}
        </Button>
      </div>

      {/* Notices */}
      {notice && (
        <div className="flex items-center gap-2.5 p-3.5 rounded-xl bg-good/10 border border-good/30 text-good text-xs">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span className="flex-1">{notice}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon={RefreshCw}
            onClick={() => loadUsers(true)}
          >
            Retry
          </Button>
        </div>
      )}

      {/* Filter Tabs + Search */}
      <div className="card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab('pending')}
              aria-pressed={activeTab === 'pending'}
              className="tab text-xs py-1.5 px-3.5 flex items-center gap-1.5"
            >
              <Clock className="w-3.5 h-3.5 text-warn" />
              <span>Pending{showCounts ? ` (${counts.pending})` : ''}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('active')}
              aria-pressed={activeTab === 'active'}
              className="tab text-xs py-1.5 px-3.5 flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-good" />
              <span>Active{showCounts ? ` (${counts.active})` : ''}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('suspended')}
              aria-pressed={activeTab === 'suspended'}
              className="tab text-xs py-1.5 px-3.5 flex items-center gap-1.5"
            >
              <Shield className="w-3.5 h-3.5 text-warn" />
              <span>Suspended{showCounts ? ` (${counts.suspended})` : ''}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('disabled')}
              aria-pressed={activeTab === 'disabled'}
              className="tab text-xs py-1.5 px-3.5 flex items-center gap-1.5"
            >
              <XCircle className="w-3.5 h-3.5 text-bad" />
              <span>Disabled{showCounts ? ` (${counts.disabled})` : ''}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              aria-pressed={activeTab === 'all'}
              className="tab text-xs py-1.5 px-3.5 flex items-center gap-1.5"
            >
              <Users className="w-3.5 h-3.5 text-accent" />
              <span>All{showCounts ? ` (${counts.all})` : ''}</span>
            </button>
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, email, code, role..."
              className="w-full pl-8 pr-3 py-1.5 bg-surface2 border border-line rounded-full text-xs text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>
        </div>

        {/* Users Table */}
        {loading && !hasLoaded ? (
          <div className="py-12 text-center text-xs text-muted">
            Loading user registrations and profiles...
          </div>
        ) : error ? (
          <div className="py-12 text-center space-y-3">
            <AlertCircle className="w-8 h-8 text-bad/80 mx-auto" />
            <p className="text-sm font-semibold text-ink">
              Unable to load user approval records
            </p>
            <p className="text-xs text-muted max-w-md mx-auto">
              {error}
            </p>
            <div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                icon={RefreshCw}
                onClick={() => loadUsers(true)}
                disabled={loading}
              >
                Retry
              </Button>
            </div>
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <UserPlus className="w-8 h-8 text-muted/60 mx-auto" />
            <p className="text-sm font-semibold text-ink">
              {activeTab === 'pending'
                ? 'No pending user approvals'
                : 'No matching user records'}
            </p>
            <p className="text-xs text-muted">
              {activeTab === 'pending'
                ? 'New user registrations will appear here automatically for your review.'
                : 'Try adjusting your search or filter tab.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-line text-muted uppercase text-[10px] tracking-wider bg-surface2/40">
                  <th className="py-3 px-3">User</th>
                  <th className="py-3 px-3">Email</th>
                  <th className="py-3 px-3">Registered (IST)</th>
                  <th className="py-3 px-3">Role &amp; Placement</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-dashed divide-line">
                {filteredUsers.map((u) => {
                  const uiStatus = getUserApprovalStatus(u);
                  const statusCfg =
                    STATUS_BADGE_MAP[uiStatus] || STATUS_BADGE_MAP.pending;
                  const isSelf = u.id === user?.id;
                  const isPending = uiStatus === 'pending';
                  const isDisabled = uiStatus === 'disabled';
                  const isSuspended = uiStatus === 'suspended';
                  const isActiveUser = uiStatus === 'active';

                  return (
                    <tr key={u.id} className="hover:bg-surface-hover transition-colors">
                      <td className="py-3.5 px-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-full bg-surface2 border border-line flex items-center justify-center font-bold text-[11px] text-accent shrink-0">
                            {(u.full_name || u.email || 'U')
                              .trim()
                              .split(/\s+/)
                              .map((p) => p[0])
                              .join('')
                              .toUpperCase()
                              .slice(0, 2)}
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-ink truncate">
                              {u.full_name || 'Unnamed User'}
                              {isSelf && (
                                <span className="ml-1.5 text-[10px] text-accent font-mono">
                                  (You)
                                </span>
                              )}
                            </p>
                            {u.employee_code && (
                              <p className="text-[10px] text-muted font-mono">
                                {u.employee_code}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-3 font-mono text-muted">
                        <span className="inline-flex items-center gap-1.5">
                          <Mail className="w-3.5 h-3.5 text-muted/80 shrink-0" />
                          <span>{u.email || '—'}</span>
                        </span>
                      </td>

                      <td className="py-3.5 px-3 font-mono text-muted whitespace-nowrap">
                        {formatDateTimeIST(u.created_at)}
                      </td>

                      <td className="py-3.5 px-3">
                        {isPending ? (
                          <span className="text-muted italic">Unassigned (awaiting approval)</span>
                        ) : (
                          <div className="space-y-0.5">
                            <p className="font-semibold text-ink">
                              {getRoleDisplayName(u.role)}
                              {u.designation ? ` • ${u.designation}` : ''}
                            </p>
                            <p className="text-[11px] text-muted">
                              {u.department || 'Unassigned Department'}
                            </p>
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <Badge
                          variant={statusCfg.variant}
                          size="sm"
                          pulse={statusCfg.pulse}
                        >
                          {statusCfg.label}
                        </Badge>
                        {isSuspended && (
                          <div className="mt-1 space-y-0.5 text-[11px] text-muted">
                            <p>{u.suspended_until
                              ? `Suspended until ${formatDateTimeIST(u.suspended_until)}`
                              : 'Indefinite'}</p>
                            {u.suspension_reason && (
                              <p className="max-w-56 whitespace-normal break-words">{u.suspension_reason}</p>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {isSuspended ? (
                            <Button type="button" variant="primary" size="sm" onClick={() => openSuspensionModal(u)}>
                              Reinstate
                            </Button>
                          ) : isPending || isDisabled ? (
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              icon={CheckCircle2}
                              onClick={() => openApproveModal(u)}
                            >
                              Approve
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              icon={Edit3}
                              onClick={() => openApproveModal(u)}
                            >
                              Edit Role
                            </Button>
                          )}

                          {isActiveUser && !isSelf && (
                            <Button type="button" variant="secondary" size="sm" onClick={() => openSuspensionModal(u)}>
                              Suspend
                            </Button>
                          )}

                          {!isDisabled && !isSuspended && !isSelf && (
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              icon={XCircle}
                              onClick={() => {
                                setRejectingUser(u);
                                setRejectError('');
                              }}
                            >
                              {isPending ? 'Reject' : 'Disable'}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Approve / Assign Role Modal */}
      <Modal
        isOpen={Boolean(editingUser)}
        onClose={closeApproveModal}
        title={
          getUserApprovalStatus(editingUser) === 'active'
            ? 'Update User Role & Placement'
            : 'Approve User Registration'
        }
        subtitle={
          editingUser
            ? `${editingUser.full_name || 'Unnamed User'} • ${editingUser.email || ''}`
            : ''
        }
        maxWidth="max-w-lg"
      >
        {editingUser && (
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-surface2/60 border border-line text-xs flex items-center justify-between">
              <span className="text-muted">Registered On</span>
              <span className="font-mono text-ink">
                {formatDateTimeIST(editingUser.created_at)}
              </span>
            </div>

            {modalError && (
              <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{modalError}</span>
              </div>
            )}

            <div className="space-y-3">
              {/* Role */}
              <div className="space-y-1">
                <label
                  htmlFor="approve-role"
                  className="text-xs font-semibold text-ink flex items-center gap-1.5"
                >
                  <Shield className="w-3.5 h-3.5 text-accent" />
                  Role <span className="text-accent">*</span>
                </label>
                <select
                  id="approve-role"
                  value={formRole}
                  onChange={(e) => setFormRole(e.target.value)}
                  disabled={savingApproval || editingUser.id === user?.id || (isEditingExistingAdmin && !isCurrentSuperAdmin)}
                  className="w-full px-3.5 py-2.5 bg-surface2 border border-line rounded-xl text-xs sm:text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
                >
                  {ASSIGNABLE_ROLES.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label} ({r.value})
                    </option>
                  ))}
                  {isEditingExistingAdmin && (
                    <option value={editingUser.role === ROLES.SUPER_ADMIN ? ROLES.SUPER_ADMIN : ROLES.ADMIN}>
                      {getRoleDisplayName(editingUser.role)} ({editingUser.role})
                    </option>
                  )}
                </select>
                {editingUser.id === user?.id && (
                  <p className="text-[11px] text-muted">
                    Administrators cannot change their own admin role.
                  </p>
                )}
              </div>

              {/* Designation */}
              <div className="space-y-1">
                <label
                  htmlFor="approve-designation"
                  className="text-xs font-semibold text-ink flex items-center gap-1.5"
                >
                  <Briefcase className="w-3.5 h-3.5 text-accent" />
                  Designation <span className="text-accent">*</span>
                </label>
                <input
                  id="approve-designation"
                  type="text"
                  value={formDesignation}
                  onChange={(e) => setFormDesignation(e.target.value)}
                  placeholder="e.g. Software Engineer, HR Specialist"
                  disabled={savingApproval}
                  className="w-full px-3.5 py-2.5 bg-surface2 border border-line rounded-xl text-xs sm:text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>

              {/* Department */}
              <div className="space-y-1">
                <label
                  htmlFor="approve-department"
                  className="text-xs font-semibold text-ink flex items-center gap-1.5"
                >
                  <Building2 className="w-3.5 h-3.5 text-accent" />
                  Department <span className="text-accent">*</span>
                </label>
                <input
                  id="approve-department"
                  type="text"
                  list="approve-department-options"
                  value={formDepartment}
                  onChange={(e) => setFormDepartment(e.target.value)}
                  placeholder="e.g. Engineering, Operations, Human Resources"
                  disabled={savingApproval}
                  className="w-full px-3.5 py-2.5 bg-surface2 border border-line rounded-xl text-xs sm:text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent"
                />
                <datalist id="approve-department-options">
                  {DEPARTMENT_SUGGESTIONS.map((dept) => (
                    <option key={dept} value={dept} />
                  ))}
                </datalist>
              </div>

              {/* Employee Code */}
              <div className="space-y-1">
                <label
                  htmlFor="approve-employee-code"
                  className="text-xs font-semibold text-ink flex items-center gap-1.5"
                >
                  <Hash className="w-3.5 h-3.5 text-accent" />
                  Employee Code <span className="text-accent">*</span>
                </label>
                <input
                  id="approve-employee-code"
                  type="text"
                  value={formEmployeeCode}
                  onChange={(e) => setFormEmployeeCode(e.target.value)}
                  placeholder="e.g. EMP-101"
                  disabled={savingApproval}
                  className="w-full px-3.5 py-2.5 bg-surface2 border border-line rounded-xl text-xs sm:text-sm font-mono text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-line">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={closeApproveModal}
                disabled={savingApproval}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                icon={CheckCircle2}
                onClick={handleSaveApproval}
                disabled={savingApproval}
              >
                {savingApproval ? 'Saving...' : 'Save'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        isOpen={Boolean(suspensionTarget)}
        onClose={() => {
          if (!savingSuspension) setSuspensionTarget(null);
        }}
        title={reinstating ? 'Reinstate Account' : 'Suspend Account'}
        subtitle={suspensionTarget?.full_name || suspensionTarget?.email || ''}
        maxWidth="max-w-md"
      >
        <form className="space-y-4" onSubmit={handleConfirmSuspension}>
          {reinstating ? (
            <p className="text-sm text-muted">Restore access immediately with the existing role and department?</p>
          ) : (
            <>
              <p className="text-sm text-muted">Suspension blocks access and ends any open shift.</p>
              <label className="block text-xs text-muted">
                Reason (optional)
                <textarea
                  className="mt-1 w-full rounded-lg border border-line bg-surface2 p-2 text-ink"
                  rows={3}
                  maxLength={300}
                  value={suspensionReason}
                  onChange={(event) => setSuspensionReason(event.target.value)}
                  disabled={savingSuspension}
                />
              </label>
              <label className="flex items-center gap-2 text-xs text-muted">
                <input
                  type="checkbox"
                  checked={indefinite}
                  onChange={(event) => setIndefinite(event.target.checked)}
                  disabled={savingSuspension}
                />
                Until I reinstate manually
              </label>
              <label className="block text-xs text-muted">
                Suspension ends (IST)
                <input
                  className="mt-1 w-full rounded-lg border border-line bg-surface2 p-2 text-ink"
                  type="datetime-local"
                  required={!indefinite}
                  disabled={indefinite || savingSuspension}
                  value={indefinite ? '' : suspensionEnd}
                  onChange={(event) => setSuspensionEnd(event.target.value)}
                />
              </label>
            </>
          )}
          {suspensionError && <p role="alert" className="text-xs text-bad">{suspensionError}</p>}
          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <Button type="button" variant="secondary" size="sm" disabled={savingSuspension} onClick={() => setSuspensionTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant={reinstating ? 'primary' : 'danger'} size="sm" disabled={savingSuspension}>
              {savingSuspension ? 'Updating…' : reinstating ? 'Reinstate' : 'Suspend'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Reject / Disable Confirmation Modal */}
      <Modal
        isOpen={Boolean(rejectingUser)}
        onClose={() => {
          if (!savingReject) setRejectingUser(null);
        }}
        title={
          getUserApprovalStatus(rejectingUser) === 'pending'
            ? 'Reject Registration'
            : 'Disable User Account'
        }
        subtitle={
          rejectingUser
            ? `${rejectingUser.full_name || 'Unnamed User'} • ${rejectingUser.email || ''}`
            : ''
        }
        maxWidth="max-w-md"
      >
        {rejectingUser && (
          <div className="space-y-4">
            <p className="text-xs text-muted leading-relaxed">
              This will set <strong className="text-ink">account_status</strong> to{' '}
              <code className="text-bad font-mono">disabled</code> and block all dashboard, attendance, and monitoring access for this user. You can re-approve them later from the Disabled tab.
            </p>

            {rejectError && (
              <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{rejectError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-line">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setRejectingUser(null)}
                disabled={savingReject}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                icon={XCircle}
                onClick={handleConfirmReject}
                disabled={savingReject}
              >
                {savingReject
                  ? 'Updating...'
                  : getUserApprovalStatus(rejectingUser) === 'pending'
                  ? 'Reject User'
                  : 'Disable User'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export default AdminUsersPage;
