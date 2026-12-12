export interface Session {
  id: string;
  title: string;
  createdAt: string;
}

export interface SearchResultChunk {
  id: string;
  documentId: string;
  title: string;
  content: string;
  chunkIndex: number;
  metadata: Record<string, unknown>;
  similarity: number;
}

export interface UserDocument {
  id: string;
  title: string;
  filename: string;
  fileType: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  _count: {
    chunks: number;
  };
}
