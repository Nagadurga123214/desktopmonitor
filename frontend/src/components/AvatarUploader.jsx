import { useRef, useState } from 'react';
import { Camera, Loader2, Trash2 } from 'lucide-react';
import { useAuth } from '../context/useAuth';
import {
  MAX_AVATAR_FILE_MB,
  validateAvatarFile,
  uploadProfileAvatar,
  removeProfileAvatar,
  resolveAvatarUrl,
} from '../lib/avatarService';

/**
 * Reusable avatar: shows photo if available, otherwise initials.
 * Use this in the sidebar / header / profile page.
 */
export function UserAvatar({ url, name = '', size = 40, className = '' }) {
  const resolvedUrl = resolveAvatarUrl(url);
  const initials =
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => p[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'U';

  if (resolvedUrl) {
    return (
      <img
        src={resolvedUrl}
        alt={name || 'Profile photo'}
        style={{ width: size, height: size }}
        className={`avatar object-cover border border-line ${className}`}
      />
    );
  }

  return (
    <div
      style={{ width: size, height: size }}
      className={`avatar bg-gradient-to-br from-accent/15 to-accent2/10 text-ink border border-line flex items-center justify-center font-bold text-xs ${className}`}
    >
      {initials}
    </div>
  );
}

/**
 * Photo uploader for profile edit mode.
 * Supports staged edits (when onStageFile/onStageRemove are passed, uploads only on Save Changes
 * and discards cleanly on Cancel) as well as standalone immediate updates.
 */
export function AvatarUploader({
  size = 96,
  stagedPreviewUrl,
  isRemoved = false,
  onStageFile,
  onStageRemove,
  disabled = false,
}) {
  const { user, profile, updateProfile } = useAuth();
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const isStagedMode = typeof onStageFile === 'function' && typeof onStageRemove === 'function';
  const name = profile?.full_name || user?.email?.split('@')[0] || 'User';
  const currentUrl = isStagedMode
    ? isRemoved
      ? null
      : stagedPreviewUrl || profile?.avatar_url || null
    : profile?.avatar_url || null;

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-selecting same file
    if (!file || !user?.id) return;

    setError('');
    setMessage('');

    const validationErr = validateAvatarFile(file);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    if (isStagedMode) {
      const previewUrl = URL.createObjectURL(file);
      onStageFile(file, previewUrl);
      setMessage('Photo selected. Click "Save Changes" to apply.');
      return;
    }

    setBusy(true);
    try {
      const publicUrl = await uploadProfileAvatar(user.id, file);
      await updateProfile({ avatar_url: publicUrl });
      setMessage('Profile photo updated.');
    } catch (err) {
      setError(err?.message || 'Failed to upload photo.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    if (!user?.id) return;
    setError('');
    setMessage('');

    if (isStagedMode) {
      onStageRemove();
      setMessage('Photo marked for removal. Click "Save Changes" to apply.');
      return;
    }

    setBusy(true);
    try {
      await removeProfileAvatar(user.id);
      await updateProfile({ avatar_url: null });
      setMessage('Profile photo removed.');
    } catch (err) {
      setError(err?.message || 'Failed to remove photo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center gap-5">
      <div className="relative">
        <UserAvatar url={currentUrl} name={name} size={size} className="!w-24 !h-24 !text-base" />
        {busy && (
          <div className="avatar absolute inset-0 bg-surface/80 flex items-center justify-center">
            <Loader2 className="w-6 h-6 text-accent animate-spin" strokeWidth={1.8} />
          </div>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy || disabled}
            className="btn-primary !text-xs !py-1.5 !px-3.5"
          >
            <Camera className="w-3.5 h-3.5" strokeWidth={1.8} />
            {currentUrl ? 'Change Photo' : 'Upload Photo'}
          </button>
          {currentUrl && (
            <button
              type="button"
              onClick={handleRemove}
              disabled={busy || disabled}
              className="btn-secondary !text-xs !py-1.5 !px-3.5"
            >
              <Trash2 className="w-3.5 h-3.5 text-bad" strokeWidth={1.8} />
              Remove
            </button>
          )}
        </div>
        <p className="text-[11px] text-muted">
          Image files only (JPG, PNG, WebP). Max {MAX_AVATAR_FILE_MB} MB. Auto-cropped to square.
        </p>
        {error && <p className="text-[11px] text-bad font-medium">{error}</p>}
        {message && <p className="text-[11px] text-good font-medium">{message}</p>}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFile}
      />
    </div>
  );
}

export default AvatarUploader;
