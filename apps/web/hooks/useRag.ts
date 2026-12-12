import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/utils/api';
import { SearchResultChunk, UserDocument } from '@/utils/types';
import { IngestDocumentDto } from '@repo/schemas';
import { useDocIngestionStore } from '@/store/useAppStore';
import { useAuth } from '@/components/auth/AuthContext';

export const fetchRagSearch = async (query: string, limit: number = 5): Promise<SearchResultChunk[]> => {
  if (!query.trim()) return [];
  const params = new URLSearchParams();
  params.append('query', query);
  params.append('limit', limit.toString());
  const { data } = await api.get('/rag/search', { params });
  return data;
};

export const fetchDocuments = async (): Promise<UserDocument[]> => {
  const { data } = await api.get('/rag/documents');
  return data;
};

export const deleteDocumentById = async (id: string): Promise<{ deleted: boolean; documentId: string }> => {
  const { data } = await api.delete(`/rag/documents/${id}`);
  return data;
};

export const ingestDocument = async (payload: IngestDocumentDto) => {
  const { data } = await api.post('/rag/ingest', payload);
  return data;
};

export const ingestPdfDocument = async (formData: FormData) => {
  const { data } = await api.post('/rag/ingest/pdf', formData, {
    headers: { 'Content-Type': undefined },
  });
  return data;
};

export function useRagSearch(query: string, limit: number = 5) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['rag-search', user?.id, query, limit],
    queryFn: () => fetchRagSearch(query, limit),
    enabled: Boolean(user) && Boolean(query.trim()),
    staleTime: 1000 * 60 * 2,
  });
}

export function useDocuments() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['rag-documents', user?.id],
    queryFn: fetchDocuments,
    enabled: Boolean(user),
  });
}

export function useDeleteDocument() {
  const queryClient = useQueryClient();
  const { setIngestStatus } = useDocIngestionStore();
  return useMutation({
    mutationFn: deleteDocumentById,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rag-documents'] });
      queryClient.invalidateQueries({ queryKey: ['rag-search'] });
    },
    onError: (error: unknown) => {
      setIngestStatus(`❌ Failed to delete document: ${getErrorMessage(error)}`);
    },
  });
}

function getErrorMessage(error: unknown): string {
  const err = error as {
    response?: { data?: { message?: string | string[] } };
    message?: string;
  };
  const serverMessage = err?.response?.data?.message;
  if (Array.isArray(serverMessage)) return serverMessage.join(', ');
  if (typeof serverMessage === 'string' && serverMessage.trim()) return serverMessage;
  return err?.message || 'Unknown error';
}

export function useIngestDocument() {
  const { setIngestStatus, setDocTitle, setDocFilename, setDocContent } = useDocIngestionStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ingestDocument,
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['rag-search'] });
      queryClient.invalidateQueries({ queryKey: ['rag-documents'] });
      setIngestStatus(`✅ Successfully indexed document "${data.title}"! Total vector chunks created: ${data.totalChunks}`);
      setDocTitle('');
      setDocFilename('');
      setDocContent('');
    },
    onError: (error: unknown) => {
      setIngestStatus(`❌ Error during ingestion: ${getErrorMessage(error)}`);
    },
  });
}

export function useIngestPdf() {
  const { setIngestStatus, setDocTitle, setDocTags } = useDocIngestionStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ingestPdfDocument,
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['rag-search'] });
      queryClient.invalidateQueries({ queryKey: ['rag-documents'] });
      const pagesLabel = data.totalPages ? `${data.totalPages} pages, ` : '';
      setIngestStatus(
        `✅ Successfully indexed PDF "${data.title}" (${pagesLabel}${data.totalChunks} vector chunks)!`,
      );
      setDocTitle('');
      setDocTags('');
    },
    onError: (error: unknown) => {
      setIngestStatus(`❌ Error during PDF upload: ${getErrorMessage(error)}`);
    },
  });
}
