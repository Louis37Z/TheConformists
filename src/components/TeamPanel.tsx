import { Plus, Square } from 'lucide-react';
import type { AgentInstance, AppSnapshot } from '../../shared/types';
import { useNow } from '../hooks/ui';
import {
  formatElapsed,
  formatTokens,
  isBusy,
  PROVIDER_META,
  STATUS_LABEL,
} from '../lib/theme';
import { Button, IconButton, ProviderMark, StatusIcon } from './ui';

interface TeamPanelProps {
  snapshot: AppSnapshot;
  onOpenAgent: (id: string) => void;
  onStopAgent: (id: string) => void;
  onAddExecutor: () => void;
}

/**
 * The team as a tree: executors hang off the orchestrator's wire, and a wire
 * runs while messages pass along it.
 */
export function TeamPanel({
  snapshot,
  onOpenAgent,
  onStopAgent,
  onAddExecutor,
}: TeamPanelProps) {
  const { orchestrator, executors, activeLinks, models } = snapshot;
  const agents = [...(orchestrator ? [orchestrator] : []), ...executors];
  const now = useNow(agents.some((a) => isBusy(a.status)));

  const linked = executors.map((e) =>
    activeLinks.some(
      (l) =>
        (l.fromId === e.id && l.toId === orchestrator?.id) ||
        (l.toId === e.id && l.fromId === orchestrator?.id)
    )
  );
  const lastLinked = linked.lastIndexOf(true);

  /** Other executors this one has just exchanged messages with. */
  const peersOf = (id: string) =>
    executors
      .filter((o) =>
        activeLinks.some(
          (l) =>
            o.id !== id &&
            ((l.fromId === id && l.toId === o.id) ||
              (l.toId === id && l.fromId === o.id))
        )
      )
      .map((o) => o.name);

  return (
    <section aria-label="团队" className="flex h-full min-h-0 flex-col bg-panel">
      <div className="flex h-11 shrink-0 items-center justify-between pr-2 pl-4">
        <h2 className="text-sm font-semibold">团队</h2>
        <Button
          tone="ghost"
          onClick={onAddExecutor}
          disabled={models.length === 0}
          className="!h-7 !px-2 text-xs"
        >
          <Plus className="h-3.5 w-3.5" />
          添加执行者
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {agents.length === 0 && (
          <p className="px-2 py-6 text-center text-xs text-ink-3">
            {snapshot.discovering ? '正在检测可用模型…' : '还没有可用的 AI'}
          </p>
        )}
        {orchestrator && (
          <AgentRow
            agent={orchestrator}
            now={now}
            onOpen={onOpenAgent}
            onStop={onStopAgent}
            wire={
              executors.length > 0 && (
                <Wire
                  live={lastLinked >= 0}
                  agent={executors[Math.max(lastLinked, 0)]}
                  className="top-[42px] bottom-0"
                />
              )
            }
          />
        )}
        {executors.map((e, i) => (
          <AgentRow
            key={e.id}
            agent={e}
            now={now}
            peers={peersOf(e.id)}
            nested
            onOpen={onOpenAgent}
            onStop={onStopAgent}
            wire={
              orchestrator && (
                <>
                  <Wire
                    live={i <= lastLinked}
                    agent={executors[Math.max(lastLinked, 0)]}
                    className={`top-0 ${i === executors.length - 1 ? 'h-[22px]' : 'bottom-0'}`}
                  />
                  <span
                    aria-hidden
                    className="absolute top-[21px] left-[21px] h-0.5 w-[15px]"
                    style={{
                      background: linked[i]
                        ? PROVIDER_META[e.provider].color
                        : 'var(--line)',
                    }}
                  />
                </>
              )
            }
          />
        ))}
      </div>
    </section>
  );
}

function Wire({
  live,
  agent,
  className,
}: {
  live: boolean;
  agent: AgentInstance;
  className: string;
}) {
  return (
    <span
      aria-hidden
      className={`absolute left-[19px] w-0.5 ${live ? 'wire-live' : 'bg-line'} ${className}`}
      style={{ '--wire': PROVIDER_META[agent.provider].color } as React.CSSProperties}
    />
  );
}

function AgentRow({
  agent: a,
  now,
  peers = [],
  nested = false,
  wire,
  onOpen,
  onStop,
}: {
  agent: AgentInstance;
  now: number;
  peers?: string[];
  nested?: boolean;
  wire: React.ReactNode;
  onOpen: (id: string) => void;
  onStop: (id: string) => void;
}) {
  const busy = isBusy(a.status);
  const idle = a.status === 'idle' && a.progressText === '待命中';

  return (
    <div className="relative">
      {wire}
      <div className={`group relative rounded-lg hover:bg-raised ${nested ? 'ml-9' : ''}`}>
        <button
          type="button"
          onClick={() => onOpen(a.id)}
          title="查看输出与配置"
          className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2.5 text-left"
        >
          <ProviderMark provider={a.provider} size={24} />
          <span className="min-w-0 flex-1">
            <span className="flex h-6 items-center gap-2">
              <span className="truncate font-medium">{a.name}</span>
              {a.specialty && (
                <span className="truncate rounded-md bg-hover px-1.5 text-2xs text-ink-2">
                  {a.specialty}
                </span>
              )}
              <span className="flex-1" />
              <span
                className={`flex shrink-0 items-center gap-1.5 text-xs ${
                  a.status === 'error' ? 'text-danger' : 'text-ink-2'
                } ${busy ? 'mr-7' : ''}`}
              >
                {busy ? (
                  <span className="font-mono text-2xs tabular-nums">
                    {formatElapsed(a.startedAt, now)}
                  </span>
                ) : (
                  STATUS_LABEL[a.status]
                )}
                <StatusIcon status={a.status} />
              </span>
            </span>
            <span className="flex gap-2 text-xs text-ink-3">
              <span className="truncate">{a.modelName}</span>
              {a.tokensUsed.total > 0 && (
                <span className="shrink-0 font-mono text-2xs">
                  {formatTokens(a.tokensUsed.total)} tokens
                </span>
              )}
            </span>
            {!idle && (
              <span
                className={`mt-1 line-clamp-2 text-xs break-words ${
                  a.status === 'error' ? 'text-danger' : 'text-ink-2'
                }`}
              >
                {a.currentTask && (
                  <span className="font-medium text-ink">{a.currentTask}：</span>
                )}
                {a.progressText}
              </span>
            )}
            {peers.length > 0 && (
              <span className="mt-0.5 block truncate text-xs text-ink-3">
                刚与 {peers.join('、')} 互传消息
              </span>
            )}
            {busy && (
              <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-line">
                <span
                  className="busy-bar relative block h-full overflow-hidden rounded-full transition-[width] duration-300"
                  style={{
                    width: `${Math.max(a.progressPercent, 6)}%`,
                    background: PROVIDER_META[a.provider].color,
                  }}
                />
              </span>
            )}
          </span>
        </button>
        {busy && (
          <IconButton
            label={`中止 ${a.name}`}
            onClick={() => onStop(a.id)}
            className="absolute top-2 right-1.5 !h-7 !w-7 hover:!text-danger"
          >
            <Square className="h-3 w-3 fill-current" />
          </IconButton>
        )}
      </div>
    </div>
  );
}
