import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CircleDot,
  Play,
  RotateCcw,
  Send,
  XCircle,
} from 'lucide-react';
import type { AppSnapshot } from '../../shared/types';
import { formatTime, PROVIDER_META } from '../lib/theme';

interface ChatPanelProps {
  snapshot: AppSnapshot;
  onSendChat: (message: string, dispatch?: boolean) => void;
  onDispatch: () => void;
  onToggleAuto: (next: boolean) => void;
  onReset: () => void;
}

export function ChatPanel({
  snapshot,
  onSendChat,
  onDispatch,
  onToggleAuto,
  onReset,
}: ChatPanelProps) {
  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [snapshot.chat.length]);

  const orch = snapshot.orchestrator;
  const isPlanning = orch?.status === 'planning';

  const handleSend = () => {
    const text = input.trim();
    if (!text) return;
    onSendChat(text, false);
    setInput('');
  };

  const handleSendAndDispatch = () => {
    const text = input.trim();
    if (text) {
      onSendChat(text, true);
      setInput('');
    } else {
      onDispatch();
    }
  };

  return (
    <aside className="flex w-[360px] shrink-0 flex-col border-l border-[var(--border)] bg-[var(--panel)]">
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--border)] px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-xs font-semibold text-[var(--text)]">统筹对话</span>
          {orch && (
            <span
              className={`truncate rounded px-1.5 py-0.5 text-[10px] font-medium ${
                PROVIDER_META[orch.provider].pill
              }`}
            >
              {orch.modelName}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1 text-[11px] text-[var(--text-2)]">
            <input
              type="checkbox"
              checked={snapshot.settings.autoOrchestrate}
              onChange={(e) => onToggleAuto(e.target.checked)}
              className="h-3 w-3 accent-blue-500"
            />
            <span>自动</span>
          </label>
          <button
            onClick={onReset}
            title="清空当前项目会话"
            className="rounded p-1 text-[var(--text-3)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="flex-1 space-y-2.5 overflow-y-auto px-3.5 py-3"
      >
        {snapshot.chat.map((msg) => {
          const isUser = msg.sender === 'user';
          const isSys = msg.sender === 'system';

          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
            >
              <div className="mb-0.5 flex items-center gap-1.5 text-[10px] text-[var(--text-3)]">
                <span>{msg.senderName}</span>
                <span className="font-mono">{formatTime(msg.timestamp)}</span>
              </div>

              <div
                className={`max-w-[92%] rounded-lg px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words ${
                  isUser
                    ? 'bg-[var(--accent)] text-white'
                    : isSys
                    ? 'border border-rose-500/30 bg-rose-500/10 text-rose-500'
                    : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]'
                }`}
              >
                {msg.content}

                {msg.dispatchedTasks && msg.dispatchedTasks.length > 0 && (
                  <div className="mt-2 space-y-1 border-t border-[var(--border)] pt-2">
                    {msg.dispatchedTasks.map((t) => {
                      const live =
                        snapshot.tasks.find((x) => x.id === t.id) || t;
                      return (
                        <div
                          key={t.id}
                          className="flex items-center justify-between gap-2 rounded bg-[var(--inset)] px-2 py-1 text-[11px]"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            {live.status === 'done' ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                            ) : live.status === 'error' ? (
                              <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                            ) : (
                              <CircleDot
                                className={`h-3.5 w-3.5 shrink-0 text-blue-500 ${
                                  live.status === 'running' ? 'animate-pulse' : ''
                                }`}
                              />
                            )}
                            <span className="truncate font-medium text-[var(--text)]">
                              {live.title}
                            </span>
                          </div>
                          <span className="shrink-0 text-[10px] text-[var(--text-3)]">
                            {live.assigneeName}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {isPlanning && (
          <div className="flex items-center gap-1.5 text-xs text-blue-500">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-blue-500" />
            <span>{orch?.progressText || '统筹中...'}</span>
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-[var(--border)] p-3">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          rows={3}
          placeholder="制定方案或下达任务..."
          className="w-full resize-none rounded-md border border-[var(--border)] bg-[var(--inset)] px-2.5 py-2 text-xs text-[var(--text)] placeholder-[var(--text-3)] outline-none focus:border-[var(--accent)]"
        />

        <div className="mt-2 flex items-center gap-2">
          <button
            onClick={handleSendAndDispatch}
            disabled={!orch || snapshot.executors.length === 0 || isPlanning}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[var(--accent-hover)] disabled:opacity-40"
          >
            <Play className="h-3 w-3 fill-current" />
            <span>派发执行</span>
          </button>

          <button
            onClick={handleSend}
            disabled={!orch || !input.trim() || isPlanning}
            className="flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text)] transition hover:border-[var(--border-strong)] disabled:opacity-40"
          >
            <Send className="h-3 w-3" />
            <span>对话</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
