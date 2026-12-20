import { createContext } from 'react';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: string;
  roles: Array<{ id: string; name: string }>;
  permissions: string[];
}

export interface AuthContextType {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | null>(null);
