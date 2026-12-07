import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Save,
  Check,
  AlertCircle,
  RefreshCw,
  Lock,
  Edit2,
  X,
  KeyRound,
} from 'lucide-react';
import { Button } from '../components/common/Button';
import { useAuth } from '../context/useAuth';
import { apiRequest } from '../services/apiClient';
import { isAdminOrSuperAdmin } from '../lib/roleUtils';
import {
  fetchOrganizationSettings,
  updateOrganizationSettings,
  updateBranding,
  uploadBrandingLogo,
  resetBrandingLogo,
} from '../lib/adminService';
import { fetchPublicBranding, notifyBrandingUpdated } from '../lib/brandingService';

export function SettingsPage() {
  const { user, profile, loading: authLoading } = useAuth();
  const isAdmin = isAdminOrSuperAdmin(profile?.role);
  const [activeTab, setActiveTab] = useState('monitoring');

  // Organization Settings & Branding State
  const [orgSettings, setOrgSettings] = useState(null);
  const [branding, setBranding] = useState({ organization_name: '', company_tagline: '', accent_color: '#14532D', resolved_logo_url: null, has_custom_logo: false });
  const [orgNotice, setOrgNotice] = useState('');
  const [orgError, setOrgError] = useState('');
  const [savingOrg, setSavingOrg] = useState(false);

  // Loading & Error States
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // View / Edit Mode (Default: View Mode)
  const [isEditing, setIsEditing] = useState(false);

  // Settings State: dbSettings holds the pristine server snapshot; settings is the working copy
  const [dbSettings, setDbSettings] = useState(null);
  const [settings, setSettings] = useState(null);

  // Password Confirmation Modal State
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [verifyingPassword, setVerifyingPassword] = useState(false);

  // Load settings on mount
  useEffect(() => {
    let isCancelled = false;

    async function loadInitialSettings() {
      try {
        const [data, orgRes, brandRes] = await Promise.all([
          apiRequest('/settings/monitor'),
          isAdmin ? fetchOrganizationSettings().catch(() => null) : Promise.resolve(null),
          fetchPublicBranding().catch(() => null),
        ]);

        if (!isCancelled && data) {
          setDbSettings(data);
          setSettings(data);
        }
        if (!isCancelled && orgRes) setOrgSettings(orgRes);
        if (!isCancelled && brandRes) setBranding(brandRes);
      } catch (err) {
        console.error('Failed to load monitor settings:', err);

        if (!isCancelled) {
          setFetchError(err.message || 'Failed to load monitoring settings.');
          setDbSettings(null);
          setSettings(null);
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    }

    loadInitialSettings();

    return () => {
      isCancelled = true;
    };
  }, [isAdmin]);

  // Explicit refetch for Retry button
  const handleRetry = useCallback(async () => {
    try {
      setLoading(true);
      setFetchError('');
      setErrorMsg('');

      const data = await apiRequest('/settings/monitor');
      if (data) {
        setDbSettings(data);
        setSettings(data);
      }
    } catch (err) {
      console.error('Failed to load monitor settings:', err);
      setFetchError(err.message || 'Failed to load monitoring settings.');
      setDbSettings(null);
      setSettings(null);
    } finally {
      setLoading(false);
    }
  }, []);

  // Dropdown Robustness: include current value if outside fixed option list
  const screenshotOptions = useMemo(() => {
    const base = [1, 5, 10, 15, 30];
    const val = settings?.screenshot_interval_minutes;
    if (val && !base.includes(val)) {
      base.push(val);
      base.sort((a, b) => a - b);
    }
    return base;
  }, [settings?.screenshot_interval_minutes]);

  const idleOptions = useMemo(() => {
    const base = [5, 10, 15];
    const val = settings?.idle_threshold_minutes;
    if (val && !base.includes(val)) {
      base.push(val);
      base.sort((a, b) => a - b);
    }
    return base;
  }, [settings?.idle_threshold_minutes]);

  // Enter Edit Mode (Admin only)
  const handleStartEdit = () => {
    if (!isAdmin) return;
    setIsEditing(true);
    setErrorMsg('');
  };

  // Cancel Edit Mode: discard changes, restore DB values, return to view mode
  const handleCancelEdit = () => {
    if (dbSettings) {
      setSettings({ ...dbSettings });
    }
    setIsEditing(false);
    setErrorMsg('');
  };

  // Close Password Modal: remain in edit mode with current edited values
  const handleClosePasswordModal = () => {
    setShowPasswordModal(false);
    setPassword('');
    setPasswordError('');
  };

  // Client-side validation before opening password confirmation modal
  const handleSaveClick = () => {
    if (!isAdmin || !isEditing || !settings || !dbSettings) return;

    const screenshotVal = Number(settings.screenshot_interval_minutes);
    const idleVal = Number(settings.idle_threshold_minutes);
    const stage1Val = Number(settings.stage1_alert_minutes);
    const stage2Val = Number(settings.stage2_alert_minutes);

    // 1. Positive finite numbers
    if (
      !Number.isFinite(screenshotVal) || screenshotVal <= 0 ||
      !Number.isFinite(idleVal) || idleVal <= 0 ||
      !Number.isFinite(stage1Val) || stage1Val <= 0 ||
      !Number.isFinite(stage2Val) || stage2Val <= 0
    ) {
      setErrorMsg('All time values must be positive numbers.');
      return;
    }

    // 2. Ranges: Screenshot 1-30, Idle 1-60
    if (screenshotVal < 1 || screenshotVal > 30) {
      setErrorMsg('Screenshot interval must be between 1 and 30 minutes.');
      return;
    }

    if (idleVal < 1 || idleVal > 60) {
      setErrorMsg('Idle approval threshold must be between 1 and 60 minutes.');
      return;
    }

    // 3. Stage 1 >= Idle threshold
    if (stage1Val < idleVal) {
      setErrorMsg('Stage 1 alert delay must be greater than or equal to idle approval threshold.');
      return;
    }

    // 4. Stage 2 > Stage 1 (strictly greater)
    if (stage2Val <= stage1Val) {
      setErrorMsg('Stage 2 alert delay must be strictly greater than Stage 1 alert delay.');
      return;
    }

    // 5. No-changes check: do not open modal if nothing was modified
    const hasChanges =
      screenshotVal !== Number(dbSettings.screenshot_interval_minutes) ||
      idleVal !== Number(dbSettings.idle_threshold_minutes) ||
      Boolean(settings.idle_approval_required) !== Boolean(dbSettings.idle_approval_required) ||
      String(settings.idle_approvers) !== String(dbSettings.idle_approvers) ||
      stage1Val !== Number(dbSettings.stage1_alert_minutes) ||
      stage2Val !== Number(dbSettings.stage2_alert_minutes) ||
      Boolean(settings.stage2_notify_employee) !== Boolean(dbSettings.stage2_notify_employee) ||
      Boolean(settings.stage2_cc_manager) !== Boolean(dbSettings.stage2_cc_manager) ||
      Boolean(settings.stage2_cc_hr) !== Boolean(dbSettings.stage2_cc_hr) ||
      Boolean(settings.stage2_cc_admin) !== Boolean(dbSettings.stage2_cc_admin) ||
      Boolean(settings.app_tracking_enabled) !== Boolean(dbSettings.app_tracking_enabled) ||
      Boolean(settings.blur_screenshots) !== Boolean(dbSettings.blur_screenshots) ||
      Boolean(settings.screenshots_enabled) !== Boolean(dbSettings.screenshots_enabled) ||
      Number(settings.screenshot_retention_days || 30) !== Number(dbSettings.screenshot_retention_days || 30);

    if (!hasChanges) {
      setErrorMsg('No changes to save.');
      return;
    }

    // Validation passed and changes detected: open confirmation modal
    setErrorMsg('');
    setPassword('');
    setPasswordError('');
    setShowPasswordModal(true);
  };

  // Confirm the administrator password and save settings through FastAPI.
  const handleConfirmPasswordAndSave = async (e) => {
    if (e) e.preventDefault();
    if (!password || verifyingPassword || !settings) return;

    try {
      setVerifyingPassword(true);
      setPasswordError('');
      setSaving(true);

      const updatePayload = {
        current_password: password,
        screenshot_interval_minutes: Number(settings.screenshot_interval_minutes),
        idle_threshold_minutes: Number(settings.idle_threshold_minutes),
        idle_approval_required: Boolean(settings.idle_approval_required),
        idle_approvers: settings.idle_approvers,
        stage1_alert_minutes: Number(settings.stage1_alert_minutes),
        stage2_alert_minutes: Number(settings.stage2_alert_minutes),
        stage2_notify_employee: Boolean(settings.stage2_notify_employee),
        stage2_cc_manager: Boolean(settings.stage2_cc_manager),
        stage2_cc_hr: Boolean(settings.stage2_cc_hr),
        stage2_cc_admin: Boolean(settings.stage2_cc_admin),
        app_tracking_enabled: Boolean(settings.app_tracking_enabled),
        blur_screenshots: Boolean(settings.blur_screenshots),
        screenshot_retention_days: Number(settings.screenshot_retention_days || 30),
        screenshots_enabled: settings.screenshots_enabled !== false,
      };

      const updatedSettings = await apiRequest('/settings/monitor', {
        method: 'PUT',
        body: JSON.stringify(updatePayload),
      });

      // Clear the password after the API confirms the update.
      setPassword('');

      // Update local Electron capture cadence if present.
      if (window.screenshotAPI?.setInterval) {
        window.screenshotAPI.setInterval(
          Number(updatedSettings.screenshot_interval_minutes) * 60 * 1000
        );
      }

      setDbSettings(updatedSettings);
      setSettings(updatedSettings);

      setShowPasswordModal(false);
      setIsEditing(false);
      setErrorMsg('');
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      console.error('Failed to update monitor settings:', err);

      if (err.status === 400) {
        setPasswordError(err.message || 'Password verification failed. Please try again.');
      } else {
        setShowPasswordModal(false);
        setErrorMsg(err.message || 'Failed to save settings.');
      }
    } finally {
      setVerifyingPassword(false);
      setSaving(false);
      setPassword('');
    }
  };


  // Loading View
  if (loading) {
    return (
      <div className="flex items-center justify-center p-12 text-muted">
        <RefreshCw className="w-5 h-5 animate-spin mr-2" />
        <span>Loading configuration...</span>
      </div>
    );
  }

  // Load Failure View: suppress default/dummy values completely
  if (fetchError || !settings) {
    return (
      <div className="space-y-6 max-w-4xl">
        <div className="pb-2 border-b border-line">
          <h1 className="text-xl sm:text-2xl font-bold font-display tracking-tight text-ink">
            Monitoring Settings
          </h1>
          <p className="text-xs sm:text-sm text-muted mt-1">
            Configure screenshot capture frequency, idle approval thresholds, and alert stages.
          </p>
        </div>

        <div className="p-6 rounded-xl bg-bad/10 border border-bad/25 text-bad space-y-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="font-semibold text-sm">Failed to Load Monitoring Settings</h3>
              <p className="text-xs text-bad/90">
                {fetchError || 'Unable to retrieve configuration from database. Fallback values are suppressed to prevent invalid configuration.'}
              </p>
            </div>
          </div>
          <div>
            <Button
              variant="secondary"
              size="sm"
              icon={RefreshCw}
              onClick={handleRetry}
            >
              Retry
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Page Header with View/Edit Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display tracking-tight text-ink">
            Monitoring Settings
          </h1>
          <p className="text-xs sm:text-sm text-muted mt-1">
            Configure screenshot capture frequency, idle approval thresholds, and alert stages.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {saved && (
            <span className="text-xs text-good flex items-center gap-1.5 font-medium bg-good/10 px-3 py-1.5 rounded-full border border-good/25">
              <Check className="w-3.5 h-3.5" />
              Settings Saved
            </span>
          )}

          {/* VIEW MODE: Admin sees Edit button; Managers see NO button */}
          {isAdmin && activeTab === 'monitoring' && !isEditing && (
            <Button
              variant="secondary"
              size="sm"
              icon={Edit2}
              onClick={handleStartEdit}
            >
              Edit
            </Button>
          )}

          {/* EDIT MODE: Admin sees Cancel and Save Preferences */}
          {isAdmin && activeTab === 'monitoring' && isEditing && (
            <>
              <Button
                variant="ghost"
                size="sm"
                icon={X}
                onClick={handleCancelEdit}
                disabled={saving || verifyingPassword}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                icon={Save}
                onClick={handleSaveClick}
                disabled={saving || verifyingPassword}
              >
                Save Preferences
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Admin Settings Sub-Tabs */}
      {isAdmin && (
        <div className="flex flex-wrap gap-2 text-xs">
          {[
            { key: 'monitoring', label: 'Monitoring & Privacy' },
            { key: 'organization', label: 'Organization & Security Policy' },
            { key: 'branding', label: 'Company Branding & Logo' },
          ].map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => { setOrgNotice(''); setOrgError(''); setActiveTab(t.key); }}
              className={`px-4 py-1.5 rounded-full border cursor-pointer transition-colors ${activeTab === t.key ? 'bg-accent text-on-accent font-semibold border-accent' : 'bg-surface2 text-muted border-line hover:text-ink'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* Read-Only Banner for non-admins (Managers, Employees) */}
      {!authLoading && profile && !isAdmin && (
        <div className="p-3.5 rounded-xl bg-warn/10 border border-warn/25 text-warn text-xs flex items-center gap-2">
          <Lock className="w-4 h-4 shrink-0" />
          <span>Read-Only Mode: You are viewing monitoring configurations. Only system administrators can save changes.</span>
        </div>
      )}

      {/* Inline Feedback Banner (Validation or Save Errors) */}
      {errorMsg && activeTab === 'monitoring' && (
        <div className="p-4 rounded-xl bg-bad/10 border border-bad/25 text-bad text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {orgNotice && activeTab !== 'monitoring' && (
        <div className="p-3.5 rounded-xl bg-good/10 border border-good/30 text-good text-xs flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{orgNotice}</span>
        </div>
      )}
      {orgError && activeTab !== 'monitoring' && (
        <div className="p-3.5 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{orgError}</span>
        </div>
      )}

      {/* Organization Profile & Security Policy */}
      {isAdmin && activeTab === 'organization' && orgSettings && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSavingOrg(true);
            setOrgError('');
            setOrgNotice('');
            try {
              const savedOrg = await updateOrganizationSettings(orgSettings);
              setOrgSettings(savedOrg);
              notifyBrandingUpdated();
              setOrgNotice('Organization & security settings saved to MySQL.');
            } catch (err) {
              setOrgError(err?.message || 'Failed to save organization settings.');
            } finally {
              setSavingOrg(false);
            }
          }}
          className="card p-5 space-y-4 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-muted block mb-1">Organization Name *</label>
              <input required value={orgSettings.organization_name} onChange={(e) => setOrgSettings({ ...orgSettings, organization_name: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
            </div>
            <div>
              <label className="text-muted block mb-1">Timezone *</label>
              <input required value={orgSettings.timezone} onChange={(e) => setOrgSettings({ ...orgSettings, timezone: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
            </div>
            <div>
              <label className="text-muted block mb-1">Daily Target Work Hours</label>
              <input type="number" min={1} max={24} value={orgSettings.daily_work_hours_target} onChange={(e) => setOrgSettings({ ...orgSettings, daily_work_hours_target: Number(e.target.value) })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
            </div>
            <div>
              <label className="text-muted block mb-1">Min Password Length</label>
              <input type="number" min={8} max={32} value={orgSettings.min_password_length} onChange={(e) => setOrgSettings({ ...orgSettings, min_password_length: Number(e.target.value) })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
            </div>
            <div>
              <label className="text-muted block mb-1">Password Rotation (days)</label>
              <input type="number" min={0} max={3650} value={orgSettings.require_password_rotation_days} onChange={(e) => setOrgSettings({ ...orgSettings, require_password_rotation_days: Number(e.target.value) })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
            </div>
            <div>
              <label className="text-muted block mb-1">Session Timeout (minutes)</label>
              <input type="number" min={15} max={10080} value={orgSettings.session_timeout_minutes} onChange={(e) => setOrgSettings({ ...orgSettings, session_timeout_minutes: Number(e.target.value) })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={Boolean(orgSettings.allow_manual_timesheet_adjustments)} onChange={(e) => setOrgSettings({ ...orgSettings, allow_manual_timesheet_adjustments: e.target.checked })} className="accent-accent" />
            <span>Allow HR/Admin Manual Timesheet Adjustments</span>
          </label>
          <div className="flex justify-end pt-2 border-t border-line">
            <Button type="submit" variant="primary" size="sm" icon={Save} disabled={savingOrg}>
              {savingOrg ? 'Saving...' : 'Save Organization Settings'}
            </Button>
          </div>
        </form>
      )}

      {/* Company Branding & Logo */}
      {isAdmin && activeTab === 'branding' && (
        <div className="card p-5 space-y-5 text-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-line">
            <div className="flex items-center gap-4">
              <div className="min-w-[200px] max-w-[280px] h-20 rounded-xl bg-surface2/70 border border-line flex items-center justify-center overflow-hidden px-4 py-2">
                {branding.resolved_logo_url ? (
                  <img
                    src={branding.resolved_logo_url}
                    alt={`${branding.organization_name || 'Company'} Logo`}
                    className="max-h-[60px] max-w-full w-auto object-contain"
                  />
                ) : (
                  <span className="text-muted text-[11px] text-center">Default Logo</span>
                )}
              </div>
              <div>
                <h3 className="text-sm font-semibold text-ink">Company Logo & Workspace Branding</h3>
                <p className="text-muted mt-0.5">Upload a PNG, JPEG, or WEBP logo (max 2 MB). Updates Sidebar and Sign-In screen immediately.</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-accent text-on-accent font-semibold cursor-pointer hover:opacity-90">
                Upload Logo
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = async () => {
                      try {
                        await uploadBrandingLogo(String(reader.result));
                        const fresh = await fetchPublicBranding();
                        setBranding(fresh);
                        notifyBrandingUpdated(fresh);
                        setOrgNotice('Custom company logo uploaded.');
                      } catch (err) {
                        setOrgError(err?.message || 'Logo upload failed.');
                      } finally {
                        e.target.value = '';
                      }
                    };
                    reader.readAsDataURL(file);
                  }}
                />
              </label>
              {branding.has_custom_logo && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={async () => {
                    try {
                      await resetBrandingLogo();
                      const fresh = await fetchPublicBranding();
                      setBranding(fresh);
                      notifyBrandingUpdated(fresh);
                      setOrgNotice('Reverted company logo to default.');
                    } catch (err) {
                      setOrgError(err?.message || 'Reset failed.');
                    }
                  }}
                >
                  Reset Logo
                </Button>
              )}
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingOrg(true);
              setOrgError('');
              try {
                await updateBranding({
                  organization_name: branding.organization_name,
                  company_tagline: branding.company_tagline,
                  accent_color: branding.accent_color,
                });
                const fresh = await fetchPublicBranding();
                setBranding(fresh);
                notifyBrandingUpdated(fresh);
                setOrgNotice('Company branding details saved.');
              } catch (err) {
                setOrgError(err?.message || 'Failed to save branding.');
              } finally {
                setSavingOrg(false);
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-2 gap-4"
          >
            <div>
              <label className="text-muted block mb-1">Display Organization Name</label>
              <input value={branding.organization_name || ''} onChange={(e) => setBranding({ ...branding, organization_name: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
            </div>
            <div>
              <label className="text-muted block mb-1">Login Screen Tagline</label>
              <input value={branding.company_tagline || ''} onChange={(e) => setBranding({ ...branding, company_tagline: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <Button type="submit" variant="primary" size="sm" icon={Save} disabled={savingOrg}>Save Branding</Button>
            </div>
          </form>
        </div>
      )}

      {/* Configuration Cards */}
      {activeTab === 'monitoring' && (
      <div className="space-y-4">
        {/* Screenshot Interval */}
        <div className="card p-5 space-y-2">
          <h3 className="text-sm font-semibold text-ink">Screenshot Capture Frequency</h3>
          <p className="text-xs text-muted">Interval at which employee workstation displays are captured.</p>
          <select
            value={settings.screenshot_interval_minutes}
            onChange={(e) => setSettings({ ...settings, screenshot_interval_minutes: Number(e.target.value) })}
            disabled={!isEditing}
            className="bg-surface2 border border-line rounded-lg px-3 py-2 text-xs text-ink w-full max-w-xs disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {screenshotOptions.map((m) => (
              <option key={m} value={m}>{m} minute{m > 1 ? 's' : ''}</option>
            ))}
          </select>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-line">
            <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={settings.screenshots_enabled !== false}
                onChange={(e) => setSettings({ ...settings, screenshots_enabled: e.target.checked })}
                disabled={!isEditing}
                className="accent-accent"
              />
              <span>Enable Screenshot Capture</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settings.blur_screenshots)}
                onChange={(e) => setSettings({ ...settings, blur_screenshots: e.target.checked })}
                disabled={!isEditing}
                className="accent-accent"
              />
              <span>Privacy Blur in Gallery</span>
            </label>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted">Retention (days):</span>
              <input
                type="number"
                min={1}
                max={3650}
                value={settings.screenshot_retention_days ?? 30}
                onChange={(e) => setSettings({ ...settings, screenshot_retention_days: Number(e.target.value) })}
                disabled={!isEditing}
                className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 w-24 text-ink disabled:opacity-60"
              />
            </div>
          </div>
        </div>

        {/* App & Website Usage Tracking */}
        <div className="card p-5 space-y-2">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-ink">App &amp; Website Usage Tracking</h3>
              <p className="text-xs text-muted mt-0.5">
                Allow the desktop agent to log active application names, window titles, and browser domains (domain only, no URL query strings) while an employee is clocked in.
              </p>
            </div>
            <input
              type="checkbox"
              aria-label="Enable App and Website Usage Tracking"
              checked={settings.app_tracking_enabled !== false}
              onChange={(e) => setSettings({ ...settings, app_tracking_enabled: e.target.checked })}
              disabled={!isEditing}
              className="w-4 h-4 rounded border-line bg-surface text-accent focus:ring-accent accent-accent disabled:opacity-60 disabled:cursor-not-allowed shrink-0"
            />
          </div>
        </div>

        {/* Idle Approval Threshold */}
        <div className="card p-5 space-y-2">
          <h3 className="text-sm font-semibold text-ink">Idle Approval Threshold</h3>
          <p className="text-xs text-muted">
            Consecutive inactive time before an approval record is created (measured from when the system detects inactivity, about 1 minute after last input).
          </p>
          <select
            value={settings.idle_threshold_minutes}
            onChange={(e) => setSettings({ ...settings, idle_threshold_minutes: Number(e.target.value) })}
            disabled={!isEditing}
            className="bg-surface2 border border-line rounded-lg px-3 py-2 text-xs text-ink w-full max-w-xs disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {idleOptions.map((m) => (
              <option key={m} value={m}>{m} minutes</option>
            ))}
          </select>
        </div>

        {/* Idle Approval Settings */}
        <div className="card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-ink">Require Idle Time Approval</h3>
              <p className="text-xs text-muted mt-0.5">Generate pending approval records when idle exceeds threshold.</p>
            </div>
            <input
              type="checkbox"
              checked={settings.idle_approval_required}
              onChange={(e) => setSettings({ ...settings, idle_approval_required: e.target.checked })}
              disabled={!isEditing}
              className="w-4 h-4 rounded border-line bg-surface text-accent focus:ring-accent accent-accent disabled:opacity-60 disabled:cursor-not-allowed"
            />
          </div>

          {settings.idle_approval_required && (
            <div className="pt-2 border-t border-line space-y-2">
              <label className="text-xs font-semibold text-ink block">Designated Approvers</label>
              <select
                value={settings.idle_approvers}
                onChange={(e) => setSettings({ ...settings, idle_approvers: e.target.value })}
                disabled={!isEditing}
                className="bg-surface2 border border-line rounded-lg px-3 py-2 text-xs text-ink w-full max-w-xs disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <option value="manager">Department Manager</option>
                <option value="hr">Human Resources</option>
                <option value="both">Both (Manager or HR)</option>
                <option value="admin">System Administrator</option>
              </select>
            </div>
          )}
        </div>

        {/* Escalation Stages */}
        <div className="card p-5 space-y-4">
          <h3 className="text-sm font-semibold text-ink">Alert Escalation Timing</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs text-ink font-medium">Stage 1 Delay (In-Portal Alert)</label>
              <input
                type="number"
                min={settings.idle_threshold_minutes}
                max="60"
                value={settings.stage1_alert_minutes}
                onChange={(e) => setSettings({ ...settings, stage1_alert_minutes: Number(e.target.value) })}
                disabled={!isEditing}
                className="bg-surface2 border border-line rounded-lg px-3 py-2 text-xs text-ink w-full disabled:opacity-60 disabled:cursor-not-allowed"
              />
              <span className="text-[10px] text-muted">
                Delay in minutes (measured from when inactivity is detected, about 1 min after last input). Must be ≥ idle approval threshold ({settings.idle_threshold_minutes}m).
              </span>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs text-ink font-medium">Stage 2 Delay (Email Escalation)</label>
              <input
                type="number"
                min={Number(settings.stage1_alert_minutes) + 1}
                max="120"
                value={settings.stage2_alert_minutes}
                onChange={(e) => setSettings({ ...settings, stage2_alert_minutes: Number(e.target.value) })}
                disabled={!isEditing}
                className="bg-surface2 border border-line rounded-lg px-3 py-2 text-xs text-ink w-full disabled:opacity-60 disabled:cursor-not-allowed"
              />
              <span className="text-[10px] text-muted">
                Delay in minutes (measured from when inactivity is detected, about 1 min after last input). Must be strictly &gt; Stage 1 ({settings.stage1_alert_minutes}m).
              </span>
            </div>
          </div>

          <div className="pt-2 border-t border-line space-y-2">
            <span className="text-xs font-semibold text-ink block">Stage 2 Email Recipients</span>
            <div className="space-y-2">
              {[
                { key: 'stage2_notify_employee', label: 'Send notification email to Employee' },
                { key: 'stage2_cc_manager', label: 'CC Department Manager' },
                { key: 'stage2_cc_hr', label: 'CC Human Resources' },
                { key: 'stage2_cc_admin', label: 'CC System Administrator' },
              ].map(({ key, label }) => (
                <label key={key} className="flex items-center gap-2 cursor-pointer text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={Boolean(settings[key])}
                    onChange={(e) => setSettings({ ...settings, [key]: e.target.checked })}
                    disabled={!isEditing}
                    className="w-3.5 h-3.5 rounded border-line bg-surface text-accent focus:ring-accent accent-accent disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Password Confirmation Modal */}
      {showPasswordModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink/35 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="password-modal-title"
            className="card w-full max-w-md p-6 bg-surface border border-line shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2 text-ink">
                <KeyRound className="w-5 h-5 text-accent shrink-0" />
                <h2 id="password-modal-title" className="text-base font-bold font-display">
                  Confirm your password to save changes
                </h2>
              </div>
              <button
                type="button"
                onClick={handleClosePasswordModal}
                disabled={verifyingPassword}
                className="text-muted hover:text-ink transition-colors p-1 rounded-lg hover:bg-surface2 disabled:opacity-50"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-muted">
              You are applying changes to global monitoring settings. Please confirm your administrator password for{' '}
              <span className="text-ink font-semibold">{user?.email}</span>.
            </p>

            {passwordError && (
              <div className="p-3 rounded-lg bg-bad/10 border border-bad/25 text-bad text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{passwordError}</span>
              </div>
            )}

            <form onSubmit={handleConfirmPasswordAndSave} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="admin-password" className="block text-xs font-semibold text-ink">
                  Current Password
                </label>
                <input
                  id="admin-password"
                  type="password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setPasswordError('');
                  }}
                  placeholder="Enter your current password"
                  autoFocus
                  disabled={verifyingPassword}
                  className="bg-surface2 border border-line rounded-lg px-3 py-2 text-xs text-ink w-full focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-60"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleClosePasswordModal}
                  disabled={verifyingPassword}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  icon={verifyingPassword ? RefreshCw : Lock}
                  disabled={!password || verifyingPassword}
                >
                  {verifyingPassword ? 'Verifying...' : 'Confirm & Save'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
