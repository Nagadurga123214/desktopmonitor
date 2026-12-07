import { useState, useEffect } from 'react';
import { ShieldCheck, Save, AlertCircle, CheckCircle2, Lock } from 'lucide-react';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { useAuth } from '../context/useAuth';
import { ROLES, normalizeRole } from '../lib/roleUtils';
import { fetchRbacMatrix, updateRolePermissions } from '../lib/adminService';

const SUPER_ADMIN_ONLY_PERMISSIONS = new Set(['admins.manage', 'system.health']);

export function AdminRbacPage() {
  const { user, profile } = useAuth();
  const isSuperAdmin = normalizeRole(profile?.role || user?.role) === ROLES.SUPER_ADMIN;
  const [matrix, setMatrix] = useState({ roles: [], permissions: [] });
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [draftPerms, setDraftPerms] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchRbacMatrix()
      .then((res) => {
        if (cancelled) return;
        const safe = res || { roles: [], permissions: [] };
        setMatrix(safe);
        const firstRole = (safe.roles || [])[0];
        if (firstRole) {
          setSelectedRoleId(firstRole.id);
          setDraftPerms({ ...(firstRole.permissions || {}) });
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load RBAC permission matrix.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  const activeRole = matrix.roles.find((r) => r.id === selectedRoleId) || matrix.roles[0];
  const isRoleLocked = Boolean(activeRole && activeRole.name === 'super_admin' && !isSuperAdmin);

  const handleSelectRole = (r) => {
    setSelectedRoleId(r.id);
    setDraftPerms({ ...(r.permissions || {}) });
    setNotice('');
    setError('');
  };

  const handleSave = async () => {
    if (!activeRole) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const updated = await updateRolePermissions(activeRole.id, draftPerms);
      setMatrix(updated);
      setNotice(`Saved permissions for ${activeRole.display_name}.`);
    } catch (err) {
      setError(err?.message || 'Failed to update role permissions.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5 text-ink">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-accent" />
            Role & Permission Management (RBAC)
          </h1>
          <p className="text-xs text-muted mt-0.5">Configure MySQL permission matrix across Super Admin, Admin, Manager, HR, Team Lead & Employee</p>
        </div>
        {activeRole && !isRoleLocked && (
          <Button variant="primary" size="sm" icon={Save} onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : `Save ${activeRole.display_name}`}
          </Button>
        )}
      </div>

      {notice && <div className="p-3 rounded-xl bg-good/10 border border-good/30 text-good text-xs flex items-center gap-2"><CheckCircle2 className="w-4 h-4" />{notice}</div>}
      {error && <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2"><AlertCircle className="w-4 h-4" />{error}</div>}
      {isRoleLocked && (
        <div className="p-3 rounded-xl bg-warn/10 border border-warn/30 text-warn text-xs flex items-center gap-2">
          <Lock className="w-4 h-4 shrink-0" />
          <span>Super Administrator permissions and privileged capability grants are read-only for regular Administrators.</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {(matrix.roles || []).map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => handleSelectRole(r)}
            className={`px-4 py-2 rounded-full text-xs border cursor-pointer flex items-center gap-2 ${activeRole?.id === r.id ? 'bg-accent text-on-accent font-semibold border-accent' : 'bg-surface2 text-muted border-line hover:text-ink'}`}
          >
            <span>{r.display_name}</span>
            <Badge variant="neutral" size="sm">{r.user_count}</Badge>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="card p-10 text-center text-xs text-muted">Loading RBAC matrix...</div>
      ) : activeRole && (
        <div className="card p-5 space-y-4">
          <div className="text-xs text-muted">{activeRole.description}</div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {(matrix.permissions || []).map((p) => {
              const isPermLocked = isRoleLocked || (!isSuperAdmin && SUPER_ADMIN_ONLY_PERMISSIONS.has(p.code));
              return (
                <label key={p.code} className={`p-3 rounded-xl bg-surface2/60 border border-line flex items-start justify-between gap-3 text-xs ${isPermLocked ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'}`}>
                  <div>
                    <div className="font-semibold text-ink flex items-center gap-1.5 flex-wrap">
                      <span>{p.module}: <span className="text-accent uppercase">{p.action}</span></span>
                      {SUPER_ADMIN_ONLY_PERMISSIONS.has(p.code) && (
                        <Badge variant="warn" size="sm">Super Admin Only</Badge>
                      )}
                    </div>
                    <div className="text-[11px] text-muted mt-0.5">{p.description}</div>
                    <div className="text-[10px] text-muted font-mono mt-1">{p.code}</div>
                  </div>
                  <input
                    type="checkbox"
                    disabled={isPermLocked}
                    checked={Boolean(draftPerms[p.code])}
                    onChange={(e) => setDraftPerms((prev) => ({ ...prev, [p.code]: e.target.checked }))}
                    className="accent-accent mt-1"
                  />
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export default AdminRbacPage;
