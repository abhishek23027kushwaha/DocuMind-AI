import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { ConfigService } from '@nestjs/config';
import type { RagSearchResult, RagService } from '../rag/rag.service.js';
import { AgentService } from './agent.service.js';

interface RecordedCall {
  messages: BaseMessage[];
}

function makeConfig(overrides: Record<string, string> = {}): ConfigService {
  const values: Record<string, string> = {
    GEMINI_API_KEY: 'test-key',
    GEMINI_CHAT_MODEL: 'gemini-3.1-flash-lite',
    GEMINI_THINKING_BUDGET: '0',
    RAG_RELEVANCE_THRESHOLD: '0.6',
    AGENT_MAX_RETRIES: '1',
    ...overrides,
  };
  return {
    get: <T = string>(key: string) => values[key] as T | undefined,
  } as unknown as ConfigService;
}

function setupAgentService(options: {
  chunksByCall: RagSearchResult[][];
  graderResponses?: string[];
  modelHandler: (messages: BaseMessage[], callIndex: number) => Promise<AIMessage> | AIMessage;
  maxRetries?: string;
}) {
  let searchCall = 0;
  const searchQueries: string[] = [];
  const searchUserIds: string[] = [];
  const ragService = {
    hybridSearch: async ({ query }: { query: string; limit?: number }, userId: string) => {
      searchQueries.push(query);
      searchUserIds.push(userId);
      const result = options.chunksByCall[Math.min(searchCall, options.chunksByCall.length - 1)] ?? [];
      searchCall += 1;
      return result;
    },
  } as unknown as RagService;

  const service = new AgentService(
    makeConfig(options.maxRetries !== undefined ? { AGENT_MAX_RETRIES: options.maxRetries } : {}),
    ragService,
  );

  const graderCalls: RecordedCall[] = [];
  let graderIndex = 0;
  (service as unknown as { grader: unknown }).grader = {
    invoke: async (messages: BaseMessage[]) => {
      graderCalls.push({ messages });
      const text = options.graderResponses?.[graderIndex] ?? 'GRADE: irrelevant\nREASON: off topic';
      graderIndex += 1;
      return new AIMessage(text);
    },
  };

  const modelCalls: RecordedCall[] = [];
  let modelIndex = 0;
  (service as unknown as { model: unknown }).model = {
    invoke: async (messages: BaseMessage[]) => {
      modelCalls.push({ messages });
      const current = modelIndex;
      modelIndex += 1;
      return await options.modelHandler(messages, current);
    },
  };

  return { service, searchQueries, searchUserIds, graderCalls, modelCalls };
}

const PDF_NETWORKS_CHUNK: RagSearchResult = {
  id: 'chunk-1',
  documentId: 'doc-networks',
  title: 'Computer Networks PDF',
  content: 'The OSI Model has 7 layers: Physical, Data Link, Network, Transport, Session, Presentation, and Application.',
  chunkIndex: 0,
  metadata: { totalPages: 12 },
  similarity: 0.84,
};

const WEAK_CHUNK: RagSearchResult = {
  id: 'chunk-weak',
  documentId: 'doc-networks',
  title: 'Computer Networks PDF',
  content: 'TCP uses a three-way handshake (SYN, SYN-ACK, ACK) to establish connections.',
  chunkIndex: 3,
  metadata: { totalPages: 12 },
  similarity: 0.41,
};

