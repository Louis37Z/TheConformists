import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CircleDot,
  Play,
  RotateCcw,
  Send,
  Sparkles,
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
    <aside className="flex w-[380px] shrink-0 flex-col border-l border-[#1E2433] bg-[#0C0F16]">
      {/* Header */}
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-[#1E2433] px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-blue-400" />
          <span className="text-xs font-semibold text-slate-200">统筹对话</span>
          {orch && (
            <span
              className={`truncate rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                PROVIDER_META[orch.provider].badge
              }`}
            >
              {orch.modelName}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400">
            <input
              type="checkbox"
              checked={snapshot.settings.autoOrchestrate}
              onChange={(e) => onToggleAuto(e.target.checked)}
              className="h-3 w-3 accent-blue-500"
            />
            <span>自动统筹</span>
          </label>
          <button
            onClick={onReset}
            title="重置会话"
            className="rounded p-1 text-slate-500 transition hover:bg-[#1A2030] hover:text-slate-200"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Chat Messages */}
      <div
        ref={scrollRef}
        className="flex-1 space-y-3 overflow-y-auto px-3.5 py-3"
      >
        {snapshot.chat.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-slate-600">
            <Sparkles className="h-5 w-5 text-slate-700" />
            <span>与统筹模型制定方案，确认后一键派发执行</span>
          </div>
        ) : (
          snapshot.chat.map((msg) => {
            const isUser = msg.sender === 'user';
            const isSys = msg.sender === 'system';

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  isUser ? 'items-end' : 'items-start'
                }`}
              >
                <div className="mb-1 flex items-center gap-1.5 text-[10px] text-slate-500">
                  <span>{msg.senderName}</span>
                  <span className="font-mono">{formatTime(msg.timestamp)}</span>
                </div>

                <div
                  className={`max-w-[92%] rounded-xl px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words ${
                    isUser
                      ? 'bg-blue-600/90 text-white'
                      : isSys
                      ? 'border border-rose-500/30 bg-rose-500/10 text-rose-300'
                      : 'border border-[#202738] bg-[#121724] text-slate-200'
                  }`}
                >
                  {msg.content}

                  {msg.dispatchedTasks && msg.dispatchedTasks.length > 0 && (
                    <div className="mt-2.5 space-y-1.5 border-t border-[#222B3F] pt-2">
                      {msg.dispatchedTasks.map((t) => {
                        const liveTask =
                          snapshot.tasks.find((x) => x.id === t.id) || t;
                        return (
                          <div
                            key={t.id}
                            className="flex items-center justify-between gap-2 rounded-md bg-[#0B0E16] px-2 py-1 text-[11px]"
                          >
                            <div className="flex min-w-0 items-center gap-1.5">
                              {liveTask.status === 'done' ? (
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                              ) : liveTask.status === 'error' ? (
                                <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                              ) : (
                                <CircleDot
                                  className={`h-3.5 w-3.5 shrink-0 text-blue-400 ${
                                    liveTask.status === 'running'
                                      ? 'animate-pulse'
                                      : ''
                                  }`}
                                />
                              )}
                              <span className="truncate font-medium text-slate-200">
                                {liveTask.title}
                              </span>
                            </div>
                            <span className="shrink-0 text-[10px] text-slate-400">
                              {liveTask.assigneeName}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {isPlanning && (
          <div className="flex items-center gap-2 text-xs text-blue-400">
            <span className="h-2 w-2 animate-pulse rounded-full bg-blue-400" />
            <span>{orch?.progressText || '统筹模型思考中...'}</span>
          </div>
        )}
      </div>

      {/* Input Footer */}
      <div className="shrink-0 border-t border-[#1E2433] p-3">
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
          placeholder="输入目标或方案调整... (Enter 发送)"
          className="w-full resize-none rounded-lg border border-[#232B3D] bg-[#0B0E15] px-3 py-2 text-xs text-slate-100 placeholder-slate-600 outline-none transition focus:border-blue-500/70"
        />

        <div className="mt-2 flex items-center justify-between gap-2">
          <button
            onClick={handleSendAndDispatch}
            disabled={!orch || snapshot.executors.length === 0 || isPlanning}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-blue-500 disabled:opacity-40"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>派发执行</span>
          </button>

          <button
            onClick={handleSend}
            disabled={!orch || !input.trim() || isPlanning}
            className="flex items-center gap-1.5 rounded-lg border border-[#2A334A] bg-[#141A27] px-3.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-[#3E4C6E] hover:text-white disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
            <span>对话</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
