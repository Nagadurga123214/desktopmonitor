
import { useEffect, useState, useMemo, useCallback } from 'react';
import { AuthContext } from './authContextDef';
import {
  login,
  registerEmployee,
  getCurrentUser,
  updateCurrentUserProfile,
  logout,
} from '../services/authService';
import { API_BASE_URL } from '../services/apiClient';

const SESSION_KEY = 'access_token';

function syncDesktopAgentToken(token) {
  try {
    if (typeof window !== 'undefined' && window?.desktopAPI?.syncAuthToken) {
      window.desktopAPI.syncAuthToken(token || null, API_BASE_URL);
    }
  } catch {
    // Non-blocking when running outside Electron
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);

  const applyAuthenticatedUser = useCallback((data) => {
    if (!data) return;

    const token = localStorage.getItem(SESSION_KEY);
    syncDesktopAgentToken(token);

    setUser(data);
    setProfile(data);

    setSession({
      access_token: token,
      token_type: 'bearer',
      user: data,
    });
  }, []);

  // Restore an existing JWT session when the app starts.
  useEffect(() => {
    let mounted = true;

    async function restoreSession() {
      const token = localStorage.getItem(SESSION_KEY);

      if (!token) {
        if (mounted) setLoading(false);
        return;
      }

      try {
        const currentUser = await getCurrentUser();

        if (mounted) {
          applyAuthenticatedUser(currentUser);
        }
      } catch (error) {
        console.warn('Session restoration failed:', error.message);
        logout();
        syncDesktopAgentToken(null);

        if (mounted) {
          setUser(null);
          setProfile(null);
          setSession(null);
        }
      } finally {
        if (mounted) setLoading(false);
      }
    }

    restoreSession();

    const handleSessionRevoked = () => {
      logout();
      syncDesktopAgentToken(null);
      if (mounted) {
        setUser(null);
        setProfile(null);
        setSession(null);
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('td_session_revoked', handleSessionRevoked);
    }

    return () => {
      mounted = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('td_session_revoked', handleSessionRevoked);
      }
    };
  }, [applyAuthenticatedUser]);

  // Login using FastAPI.
  const signIn = useCallback(async (email, password) => {
    const result = await login(email.trim().toLowerCase(), password);

    applyAuthenticatedUser(result.user);

    return result;
  }, [applyAuthenticatedUser]);

  // Registration creates a pending employee account.
  const signUp = useCallback(async (email, password, fullName) => {
    const result = await registerEmployee({
      full_name: fullName.trim(),
      email: email.trim().toLowerCase(),
      password,
    });

    return {
      user: result,
      session: null,
    };
  }, []);

  // Email confirmation is not part of the current FastAPI workflow.
  const resendConfirmationEmail = useCallback(async () => {
    throw new Error(
      'Email confirmation is not enabled. Your registration is pending administrator approval.'
    );
  }, []);

  // Logout and clear the local JWT session.
  const signOut = useCallback(async () => {
    logout();
    syncDesktopAgentToken(null);
    setUser(null);
    setSession(null);
    setProfile(null);
  }, []);

  // Update permitted personal profile fields via FastAPI + MySQL.
  const updateProfile = useCallback(async (updates) => {
    if (!localStorage.getItem(SESSION_KEY)) {
      throw new Error('Authentication session is required to update profile.');
    }

    const updatedUser = await updateCurrentUserProfile(updates);
    applyAuthenticatedUser(updatedUser);
    return updatedUser;
  }, [applyAuthenticatedUser]);

  const refreshProfile = useCallback(async () => {
    if (!localStorage.getItem(SESSION_KEY)) return null;

    const currentUser = await getCurrentUser();
    applyAuthenticatedUser(currentUser);
    return currentUser;
  }, [applyAuthenticatedUser]);

  const value = useMemo(
    () => ({
      user,
      session,
      profile,
      loading,
      signIn,
      signUp,
      signOut,
      resendConfirmationEmail,
      updateProfile,
      refreshProfile,
    }),
    [
      user,
      session,
      profile,
      loading,
      signIn,
      signUp,
      signOut,
      resendConfirmationEmail,
      updateProfile,
      refreshProfile,
    ]
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}