describe('AgentService Hybrid RAG + General AI Fallback', () => {
  it('1. answers fully from uploaded PDF when chunks are relevant', async () => {
    const { service, modelCalls, searchUserIds } = setupAgentService({
      chunksByCall: [[PDF_NETWORKS_CHUNK]],
      graderResponses: ['GRADE: relevant\nREASON: chunk directly defines the 7 OSI Model layers'],
      modelHandler: () =>
        new AIMessage('The OSI Model consists of 7 layers starting from Physical to Application [1].'),
    });

    const result = await service.runAgent('What is the OSI Model?', 'user-a');

    expect(searchUserIds).toEqual(['user-a']);
    expect(result.answerSource).toBe('pdf');
    expect(result.grade).toBe('relevant');
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]?.title).toBe('Computer Networks PDF');
    expect(result.response).toContain('[1]');
    expect(result.trace.map((s) => s.node)).toEqual(['retrieve', 'grade', 'generate']);
    expect(String(modelCalls[0]?.messages[0]?.content)).toContain('Retrieved context:');
  });

  it('2. falls back to General AI without passing irrelevant PDF chunks for unrelated questions', async () => {
    const { service, modelCalls } = setupAgentService({
      chunksByCall: [[WEAK_CHUNK], [WEAK_CHUNK]],
      graderResponses: [
        'GRADE: irrelevant\nREASON: chunk discusses TCP, not MongoDB',
        'GRADE: irrelevant\nREASON: still no MongoDB documentation',
      ],
      modelHandler: (_msgs, callIdx) => {
        if (callIdx === 0) return new AIMessage('MongoDB NoSQL document database overview');
        return new AIMessage('MongoDB is a document-oriented NoSQL database that stores data in BSON documents.');
      },
    });

    const result = await service.runAgent('What is MongoDB?', 'user-a');

    expect(result.answerSource).toBe('general');
    expect(result.grade).toBe('irrelevant');
    expect(result.sources).toEqual([]);
    expect(result.context).toBe('');
    expect(result.response).toContain('MongoDB is a document-oriented NoSQL database');
    expect(result.trace.map((s) => s.node)).toEqual([
      'retrieve',
      'grade',
      'rewrite',
      'retrieve',
      'grade',
      'fallback',
    ]);

    const fallbackSystemPrompt = String(modelCalls[1]?.messages[0]?.content);
    expect(fallbackSystemPrompt).toContain('general AI knowledge');
    expect(fallbackSystemPrompt).not.toContain(WEAK_CHUNK.content);
  });

  it('3. handles mixed/partial questions using PDF + General AI knowledge', async () => {
    const { service, modelCalls } = setupAgentService({
      chunksByCall: [[PDF_NETWORKS_CHUNK]],
      graderResponses: [
        'GRADE: partial\nREASON: PDF explains the OSI Model but does not mention MongoDB',
      ],
      modelHandler: () =>
        new AIMessage(
          'From uploaded document: The OSI Model has 7 network layers [1]. From general AI knowledge: MongoDB is a NoSQL document database.',
        ),
    });

    const result = await service.runAgent('Explain the difference between the OSI Model and MongoDB.', 'user-a');

    expect(result.answerSource).toBe('mixed');
    expect(result.grade).toBe('partial');
    expect(result.sources).toHaveLength(1);
    expect(result.trace.map((s) => s.node)).toEqual(['retrieve', 'grade', 'generate']);
    expect(String(modelCalls[0]?.messages[0]?.content)).toContain('covers PART of the user\'s question');
  });

  it('4. clears weak/irrelevant chunks before General AI fallback', async () => {
    const { service, modelCalls } = setupAgentService({
      chunksByCall: [[WEAK_CHUNK]],
      maxRetries: '0',
      graderResponses: ['GRADE: irrelevant\nREASON: weak similarity and unrelated topic'],
      modelHandler: () => new AIMessage('General AI response acknowledging no PDF match.'),
    });

    const result = await service.runAgent('What is Kubernetes?', 'user-a');

    expect(result.answerSource).toBe('general');
    expect(result.sources).toEqual([]);
    expect(result.context).toBe('');
    expect(result.bestSimilarity).toBe(0.41);
    expect(String(modelCalls[0]?.messages[0]?.content)).not.toContain('TCP uses a three-way handshake');
  });

  it('5. handles empty/missing PDF context cleanly and falls back to General AI', async () => {
    const { service, graderCalls } = setupAgentService({
      chunksByCall: [[]],
      maxRetries: '0',
      modelHandler: () => new AIMessage('Python is a high-level general-purpose programming language.'),
    });

    const result = await service.runAgent('What is Python?', 'user-a');

    expect(graderCalls).toHaveLength(0);
    expect(result.answerSource).toBe('general');
    expect(result.sources).toEqual([]);
    expect(result.context).toBe('');
    expect(result.bestSimilarity).toBe(0);
    expect(result.trace.map((s) => s.node)).toEqual(['retrieve', 'grade', 'fallback']);
  });

  it('6. handles LLM fallback failure gracefully without crashing or fabricating citations', async () => {
    const { service } = setupAgentService({
      chunksByCall: [[]],
      maxRetries: '0',
      modelHandler: () => {
        throw new Error('429 quota exceeded');
      },
    });

    const result = await service.runAgent('What is GraphQL?', 'user-a');

    expect(result.answerSource).toBe('general');
    expect(result.sources).toEqual([]);
    expect(result.context).toBe('');
    expect(result.response).toContain('general AI fallback failed');
    expect(result.response).toContain('429 quota exceeded');
    expect(result.trace.at(-1)?.node).toBe('fallback');
    expect(result.trace.at(-1)?.detail).toContain('General AI fallback failed');
  });
});
