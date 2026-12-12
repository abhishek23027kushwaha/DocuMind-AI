'use client';

import React, { useRef, useEffect } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import AgentTraceVisualizer from './AgentTraceVisualizer';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { FileText, Globe, Layers } from 'lucide-react';
import type { AgentMetadata, AnswerSource } from '@repo/schemas';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  metadata?: AgentMetadata | null;
  isStreaming?: boolean;
}

interface ChatMessageItemProps {
  message: ChatMessage;
  index: number;
}

const SOURCE_BADGE: Record<
  AnswerSource,
  {
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    className: string;
  }
> = {
  pdf: {
    label: 'Source: Uploaded PDF',
    icon: FileText,
    className: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10',
  },
  general: {
    label: 'Source: General AI Knowledge (Not found in uploaded PDF)',
    icon: Globe,
    className: 'text-sky-300 border-sky-500/40 bg-sky-500/10',
  },
  mixed: {
    label: 'Source: PDF + General AI Knowledge',
    icon: Layers,
    className: 'text-amber-300 border-amber-500/40 bg-amber-500/10',
  },
};

function resolveAnswerSource(metadata?: AgentMetadata | null): AnswerSource | undefined {
  if (metadata?.answerSource) return metadata.answerSource;
  const trace = metadata?.trace;
  if (!trace || trace.length === 0) return undefined;
  if (trace.some((step) => step.node === 'fallback')) return 'general';
  if (trace.some((step) => step.node === 'generate')) return 'pdf';
  return undefined;
}

export default function ChatMessageItem({ message, index }: ChatMessageItemProps) {
  const msgRef = useRef<HTMLDivElement>(null);
  const traceRef = useRef<HTMLDivElement>(null);

  const isUser = message.role === 'user';
  const isStreaming = Boolean(message.isStreaming) && !isUser;
  const answerSource = !isUser && !isStreaming ? resolveAnswerSource(message.metadata) : undefined;
  const sourceBadge = answerSource ? SOURCE_BADGE[answerSource] : undefined;
  const SourceIcon = sourceBadge?.icon;

  // GSAP message entrance animation
  useGSAP(() => {
    gsap.from(msgRef.current, {
      y: 15,
      opacity: 0,
      duration: 0.4,
      ease: 'power2.out',
    });
  }, []);

  // GSAP entrance animation for Agent Trace after streaming completes
  useEffect(() => {
    if (!isStreaming && traceRef.current && !isUser) {
      gsap.fromTo(
        traceRef.current,
        { opacity: 0, y: 10 },
        { opacity: 1, y: 0, duration: 0.3, ease: 'power2.out' }
      );
    }
  }, [isStreaming, isUser]);

  return (
    <div
      ref={msgRef}
      className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} mb-4`}
    >
      <div
        className={`max-w-2xl rounded-2xl px-4.5 py-3 text-xs leading-relaxed shadow-sm transition-all ${
          isUser
            ? 'bg-gradient-to-r from-indigo-600 to-indigo-700 text-white rounded-br-none shadow-indigo-600/20'
            : 'bg-slate-900 border border-slate-800 text-slate-200 rounded-bl-none shadow-slate-900/40'
        }`}
      >
        {isUser ? (
          <span>{message.content}</span>
        ) : (
          <div className="space-y-2.5">
            {sourceBadge && SourceIcon && (
              <div
                className={`inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-full border text-[10px] font-semibold ${sourceBadge.className}`}
              >
                <SourceIcon className="w-3 h-3 shrink-0" />
                <span>{sourceBadge.label}</span>
              </div>
            )}
            <div className="prose prose-invert prose-xs max-w-none text-slate-200 leading-relaxed font-sans relative">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {message.content}
              </ReactMarkdown>
              {isStreaming && (
                <span className="inline-block w-1.5 h-3.5 ml-1 bg-indigo-400 animate-pulse rounded-sm align-middle" />
              )}
            </div>
          </div>
        )}
      </div>

      {!isUser && !isStreaming && (message.metadata?.context || message.metadata?.trace?.length) && (
        <div ref={traceRef}>
          <AgentTraceVisualizer
            index={index}
            context={message.metadata?.context}
            trace={message.metadata?.trace}
            sources={message.metadata?.sources}
            answerSource={answerSource}
          />
        </div>
      )}
    </div>
  );
}
