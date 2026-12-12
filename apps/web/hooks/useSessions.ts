import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/utils/api';
import { Session } from '@/utils/types';
import { CreateSessionDto } from '@repo/schemas';
import { useAuth } from '@/components/auth/AuthContext';

const fetchSessions = async (): Promise<Session[]> => {
  const { data } = await api.get('/chat/sessions');
  return data;
};

const createSession = async (session: CreateSessionDto): Promise<Session> => {
  const { data } = await api.post('/chat/sessions', session);
  return data;
};

const deleteSession = async (sessionId: string): Promise<{ deleted: boolean; sessionId: string }> => {
  const { data } = await api.delete(`/chat/sessions/${sessionId}`);
  return data;
};

export function useCreateSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createSession,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['chat-sessions'] }),
  });
}

export function useDeleteSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteSession,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['chat-sessions'] }),
  });
}

export function useSessions() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['chat-sessions', user?.id],
    queryFn: () => fetchSessions(),
    enabled: Boolean(user),
  });
}
