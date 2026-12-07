import { useState, useEffect, useCallback } from 'react';
import { getUrlQueryParam } from '../lib/globalSearchService';
import { Building2, Users, GitBranch, Plus, Edit2, Trash2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { Button } from '../components/common/Button';
import { Modal } from '../components/common/Modal';
import { Badge } from '../components/common/Badge';
import {
  fetchDepartments,
  createDepartment,
  updateDepartment,
  deleteDepartment,
  fetchTeams,
  createTeam,
  updateTeam,
  deleteTeam,
  fetchOrgHierarchy,
  fetchAdminEmployees,
  fetchProductivityReport,
  formatDurationCompact,
} from '../lib/adminService';

export function AdminOrganizationPage() {
  const [tab, setTab] = useState(() => getUrlQueryParam('tab', 'departments'));
  const [filterText, setFilterText] = useState(() => getUrlQueryParam('search'));
  const [departments, setDepartments] = useState([]);
  const [teams, setTeams] = useState([]);
  const [hierarchy, setHierarchy] = useState({ departments: [], unassigned_users: [] });
  const [users, setUsers] = useState([]);
  const [perf, setPerf] = useState({ departments: [], teams: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [deptModal, setDeptModal] = useState(null);
  const [deptForm, setDeptForm] = useState({ name: '', code: '', description: '', head_user_id: '' });
  const [teamModal, setTeamModal] = useState(null);
  const [teamForm, setTeamForm] = useState({ department_id: '', name: '', team_lead_id: '', description: '' });

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [d, t, h, u, p] = await Promise.all([
        fetchDepartments(),
        fetchTeams(),
        fetchOrgHierarchy(),
        fetchAdminEmployees({ limit: 100, offset: 0 }),
        fetchProductivityReport({ period_type: 'weekly' }),
      ]);
      setDepartments(d?.data || []);
      setTeams(t?.data || []);
      setHierarchy(h || { departments: [], unassigned_users: [] });
      setUsers(u?.items || []);
      setPerf(p || { departments: [], teams: [] });
    } catch (err) {
      setError(err?.message || 'Failed to load organization structure.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchDepartments(),
      fetchTeams(),
      fetchOrgHierarchy(),
      fetchAdminEmployees({ limit: 100, offset: 0 }),
      fetchProductivityReport({ period_type: 'weekly' }),
    ])
      .then(([d, t, h, u, p]) => {
        if (cancelled) return;
        setDepartments(d?.data || []);
        setTeams(t?.data || []);
        setHierarchy(h || { departments: [], unassigned_users: [] });
        setUsers(u?.items || []);
        setPerf(p || { departments: [], teams: [] });
        setError('');
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load organization structure.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  const handleSaveDept = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const payload = {
        name: deptForm.name,
        code: deptForm.code || null,
        description: deptForm.description || null,
        head_user_id: deptForm.head_user_id || null,
      };
      if (deptModal === 'new') await createDepartment(payload);
      else await updateDepartment(deptModal.id, payload);
      setDeptModal(null);
      setNotice('Department saved.');
      loadAll();
    } catch (err) {
      setError(err?.message || 'Failed to save department.');
    }
  };

  const handleDeleteDept = async (d) => {
    setError('');
    try {
      await deleteDepartment(d.id);
      setNotice(`Deleted department ${d.name}.`);
      loadAll();
    } catch (err) {
      setError(err?.message || 'Cannot delete department.');
    }
  };

  const handleSaveTeam = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const payload = {
        department_id: teamForm.department_id,
        name: teamForm.name,
        team_lead_id: teamForm.team_lead_id || null,
        description: teamForm.description || null,
      };
      if (teamModal === 'new') await createTeam(payload);
      else await updateTeam(teamModal.id, payload);
      setTeamModal(null);
      setNotice('Team saved.');
      loadAll();
    } catch (err) {
      setError(err?.message || 'Failed to save team.');
    }
  };

  const handleDeleteTeam = async (t) => {
    setError('');
    try {
      await deleteTeam(t.id);
      setNotice(`Deleted team ${t.name}.`);
      loadAll();
    } catch (err) {
      setError(err?.message || 'Cannot delete team.');
    }
  };

  return (
    <div className="space-y-5 text-ink">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display flex items-center gap-2">
            <Building2 className="w-6 h-6 text-accent" />
            Departments, Teams & Org Hierarchy
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Manage organizational units, dependency-protected deletion, Team Leads, and department performance
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" icon={Plus} onClick={() => { setDeptForm({ name: '', code: '', description: '', head_user_id: '' }); setDeptModal('new'); }}>
            New Department
          </Button>
          <Button variant="primary" size="sm" icon={Plus} onClick={() => { setTeamForm({ department_id: departments[0]?.id || '', name: '', team_lead_id: '', description: '' }); setTeamModal('new'); }}>
            New Team
          </Button>
        </div>
      </div>

      {notice && <div className="p-3 rounded-xl bg-good/10 border border-good/30 text-good text-xs flex items-center gap-2"><CheckCircle2 className="w-4 h-4" />{notice}</div>}
      {error && <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2"><AlertCircle className="w-4 h-4" />{error}</div>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
        {[
          { key: 'departments', label: `Departments (${departments.length})` },
          { key: 'teams', label: `Teams (${teams.length})` },
          { key: 'hierarchy', label: 'Organizational Hierarchy' },
          { key: 'performance', label: 'Department & Team Performance' },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`px-4 py-1.5 rounded-full text-xs border cursor-pointer transition-colors ${tab === t.key ? 'bg-accent text-on-accent font-semibold border-accent' : 'bg-surface2 text-muted border-line hover:text-ink'}`}
          >
            {t.label}
          </button>
        ))}
        </div>
        {filterText && (
          <button
            type="button"
            onClick={() => setFilterText('')}
            className="px-3 py-1 rounded-full text-xs bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25"
          >
            Filter: {filterText} ×
          </button>
        )}
      </div>

      {loading ? (
        <div className="card p-10 text-center text-xs text-muted">Loading organization structure...</div>
      ) : tab === 'departments' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {departments
            .filter((d) => !filterText.trim() || `${d.name} ${d.code || ''} ${d.description || ''}`.toLowerCase().includes(filterText.trim().toLowerCase()))
            .map((d) => (
            <div key={d.id} className="card p-5 space-y-3">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="font-semibold text-ink">{d.name}</h3>
                  <p className="text-[11px] text-muted font-mono">{d.code || 'NO-CODE'} • Head: {d.head_user_name || 'Unassigned'}</p>
                </div>
                <Badge variant={d.is_active ? 'active' : 'neutral'} size="sm">{d.is_active ? 'Active' : 'Inactive'}</Badge>
              </div>
              <p className="text-xs text-muted">{d.description || 'No description provided.'}</p>
              <div className="flex items-center justify-between pt-2 border-t border-line text-xs">
                <span className="text-muted">{d.employee_count} employees • {d.team_count} teams</span>
                <div className="flex gap-1">
                  <Button variant="ghost" size="sm" icon={Edit2} onClick={() => { setDeptForm({ name: d.name, code: d.code || '', description: d.description || '', head_user_id: d.head_user_id || '' }); setDeptModal(d); }} />
                  <Button variant="ghost" size="sm" icon={Trash2} onClick={() => handleDeleteDept(d)} />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : tab === 'teams' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {teams
            .filter((t) => !filterText.trim() || `${t.name} ${t.department_name || ''} ${t.description || ''}`.toLowerCase().includes(filterText.trim().toLowerCase()))
            .map((t) => (
            <div key={t.id} className="card p-5 space-y-3">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="font-semibold text-ink">{t.name}</h3>
                  <p className="text-[11px] text-muted">{t.department_name} • Lead: {t.team_lead_name || 'Unassigned'}</p>
                </div>
                <Badge variant={t.is_active ? 'active' : 'neutral'} size="sm">{t.member_count} members</Badge>
              </div>
              <p className="text-xs text-muted">{t.description || 'No team notes.'}</p>
              <div className="flex justify-end gap-1 pt-2 border-t border-line">
                <Button variant="ghost" size="sm" icon={Edit2} onClick={() => { setTeamForm({ department_id: t.department_id, name: t.name, team_lead_id: t.team_lead_id || '', description: t.description || '' }); setTeamModal(t); }} />
                <Button variant="ghost" size="sm" icon={Trash2} onClick={() => handleDeleteTeam(t)} />
              </div>
            </div>
          ))}
          {teams.length === 0 && <div className="card p-8 col-span-full text-center text-xs text-muted">No teams created yet. Click &quot;New Team&quot; above to add one.</div>}
        </div>
      ) : tab === 'hierarchy' ? (
        <div className="space-y-4">
          {(hierarchy.departments || []).map((dept) => (
            <div key={dept.id} className="card p-5 space-y-3">
              <div className="flex items-center gap-2 font-semibold text-sm text-ink">
                <GitBranch className="w-4 h-4 text-accent" />
                <span>{dept.name}</span>
                {dept.head && <Badge variant="info" size="sm">Head: {dept.head.full_name}</Badge>}
              </div>
              <div className="pl-5 border-l border-line space-y-3">
                {dept.teams.map((tm) => (
                  <div key={tm.id} className="p-3 rounded-xl bg-surface2/50 border border-line text-xs">
                    <div className="font-semibold text-ink flex items-center gap-2">
                      <Users className="w-3.5 h-3.5 text-accent" />
                      <span>{tm.name}</span>
                      {tm.team_lead && <span className="text-[11px] text-accent">Lead: {tm.team_lead.full_name}</span>}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {tm.members.map((m) => (
                        <span key={m.id} className="chip text-[11px]">{m.full_name} ({m.role})</span>
                      ))}
                      {tm.members.length === 0 && <span className="text-muted">No assigned members</span>}
                    </div>
                  </div>
                ))}
                {dept.unassigned_members.length > 0 && (
                  <div className="text-xs text-muted">
                    Direct Department Members:{' '}
                    {dept.unassigned_members.map((m) => m.full_name).join(', ')}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="card p-5">
            <h3 className="card-title !text-base mb-3">Department Weekly Performance</h3>
            <table className="w-full text-xs text-left">
              <thead><tr className="border-b border-line text-muted"><th className="py-2">Department</th><th className="py-2">Headcount</th><th className="py-2">Active</th><th className="py-2 text-right">Productivity</th></tr></thead>
              <tbody className="divide-y divide-dashed divide-line">
                {(perf.departments || []).map((d) => (
                  <tr key={d.department}><td className="py-2 font-medium">{d.department}</td><td className="py-2">{d.employees}</td><td className="py-2 font-mono">{formatDurationCompact(d.active_seconds)}</td><td className="py-2 text-right text-accent font-mono">{d.productivity_pct}%</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card p-5">
            <h3 className="card-title !text-base mb-3">Team Weekly Performance</h3>
            <table className="w-full text-xs text-left">
              <thead><tr className="border-b border-line text-muted"><th className="py-2">Team</th><th className="py-2">Employees</th><th className="py-2">Active</th><th className="py-2 text-right">Productivity</th></tr></thead>
              <tbody className="divide-y divide-dashed divide-line">
                {(perf.teams || []).map((t) => (
                  <tr key={`${t.department}-${t.team_name}`}><td className="py-2 font-medium">{t.team_name}</td><td className="py-2">{t.employees}</td><td className="py-2 font-mono">{formatDurationCompact(t.active_seconds)}</td><td className="py-2 text-right text-accent font-mono">{t.productivity_pct}%</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal isOpen={Boolean(deptModal)} onClose={() => setDeptModal(null)} title={deptModal === 'new' ? 'Create Department' : 'Edit Department'} maxWidth="max-w-md">
        <form onSubmit={handleSaveDept} className="space-y-3 text-xs">
          <input required placeholder="Department Name *" value={deptForm.name} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <input placeholder="Code (e.g. ENG)" value={deptForm.code} onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <select value={deptForm.head_user_id} onChange={(e) => setDeptForm({ ...deptForm, head_user_id: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
            <option value="">No Department Head Assigned</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.role})</option>)}
          </select>
          <textarea rows={2} placeholder="Description" value={deptForm.description} onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={() => setDeptModal(null)}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm">Save</Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={Boolean(teamModal)} onClose={() => setTeamModal(null)} title={teamModal === 'new' ? 'Create Team' : 'Edit Team'} maxWidth="max-w-md">
        <form onSubmit={handleSaveTeam} className="space-y-3 text-xs">
          <select required value={teamForm.department_id} onChange={(e) => setTeamForm({ ...teamForm, department_id: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
            <option value="">Select Department *</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <input required placeholder="Team Name *" value={teamForm.name} onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <select value={teamForm.team_lead_id} onChange={(e) => setTeamForm({ ...teamForm, team_lead_id: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
            <option value="">No Team Lead Assigned</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.role})</option>)}
          </select>
          <textarea rows={2} placeholder="Description" value={teamForm.description} onChange={(e) => setTeamForm({ ...teamForm, description: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={() => setTeamModal(null)}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm">Save</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default AdminOrganizationPage;
