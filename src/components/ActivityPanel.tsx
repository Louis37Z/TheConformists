import { useState } from 'react';
import { ArrowRight, ArrowUp } from 'lucide-react';
import type {
  AppSnapshot,
  BusMessage,
  BusMessageKind,
  ProviderId,
} from '../../shared/types';
import { useStickToBottom } from '../hooks/ui';
import { BUS_KIND_LABEL, formatTime } from '../lib/theme';
import { Changes } from './Changes';
import { TaskRow } from './ChatPanel';
import { Button, ProviderMark, Tabs } from './ui';

interface ActivityPanelProps {
  snapshot: AppSnapshot;
  onSendBus: (toId: string, content: string) => Promise<boolean>;
  onRetryTask: (id: string) => void;
}

type Filter = 'all' | BusMessageKind;
const FILTERS: Filter[] = ['all', 'dispatch', 'peer', 'result'];

export function ActivityPanel(props: ActivityPanelProps) {
  const [tab, setTab] = useState<'bus' | 'tasks' | 'changes'>('bus');
  const { bus, tasks, executors } = props.snapshot;

  return (
    <section aria-label="动态" className="flex h-full min-h-0 flex-col bg-panel">
      <div className="flex h-11 shrink-0 items-center border-b border-line px-4">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'bus', label: '通信', count: bus.length },
            { key: 'tasks', label: '任务', count: tasks.length },
            { key: 'changes', label: '改动' },
          ]}
        />
      </div>
      {tab === 'bus' ? (
        <Bus key={props.snapshot.activeProjectId} {...props} />
      ) : tab === 'changes' ? (
        <Changes key={props.snapshot.activeProjectId} snapshot={props.snapshot} />
      ) : tasks.length === 0 ? (
        <Empty>派发后的任务和结果会列在这里</Empty>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
          {[...tasks].reverse().map((t) => (
            <TaskRow
              key={t.id}
              task={t}
              assignee={executors.find((e) => e.id === t.assigneeId)}
              onRetry={props.onRetryTask}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function Empty({ children }: { children: string }) {
  return (
    <p className="m-auto px-6 text-center text-xs text-ink-3">{children}</p>
  );
}

function Bus({ snapshot, onSendBus }: ActivityPanelProps) {
  const [filter, setFilter] = useState<Filter>('all');
  const [target, setTarget] = useState('all');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  const { orchestrator, executors } = snapshot;
  const agents = [...(orchestrator ? [orchestrator] : []), ...executors];
  const items = snapshot.bus.filter((m) => filter === 'all' || m.kind === filter);
  const scroll = useStickToBottom<HTMLDivElement>(items.at(-1)?.id);
  // The chosen agent may have been removed since.
  const to = agents.some((a) => a.id === target) ? target : 'all';

  const submit = async () => {
    if (!draft.trim() || sending) return;
    setSending(true);
    if (await onSendBus(to, draft.trim())) setDraft('');
    setSending(false);
  };

  return (
    <>
      <div className="flex shrink-0 gap-1 px-3 pt-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={`h-6 rounded-md px-2 text-xs transition ${
              filter === f ? 'bg-hover font-medium text-ink' : 'text-ink-3 hover:text-ink'
            }`}
          >
            {f === 'all' ? '全部' : BUS_KIND_LABEL[f]}
          </button>
        ))}
      </div>

      <div
        ref={scroll.ref}
        onScroll={scroll.onScroll}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto py-1"
      >
        {items.length === 0 ? (
          <Empty>
            {filter === 'all' ? 'AI 之间的派发、沟通和回报会实时出现在这里' : '没有这类消息'}
          </Empty>
        ) : (
          items.map((m) => (
            <BusRow
              key={m.id}
              message={m}
              toProvider={agents.find((a) => a.id === m.toId)?.provider}
            />
          ))
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="flex shrink-0 items-center gap-2 border-t border-line p-2.5"
      >
        <select
          aria-label="接收者"
          value={to}
          onChange={(e) => setTarget(e.target.value)}
          className="field !w-auto max-w-[116px] shrink-0"
        >
          <option value="all">全体 AI</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <input
          aria-label="直接发给 AI 的消息"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // See the composer: do not submit while picking a word.
            if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) {
              e.preventDefault();
            }
          }}
          placeholder="绕过统筹者，直接发消息"
          className="field min-w-0"
        />
        <Button
          type="submit"
          tone="plain"
          aria-label="发送到总线"
          disabled={!draft.trim() || sending || agents.length === 0}
          className="!w-8 !px-0"
        >
          <ArrowUp className="h-4 w-4" />
        </Button>
      </form>
    </>
  );
}

function BusRow({
  message: m,
  toProvider,
}: {
  message: BusMessage;
  toProvider?: ProviderId;
}) {
  const [open, setOpen] = useState(false);
  const long = m.content.length > 120 || m.content.split('\n').length > 3;
  const from =
    m.fromProvider === 'user' || m.fromProvider === 'system' ? undefined : m.fromProvider;

  return (
    <article className="px-4 py-2">
      <div className="flex items-center gap-1.5 text-xs">
        {from && <ProviderMark provider={from} size={16} />}
        <span className="truncate font-medium">{m.fromName}</span>
        <ArrowRight className="h-3 w-3 shrink-0 text-ink-3" />
        {toProvider && <ProviderMark provider={toProvider} size={16} />}
        <span className="truncate">{m.toName}</span>
        <span className="shrink-0 text-ink-3">{BUS_KIND_LABEL[m.kind]}</span>
        <span className="flex-1" />
        <time dateTime={m.timestamp} className="shrink-0 text-2xs text-ink-3 tabular-nums">
          {formatTime(m.timestamp)}
        </time>
      </div>
      <p
        className={`mt-0.5 text-sm break-words whitespace-pre-wrap text-ink-2 ${
          long && !open ? 'line-clamp-3' : ''
        }`}
      >
        {m.content}
      </p>
      {long && (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="text-xs text-ink-3 underline underline-offset-2 hover:text-ink"
        >
          {open ? '收起' : '展开'}
        </button>
      )}
    </article>
  );
}
