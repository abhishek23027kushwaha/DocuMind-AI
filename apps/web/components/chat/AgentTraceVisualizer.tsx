'use client';

import React from 'react';
import { useAppStore } from '@/store/useAppStore';
import {
  Layers,
  ChevronDown,
  ChevronRight,
  Search,
  ShieldCheck,
  Globe,
  PenLine,
  Sparkles,
  FileText,
} from 'lucide-react';
import type { AgentSource, AgentTraceStep, AnswerSource } from '@repo/schemas';

interface AgentTraceVisualizerProps {
  index: number;
  context?: string;
  trace?: AgentTraceStep[];
  sources?: AgentSource[];
  answerSource?: AnswerSource;
}

const NODE_META: Record<
  AgentTraceStep['node'],
  { label: string; icon: React.ComponentType<{ className?: string }>; tone: string }
> = {
  retrieve: { label: 'Retrieve', icon: Search, tone: 'text-sky-400 border-sky-500/40 bg-sky-500/10' },
  grade: { label: 'Grade', icon: ShieldCheck, tone: 'text-violet-400 border-violet-500/40 bg-violet-500/10' },
  rewrite: { label: 'Rewrite', icon: PenLine, tone: 'text-amber-400 border-amber-500/40 bg-amber-500/10' },
  generate: { label: 'Generate', icon: Sparkles, tone: 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10' },
  fallback: { label: 'General AI', icon: Globe, tone: 'text-sky-400 border-sky-500/40 bg-sky-500/10' },
};

export default function AgentTraceVisualizer({ index, context, trace, sources, answerSource }: AgentTraceVisualizerProps) {
  const { expandedTraces, toggleTrace } = useAppStore();
  const isExpanded = expandedTraces[index] || false;

  const steps = trace ?? [];
  if (steps.length === 0 && !context) return null;

  const resolvedSource: AnswerSource =
    answerSource ?? (steps.some((step) => step.node === 'fallback') ? 'general' : 'pdf');
  const topSimilarity = sources?.[0]?.similarity ?? steps.find((step) => typeof step.similarity === 'number')?.similarity;
  const summary = steps.length > 0 ? `${steps.length} steps` : 'retrieved context';

  return (
    <div className="mt-2 max-w-2xl w-full font-sans">
      <button
        onClick={() => toggleTrace(index)}
        className="flex items-center space-x-2 text-[11px] text-slate-400 hover:text-indigo-400 transition py-1 font-medium"
      >
        {isExpanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-indigo-400" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5" />
        )}
        <Layers className="w-3.5 h-3.5 text-indigo-400" />
        <span>Agent trace</span>
        <span className="text-slate-600">·</span>
        <span>{summary}</span>
        {typeof topSimilarity === 'number' && (
          <>
            <span className="text-slate-600">·</span>
            <span className="font-mono">top {topSimilarity.toFixed(3)}</span>
          </>
        )}
        {steps.length > 0 && (
          <span
            className={`ml-1 px-1.5 py-0.5 rounded-full border text-[10px] font-semibold ${
              resolvedSource === 'general'
                ? 'text-sky-400 border-sky-500/40 bg-sky-500/10'
                : resolvedSource === 'mixed'
                ? 'text-amber-400 border-amber-500/40 bg-amber-500/10'
                : 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10'
            }`}
          >
            {resolvedSource === 'general'
              ? 'General AI'
              : resolvedSource === 'mixed'
              ? 'PDF + General AI'
              : 'PDF Grounded'}
          </span>
        )}
      </button>

      {isExpanded && (
        <div className="mt-1.5 p-3.5 rounded-2xl bg-slate-900/90 border border-slate-800 text-[11px] text-slate-300 space-y-3 shadow-xl backdrop-blur-md">
          {steps.length > 0 && (
            <ol className="space-y-2">
              {steps.map((step, stepIndex) => {
                const meta = NODE_META[step.node] ?? NODE_META.retrieve;
                const Icon = meta.icon;
                return (
                  <li key={`${step.node}-${stepIndex}`} className="flex items-start space-x-2.5">
                    <span className={`mt-0.5 p-1 rounded-md border ${meta.tone}`}>
                      <Icon className="w-3 h-3" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center space-x-2">
                        <span className="font-semibold text-slate-200">{meta.label}</span>
                        {step.attempt > 0 && (
                          <span className="text-[10px] text-slate-500">attempt {step.attempt + 1}</span>
                        )}
                        {typeof step.similarity === 'number' && (
                          <span className="text-[10px] font-mono text-slate-500">
                            sim {step.similarity.toFixed(3)}
                          </span>
                        )}
                        <span className="text-[10px] text-slate-600">{step.durationMs} ms</span>
                      </div>
                      <p className="text-slate-400 leading-relaxed break-words">{step.detail}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}

          {sources && sources.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] uppercase tracking-wide text-slate-500 font-semibold">Sources</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {sources.map((source) => (
                  <div
                    key={`${source.documentId}-${source.chunkIndex}`}
                    className="p-2 rounded-xl bg-slate-950 border border-slate-800 space-y-1"
                  >
                    <div className="flex items-center justify-between space-x-2">
                      <span className="flex items-center space-x-1.5 min-w-0">
                        <FileText className="w-3 h-3 text-indigo-400 shrink-0" />
                        <span className="truncate text-slate-300 font-medium">{source.title}</span>
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 shrink-0">
                        {source.similarity.toFixed(3)}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-500 line-clamp-2 leading-relaxed">{source.preview}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {context && (
            <details className="group">
              <summary className="cursor-pointer text-[10px] uppercase tracking-wide text-slate-500 font-semibold hover:text-slate-300">
                Retrieved context
              </summary>
              <div className="mt-1.5 whitespace-pre-wrap text-slate-400 bg-slate-950 p-3 rounded-xl border border-slate-800 font-mono text-[10px] leading-relaxed max-h-64 overflow-y-auto">
                {context}
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
