import { useState, useEffect, useCallback } from 'react';
import { Megaphone, Send, Trash2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import {
  fetchAdminNotifications,
  createAdminNotification,
  deactivateAdminNotification,
  fetchDepartments,
} from '../lib/adminService';
import { formatDateTimeIST } from '../lib/userApprovalService';

export function AdminNotificationsPage() {
  const [list, setList] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [form, setForm] = useState({
    title: '',
    message: '',
    category: 'announcement',
    priority: 'normal',
    target_scope: 'all',
    target_value: '',
  });
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [nRes, dRes] = await Promise.all([
        fetchAdminNotifications(),
        fetchDepartments().catch(() => ({ data: [] })),
      ]);
      setList(nRes?.data || []);
      setDepartments(dRes?.data || []);
    } catch (err) {
      setError(err?.message || 'Failed to load broadcasts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchAdminNotifications(),
      fetchDepartments().catch(() => ({ data: [] })),
    ])
      .then(([nRes, dRes]) => {
        if (cancelled) return;
        setList(nRes?.data || []);
        setDepartments(dRes?.data || []);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load broadcasts.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  const handleSend = async (e) => {
    e.preventDefault();
    setSending(true);
    setError('');
    setNotice('');
    try {
      await createAdminNotification({
        ...form,
        target_value: form.target_scope === 'all' ? null : form.target_value,
      });
      setForm({ title: '', message: '', category: 'announcement', priority: 'normal', target_scope: 'all', target_value: '' });
      setNotice('Notification broadcast sent to target recipients.');
      loadAll();
    } catch (err) {
      setError(err?.message || 'Failed to broadcast notification.');
    } finally {
      setSending(false);
    }
  };

  const handleDeactivate = async (id) => {
    try {
      await deactivateAdminNotification(id);
      loadAll();
    } catch (err) {
      setError(err?.message || 'Failed to deactivate notification.');
    }
  };

  return (
    <div className="space-y-5 text-ink">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold font-display flex items-center gap-2">
          <Megaphone className="w-6 h-6 text-accent" />
          Notifications & Broadcast Center
        </h1>
        <p className="text-xs text-muted mt-0.5">Send organization announcements, shift/policy updates, and security alerts</p>
      </div>

      {notice && <div className="p-3 rounded-xl bg-good/10 border border-good/30 text-good text-xs flex items-center gap-2"><CheckCircle2 className="w-4 h-4" />{notice}</div>}
      {error && <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2"><AlertCircle className="w-4 h-4" />{error}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <form onSubmit={handleSend} className="card p-5 space-y-3 text-xs">
          <h2 className="card-title !text-base">New Broadcast</h2>
          <input required placeholder="Title *" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <textarea required rows={4} placeholder="Broadcast message *" value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <div className="grid grid-cols-2 gap-2">
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="bg-surface2 border border-line rounded-lg px-2.5 py-2 text-ink">
              <option value="announcement">Announcement</option>
              <option value="shift_update">Shift Update</option>
              <option value="policy_change">Policy Change</option>
              <option value="idle_rule">Idle Rule</option>
              <option value="security">Security Alert</option>
            </select>
            <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className="bg-surface2 border border-line rounded-lg px-2.5 py-2 text-ink">
              <option value="low">Low Priority</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="critical">Critical</option>
            </select>
          </div>
          <select value={form.target_scope} onChange={(e) => setForm({ ...form, target_scope: e.target.value, target_value: '' })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
            <option value="all">All Employees</option>
            <option value="role">Specific Role</option>
            <option value="department">Specific Department</option>
          </select>
          {form.target_scope === 'role' && (
            <select required value={form.target_value} onChange={(e) => setForm({ ...form, target_value: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
              <option value="">Select Role</option>
              {['employee', 'team_lead', 'hr', 'manager', 'admin'].map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          )}
          {form.target_scope === 'department' && (
            <select required value={form.target_value} onChange={(e) => setForm({ ...form, target_value: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
              <option value="">Select Department</option>
              {departments.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
            </select>
          )}
          <Button type="submit" variant="primary" size="sm" icon={Send} disabled={sending} className="w-full">
            {sending ? 'Sending...' : 'Publish Broadcast'}
          </Button>
        </form>

        <div className="card p-5 lg:col-span-2 space-y-3">
          <h2 className="card-title !text-base">Published Broadcasts & Read Tracking</h2>
          {loading ? <p className="text-xs text-muted">Loading...</p> : list.map((n) => (
            <div key={n.id} className="p-3.5 rounded-xl bg-surface2/60 border border-line text-xs flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-ink">{n.title}</span>
                  <Badge variant={n.priority === 'critical' ? 'warning' : n.priority === 'high' ? 'warn' : 'info'} size="sm">{n.priority}</Badge>
                  {!n.is_active && <Badge variant="neutral" size="sm">Inactive</Badge>}
                </div>
                <p className="text-muted mt-1">{n.message}</p>
                <p className="text-[11px] text-muted mt-1">Scope: {n.target_scope}{n.target_value ? ` (${n.target_value})` : ''} • Reads: {n.read_count} • {formatDateTimeIST(n.created_at)}</p>
              </div>
              {n.is_active && <Button variant="ghost" size="sm" icon={Trash2} onClick={() => handleDeactivate(n.id)} />}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default AdminNotificationsPage;
