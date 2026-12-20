import { useEffect, useState, useCallback } from 'react';
import { apiPost, apiGet, apiMutateWithCsrf } from './api';
import { AuthContext, type AuthContextType, type AuthUser } from './authContextInstance';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    apiGet<AuthUser>('/me', controller.signal)
      .then((principal) => setUser(principal))
      .catch(() => setUser(null))
      .finally(() => setIsLoading(false));
    return () => controller.abort();
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const response = await apiPost<{
      user: AuthUser;
      csrfToken: string;
      expiresAt: string;
    }>('/auth/login', { email, password });
    setUser(response.user);
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiMutateWithCsrf('/auth/logout', 'POST', {});
    } catch {
      // Ignore logout errors – always clear local state
    }
    setUser(null);
  }, []);

  const value: AuthContextType = {
    user,
    isAuthenticated: !!user,
    isLoading,
    login,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

