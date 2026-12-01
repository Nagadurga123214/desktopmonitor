
import { useEffect, useState, useMemo, useCallback } from 'react';
import { AuthContext } from './authContextDef';
import {
  login,
  registerEmployee,
  getCurrentUser,
  logout,
} from '../services/authService';

const SESSION_KEY = 'access_token';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);

  const applyAuthenticatedUser = useCallback((data) => {
    if (!data) return;

    setUser(data);
    setProfile(data);

    setSession({
      access_token: localStorage.getItem(SESSION_KEY),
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

    return () => {
      mounted = false;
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
    setUser(null);
    setSession(null);
    setProfile(null);
  }, []);

  // Profile updates require a backend endpoint that has not yet been implemented.
  const updateProfile = useCallback(async () => {
    throw new Error(
      'Profile updates are not available yet. The backend profile-update endpoint must be implemented first.'
    );
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!localStorage.getItem(SESSION_KEY)) return null;

    const currentUser = await getCurrentUser();

    setUser(currentUser);
    setProfile(currentUser);

    return currentUser;
  }, []);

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
