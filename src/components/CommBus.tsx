import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Send } from 'lucide-react';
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
    <section className="flex h-[38%] min-h-[200px] shrink-0 flex-col bg-[var(--panel)]">
      <div className="flex shrink-0 items-center justify-between border-b border-[var(--border)] px-3.5 py-1.5">
        <span className="text-[11px] font-semibold text-[var(--text-2)]">
          通信总线 <span className="font-mono text-[var(--text-3)]">{items.length}</span>
        </span>

        <div className="flex items-center gap-0.5">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={`rounded px-2 py-0.5 text-[11px] transition ${
                filter === f.key
                  ? 'bg-[var(--surface-hover)] font-medium text-[var(--text)]'
                  : 'text-[var(--text-3)] hover:text-[var(--text-2)]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div
        ref={listRef}
        className="flex-1 divide-y divide-[var(--border)] overflow-y-auto px-3.5"
      >
        {items.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-[var(--text-3)]">
            无记录
          </div>
        ) : (
          items.map((msg) => {
            const kMeta = BUS_KIND_META[msg.kind];
            const dotClass =
              msg.fromProvider === 'user'
                ? 'bg-sky-500'
                : msg.fromProvider === 'system'
                ? 'bg-slate-400'
                : PROVIDER_META[msg.fromProvider].dot;

            return (
              <div key={msg.id} className="flex items-start gap-2 py-2 text-xs">
                <span className="mt-0.5 shrink-0 font-mono text-[10px] text-[var(--text-3)]">
                  {formatTime(msg.timestamp)}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
                    <span className="font-medium text-[var(--text)]">
                      {msg.fromName}
                    </span>
                    <ArrowRight className="h-3 w-3 text-[var(--text-3)]" />
                    <span className="font-medium text-[var(--text-2)]">
                      {msg.toName}
                    </span>
                    <span className={`rounded px-1.5 py-0 text-[10px] ${kMeta.pill}`}>
                      {kMeta.label}
                    </span>
                  </div>
                  <p className="mt-0.5 whitespace-pre-wrap break-words leading-relaxed text-[var(--text-2)]">
                    {msg.content}
                  </p>
                </div>
              </div>
            );
          })
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex shrink-0 items-center gap-1.5 border-t border-[var(--border)] px-3 py-1.5"
      >
        <select
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          className="rounded border border-[var(--border)] bg-[var(--inset)] px-2 py-1 text-[11px] text-[var(--text)] outline-none"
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
          placeholder="发送指令至总线..."
          className="flex-1 rounded border border-[var(--border)] bg-[var(--inset)] px-2.5 py-1 text-xs text-[var(--text)] placeholder-[var(--text-3)] outline-none focus:border-[var(--accent)]"
        />

        <button
          type="submit"
          disabled={!draft.trim()}
          className="flex h-7 w-7 items-center justify-center rounded bg-[var(--surface-hover)] text-[var(--text)] transition hover:bg-[var(--accent)] hover:text-white disabled:opacity-35"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </section>
  );
}
