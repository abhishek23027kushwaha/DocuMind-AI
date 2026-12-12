'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AuthUser, LoginDto, RegisterDto } from '@repo/schemas';
import api, { registerUnauthorizedHandler } from '@/utils/api';
import { useAppStore, useDocIngestionStore } from '@/store/useAppStore';

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  login: (payload: LoginDto) => Promise<AuthUser>;
  register: (payload: RegisterDto) => Promise<AuthUser>;
  logout: () => Promise<void>;
  handleUnauthorized: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const queryClient = useQueryClient();

  const clearClientState = useCallback(() => {
    setUser(null);
    useAppStore.getState().setActiveSessionId(undefined);
    useAppStore.getState().setActiveTab('chat');
    useAppStore.getState().setInputPrompt('');
    useDocIngestionStore.getState().setIngestStatus(null);
    queryClient.clear();
  }, [queryClient]);

  const handleUnauthorized = useCallback(() => {
    clearClientState();
  }, [clearClientState]);

  useEffect(() => {
    registerUnauthorizedHandler(handleUnauthorized);
    return () => registerUnauthorizedHandler(null);
  }, [handleUnauthorized]);

  useEffect(() => {
    let active = true;
    const loadSession = async () => {
      try {
        const { data } = await api.get<{ user: AuthUser }>('/auth/me');
        if (active) setUser(data.user);
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setIsLoading(false);
      }
    };
    loadSession();
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(
    async (payload: LoginDto): Promise<AuthUser> => {
      const { data } = await api.post<{ token: string; user: AuthUser }>(
        '/auth/login',
        payload,
      );
      queryClient.clear();
      useAppStore.getState().setActiveSessionId(undefined);
      setUser(data.user);
      return data.user;
    },
    [queryClient],
  );

  const register = useCallback(
    async (payload: RegisterDto): Promise<AuthUser> => {
      const { data } = await api.post<{ token: string; user: AuthUser }>(
        '/auth/register',
        payload,
      );
      queryClient.clear();
      useAppStore.getState().setActiveSessionId(undefined);
      setUser(data.user);
      return data.user;
    },
    [queryClient],
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // Clear local state regardless of network result
    } finally {
      clearClientState();
    }
  }, [clearClientState]);

  return (
    <AuthContext.Provider
      value={{ user, isLoading, login, register, logout, handleUnauthorized }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
