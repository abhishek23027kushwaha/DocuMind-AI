'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Sparkles } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useAuth } from '@/components/auth/AuthContext';
import Sidebar from '@/components/layout/Sidebar';
import ChatWorkspace from '@/components/chat/ChatWorkspace';
import KnowledgeBase from '@/components/knowledge/KnowledgeBase';

export default function Home() {
  const router = useRouter();
  const { user, isLoading } = useAuth();
  const { activeTab } = useAppStore();

  useEffect(() => {
    if (!isLoading && !user) {
      router.replace('/login');
    }
  }, [isLoading, user, router]);

  if (isLoading || !user) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-950 text-slate-300 font-sans">
        <div className="flex items-center space-x-2.5 text-xs">
          <Sparkles className="w-4 h-4 animate-spin text-indigo-400" />
          <span>{isLoading ? 'Verifying session...' : 'Redirecting to sign in...'}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-slate-950 text-slate-100 font-sans antialiased overflow-hidden">
      <Sidebar />

      <main className="flex-1 flex flex-col bg-slate-950 overflow-hidden relative">
        {activeTab === 'chat' ? <ChatWorkspace /> : <KnowledgeBase />}
      </main>
    </div>
  );
}
