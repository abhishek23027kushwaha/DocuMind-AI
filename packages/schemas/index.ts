import { z } from 'zod';

// 1. Define the shared Zod Schema
export const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  email: z.string().trim().email("Please enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});

export const updateSessionSchema = z.object({
  title: z.string().trim().min(2, "Title is too short").max(100),
});

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
}

export const ingestDocumentSchema = z.object({
  title: z.string().min(2, "Title is too short"),
  filename: z.string().min(2, "Filename is too short"),
  fileType: z.string().optional(),
  content: z.string().min(10, "Content is too short"),
  metadata: z.record(z.any()).optional(),
});

export const searchOptionsSchema = z.object({
  query: z.string().min(1, "Query is required"),
  limit: z.number().optional(),
  metadataFilter: z.record(z.any()).optional(),
});

// Define the Zod schemas for CreateSessionDto and CreateMessageDto
export const createSessionSchema = z.object({
  title: z.string().min(2, "Title is too short").optional(),
});

export const createMessageSchema = z.object({
  sessionId: z.string().uuid("Invalid session ID").optional(),
  prompt: z.string().min(1, "Prompt is required"),
});

// Trace persisted with each assistant message and rendered next to the answer
export const agentTraceStepSchema = z.object({
  node: z.enum(['retrieve', 'grade', 'rewrite', 'generate', 'fallback']),
  attempt: z.number().int().min(0),
  detail: z.string(),
  similarity: z.number().optional(),
  durationMs: z.number().int().min(0),
});

export const agentSourceSchema = z.object({
  documentId: z.string(),
  title: z.string(),
  chunkIndex: z.number().int().min(0),
  similarity: z.number(),
  preview: z.string(),
});

export const answerSourceSchema = z.enum(['pdf', 'general', 'mixed']);

export const agentMetadataSchema = z.object({
  context: z.string().optional(),
  trace: z.array(agentTraceStepSchema).optional(),
  sources: z.array(agentSourceSchema).optional(),
  answerSource: answerSourceSchema.optional(),
});

// 2. Infer and export the TypeScript Type from the schema
export type RegisterDto = z.infer<typeof registerSchema>;
export type LoginDto = z.infer<typeof loginSchema>;
export type UpdateSessionDto = z.infer<typeof updateSessionSchema>;
export type IngestDocumentDto = z.infer<typeof ingestDocumentSchema>;
export type SearchOptions = z.infer<typeof searchOptionsSchema>;
export type CreateSessionDto = z.infer<typeof createSessionSchema>;
export type CreateMessageDto = z.infer<typeof createMessageSchema>;
export type AgentTraceStep = z.infer<typeof agentTraceStepSchema>;
export type AgentSource = z.infer<typeof agentSourceSchema>;
export type AnswerSource = z.infer<typeof answerSourceSchema>;
export type AgentMetadata = z.infer<typeof agentMetadataSchema>;
