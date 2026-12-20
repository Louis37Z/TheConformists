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
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-[520px] flex-col border-l border-[var(--border)] bg-[var(--panel)] shadow-2xl">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--border)] px-4">
          <div className="flex min-w-0 items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${pMeta.dot}`} />
            <span className="truncate text-sm font-semibold text-[var(--text)]">
              {agent.name}
            </span>
            <span className="truncate font-mono text-xs text-[var(--text-3)]">
              {agent.modelName}
            </span>
            <span className={`text-[11px] ${sMeta.text}`}>{sMeta.label}</span>
          </div>
          <div className="flex items-center gap-1">
            {isBusy && (
              <button
                onClick={() => onStop(agent.id)}
                className="flex items-center gap-1 rounded bg-rose-500/15 px-2 py-1 text-xs text-rose-500 hover:bg-rose-500/25"
              >
                <Square className="h-3 w-3 fill-current" />
                <span>中止</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded text-[var(--text-2)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--inset)] px-4 py-1.5 font-mono text-[10px] text-[var(--text-3)]">
          <span>session: {agent.sessionId || '-'}</span>
          <span>{formatTokens(agent.tokensUsed.total)} tok</span>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto p-4 font-mono text-xs">
          {agent.stream.length === 0 ? (
            <div className="flex h-full items-center justify-center text-[var(--text-3)]">
              暂无输出
            </div>
          ) : (
            agent.stream.map((entry) => (
              <div
                key={entry.id}
                className={`rounded-md border px-3 py-2 whitespace-pre-wrap break-words ${
                  entry.kind === 'error'
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-500'
                    : entry.kind === 'tool'
                    ? 'border-blue-500/30 bg-blue-500/10 text-blue-500'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)]'
                }`}
              >
                <div className="mb-0.5 flex items-center justify-between text-[10px] text-[var(--text-3)]">
                  <span>{entry.kind}</span>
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
