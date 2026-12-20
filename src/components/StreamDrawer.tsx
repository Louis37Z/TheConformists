import { useEffect, useRef } from 'react';
import { Square, X } from 'lucide-react';
import type { AgentInstance } from '../../shared/types';
import { formatTime, formatTokens, PROVIDER_META, STATUS_META } from '../lib/theme';

interface StreamDrawerProps {
  agent: AgentInstance | null;
  onStop: (id: string) => void;
  onClose: () => void;
}

export function StreamDrawer({ agent, onStop, onClose }: StreamDrawerProps) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [agent?.stream.length]);

  if (!agent) return null;

  const pMeta = PROVIDER_META[agent.provider];
  const sMeta = STATUS_META[agent.status];
  const isBusy = agent.status === 'running' || agent.status === 'planning';

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]">
      <div className="flex h-full w-full max-w-[540px] flex-col border-l border-[#22293A] bg-[#0B0E15] shadow-2xl">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#1E2433] px-4">
          <div className="flex min-w-0 items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${pMeta.dot}`} />
            <span className="truncate text-sm font-semibold text-slate-100">
              {agent.name}
            </span>
            <span className="truncate font-mono text-xs text-slate-400">
              {agent.modelName}
            </span>
            <span className={`text-[11px] ${sMeta.text}`}>{sMeta.label}</span>
          </div>
          <div className="flex items-center gap-1.5">
            {isBusy && (
              <button
                onClick={() => onStop(agent.id)}
                className="flex items-center gap-1 rounded bg-rose-500/20 px-2 py-1 text-xs text-rose-300 hover:bg-rose-500/30"
              >
                <Square className="h-3 w-3 fill-current" />
                <span>中止</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[#242C3F] text-slate-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between border-b border-[#1A202E] bg-[#0F131D] px-4 py-2 font-mono text-[11px] text-slate-400">
          <span>session: {agent.sessionId || '未建立'}</span>
          <span>tokens: {formatTokens(agent.tokensUsed.total)}</span>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto p-4 font-mono text-xs">
          {agent.stream.length === 0 ? (
            <div className="flex h-full items-center justify-center text-slate-600">
              暂无输出流
            </div>
          ) : (
            agent.stream.map((entry) => (
              <div
                key={entry.id}
                className={`rounded-lg border px-3 py-2 whitespace-pre-wrap break-words ${
                  entry.kind === 'error'
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                    : entry.kind === 'tool'
                    ? 'border-blue-500/30 bg-blue-500/10 text-blue-300'
                    : entry.kind === 'system'
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                    : 'border-[#1E2536] bg-[#111521] text-slate-200'
                }`}
              >
                <div className="mb-1 flex items-center justify-between text-[10px] text-slate-500">
                  <span>{entry.kind.toUpperCase()}</span>
                  <span>{formatTime(entry.timestamp)}</span>
                </div>
                {entry.content}
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>
      </div>
    </div>
  );
}
