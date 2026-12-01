import { useState, useEffect, useCallback, useRef } from 'react';
import {
  User,
  Mail,
  Phone,
  Shield,
  Briefcase,
  Calendar,
  Hash,
  Building2,
  Lock,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Save,
  X,
  Pencil,
  ShieldCheck,
  Sparkles,
  KeyRound,
  Copy,
  Check,
} from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { supabase } from '../lib/supabase';
import { getRoleDisplayName } from '../lib/roleUtils';
import { Badge } from '../components/common/Badge';
import { Button } from '../components/common/Button';
import { AvatarUploader } from '../components/AvatarUploader';
import {
  uploadProfileAvatar,
  removeProfileAvatar,
} from '../lib/avatarService';

const PHONE_PATTERN = /^[+\d\s().-]{7,20}$/;

export function EmployeeProfilePage() {
  const { user, profile: authProfile, refreshProfile, updateProfile } = useAuth();

  // State
  const [profileData, setProfileData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [successMessage, setSuccessMessage] = useState('');
  const [copiedId, setCopiedId] = useState(false);

  // Editable form state (Full Name, Phone if column present, staged Avatar)
  const [formData, setFormData] = useState({
    fullName: '',
    phone: '',
  });
  const [stagedAvatarFile, setStagedAvatarFile] = useState(null);
  const [stagedAvatarPreview, setStagedAvatarPreview] = useState('');
  const [avatarRemoved, setAvatarRemoved] = useState(false);
  const editStartedAtRef = useRef(0);

  const clearStagedAvatar = useCallback(() => {
    setStagedAvatarFile(null);
    setStagedAvatarPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return '';
    });
    setAvatarRemoved(false);
  }, []);

  useEffect(() => {
    return () => {
      if (stagedAvatarPreview) {
        URL.revokeObjectURL(stagedAvatarPreview);
      }
    };
  }, [stagedAvatarPreview]);

  // Fetch logged-in user's profile strictly using auth.uid()
  const fetchMyProfile = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      return;
    }

    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle();

      if (error) throw error;

      if (data) {
        setProfileData(data);
        setFormData({
          fullName: data.full_name || '',
          phone: data.phone || '',
        });
      } else {
        setProfileData(null);
        setFormData({
          fullName:
            user.user_metadata?.full_name ||
            user.email?.split('@')[0] ||
            'User',
          phone: '',
        });
      }
    } catch (err) {
      setErrorMessage(
        err?.message || 'Failed to retrieve profile from the database. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    let isCancelled = false;

    async function loadInitialProfile() {
      if (!user?.id) {
        if (!isCancelled) setLoading(false);
        return;
      }

      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', user.id)
          .maybeSingle();

        if (error) throw error;

        if (!isCancelled) {
          if (data) {
            setProfileData(data);
            setFormData({
              fullName: data.full_name || '',
              phone: data.phone || '',
            });
          } else {
            setProfileData(null);
            setFormData({
              fullName:
                user.user_metadata?.full_name ||
                user.email?.split('@')[0] ||
                'User',
              phone: '',
            });
          }
        }
      } catch (err) {
        if (!isCancelled) {
          setErrorMessage(
            err?.message || 'Failed to retrieve profile from the database. Please try again.'
          );
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    }

    loadInitialProfile();

    return () => {
      isCancelled = true;
    };
  }, [user]);

  const hasPhoneColumn = Boolean(
    (profileData && 'phone' in profileData) ||
      (authProfile && 'phone' in authProfile)
  );

  // Handle manual refresh
  const handleRefresh = async () => {
    setLoading(true);
    setErrorMessage('');
    await fetchMyProfile();
    await refreshProfile();
    setSuccessMessage('Profile information refreshed from Supabase.');
    setTimeout(() => setSuccessMessage(''), 3000);
  };

  // Initialize missing profile record if table row doesn't exist
  const handleInitializeProfile = async () => {
    if (!user?.id) return;
    setInitializing(true);
    setErrorMessage('');
    try {
      const initialName = formData.fullName.trim() || user.email?.split('@')[0] || 'User';

      const { data, error } = await supabase
        .from('profiles')
        .insert([
          {
            id: user.id,
            full_name: initialName,
            role: 'employee',
            department: 'Operations',
            employee_code: null,
          },
        ])
        .select('*')
        .single();

      if (error) throw error;

      setProfileData(data);
      setFormData({
        fullName: data.full_name || '',
        phone: data.phone || '',
      });
      await refreshProfile();
      setSuccessMessage('Profile record initialized successfully in the database.');
    } catch (err) {
      setErrorMessage(err?.message || 'Failed to initialize profile record.');
    } finally {
      setInitializing(false);
    }
  };

  const handleCancel = () => {
    setIsEditing(false);
    setErrorMessage('');
    setFieldErrors({});
    clearStagedAvatar();
    setFormData({
      fullName: profileData?.full_name || authProfile?.full_name || '',
      phone: profileData?.phone || authProfile?.phone || '',
    });
  };

  const handleStageFile = (file, previewUrl) => {
    setStagedAvatarPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return previewUrl;
    });
    setStagedAvatarFile(file);
    setAvatarRemoved(false);
  };

  const handleStageRemove = () => {
    setStagedAvatarFile(null);
    setStagedAvatarPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return '';
    });
    setAvatarRemoved(true);
  };

  // Handle saving editable fields (Full Name, Phone if present, staged Profile Photo)
  const handleSave = async (e) => {
    if (e) e.preventDefault();
    if (saving) return;
    if (!isEditing) return;
    // Ignore a phantom click that lands right after clicking Edit Profile
    if (Date.now() - editStartedAtRef.current < 500) return;

    const nextErrors = {};
    const trimmedName = formData.fullName.trim();
    if (!trimmedName) {
      nextErrors.fullName = 'Full Name is required.';
    } else if (trimmedName.length < 2) {
      nextErrors.fullName = 'Full Name must be at least 2 characters.';
    }

    const trimmedPhone = formData.phone.trim();
    if (hasPhoneColumn && trimmedPhone && !PHONE_PATTERN.test(trimmedPhone)) {
      nextErrors.phone = 'Enter a valid phone number (7-20 digits or +, -, spaces, parentheses).';
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setErrorMessage('Please fix the highlighted validation errors before saving.');
      return;
    }

    const currentSavedName = (profileData?.full_name || authProfile?.full_name || '').trim();
    const currentSavedPhone = hasPhoneColumn
      ? (profileData?.phone ?? authProfile?.phone ?? '').trim()
      : '';
    const currentAvatarUrl = authProfile?.avatar_url || profileData?.avatar_url || null;

    const nameChanged = trimmedName !== currentSavedName;
    const phoneChanged = hasPhoneColumn ? trimmedPhone !== currentSavedPhone : false;
    const photoChanged = Boolean(stagedAvatarFile) || (avatarRemoved && Boolean(currentAvatarUrl));

    if (!nameChanged && !phoneChanged && !photoChanged) {
      setFieldErrors({});
      setErrorMessage('');
      clearStagedAvatar();
      setIsEditing(false);
      setSuccessMessage('No changes to save');
      setTimeout(() => setSuccessMessage(''), 4000);
      return;
    }

    setSaving(true);
    setFieldErrors({});
    setErrorMessage('');
    setSuccessMessage('');

    try {
      const updates = {};

      if (nameChanged) {
        updates.full_name = trimmedName;
      }

      if (phoneChanged) {
        updates.phone = trimmedPhone || null;
      }

      if (stagedAvatarFile) {
        const publicUrl = await uploadProfileAvatar(user.id, stagedAvatarFile);
        updates.avatar_url = publicUrl;
      } else if (avatarRemoved && currentAvatarUrl) {
        await removeProfileAvatar(user.id);
        updates.avatar_url = null;
      }

      const updated = await updateProfile(updates);
      setProfileData(updated);
      setFormData({
        fullName: updated?.full_name || trimmedName,
        phone: updated?.phone || '',
      });
      clearStagedAvatar();
      await refreshProfile();
      setIsEditing(false);
      setSuccessMessage('Saved');
      setTimeout(() => setSuccessMessage(''), 4000);
    } catch (err) {
      setErrorMessage(err?.message || 'Failed to update profile. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyId = () => {
    if (user?.id) {
      navigator.clipboard.writeText(user.id);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2000);
    }
  };

  // Display derivations
  const effectiveName =
    profileData?.full_name ||
    authProfile?.full_name ||
    user?.user_metadata?.full_name ||
    user?.email?.split('@')[0] ||
    'User';

  const effectiveEmail = user?.email || 'No email associated';

  const effectivePhone =
    profileData?.phone ??
    authProfile?.phone ??
    '';

  const effectiveEmployeeCode =
    profileData?.employee_code ||
    authProfile?.employee_code ||
    'EMP-PENDING';

  const effectiveRole =
    profileData?.role ||
    authProfile?.role ||
    user?.user_metadata?.role ||
    'employee';

  const effectiveRoleDisplay = getRoleDisplayName(effectiveRole);

  const effectiveDepartment =
    profileData?.department ||
    authProfile?.department ||
    'Operations';

  const persistedAvatarUrl = authProfile?.avatar_url || profileData?.avatar_url || null;
  const heroAvatarUrl = isEditing
    ? avatarRemoved
      ? null
      : stagedAvatarPreview || persistedAvatarUrl
    : persistedAvatarUrl;

  const effectiveCreatedDate = profileData?.created_at || user?.created_at;

  const formattedDate = effectiveCreatedDate
    ? new Date(effectiveCreatedDate).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Kolkata',
      }) + ' (IST)'
    : 'Unknown Date';

  const avatarInitials =
    effectiveName
      .split(' ')
      .filter(Boolean)
      .map((n) => n[0])
      .join('')
      .toUpperCase()
      .slice(0, 2) || 'U';

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-line">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-xl sm:text-2xl font-bold font-display tracking-tight text-ink">
              My Profile &amp; Credentials
            </h1>
            <Badge variant="active" size="sm" pulse>
              Verified Session
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-muted">
            Authenticated identity, organizational placement, and workspace authorization details.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {!isEditing ? (
            <>
              <Button
                key="profile-refresh-btn"
                type="button"
                variant="secondary"
                size="sm"
                icon={RefreshCw}
                onClick={handleRefresh}
                disabled={loading || saving}
                title="Refresh profile from database"
              >
                {loading ? 'Refreshing...' : 'Refresh'}
              </Button>
              <Button
                key="profile-edit-btn"
                type="button"
                variant="primary"
                size="sm"
                icon={Pencil}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  editStartedAtRef.current = Date.now();
                  setIsEditing(true);
                }}
                disabled={loading || !profileData}
              >
                Edit Profile
              </Button>
            </>
          ) : (
            <>
              <Button
                key="profile-cancel-btn"
                type="button"
                variant="secondary"
                size="sm"
                icon={X}
                onClick={handleCancel}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button
                key="profile-save-btn"
                type="button"
                variant="primary"
                size="sm"
                icon={Save}
                onClick={handleSave}
                disabled={saving}
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Success Toast / Notice */}
      {successMessage && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-good/10 border border-good/20 text-good text-sm">
          <CheckCircle2 className="w-5 h-5 shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Error Notice */}
      {errorMessage && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-bad/10 border border-bad/20 text-bad text-sm">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <div className="flex-1">
            <p className="font-semibold text-bad">Operation Notice</p>
            <p className="text-xs text-bad/90 mt-0.5">{errorMessage}</p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={fetchMyProfile}
            className="text-xs"
          >
            Retry
          </Button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && !profileData && (
        <div className="space-y-4 animate-pulse">
          <div className="h-44 rounded-2xl bg-surface2/60 border border-line" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="h-64 rounded-2xl bg-surface2/60 border border-line" />
            <div className="h-64 rounded-2xl bg-surface2/60 border border-line" />
          </div>
        </div>
      )}

      {/* Missing Profile Notice */}
      {!loading && !profileData && !errorMessage && (
        <div className="p-6 rounded-2xl bg-warn/10 border border-warn/20 space-y-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-6 h-6 text-warn shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-ink">
                Profile Record Pending in public.profiles
              </h3>
              <p className="text-xs text-muted mt-1">
                Your user session is authenticated in Supabase Auth, but your corresponding row in the{' '}
                <code className="text-warn font-mono">public.profiles</code> table has not been created yet.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 pt-2">
            <Button
              variant="primary"
              size="sm"
              icon={Sparkles}
              onClick={handleInitializeProfile}
              disabled={initializing}
            >
              {initializing ? 'Initializing Record...' : 'Initialize Profile Record'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={RefreshCw}
              onClick={fetchMyProfile}
            >
              Check Again
            </Button>
          </div>
        </div>
      )}

      {/* Profile Hero Card */}
      {(!loading || profileData) && (
        <div className="card relative overflow-hidden p-0">
          {/* Top subtle gradient accent */}
          <div className="h-20 bg-gradient-to-r from-accent/20 via-accent2/20 to-surface2/50 border-b border-line" />

          <div className="px-6 pb-6 pt-0">
            <div className="flex flex-col sm:flex-row items-start sm:items-end justify-between gap-4 -mt-10">
              <div className="flex items-end gap-4">
                <div className="relative">
                  {heroAvatarUrl ? (
                    <img
                      src={heroAvatarUrl}
                      alt={effectiveName}
                      className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl object-cover border-4 border-surface shadow-xl"
                    />
                  ) : (
                    <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl bg-gradient-to-br from-teal-500 to-emerald-700 border-4 border-surface flex items-center justify-center font-bold text-2xl sm:text-3xl text-white shadow-xl">
                      {avatarInitials}
                    </div>
                  )}
                  <span
                    className="absolute bottom-1 right-1 w-4 h-4 rounded-full bg-accent ring-4 ring-surface"
                    title="Workstation Status: Active"
                  />
                </div>

                <div className="mb-1">
                  <div className="flex items-center gap-2">
                    <h2 className="text-xl sm:text-2xl font-bold font-display text-ink tracking-tight">
                      {effectiveName}
                    </h2>
                    <ShieldCheck className="w-5 h-5 text-accent" title="Identity Verified" />
                  </div>
                  <p className="text-xs sm:text-sm text-muted flex items-center gap-2 mt-0.5">
                    <Mail className="w-3.5 h-3.5 text-muted" />
                    <span>{effectiveEmail}</span>
                  </p>
                </div>
              </div>

              {/* Status Pills */}
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="active" size="md">
                  <Shield className="w-3.5 h-3.5 mr-1" />
                  {effectiveRoleDisplay}
                </Badge>

                <span className="chip font-mono text-accent">
                  <Hash className="w-3.5 h-3.5 mr-1" />
                  {effectiveEmployeeCode}
                </span>

                <span className="chip">
                  <Building2 className="w-3.5 h-3.5 mr-1 text-accent2" />
                  {effectiveDepartment}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Profile Details & Form */}
      {(!loading || profileData) && (
        <div
          className="space-y-6"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
              e.preventDefault();
            }
          }}
        >
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left 2 Cols: Main Details */}
            <div className="lg:col-span-2 space-y-6">
              <div className="card p-6 space-y-5">
                <div className="flex items-center justify-between pb-3 border-b border-line">
                  <div className="flex items-center gap-2">
                    <User className="w-5 h-5 text-accent" />
                    <h3 className="text-sm font-semibold text-ink uppercase tracking-wider">
                      Workforce Identity &amp; Profile Fields
                    </h3>
                  </div>
                  {isEditing && (
                    <span className="text-xs text-accent font-medium flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5" />
                      Editing Active
                    </span>
                  )}
                </div>

                {/* Profile Photo Upload (edit mode only) */}
                {isEditing && (
                  <div className="p-4 rounded-xl bg-surface2/60 border border-line space-y-2">
                    <label className="block text-xs font-semibold text-ink">
                      Profile Photo
                    </label>
                    <AvatarUploader
                      size={96}
                      stagedPreviewUrl={stagedAvatarPreview}
                      isRemoved={avatarRemoved}
                      onStageFile={handleStageFile}
                      onStageRemove={handleStageRemove}
                      disabled={saving}
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  {/* Field 1: Full Name (Editable) */}
                  <div className="space-y-1.5">
                    <label htmlFor="profile-full-name" className="block text-xs font-semibold text-ink">
                      Full Name {isEditing && <span className="text-accent">*</span>}
                    </label>
                    {isEditing ? (
                      <>
                        <div className="relative">
                          <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
                          <input
                            id="profile-full-name"
                            type="text"
                            value={formData.fullName}
                            onChange={(e) => {
                              setFormData({ ...formData, fullName: e.target.value });
                              if (fieldErrors.fullName) {
                                setFieldErrors((prev) => ({ ...prev, fullName: '' }));
                              }
                            }}
                            placeholder="e.g. Jane Doe"
                            disabled={saving}
                            className={`w-full pl-9 pr-3.5 py-2.5 bg-surface2/90 border rounded-xl text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 transition-all ${
                              fieldErrors.fullName
                                ? 'border-bad focus:ring-bad/40'
                                : 'border-line focus:ring-accent/40'
                            }`}
                          />
                        </div>
                        {fieldErrors.fullName && (
                          <p className="text-[11px] text-bad font-medium">{fieldErrors.fullName}</p>
                        )}
                      </>
                    ) : (
                      <div className="flex items-center gap-2 px-3.5 py-2.5 bg-surface2/50 border border-line rounded-xl text-sm text-ink">
                        <User className="w-4 h-4 text-accent shrink-0" />
                        <span className="font-medium">{effectiveName}</span>
                      </div>
                    )}
                    <p className="text-[11px] text-muted">
                      Primary workforce display name in monitoring telemetry.
                    </p>
                  </div>

                  {/* Optional Phone Field (Editable when present in profiles) */}
                  {hasPhoneColumn && (
                    <div className="space-y-1.5">
                      <label htmlFor="profile-phone" className="block text-xs font-semibold text-ink">
                        Phone
                      </label>
                      {isEditing ? (
                        <>
                          <div className="relative">
                            <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
                            <input
                              id="profile-phone"
                              type="tel"
                              value={formData.phone}
                              onChange={(e) => {
                                setFormData({ ...formData, phone: e.target.value });
                                if (fieldErrors.phone) {
                                  setFieldErrors((prev) => ({ ...prev, phone: '' }));
                                }
                              }}
                              placeholder="e.g. +91 98765 43210"
                              disabled={saving}
                              className={`w-full pl-9 pr-3.5 py-2.5 bg-surface2/90 border rounded-xl text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 transition-all ${
                                fieldErrors.phone
                                  ? 'border-bad focus:ring-bad/40'
                                  : 'border-line focus:ring-accent/40'
                              }`}
                            />
                          </div>
                          {fieldErrors.phone && (
                            <p className="text-[11px] text-bad font-medium">{fieldErrors.phone}</p>
                          )}
                        </>
                      ) : (
                        <div className="flex items-center gap-2 px-3.5 py-2.5 bg-surface2/50 border border-line rounded-xl text-sm text-ink">
                          <Phone className="w-4 h-4 text-accent shrink-0" />
                          <span className="font-mono text-xs">
                            {effectivePhone || 'Not provided'}
                          </span>
                        </div>
                      )}
                      <p className="text-[11px] text-muted">
                        Contact number for urgent shift escalations.
                      </p>
                    </div>
                  )}

                  {/* Locked Field: Work Email */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-semibold text-ink">
                        Work Email
                      </label>
                      <span className="text-[10px] text-accent font-medium flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        Locked
                      </span>
                    </div>
                    <div className="flex items-center gap-2 px-3.5 py-2.5 bg-surface2/30 border border-line/60 rounded-xl text-sm text-muted cursor-not-allowed">
                      <Mail className="w-4 h-4 text-muted shrink-0" />
                      <span className="font-mono text-xs text-ink truncate">{effectiveEmail}</span>
                      <Lock className="w-3.5 h-3.5 text-muted/70 ml-auto shrink-0" />
                    </div>
                    <p className="text-[11px] text-muted">
                      Managed via Supabase Auth; requires administrative credential reset.
                    </p>
                  </div>

                  {/* Locked Field: Employee Code */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-semibold text-ink">
                        Employee Code
                      </label>
                      <span className="text-[10px] text-warn font-medium flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        Locked
                      </span>
                    </div>
                    <div className="flex items-center gap-2 px-3.5 py-2.5 bg-surface2/30 border border-line/60 rounded-xl text-sm text-muted cursor-not-allowed">
                      <Hash className="w-4 h-4 text-warn shrink-0" />
                      <span className="font-mono text-xs font-semibold text-ink tracking-wider">
                        {effectiveEmployeeCode}
                      </span>
                      <Lock className="w-3.5 h-3.5 text-muted/70 ml-auto shrink-0" />
                    </div>
                    <p className="text-[11px] text-muted">
                      Assigned by administration; cannot be modified by users.
                    </p>
                  </div>

                  {/* Locked Field: Assigned Role */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-semibold text-ink">
                        Assigned Role
                      </label>
                      <span className="text-[10px] text-good font-medium flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        RBAC Locked
                      </span>
                    </div>
                    <div className="flex items-center gap-2 px-3.5 py-2.5 bg-surface2/30 border border-line/60 rounded-xl text-sm text-muted cursor-not-allowed">
                      <Shield className="w-4 h-4 text-good shrink-0" />
                      <span className="font-semibold text-xs text-good uppercase tracking-wide">
                        {effectiveRoleDisplay}
                      </span>
                      <Lock className="w-3.5 h-3.5 text-muted/70 ml-auto shrink-0" />
                    </div>
                    <p className="text-[11px] text-muted">
                      Role assignment is enforced by RBAC; self-elevation is blocked.
                    </p>
                  </div>

                  {/* Locked Field: Department */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-semibold text-ink">
                        Department
                      </label>
                      <span className="text-[10px] text-accent2 font-medium flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        Locked
                      </span>
                    </div>
                    <div className="flex items-center gap-2 px-3.5 py-2.5 bg-surface2/30 border border-line/60 rounded-xl text-sm text-muted cursor-not-allowed">
                      <Building2 className="w-4 h-4 text-accent2 shrink-0" />
                      <span className="font-medium text-ink">{effectiveDepartment}</span>
                      <Lock className="w-3.5 h-3.5 text-muted/70 ml-auto shrink-0" />
                    </div>
                    <p className="text-[11px] text-muted">
                      Organizational unit managed by HR and Administration.
                    </p>
                  </div>

                  {/* Locked Field: Account Created Date */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-semibold text-ink">
                        Account Created Date
                      </label>
                      <span className="text-[10px] text-muted font-mono flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        Locked
                      </span>
                    </div>
                    <div className="flex items-center gap-2 px-3.5 py-2.5 bg-surface2/30 border border-line/60 rounded-xl text-sm text-muted cursor-not-allowed">
                      <Calendar className="w-4 h-4 text-accent shrink-0" />
                      <span className="text-xs font-mono text-ink">{formattedDate}</span>
                      <Lock className="w-3.5 h-3.5 text-muted/70 ml-auto shrink-0" />
                    </div>
                    <p className="text-[11px] text-muted">
                      Initial enrollment timestamp logged at registration.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Right 1 Col: Security, RLS & Access Policies */}
            <div className="space-y-6">
              {/* Access Policy Card */}
              <div className="card p-5 space-y-4">
                <div className="flex items-center gap-2 pb-3 border-b border-line">
                  <ShieldCheck className="w-4 h-4 text-good" />
                  <h3 className="text-xs font-semibold text-ink uppercase tracking-wider">
                    Data Isolation &amp; Security
                  </h3>
                </div>

                <div className="space-y-3 text-xs text-muted leading-relaxed">
                  <div className="p-3 rounded-xl bg-surface2/60 border border-line space-y-1">
                    <div className="flex items-center justify-between text-ink font-medium">
                      <span>Row Level Security (RLS)</span>
                      <span className="text-good text-[11px] font-semibold">ENFORCED</span>
                    </div>
                    <p className="text-[11px] text-muted">
                      Updates are restricted via PostgreSQL kernel policies (<code className="text-accent font-mono">auth.uid() = id</code>) to your own profile record.
                    </p>
                  </div>

                  <div className="p-3 rounded-xl bg-surface2/60 border border-line space-y-1">
                    <div className="flex items-center justify-between text-ink font-medium">
                      <span>Privilege Guardrails</span>
                      <span className="text-accent text-[11px] font-semibold">LOCKED</span>
                    </div>
                    <p className="text-[11px] text-muted">
                      Users cannot alter their own <strong className="text-ink">role</strong> or <strong className="text-ink">employee_code</strong>. Only permitted personal fields are updated.
                    </p>
                  </div>

                  <div className="p-3 rounded-xl bg-surface2/60 border border-line space-y-2">
                    <div className="flex items-center justify-between text-ink font-medium">
                      <span className="flex items-center gap-1.5">
                        <Lock className="w-3 h-3 text-muted" />
                        <span>Supabase User UUID</span>
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyId}
                        className="text-[11px] text-accent hover:underline flex items-center gap-1 cursor-pointer"
                        title="Copy authenticated UID"
                      >
                        {copiedId ? <Check className="w-3 h-3 text-good" /> : <Copy className="w-3 h-3" />}
                        {copiedId ? 'Copied' : 'Copy UID'}
                      </button>
                    </div>
                    <p className="text-[11px] font-mono text-muted break-all bg-surface2/80 p-2 rounded-lg border border-line cursor-not-allowed">
                      {user?.id || 'Not authenticated'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Workstation Governance Card */}
              <div className="card p-5 space-y-3">
                <div className="flex items-center gap-2 pb-2 border-b border-line text-ink">
                  <Briefcase className="w-4 h-4 text-accent" />
                  <h3 className="text-xs font-semibold text-ink uppercase tracking-wider">
                    Workstation Governance
                  </h3>
                </div>

                <div className="space-y-2 text-xs text-muted">
                  <div className="flex items-center justify-between py-1 border-b border-line/60">
                    <span>Telemetric Client</span>
                    <span className="font-mono text-ink">DesktopMonitor v1.0</span>
                  </div>
                  <div className="flex items-center justify-between py-1 border-b border-line/60">
                    <span>Assigned Department</span>
                    <span className="text-ink font-medium">{effectiveDepartment}</span>
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <span>Assigned Role</span>
                    <span className="text-accent font-medium">{effectiveRoleDisplay}</span>
                  </div>
                </div>

                <div className="pt-2 flex items-center gap-2 text-[11px] text-muted border-t border-line/40">
                  <KeyRound className="w-3.5 h-3.5 text-accent shrink-0" />
                  <span>Credential resets must be requested through IT Administration.</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}