import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './api';
import type { Staff, Business } from '@aero-group/contracts';
import { business } from '@aero-group/contracts';
const Context = createContext<{
  user: Staff | null;
  loading: boolean;
  error: Error | null;
  brand: Business;
}>({ user: null, loading: true, error: null, brand: business });
export function SessionProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const auth = useQuery({
    queryKey: ['session'],
    queryFn: async () => {
      try {
        return (await api<{ user: Staff }>('/auth/me')).user;
      } catch (e) {
        if (e instanceof ApiError && [401, 403].includes(e.status)) return null;
        throw e;
      }
    },
    retry: false,
    staleTime: 60000,
  });
  const brand = useQuery({
    queryKey: ['branding'],
    queryFn: () => api<Business>('/branding'),
    staleTime: 60000,
    retry: 1,
  });
  useEffect(() => {
    const logout = () => client.setQueryData(['session'], null);
    window.addEventListener('aero:unauthorized', logout);
    return () => window.removeEventListener('aero:unauthorized', logout);
  }, [client]);
  return (
    <Context.Provider
      value={{
        user: auth.data || null,
        loading: auth.isPending,
        error: auth.error,
        brand: brand.data || business,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export const useSession = () => useContext(Context);
