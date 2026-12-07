import { useState, useEffect, useCallback } from 'react';
import { CalendarDays, Clock, Plus, Trash2, Edit2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import {
  fetchShifts,
  createShift,
  updateShift,
  deleteShift,
  fetchHolidays,
  createHoliday,
  deleteHoliday,
  fetchDepartments,
} from '../lib/adminService';

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export function AdminShiftsPage() {
  const [shifts, setShifts] = useState([]);
  const [holidays, setHolidays] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [shiftModal, setShiftModal] = useState(null);
  const [shiftForm, setShiftForm] = useState({
    name: '',
    code: '',
    start_time: '09:30',
    end_time: '18:30',
    is_overnight: false,
    grace_minutes: 15,
    early_checkout_grace_minutes: 15,
    break_minutes: 60,
    work_days: ['mon', 'tue', 'wed', 'thu', 'fri'],
    is_default: false,
  });

  const [holidayModal, setHolidayModal] = useState(false);
  const [holidayForm, setHolidayForm] = useState({
    name: '',
    holiday_date: '',
    holiday_type: 'company',
    is_optional: false,
    description: '',
    department_id: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [sRes, hRes, dRes] = await Promise.all([
        fetchShifts(),
        fetchHolidays(),
        fetchDepartments().catch(() => ({ data: [] })),
      ]);
      setShifts(sRes?.data || []);
      setHolidays(hRes?.data || []);
      setDepartments(dRes?.data || []);
    } catch (err) {
      setError(err?.message || 'Failed to load shifts and holidays.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchShifts(),
      fetchHolidays(),
      fetchDepartments().catch(() => ({ data: [] })),
    ])
      .then(([sRes, hRes, dRes]) => {
        if (cancelled) return;
        setShifts(sRes?.data || []);
        setHolidays(hRes?.data || []);
        setDepartments(dRes?.data || []);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load shifts and holidays.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  const handleSaveShift = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const payload = { ...shiftForm, code: shiftForm.code || null };
      if (shiftModal === 'new') await createShift(payload);
      else await updateShift(shiftModal.id, payload);
      setShiftModal(null);
      setNotice('Shift schedule saved.');
      loadData();
    } catch (err) {
      setError(err?.message || 'Failed to save shift.');
    }
  };

  const handleDeleteShift = async (s) => {
    try {
      await deleteShift(s.id);
      setNotice(`Deleted shift ${s.name}.`);
      loadData();
    } catch (err) {
      setError(err?.message || 'Failed to delete shift.');
    }
  };

  const handleCreateHoliday = async (e) => {
    e.preventDefault();
    try {
      await createHoliday({ ...holidayForm, department_id: holidayForm.department_id || null });
      setHolidayModal(false);
      setHolidayForm({ name: '', holiday_date: '', holiday_type: 'company', is_optional: false, description: '', department_id: '' });
      setNotice('Holiday added.');
      loadData();
    } catch (err) {
      setError(err?.message || 'Failed to create holiday.');
    }
  };

  const handleDeleteHoliday = async (id) => {
    try {
      await deleteHoliday(id);
      setNotice('Holiday deleted.');
      loadData();
    } catch (err) {
      setError(err?.message || 'Failed to delete holiday.');
    }
  };

  const toggleDay = (d) => {
    setShiftForm((prev) => ({
      ...prev,
      work_days: prev.work_days.includes(d)
        ? prev.work_days.filter((x) => x !== d)
        : [...prev.work_days, d],
    }));
  };

  return (
    <div className="space-y-5 text-ink">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display flex items-center gap-2">
            <CalendarDays className="w-6 h-6 text-accent" />
            Shift Schedules & Holiday Calendar
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Define shifts, grace thresholds, overnight flags, weekly work days, and company holidays
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" icon={Plus} onClick={() => setHolidayModal(true)}>Add Holiday</Button>
          <Button
            variant="primary"
            size="sm"
            icon={Plus}
            onClick={() => {
              setShiftForm({ name: '', code: '', start_time: '09:30', end_time: '18:30', is_overnight: false, grace_minutes: 15, early_checkout_grace_minutes: 15, break_minutes: 60, work_days: ['mon', 'tue', 'wed', 'thu', 'fri'], is_default: false });
              setShiftModal('new');
            }}
          >
            Create Shift
          </Button>
        </div>
      </div>

      {notice && <div className="p-3 rounded-xl bg-good/10 border border-good/30 text-good text-xs flex items-center gap-2"><CheckCircle2 className="w-4 h-4" />{notice}</div>}
      {error && <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2"><AlertCircle className="w-4 h-4" />{error}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="card p-5 space-y-3">
          <h2 className="card-title !text-base flex items-center gap-2"><Clock className="w-4 h-4 text-accent" />Work Shifts</h2>
          {loading ? <p className="text-xs text-muted">Loading shifts...</p> : shifts.map((s) => (
            <div key={s.id} className="p-3.5 rounded-xl bg-surface2/60 border border-line flex items-start justify-between gap-3 text-xs">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-ink">{s.name}</span>
                  {s.is_default && <Badge variant="active" size="sm">Default</Badge>}
                  {s.is_overnight && <Badge variant="info" size="sm">Overnight</Badge>}
                </div>
                <p className="text-muted mt-1 font-mono">{s.start_time} – {s.end_time} • Grace: +{s.grace_minutes}m / -{s.early_checkout_grace_minutes}m • Break: {s.break_minutes}m</p>
                <p className="text-[11px] text-muted mt-0.5 uppercase">Days: {(s.work_days || []).join(', ')} • {s.employee_count} employees</p>
              </div>
              <div className="flex gap-1">
                <Button variant="ghost" size="sm" icon={Edit2} onClick={() => { setShiftForm({ ...s, code: s.code || '' }); setShiftModal(s); }} />
                {!s.is_default && <Button variant="ghost" size="sm" icon={Trash2} onClick={() => handleDeleteShift(s)} />}
              </div>
            </div>
          ))}
        </div>

        <div className="card p-5 space-y-3">
          <h2 className="card-title !text-base">Holiday Calendar</h2>
          {holidays.map((h) => (
            <div key={h.id} className="p-3.5 rounded-xl bg-surface2/60 border border-line flex items-center justify-between text-xs">
              <div>
                <div className="font-semibold text-ink">{h.name}</div>
                <div className="text-[11px] text-muted font-mono">{h.holiday_date} • {h.holiday_type} • {h.department_name} {h.is_optional ? '(Optional)' : ''}</div>
              </div>
              <Button variant="ghost" size="sm" icon={Trash2} onClick={() => handleDeleteHoliday(h.id)} />
            </div>
          ))}
          {holidays.length === 0 && <p className="text-xs text-muted py-6 text-center">No holidays configured yet.</p>}
        </div>
      </div>

      <Modal isOpen={Boolean(shiftModal)} onClose={() => setShiftModal(null)} title={shiftModal === 'new' ? 'Create Shift' : 'Edit Shift'} maxWidth="max-w-md">
        <form onSubmit={handleSaveShift} className="space-y-3 text-xs">
          <input required placeholder="Shift Name *" value={shiftForm.name} onChange={(e) => setShiftForm({ ...shiftForm, name: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <input placeholder="Shift Code (e.g. NIGHT-01)" value={shiftForm.code} onChange={(e) => setShiftForm({ ...shiftForm, code: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <div className="grid grid-cols-2 gap-2">
            <div><label className="text-muted block mb-1">Start (HH:MM)</label><input required value={shiftForm.start_time} onChange={(e) => setShiftForm({ ...shiftForm, start_time: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" /></div>
            <div><label className="text-muted block mb-1">End (HH:MM)</label><input required value={shiftForm.end_time} onChange={(e) => setShiftForm({ ...shiftForm, end_time: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" /></div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div><label className="text-muted block mb-1">Late Grace (m)</label><input type="number" min={0} max={180} value={shiftForm.grace_minutes} onChange={(e) => setShiftForm({ ...shiftForm, grace_minutes: Number(e.target.value) })} className="w-full bg-surface2 border border-line rounded-lg px-2 py-2 text-ink" /></div>
            <div><label className="text-muted block mb-1">Early Grace (m)</label><input type="number" min={0} max={180} value={shiftForm.early_checkout_grace_minutes} onChange={(e) => setShiftForm({ ...shiftForm, early_checkout_grace_minutes: Number(e.target.value) })} className="w-full bg-surface2 border border-line rounded-lg px-2 py-2 text-ink" /></div>
            <div><label className="text-muted block mb-1">Break (m)</label><input type="number" min={0} max={240} value={shiftForm.break_minutes} onChange={(e) => setShiftForm({ ...shiftForm, break_minutes: Number(e.target.value) })} className="w-full bg-surface2 border border-line rounded-lg px-2 py-2 text-ink" /></div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((d) => (
              <button key={d} type="button" onClick={() => toggleDay(d)} className={`px-2.5 py-1 rounded-full uppercase border cursor-pointer ${shiftForm.work_days.includes(d) ? 'bg-accent text-on-accent font-semibold border-accent' : 'bg-surface2 text-muted border-line'}`}>{d}</button>
            ))}
          </div>
          <div className="flex gap-4">
            <label className="flex items-center gap-2"><input type="checkbox" checked={shiftForm.is_overnight} onChange={(e) => setShiftForm({ ...shiftForm, is_overnight: e.target.checked })} /> Overnight Shift</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={shiftForm.is_default} onChange={(e) => setShiftForm({ ...shiftForm, is_default: e.target.checked })} /> Set as Default</label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={() => setShiftModal(null)}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm">Save Shift</Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={holidayModal} onClose={() => setHolidayModal(false)} title="Add Company Holiday" maxWidth="max-w-md">
        <form onSubmit={handleCreateHoliday} className="space-y-3 text-xs">
          <input required placeholder="Holiday Name *" value={holidayForm.name} onChange={(e) => setHolidayForm({ ...holidayForm, name: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <input required type="date" value={holidayForm.holiday_date} onChange={(e) => setHolidayForm({ ...holidayForm, holiday_date: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <select value={holidayForm.holiday_type} onChange={(e) => setHolidayForm({ ...holidayForm, holiday_type: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
            <option value="company">Company Holiday</option>
            <option value="national">National Holiday</option>
            <option value="regional">Regional Holiday</option>
            <option value="optional">Optional Holiday</option>
          </select>
          <select value={holidayForm.department_id} onChange={(e) => setHolidayForm({ ...holidayForm, department_id: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
            <option value="">All Departments</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={() => setHolidayModal(false)}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm">Add Holiday</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default AdminShiftsPage;
