import type { AgentSource, AgentTraceStep, AnswerSource } from '@repo/schemas';

export type ChatSseEvent =
  | { event: 'status'; data: { node: string; message: string } }
  | { event: 'token'; data: { text: string } }
  | {
      event: 'done';
      data: {
        sessionId: string;
        userPrompt: string;
        message: {
          id: string;
          sessionId: string;
          role: string;
          content: string;
          metadata?: {
            context?: string;
            trace?: AgentTraceStep[];
            sources?: AgentSource[];
            answerSource?: AnswerSource;
          } | null;
        };
        context: string;
        sources: AgentSource[];
        trace: AgentTraceStep[];
        answerSource?: AnswerSource;
      };
    }
  | { event: 'error'; data: { message: string } };

function parseSseBlock(block: string): ChatSseEvent | null {
  const lines = block.split('\n');
  let eventName = 'message';
  const dataLines: string[] = [];

  for (const rawLine of lines) {
    if (!rawLine || rawLine.startsWith(':')) continue;

    const colonIndex = rawLine.indexOf(':');
    const field = colonIndex === -1 ? rawLine : rawLine.slice(0, colonIndex);
    const value =
      colonIndex === -1 ? '' : rawLine.slice(colonIndex + 1).replace(/^ /, '');

    if (field === 'event') {
      eventName = value;
    } else if (field === 'data') {
      dataLines.push(value);
    }
  }

  if (dataLines.length === 0) return null;

  const rawData = dataLines.join('\n');
  const parsed = JSON.parse(rawData) as Record<string, unknown>;

  if (
    eventName === 'status' ||
    eventName === 'token' ||
    eventName === 'done' ||
    eventName === 'error'
  ) {
    return { event: eventName, data: parsed } as ChatSseEvent;
  }

  return null;
}

/**
 * Incrementally consumes decoded UTF-8 chunks and yields parsed SSE events
 * while buffering incomplete trailing frames across network boundaries.
 */
export function createSseBuffer() {
  let buffer = '';

  const push = (chunk: string, flush = false): ChatSseEvent[] => {
    if (chunk) {
      buffer += chunk.replace(/\r\n/g, '\n');
    }

    const blocks = buffer.split('\n\n');
    buffer = flush ? '' : (blocks.pop() ?? '');

    const events: ChatSseEvent[] = [];
    for (const block of blocks) {
      const trimmed = block.trim();
      if (!trimmed) continue;
      const parsed = parseSseBlock(trimmed);
      if (parsed) events.push(parsed);
    }
    return events;
  };

  return { push };
}
