import { useEffect, useRef, useState } from 'react';
import { ArrowRight, MessageSquareShare, Send } from 'lucide-react';
import type { AppSnapshot, BusMessageKind } from '../../shared/types';
import { BUS_KIND_META, formatTime, PROVIDER_META } from '../lib/theme';

interface CommBusProps {
  snapshot: AppSnapshot;
  onSendBus: (toId: string, content: string) => void;
}

const FILTERS: Array<{ key: 'all' | BusMessageKind; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'dispatch', label: '派发' },
  { key: 'peer', label: '互传' },
  { key: 'result', label: '回报' },
];

export function CommBus({ snapshot, onSendBus }: CommBusProps) {
  const [filter, setFilter] = useState<'all' | BusMessageKind>('all');
  const [target, setTarget] = useState<string>('all');
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  const items = snapshot.bus.filter(
    (m) => filter === 'all' || m.kind === filter
  );

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [items.length]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    onSendBus(target, draft.trim());
    setDraft('');
  };

  return (
    <section className="flex h-[38%] min-h-[210px] shrink-0 flex-col bg-[#0B0E15]">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-[#1A202E] px-4 py-2">
        <div className="flex items-center gap-2">
          <MessageSquareShare className="h-3.5 w-3.5 text-violet-400" />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
            AI 通信总线
          </span>
          <span className="font-mono text-[11px] text-slate-500">
            {items.length}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={`rounded px-2 py-0.5 text-[11px] transition ${
                filter === f.key
                  ? 'bg-[#1F273B] text-slate-100'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Stream */}
      <div
        ref={listRef}
        className="flex-1 space-y-1.5 overflow-y-auto px-4 py-2.5"
      >
        {items.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-600">
            暂无通信记录
          </div>
        ) : (
          items.map((msg) => {
            const kMeta = BUS_KIND_META[msg.kind];
            const dotClass =
              msg.fromProvider === 'user'
                ? 'bg-sky-400'
                : msg.fromProvider === 'system'
                ? 'bg-slate-500'
                : PROVIDER_META[msg.fromProvider].dot;

            return (
              <div
                key={msg.id}
                className="flex items-start gap-2 rounded-lg border border-[#192030] bg-[#10141F] px-3 py-2 text-xs"
              >
                <span className="mt-0.5 shrink-0 font-mono text-[10px] text-slate-500">
                  {formatTime(msg.timestamp)}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
                    <span className="font-medium text-slate-200">
                      {msg.fromName}
                    </span>
                    <ArrowRight className="h-3 w-3 text-slate-600" />
                    <span className="font-medium text-slate-300">
                      {msg.toName}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0 text-[10px] ${kMeta.badge}`}
                    >
                      {kMeta.label}
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words leading-relaxed text-slate-300">
                    {msg.content}
                  </p>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Direct Inject Input */}
      <form
        onSubmit={handleSubmit}
        className="flex shrink-0 items-center gap-2 border-t border-[#1A202E] px-3 py-2"
      >
        <select
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          className="rounded-md border border-[#242C3F] bg-[#0F131D] px-2 py-1 text-[11px] text-slate-300 outline-none focus:border-blue-500/60"
        >
          <option value="all">全体 AI</option>
          {snapshot.orchestrator && (
            <option value={snapshot.orchestrator.id}>
              {snapshot.orchestrator.name}
            </option>
          )}
          {snapshot.executors.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>

        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="直接向指定 AI 或全体发送协调消息..."
          className="flex-1 rounded-md border border-[#242C3F] bg-[#0F131D] px-2.5 py-1 text-xs text-slate-200 placeholder-slate-600 outline-none focus:border-blue-500/60"
        />

        <button
          type="submit"
          disabled={!draft.trim()}
          className="flex h-7 w-7 items-center justify-center rounded-md bg-[#1E263A] text-slate-200 transition hover:bg-blue-600 disabled:opacity-40"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </section>
  );
}
