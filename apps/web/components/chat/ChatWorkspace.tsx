'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppStore } from '@/store/useAppStore';
import ChatMessageItem, { type ChatMessage } from './ChatMessageItem';
import { createSseBuffer, type ChatSseEvent } from './sse-parser';
import { Bot, Send, BrainCircuit, Sparkles } from 'lucide-react';
import type { AgentMetadata } from '@repo/schemas';
import { useAuth } from '@/components/auth/AuthContext';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';

interface SessionHistoryResponse {
  id: string;
  messages?: Array<{
    role: 'user' | 'assistant';
    content: string;
    metadata?: AgentMetadata | null;
  }>;
}

export default function ChatWorkspace() {
  const queryClient = useQueryClient();
  const { user, handleUnauthorized } = useAuth();
  const { activeSessionId, setActiveSessionId, inputPrompt, setInputPrompt } = useAppStore();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [agentStatus, setAgentStatus] = useState<string | null>(null);

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const isStreamingRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const prevSessionIdRef = useRef<string | undefined>(activeSessionId);
  const skipNextAbortForSessionRef = useRef<string | undefined>(undefined);

  // Fetch session history using TanStack Query
  const { data: sessionHistoryData } = useQuery<SessionHistoryResponse | null>({
    queryKey: ['chat-history', user?.id, activeSessionId],
    queryFn: async () => {
      if (!activeSessionId || !user) return null;
      const res = await fetch(`${API_BASE}/chat/sessions/${activeSessionId}`, {
        credentials: 'include',
      });
      if (res.status === 401) {
        handleUnauthorized();
        throw new Error('Authentication expired.');
      }
      if (!res.ok) throw new Error('Failed to fetch session history');
      return res.json();
    },
    enabled: Boolean(user) && Boolean(activeSessionId),
  });

  // Abort active stream on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Abort active stream and reset local messages when user switches sessions
  useEffect(() => {
    if (prevSessionIdRef.current !== activeSessionId) {
      prevSessionIdRef.current = activeSessionId;
      if (skipNextAbortForSessionRef.current === activeSessionId) {
        skipNextAbortForSessionRef.current = undefined;
        return;
      }
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      isStreamingRef.current = false;
      setIsStreaming(false);
      setAgentStatus(null);
      if (!activeSessionId) {
        setMessages([]);
      }
    }
  }, [activeSessionId]);

  useEffect(() => {
    if (isStreamingRef.current) return;
    if (!activeSessionId) {
      setMessages([]);
      return;
    }
    if (sessionHistoryData?.messages) {
      setMessages(
        sessionHistoryData.messages.map((m) => ({
          role: m.role,
          content: m.content,
          metadata: m.metadata,
        })),
      );
    }
  }, [activeSessionId, sessionHistoryData]);

  useEffect(() => {
    const messagesContainer = messagesContainerRef.current;
    if (messagesContainer) {
      messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }
  }, [messages, agentStatus]);

  const handleSseEvent = (sseEvent: ChatSseEvent) => {
    if (sseEvent.event === 'status') {
      setAgentStatus(sseEvent.data.message);
      return;
    }

    if (sseEvent.event === 'token') {
      const tokenText = sseEvent.data.text;
      if (!tokenText) return;

      setMessages((prev) => {
        const next = [...prev];
        const lastIdx = next.length - 1;
        const lastMessage = next[lastIdx];
        if (lastMessage && lastMessage.role === 'assistant' && lastMessage.isStreaming) {
          next[lastIdx] = {
            ...lastMessage,
            content: lastMessage.content + tokenText,
          };
          return next;
        }
        return [
          ...next,
          {
            role: 'assistant',
            content: tokenText,
            isStreaming: true,
          },
        ];
      });
      return;
    }

    if (sseEvent.event === 'done') {
      const { sessionId, message, context, sources, trace, answerSource } = sseEvent.data;
      const finalMetadata: AgentMetadata = {
        ...(message.metadata ?? {
          context,
          sources,
          trace,
        }),
        ...(answerSource ? { answerSource } : {}),
      };

      setMessages((prev) => {
        const next = [...prev];
        const lastIdx = next.length - 1;
        const lastMessage = next[lastIdx];
        const completedMessage: ChatMessage = {
          role: 'assistant',
          content: message.content,
          metadata: finalMetadata,
          isStreaming: false,
        };
        if (lastMessage && lastMessage.role === 'assistant' && lastMessage.isStreaming) {
          next[lastIdx] = completedMessage;
          return next;
        }
        return [...next, completedMessage];
      });

      setAgentStatus(null);
      if (sessionId && sessionId !== activeSessionId) {
        skipNextAbortForSessionRef.current = sessionId;
        setActiveSessionId(sessionId);
      }
      queryClient.invalidateQueries({ queryKey: ['chat-sessions'] });
      queryClient.invalidateQueries({ queryKey: ['chat-history', user?.id, sessionId] });
      return;
    }

    if (sseEvent.event === 'error') {
      throw new Error(sseEvent.data.message || 'Streaming error');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const promptToSend = inputPrompt.trim();
    if (!promptToSend || isStreamingRef.current || !user) return;

    isStreamingRef.current = true;
    setIsStreaming(true);
    setAgentStatus('Connecting to AI agent...');
    setInputPrompt('');

    setMessages((prev) => [
      ...prev,
      { role: 'user', content: promptToSend },
    ]);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const res = await fetch(`${API_BASE}/chat/message/stream`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          sessionId: activeSessionId,
          prompt: promptToSend,
        }),
        signal: controller.signal,
      });

      if (res.status === 401) {
        handleUnauthorized();
        throw new Error('Your session has expired. Please sign in again.');
      }

      if (!res.ok) {
        let errMessage = `Request failed with status ${res.status}`;
        try {
          const errJson = (await res.json()) as { message?: string | string[] };
          if (Array.isArray(errJson.message)) {
            errMessage = errJson.message.join(', ');
          } else if (typeof errJson.message === 'string') {
            errMessage = errJson.message;
          }
        } catch {
          // Ignore non-JSON error body
        }
        throw new Error(errMessage);
      }

      if (!res.body) {
        throw new Error('Streaming response body is unavailable.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      const sseBuffer = createSseBuffer();
      let receivedDone = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunkText = decoder.decode(value, { stream: true });
        const events = sseBuffer.push(chunkText);
        for (const sseEvent of events) {
          if (sseEvent.event === 'done') receivedDone = true;
          handleSseEvent(sseEvent);
        }
      }

      const trailingEvents = sseBuffer.push(decoder.decode(), true);
      for (const sseEvent of trailingEvents) {
        if (sseEvent.event === 'done') receivedDone = true;
        handleSseEvent(sseEvent);
      }

      if (!receivedDone && !controller.signal.aborted) {
        throw new Error('Stream ended unexpectedly before completion.');
      }
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }

      const message =
        error instanceof Error ? error.message : 'Failed to stream response';

      setMessages((prev) => {
        const next = [...prev];
        const lastIdx = next.length - 1;
        const lastMessage = next[lastIdx];
        const errorText = `⚠️ Error: ${message}`;
        if (lastMessage && lastMessage.role === 'assistant' && lastMessage.isStreaming) {
          next[lastIdx] = {
            role: 'assistant',
            content: lastMessage.content
              ? `${lastMessage.content}\n\n${errorText}`
              : errorText,
            isStreaming: false,
          };
          return next;
        }
        return [
          ...next,
          {
            role: 'assistant',
            content: `⚠️ Connection Error: ${message}. Make sure NestJS backend is running at ${API_BASE}`,
          },
        ];
      });
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      isStreamingRef.current = false;
      setIsStreaming(false);
      setAgentStatus(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-950">
      {/* Workspace Header */}
      <div className="h-14 px-6 border-b border-slate-800/80 flex items-center justify-between bg-slate-900/40 backdrop-blur-md">
        <div className="flex items-center space-x-3">
          <Bot className="w-4 h-4 text-indigo-400" />
          <h2 className="text-xs font-semibold text-slate-200">
            Autonomous AI Agent (LangGraph Workflow)
          </h2>
        </div>
        <span className="text-[11px] px-3 py-1 rounded-full bg-slate-900 text-slate-400 border border-slate-800 font-medium">
          Hybrid RAG · PDF + General AI fallback
        </span>
      </div>

      {/* Messages Thread */}
      <div ref={messagesContainerRef} className="flex-1 overflow-y-auto p-6 space-y-4">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-8">
            <div className="p-4 rounded-2xl bg-indigo-600/10 border border-indigo-500/20 mb-4 shadow-xl">
              <BrainCircuit className="w-9 h-9 text-indigo-400" />
            </div>
            <h3 className="text-sm font-semibold text-slate-200 mb-1">
              Enterprise Autonomous AI Assistant
            </h3>
            <p className="text-xs text-slate-400 max-w-md mb-6 leading-relaxed">
              Ask questions across your uploaded PDFs and documentation. When the answer is outside your documents, the assistant falls back to general AI knowledge and labels the source clearly.
            </p>
            <div className="grid grid-cols-2 gap-3 max-w-lg w-full text-left">
              <button
                onClick={() => setInputPrompt('What happens if a tenant exceeds 150% of their rate limit burst threshold?')}
                className="p-3.5 bg-slate-900/80 border border-slate-800 rounded-2xl hover:border-indigo-500/50 text-xs text-slate-300 transition-all shadow-sm"
              >
                💡 "What happens if a tenant exceeds 150% of their rate limit burst threshold?"
              </button>
              <button
                onClick={() => setInputPrompt('What algorithm is used to encrypt PII data before saving it to PostgreSQL?')}
                className="p-3.5 bg-slate-900/80 border border-slate-800 rounded-2xl hover:border-indigo-500/50 text-xs text-slate-300 transition-all shadow-sm"
              >
                📚 "What algorithm is used to encrypt PII data before saving it to PostgreSQL?"
              </button>
              <button
                onClick={() => setInputPrompt('How much is the home office setup stipend and how many days do employees have to submit receipts?')}
                className="p-3.5 bg-slate-900/80 border border-slate-800 rounded-2xl hover:border-indigo-500/50 text-xs text-slate-300 transition-all shadow-sm"
              >
                📝 "How much is the home office setup stipend and how many days do employees have to submit receipts?"
              </button>
              <button
                onClick={() => setInputPrompt('What is the maximum hotel accommodation budget per night for international travel?')}
                className="p-3.5 bg-slate-900/80 border border-slate-800 rounded-2xl hover:border-indigo-500/50 text-xs text-slate-300 transition-all shadow-sm"
              >
                🏨 "What is the maximum hotel accommodation budget per night for international travel?"
              </button>
              <button
                onClick={() => setInputPrompt('What is our target uptime SLA and when are scheduled maintenance windows allowed?')}
                className="p-3.5 bg-slate-900/80 border border-slate-800 rounded-2xl hover:border-indigo-500/50 text-xs text-slate-300 transition-all shadow-sm"
              >
                🕒 "What is our target uptime SLA and when are scheduled maintenance windows allowed?"
              </button>
              <button
                onClick={() => setInputPrompt('What are the HNSW index parameters configured for vector search in PostgreSQL?')}
                className="p-3.5 bg-slate-900/80 border border-slate-800 rounded-2xl hover:border-indigo-500/50 text-xs text-slate-300 transition-all shadow-sm"
              >
                🕒 "What are the HNSW index parameters configured for vector search in PostgreSQL?"
              </button>
              <button
                onClick={() => setInputPrompt('How long is LangSmith telemetry data retained for compliance audits?')}
                className="p-3.5 bg-slate-900/80 border border-slate-800 rounded-2xl hover:border-indigo-500/50 text-xs text-slate-300 transition-all shadow-sm"
              >
                🕒 "How long is LangSmith telemetry data retained for compliance audits?"
              </button>
              <button
                onClick={() => setInputPrompt('How does the system handle PII like Social Security Numbers before sending prompts to external APIs?')}
                className="p-3.5 bg-slate-900/80 border border-slate-800 rounded-2xl hover:border-indigo-500/50 text-xs text-slate-300 transition-all shadow-sm"
              >
                🛡️ "How does the system handle PII like Social Security Numbers before sending prompts to external APIs?"
              </button>
              <button
                onClick={() => setInputPrompt('Which HTTP headers are returned when a developer exceeds their rate limit?')}
                className="p-3.5 bg-slate-900/80 border border-slate-800 rounded-2xl hover:border-indigo-500/50 text-xs text-slate-300 transition-all shadow-sm"
              >
                📡 "Which HTTP headers are returned when a developer exceeds their rate limit?"
              </button>
            </div>
          </div>
        ) : (
          messages.map((msg, idx) => (
            <ChatMessageItem
              key={idx}
              message={msg}
              index={idx}
            />
          ))
        )}

        {isStreaming && (
          <div className="flex items-center space-x-3 text-xs text-indigo-400 bg-slate-900/80 border border-indigo-500/30 w-max px-4 py-2.5 rounded-2xl animate-pulse shadow-lg backdrop-blur-md">
            <Sparkles className="w-4 h-4 animate-spin text-indigo-400" />
            <span>{agentStatus ?? 'LangGraph agent running...'}</span>
          </div>
        )}
      </div>

      {/* Input Prompt Form (Shadcn style bar) */}
      <div className="p-4 border-t border-slate-800/80 bg-slate-900/30 backdrop-blur-md">
        <form onSubmit={handleSubmit} className="max-w-4xl mx-auto flex space-x-3">
          <input
            type="text"
            value={inputPrompt}
            onChange={(e) => setInputPrompt(e.target.value)}
            disabled={isStreaming}
            placeholder="Ask your AI Agent anything or query indexed documents..."
            className="flex-1 bg-slate-900 border border-slate-800/90 rounded-2xl px-4 py-3 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500/80 disabled:opacity-60 transition-all shadow-inner"
          />
          <button
            type="submit"
            disabled={isStreaming || !inputPrompt.trim()}
            className="px-5 py-3 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 disabled:opacity-50 text-white text-xs font-semibold rounded-2xl flex items-center space-x-2 transition-all shadow-lg shadow-indigo-600/25"
          >
            <span>{isStreaming ? 'Streaming...' : 'Send'}</span>
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>
      </div>
    </div>
  );
}
