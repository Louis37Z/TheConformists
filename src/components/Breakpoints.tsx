import type { AppSnapshot, Breakpoint, ModelOption } from '../../shared/types';
import { useNow } from '../hooks/ui';
import { formatElapsed, formatWhen } from '../lib/theme';
import { ModelPicker } from './ModelPicker';
import { Button, ProviderMark, StatusIcon } from './ui';

export interface BreakpointActions {
  onResume: (id: string, modelKey?: string) => void;
  onDismiss: (id: string) => void;
}

/** One entry per agent: its paused work is always picked up together. */
export function byAgent(breakpoints: Breakpoint[]): Breakpoint[][] {
  const groups = new Map<string, Breakpoint[]>();
  for (const b of breakpoints) {
    const key = `${b.projectId}:${b.agentId}`;
    groups.set(key, [...(groups.get(key) ?? []), b]);
  }
  return [...groups.values()];
}

function when(b: Breakpoint, auto: boolean, now: number): string {
  if (!b.resumeAt) return '等待不会恢复，需要充值或换一个模型';
  const left = Date.parse(b.resumeAt) - now;
  if (left <= 0) return auto ? '正在继续…' : '额度应该已经恢复，可以继续了';
  const at = formatWhen(b.resumeAt);
  if (!auto) return b.exact ? `额度 ${at} 恢复` : `恢复时间未知，建议 ${at} 之后再试`;
  // Seconds only once they matter.
  const countdown =
    left < 3600_000
      ? `（${formatElapsed(new Date(now).toISOString(), Date.parse(b.resumeAt))}）`
      : '';
  return b.exact
    ? `额度 ${at} 恢复，到时自动继续${countdown}`
    : `恢复时间未知，${at} 自动再试${countdown}`;
}

/** Paused work, right above where the user would write. */
export function BreakpointList({
  items,
  snapshot,
  onResume,
  onDismiss,
}: BreakpointActions & { items: Breakpoint[]; snapshot: AppSnapshot }) {
  const now = useNow(items.length > 0);
  const auto = snapshot.settings.autoResume;
  return (
    <ul aria-label="额度断点" className="space-y-2 empty:hidden">
      {byAgent(items).map((group) => {
        const [b] = group;
        return (
          <li
            key={b.id}
            className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-warn/40 bg-warn/10 px-3 py-2.5"
          >
            <ProviderMark provider={b.provider} size={24} />
            <span className="min-w-[200px] flex-1" title={b.message}>
              <span className="flex items-center gap-1.5 font-medium">
                <StatusIcon status="paused" />
                <span className="truncate">
                  {b.agentName}
                  {b.agentName !== b.modelName && `（${b.modelName}）`}额度用尽
                </span>
              </span>
              <span className="block text-xs text-ink-2">
                {`断在「${b.label}」${group.length > 1 ? `等 ${group.length} 项` : ''}。${when(b, auto, now)}`}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-1.5">
              <Button tone="ghost" onClick={() => onDismiss(b.id)}>
                放弃
              </Button>
              <SwitchModel models={snapshot.models} onPick={(key) => onResume(b.id, key)} />
              <Button tone="primary" onClick={() => onResume(b.id)}>
                立即继续
              </Button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function SwitchModel({
  models,
  onPick,
}: {
  models: ModelOption[];
  onPick: (key: string) => void;
}) {
  return (
    <ModelPicker
      models={models}
      value=""
      look="button"
      label="换模型继续"
      title="换一个模型，从断点处接着做"
      onChange={onPick}
    />
  );
}
