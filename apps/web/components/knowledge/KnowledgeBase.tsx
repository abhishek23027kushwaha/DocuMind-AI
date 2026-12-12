'use client';

import React, { useState, useRef } from 'react';
import { Database, BookOpen, Search, Sparkles, Layers, Tag, Copy, Check, Filter, FileText, Upload, X, Trash2, FolderOpen } from 'lucide-react';
import { useDeleteDocument, useDocuments, useIngestDocument, useIngestPdf, useRagSearch } from '@/hooks/useRag';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useDocIngestionStore } from '@/store/useAppStore';
import { ingestDocumentSchema } from '@repo/schemas';

export default function KnowledgeBase() {
  const [activeSubTab, setActiveSubTab] = useState<'search' | 'ingest' | 'documents'>('search');
  const [ingestMode, setIngestMode] = useState<'pdf' | 'text'>('pdf');
  const [selectedPdf, setSelectedPdf] = useState<File | null>(null);
  const [isDraggingPdf, setIsDraggingPdf] = useState(false);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  // Search State
  const [searchQuery, setSearchQuery] = useState('');
  const [searchSubmittedQuery, setSearchSubmittedQuery] = useState('');
  const [searchLimit, setSearchLimit] = useState(5);
  const [copiedChunkId, setCopiedChunkId] = useState<string | null>(null);

  // Ingestion State
  const { 
    docTitle, setDocTitle,
    docFilename, setDocFilename,
    docContent, setDocContent,
    docTags, setDocTags,
    ingestStatus, setIngestStatus 
  } = useDocIngestionStore();

  const resultsRef = useRef<HTMLDivElement>(null);

  // RAG Search Query Hook
  const {
    data: searchResults = [],
    isLoading: isSearching,
    isError: isSearchError,
    error: searchError,
  } = useRagSearch(searchSubmittedQuery, searchLimit);

  const { 
      isPending: isIngestingDocument,
      mutateAsync: ingestDocument
    } = useIngestDocument();

  const {
    isPending: isIngestingPdf,
    mutateAsync: ingestPdf,
  } = useIngestPdf();

  const {
    data: userDocuments = [],
    isLoading: isLoadingDocuments,
  } = useDocuments();

  const {
    isPending: isDeletingDocument,
    mutateAsync: deleteDocument,
  } = useDeleteDocument();

  // GSAP animation for search results
  useGSAP(() => {
    if (searchResults.length > 0 && resultsRef.current) {
      gsap.fromTo(
        resultsRef.current.children,
        { y: 15, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.35, stagger: 0.08, ease: 'power2.out' }
      );
    }
  }, [searchResults]);

  const handlePdfSelected = (file: File | null) => {
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setIngestStatus('❌ Please select a valid .pdf file.');
      return;
    }
    setIngestStatus(null);
    setSelectedPdf(file);
    if (!docTitle.trim()) {
      setDocTitle(file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim());
    }
  };

  const handlePdfSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPdf) {
      setIngestStatus('❌ Please select a PDF file first.');
      return;
    }
    const formData = new FormData();
    formData.append('file', selectedPdf);
    if (docTitle.trim()) formData.append('title', docTitle.trim());
    if (docTags.trim()) formData.append('tags', docTags.trim());

    try {
      await ingestPdf(formData);
      setSelectedPdf(null);
      if (pdfInputRef.current) pdfInputRef.current.value = '';
    } catch {
      // Error status is handled in useIngestPdf onError
    }
  };

  const handleIngestSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      title: docTitle.trim(),
      filename: docFilename.trim() || `${docTitle.trim().toLowerCase().replace(/\s+/g, '_')}.txt`,
      content: docContent,
      metadata: { tags: docTags.split(',').map((tag) => tag.trim()).filter(Boolean) },
    };
    const parsed = ingestDocumentSchema.safeParse(payload);
    if (!parsed.success) {
      setIngestStatus(`❌ ${parsed.error.issues[0]?.message ?? 'Invalid document'}`);
      return;
    }
    ingestDocument(parsed.data);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearchSubmittedQuery(searchQuery.trim());
  };

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedChunkId(id);
    setTimeout(() => setCopiedChunkId(null), 2000);
  };

  return (
    <div className="flex-1 p-8 overflow-y-auto bg-slate-950 font-sans">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Top Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-5">
          <div>
            <h2 className="text-lg font-bold text-slate-100 flex items-center space-x-2">
              <Database className="w-5 h-5 text-indigo-400" />
              <span>Knowledge Base & pgvector RAG</span>
            </h2>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              Ingest enterprise documentation or run cosine-similarity search over HNSW-indexed pgvector chunks.
            </p>
          </div>

          {/* Mode Switcher Tabs */}
          <div className="flex p-1 bg-slate-900 border border-slate-800 rounded-2xl w-max">
            <button
              onClick={() => setActiveSubTab('search')}
              className={`flex items-center space-x-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
                activeSubTab === 'search'
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              <span>Vector Search</span>
            </button>
            <button
              onClick={() => setActiveSubTab('ingest')}
              className={`flex items-center space-x-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
                activeSubTab === 'ingest'
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Ingest Document</span>
            </button>
            <button
              onClick={() => setActiveSubTab('documents')}
              className={`flex items-center space-x-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
                activeSubTab === 'documents'
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>My Documents ({userDocuments.length})</span>
            </button>
          </div>
        </div>

        {/* SUB-TAB 1: VECTOR SEARCH */}
        {activeSubTab === 'search' && (
          <div className="space-y-6">
            {/* Search Input Card */}
            <div className="bg-slate-900/90 border border-slate-800 rounded-3xl p-6 shadow-2xl backdrop-blur-md space-y-4">
              <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row sm:flex-wrap gap-3">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-4 top-3.5" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search pgvector database (e.g., microservices security, SLA uptime, stipends)..."
                    className="w-full bg-slate-950 border border-slate-800/90 rounded-2xl pl-11 pr-4 py-3 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition-all shadow-inner"
                  />
                </div>

                {/* Result Limit Dropdown */}
                <div className="flex items-center space-x-2">
                  <Filter className="w-3.5 h-3.5 text-slate-400" />
                  <select
                    value={searchLimit}
                    onChange={(e) => setSearchLimit(Number(e.target.value))}
                    className="bg-slate-950 border border-slate-800 text-slate-300 text-xs rounded-2xl px-3 py-3 focus:outline-none focus:border-indigo-500"
                  >
                    <option value={3}>Top 3</option>
                    <option value={5}>Top 5</option>
                    <option value={10}>Top 10</option>
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={!searchQuery.trim() || isSearching}
                  className="px-6 py-3 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 disabled:opacity-50 text-white text-xs font-semibold rounded-2xl flex items-center justify-center space-x-2 transition-all shadow-lg shadow-indigo-600/25"
                >
                  {isSearching ? (
                    <>
                      <Sparkles className="w-3.5 h-3.5 animate-spin text-indigo-300" />
                      <span>Searching...</span>
                    </>
                  ) : (
                    <>
                      <Search className="w-3.5 h-3.5" />
                      <span>Run Vector Search</span>
                    </>
                  )}
                </button>
              </form>

              {/* Quick Search Preset Chips */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/60 text-xs">
                <span className="text-[11px] font-medium text-slate-500 mr-1">Quick Queries:</span>
                {[
                  'Microservices security mTLS token validation',
                  'Home office setup stipend Concur',
                  'SLA uptime 99.95% P1 incident escalation',
                  'HNSW index optimization parameters',
                ].map((preset, i) => (
                  <button
                    key={i}
                    onClick={() => {
                      setSearchQuery(preset);
                      setSearchSubmittedQuery(preset);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800/80 text-slate-400 hover:text-indigo-300 hover:border-indigo-500/40 text-[11px] transition-all"
                  >
                    💡 {preset.slice(0, 32)}...
                  </button>
                ))}
              </div>
            </div>

            {/* Error Message Banner */}
            {isSearchError && (
              <div className="p-4 rounded-2xl text-xs bg-rose-950/40 border border-rose-800/80 text-rose-300 shadow-lg">
                ❌ Search Error: {searchError?.message || 'Failed to execute vector search'}
              </div>
            )}

            {/* Search Results Display */}
            {searchResults.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between px-2">
                  <span className="text-xs font-semibold text-slate-300 flex items-center space-x-1.5">
                    <Layers className="w-4 h-4 text-indigo-400" />
                    <span>pgvector Cosine Similarity Search Results ({searchResults.length})</span>
                  </span>
                  <span className="text-[11px] text-slate-500">Query: "{searchSubmittedQuery}"</span>
                </div>

                <div ref={resultsRef} className="space-y-3">
                  {searchResults.map((result, idx) => {
                    const simPercent = Math.round(result.similarity * 100);
                    const isHigh = simPercent >= 75;
                    const isMed = simPercent >= 45 && simPercent < 75;

                    return (
                      <div
                        key={result.id || idx}
                        className="bg-slate-900 border border-slate-800/90 rounded-2xl p-4.5 space-y-3 shadow-lg hover:border-indigo-500/40 transition-all"
                      >
                        {/* Result Item Top Bar */}
                        <div className="flex items-center justify-between gap-2 border-b border-slate-800/60 pb-2.5">
                          <div className="flex items-center gap-2 min-w-0 flex-wrap">
                            <span className="flex items-center gap-1.5 min-w-0">
                              <FileText className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                              <span className="truncate text-[11px] font-semibold text-slate-200" title={result.title}>
                                {result.title}
                              </span>
                            </span>
                            <span
                              className={`px-2.5 py-1 rounded-full text-[10px] font-bold tracking-wide border ${
                                isHigh
                                  ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-400'
                                  : isMed
                                  ? 'bg-amber-950/60 border-amber-500/40 text-amber-400'
                                  : 'bg-slate-800 border-slate-700 text-slate-400'
                              }`}
                            >
                              {simPercent}% Cosine Similarity
                            </span>
                            <span className="text-[11px] text-slate-400 font-medium">
                              Chunk #{result.chunkIndex}
                            </span>
                          </div>

                          <button                            onClick={() => copyToClipboard(result.content, result.id)}
                            className="text-slate-400 hover:text-indigo-400 p-1.5 rounded-lg transition text-[11px] flex items-center space-x-1"
                          >
                            {copiedChunkId === result.id ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                                <span className="text-emerald-400 font-medium">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>

                        {/* Chunk Content Block */}
                        <div className="whitespace-pre-wrap text-slate-200 bg-slate-950 p-3.5 rounded-xl border border-slate-800/80 font-mono text-[11px] leading-relaxed overflow-x-auto">
                          {result.content}
                        </div>

                        {/* Metadata Footer */}
                        {result.metadata && Object.keys(result.metadata).length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] text-slate-400">
                            <Tag className="w-3 h-3 text-indigo-400 mr-1" />
                            {Object.entries(result.metadata).map(([k, v], i) => (
                              <span key={i} className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-slate-400">
                                {k}: {Array.isArray(v) ? v.join(', ') : String(v)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Empty Search State */}
            {searchSubmittedQuery && !isSearching && searchResults.length === 0 && (
              <div className="bg-slate-900/60 border border-slate-800 rounded-3xl p-8 text-center text-slate-400 space-y-2">
                <Search className="w-8 h-8 text-slate-600 mx-auto" />
                <p className="text-xs font-semibold text-slate-300">No vector chunks matched your query</p>
                <p className="text-[11px] text-slate-500">
                  Try broadening your search query or ingest text documents using the "Ingest Document" tab.
                </p>
              </div>
            )}
          </div>
        )}

        {/* SUB-TAB 2: INGEST DOCUMENT */}
        {activeSubTab === 'ingest' && (
          <div className="space-y-4">
            {ingestStatus && (
              <div
                className={`p-4 rounded-2xl text-xs font-medium border shadow-lg backdrop-blur-md ${
                  ingestStatus.startsWith('✅')
                    ? 'bg-emerald-950/40 border-emerald-800/80 text-emerald-300'
                    : 'bg-rose-950/40 border-rose-800/80 text-rose-300'
                }`}
              >
                {ingestStatus}
              </div>
            )}

            {/* Ingest Mode Toggle: Upload PDF vs Paste Text */}
            <div className="flex p-1 bg-slate-900 border border-slate-800 rounded-2xl w-max">
              <button
                type="button"
                onClick={() => {
                  setIngestMode('pdf');
                  setIngestStatus(null);
                }}
                className={`flex items-center space-x-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
                  ingestMode === 'pdf'
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Upload PDF</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIngestMode('text');
                  setIngestStatus(null);
                }}
                className={`flex items-center space-x-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
                  ingestMode === 'text'
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Paste Text</span>
              </button>
            </div>

            {ingestMode === 'pdf' ? (
              <form onSubmit={handlePdfSubmit} className="bg-slate-900/90 border border-slate-800 rounded-3xl p-6 space-y-4 shadow-2xl backdrop-blur-md">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">PDF Document (.pdf, max 10 MB)</label>
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDraggingPdf(true);
                    }}
                    onDragLeave={() => setIsDraggingPdf(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDraggingPdf(false);
                      handlePdfSelected(e.dataTransfer.files?.[0] ?? null);
                    }}
                    onClick={() => pdfInputRef.current?.click()}
                    className={`cursor-pointer border-2 border-dashed rounded-2xl p-6 text-center transition-all ${
                      isDraggingPdf
                        ? 'border-indigo-400 bg-indigo-950/30'
                        : 'border-slate-700/80 bg-slate-950/80 hover:border-indigo-500/60'
                    }`}
                  >
                    <input
                      ref={pdfInputRef}
                      type="file"
                      accept=".pdf,application/pdf"
                      className="hidden"
                      onChange={(e) => handlePdfSelected(e.target.files?.[0] ?? null)}
                    />
                    {selectedPdf ? (
                      <div className="flex items-center justify-between gap-3 text-left">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="p-2.5 rounded-xl bg-indigo-600/20 border border-indigo-500/30 text-indigo-400">
                            <FileText className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-100 truncate">{selectedPdf.name}</p>
                            <p className="text-[11px] text-slate-400">
                              {(selectedPdf.size / 1024).toFixed(1)} KB
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedPdf(null);
                            if (pdfInputRef.current) pdfInputRef.current.value = '';
                          }}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition"
                          title="Remove selected PDF"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <Upload className="w-7 h-7 text-indigo-400 mx-auto" />
                        <p className="text-xs font-semibold text-slate-200">
                          Click to choose a PDF or drag &amp; drop here
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Text will be extracted, chunked, and embedded into pgvector
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">Document Title (Optional)</label>
                    <input
                      type="text"
                      value={docTitle}
                      onChange={(e) => setDocTitle(e.target.value)}
                      placeholder="Auto-filled from PDF filename"
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500 transition"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">Metadata Tags (Comma separated)</label>
                    <input
                      type="text"
                      value={docTags}
                      onChange={(e) => setDocTags(e.target.value)}
                      placeholder="architecture, handbook, pdf"
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500 transition"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isIngestingPdf || !selectedPdf}
                  className="w-full py-3 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 disabled:opacity-50 text-white text-xs font-semibold rounded-2xl flex items-center justify-center space-x-2 transition-all shadow-lg shadow-indigo-600/25"
                >
                  {isIngestingPdf ? (
                    <span>Extracting PDF &amp; Embedding into pgvector...</span>
                  ) : (
                    <>
                      <Upload className="w-4 h-4" />
                      <span>Upload &amp; Ingest PDF</span>
                    </>
                  )}
                </button>
              </form>
            ) : (
            <form onSubmit={handleIngestSubmit} className="bg-slate-900/90 border border-slate-800 rounded-3xl p-6 space-y-4 shadow-2xl backdrop-blur-md">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">Document Title</label>
                  <input
                    type="text"
                    required
                    value={docTitle}
                    onChange={(e) => setDocTitle(e.target.value)}
                    placeholder="e.g. Engineering Architecture Guide"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500 transition"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">Filename / Code</label>
                  <input
                    type="text"
                    value={docFilename}
                    onChange={(e) => setDocFilename(e.target.value)}
                    placeholder="arch_spec_v1.txt"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500 transition"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">Metadata Tags (Comma separated)</label>
                <input
                  type="text"
                  value={docTags}
                  onChange={(e) => setDocTags(e.target.value)}
                  placeholder="architecture, backend, policy"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500 transition"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">Document Content</label>
                <textarea
                  rows={8}
                  required
                  value={docContent}
                  onChange={(e) => setDocContent(e.target.value)}
                  placeholder="Paste full document content, standard operating procedures, or technical documentation here..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-2xl p-3.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500 font-mono transition"
                ></textarea>
              </div>

              <button
                type="submit"
                disabled={isIngestingDocument || !docTitle || !docContent}
                className="w-full py-3 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 disabled:opacity-50 text-white text-xs font-semibold rounded-2xl flex items-center justify-center space-x-2 transition-all shadow-lg shadow-indigo-600/25"
              >
                {isIngestingDocument ? (
                  <span>Chunking & Embedding into pgvector...</span>
                ) : (
                  <>
                    <BookOpen className="w-4 h-4" />
                    <span>Ingest into Vector Database</span>
                  </>
                )}
              </button>
            </form>
            )}
          </div>
        )}

        {/* SUB-TAB 3: MY DOCUMENTS */}
        {activeSubTab === 'documents' && (
          <div className="space-y-4">
            {isLoadingDocuments ? (
              <div className="bg-slate-900/60 border border-slate-800 rounded-3xl p-8 text-center text-xs text-slate-400">
                Loading your documents...
              </div>
            ) : userDocuments.length === 0 ? (
              <div className="bg-slate-900/60 border border-slate-800 rounded-3xl p-8 text-center text-slate-400 space-y-2">
                <FolderOpen className="w-8 h-8 text-slate-600 mx-auto" />
                <p className="text-xs font-semibold text-slate-300">No documents uploaded yet</p>
                <p className="text-[11px] text-slate-500">
                  Upload a PDF or ingest text in the &quot;Ingest Document&quot; tab. Your documents stay completely private to your account.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {userDocuments.map((doc) => (
                  <div
                    key={doc.id}
                    className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-4 shadow-lg"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <FileText className="w-4 h-4 text-indigo-400 shrink-0" />
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          {doc.title}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase border border-indigo-500/30 bg-indigo-500/10 text-indigo-300">
                          {doc.fileType}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {doc._count.chunks} chunks
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 truncate">{doc.filename}</p>
                    </div>

                    <button
                      type="button"
                      disabled={isDeletingDocument}
                      onClick={() => deleteDocument(doc.id)}
                      className="px-3 py-1.5 rounded-xl bg-rose-950/40 hover:bg-rose-900/60 border border-rose-800/60 text-rose-300 text-[11px] font-semibold flex items-center space-x-1.5 transition disabled:opacity-50 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
