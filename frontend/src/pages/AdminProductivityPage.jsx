import { useState, useEffect, useCallback } from 'react';
import { TrendingUp, Plus, Trash2, AlertCircle, Info } from 'lucide-react';
import { Button } from '../components/common/Button';
import { Modal } from '../components/common/Modal';
import {
  fetchProductivityReport,
  fetchProductivityRules,
  createProductivityRule,
  updateProductivityRule,
  deleteProductivityRule,
  formatDurationCompact,
} from '../lib/adminService';
import { getLocalTodayDateString } from '../lib/attendanceService';

export function AdminProductivityPage() {
  const [periodType, setPeriodType] = useState('weekly');
  const [targetDate, setTargetDate] = useState(getLocalTodayDateString());
  const [tab, setTab] = useState('comparison');
  const [report, setReport] = useState(null);
  const [rules, setRules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [ruleModal, setRuleModal] = useState(false);
  const [ruleForm, setRuleForm] = useState({ pattern: '', match_type: 'domain', category: 'productive', notes: '' });

  const fetchProdBundle = useCallback(async () => {
    const [rep, ruleRes] = await Promise.all([
      fetchProductivityReport({ period_type: periodType, date: targetDate }),
      fetchProductivityRules(),
    ]);
    return { rep, ruleRes };
  }, [periodType, targetDate]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { rep, ruleRes } = await fetchProdBundle();
      setReport(rep);
      setRules(ruleRes?.data || []);
    } catch (err) {
      setError(err?.message || 'Failed to load productivity metrics.');
    } finally {
      setLoading(false);
    }
  }, [fetchProdBundle]);

  useEffect(() => {
    let cancelled = false;
    fetchProdBundle()
      .then(({ rep, ruleRes }) => {
        if (cancelled) return;
        setReport(rep);
        setRules(ruleRes?.data || []);
        setError('');
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load productivity metrics.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [fetchProdBundle]);

  const handleAddRule = async (e) => {
    e.preventDefault();
    try {
      await createProductivityRule(ruleForm);
      setRuleModal(false);
      setRuleForm({ pattern: '', match_type: 'domain', category: 'productive', notes: '' });
      loadData();
    } catch (err) {
      setError(err?.message || 'Failed to add rule.');
    }
  };

  const handleChangeCategory = async (rule, category) => {
    try {
      await updateProductivityRule(rule.id, { category });
      loadData();
    } catch (err) {
      setError(err?.message || 'Failed to update rule.');
    }
  };

  const handleDeleteRule = async (id) => {
    try {
      await deleteProductivityRule(id);
      loadData();
    } catch (err) {
      setError(err?.message || 'Failed to delete rule.');
    }
  };

  return (
    <div className="space-y-5 text-ink">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display flex items-center gap-2">
            <TrendingUp className="w-6 h-6 text-accent" />
            Productivity & Activity Classification
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Compare employee, department, and team productivity using configurable MySQL application & website rules
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {['daily', 'weekly', 'monthly'].map((p) => (
            <button key={p} type="button" onClick={() => setPeriodType(p)} className={`px-3 py-1.5 rounded-full border capitalize cursor-pointer ${periodType === p ? 'bg-accent text-on-accent font-semibold border-accent' : 'bg-surface2 text-muted border-line'}`}>
              {p}
            </button>
          ))}
          <input type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 text-ink" />
          <Button variant="primary" size="sm" icon={Plus} onClick={() => setRuleModal(true)}>Add Classification Rule</Button>
        </div>
      </div>

      {report?.methodology && (
        <div className="p-3.5 rounded-xl bg-accent/10 border border-accent/25 text-xs flex items-start gap-2.5">
          <Info className="w-4 h-4 text-accent shrink-0 mt-0.5" />
          <div>
            <strong className="text-ink">Methodology:</strong> <span className="text-muted">{report.methodology}</span>
          </div>
        </div>
      )}

      {error && <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2"><AlertCircle className="w-4 h-4" />{error}</div>}

      <div className="flex gap-2">
        {[
          { key: 'comparison', label: 'Employee & Org Comparison' },
          { key: 'rules', label: `Configurable Rules (${rules.length})` },
        ].map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key)} className={`px-4 py-1.5 rounded-full text-xs border cursor-pointer ${tab === t.key ? 'bg-accent text-on-accent font-semibold border-accent' : 'bg-surface2 text-muted border-line'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="card p-10 text-center text-xs text-muted">Loading productivity analytics...</div>
      ) : tab === 'comparison' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="card p-5">
              <h3 className="card-title !text-base mb-3">Department Comparison</h3>
              <div className="space-y-3 text-xs">
                {(report?.departments || []).map((d) => (
                  <div key={d.department} className="space-y-1">
                    <div className="flex justify-between">
                      <span className="font-semibold">{d.department} ({d.employees})</span>
                      <span className="font-mono text-accent">{d.productivity_pct}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-surface2 overflow-hidden">
                      <div className="h-full bg-accent rounded-full" style={{ width: `${d.productivity_pct}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="card p-5">
              <h3 className="card-title !text-base mb-3">Team Comparison</h3>
              <div className="space-y-3 text-xs">
                {(report?.teams || []).map((t) => (
                  <div key={`${t.department}-${t.team_name}`} className="space-y-1">
                    <div className="flex justify-between">
                      <span className="font-semibold">{t.team_name} ({t.department})</span>
                      <span className="font-mono text-good">{t.productivity_pct}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-surface2 overflow-hidden">
                      <div className="h-full bg-good rounded-full" style={{ width: `${t.productivity_pct}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="card p-5 overflow-x-auto">
            <h3 className="card-title !text-base mb-3">Employee Productivity Comparison ({report?.period_start} to {report?.period_end})</h3>
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-line text-muted uppercase text-[10px]"><th className="py-2 px-3">Employee</th><th className="py-2 px-3">Productive</th><th className="py-2 px-3">Unproductive</th><th className="py-2 px-3">Neutral</th><th className="py-2 px-3">Idle</th><th className="py-2 px-3 text-right">Productivity</th></tr></thead>
              <tbody className="divide-y divide-dashed divide-line">
                {(report?.employees || []).map((e) => (
                  <tr key={e.user_id} className="hover:bg-surface-hover transition-colors">
                    <td className="py-2.5 px-3"><div className="font-semibold">{e.employee_name}</div><div className="text-[11px] text-muted">{e.department} • {e.team_name}</div></td>
                    <td className="py-2.5 px-3 font-mono text-good">{formatDurationCompact(e.productive_seconds)}</td>
                    <td className="py-2.5 px-3 font-mono text-bad">{formatDurationCompact(e.unproductive_seconds)}</td>
                    <td className="py-2.5 px-3 font-mono text-muted">{formatDurationCompact(e.neutral_seconds)}</td>
                    <td className="py-2.5 px-3 font-mono text-warn">{formatDurationCompact(e.idle_seconds)}</td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-accent">{e.productivity_pct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="card p-5 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-line text-muted uppercase text-[10px]"><th className="py-2 px-3">Type</th><th className="py-2 px-3">App / Domain Pattern</th><th className="py-2 px-3">Category</th><th className="py-2 px-3">Notes</th><th className="py-2 px-3 text-right">Actions</th></tr></thead>
            <tbody className="divide-y divide-dashed divide-line">
              {rules.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 px-3 uppercase font-mono text-[11px]">{r.match_type}</td>
                  <td className="py-2 px-3 font-semibold">{r.pattern}</td>
                  <td className="py-2 px-3">
                    <select value={r.category} onChange={(e) => handleChangeCategory(r, e.target.value)} className="bg-surface2 border border-line rounded-lg px-2 py-1 text-ink">
                      <option value="productive">Productive</option>
                      <option value="neutral">Neutral</option>
                      <option value="unproductive">Unproductive</option>
                    </select>
                  </td>
                  <td className="py-2 px-3 text-muted">{r.notes || '—'}</td>
                  <td className="py-2 px-3 text-right">
                    <Button variant="ghost" size="sm" icon={Trash2} onClick={() => handleDeleteRule(r.id)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal isOpen={ruleModal} onClose={() => setRuleModal(false)} title="Add Application / Website Productivity Rule" maxWidth="max-w-md">
        <form onSubmit={handleAddRule} className="space-y-3 text-xs">
          <select value={ruleForm.match_type} onChange={(e) => setRuleForm({ ...ruleForm, match_type: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
            <option value="domain">Website Domain (e.g. figma.com)</option>
            <option value="app">Application Name (e.g. vs code)</option>
          </select>
          <input required placeholder="Domain or app name pattern *" value={ruleForm.pattern} onChange={(e) => setRuleForm({ ...ruleForm, pattern: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <select value={ruleForm.category} onChange={(e) => setRuleForm({ ...ruleForm, category: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
            <option value="productive">Productive</option>
            <option value="neutral">Neutral</option>
            <option value="unproductive">Unproductive</option>
          </select>
          <input placeholder="Notes (optional)" value={ruleForm.notes} onChange={(e) => setRuleForm({ ...ruleForm, notes: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setRuleModal(false)}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm">Save Rule</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default AdminProductivityPage;
