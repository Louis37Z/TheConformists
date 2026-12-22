import { RefreshCw } from 'lucide-react';
import type { QuotaBucket } from '../../shared/types';
import {
  formatResetCountdown,
  formatTime,
  formatTokens,
  quotaColor,
} from '../lib/theme';
import { Dialog, IconButton, ProviderMark } from './ui';

const WINDOW_LABEL: Record<string, string> = { '5h': '5 小时', '7d': '7 天' };

export function QuotaDrawer({
  quotas,
  refreshing,
  onRefresh,
  onClose,
}: {
  quotas: QuotaBucket[];
  refreshing: boolean;
  onRefresh: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      side
      width={420}
      title="额度与用量"
      onClose={onClose}
      actions={
        <IconButton label="刷新额度" onClick={onRefresh} disabled={refreshing}>
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
        </IconButton>
      }
    >
      <div className="divide-y divide-line px-4">
        {quotas.length === 0 && (
          <p className="py-10 text-center text-xs text-ink-3">还没有额度数据</p>
        )}
        {quotas.map((q) => (
          <section key={q.id} className="space-y-3 py-4">
            <div className="flex items-center gap-2.5">
              <ProviderMark provider={q.provider} />
              <h3 className="font-semibold">{q.title}</h3>
              {q.plan && (
                <span className="rounded-md bg-hover px-1.5 text-2xs text-ink-2">{q.plan}</span>
              )}
              <span className="flex-1" />
              <span className="text-2xs text-ink-3">{formatTime(q.updatedAt)} 更新</span>
            </div>

            {q.windows.map((w) => (
              <div key={w.label}>
                <div className="mb-1 flex items-baseline justify-between text-xs">
                  <span>
                    {WINDOW_LABEL[w.label] ?? w.label}
                    <span className="ml-2 text-ink-3">{formatResetCountdown(w.resetsAt)}</span>
                  </span>
                  <span className="tabular-nums">
                    剩余 <b className="font-semibold">{Math.round(w.remainingPercent)}%</b>
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-line">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${w.remainingPercent}%`,
                      background: quotaColor(w.remainingPercent),
                    }}
                  />
                </div>
              </div>
            ))}

            <p className="text-xs text-ink-3">
              {q.sessionTokens.calls === 0
                ? '启动后还没有调用'
                : `启动后调用 ${q.sessionTokens.calls} 次，输入 ${formatTokens(
                    q.sessionTokens.input
                  )}、输出 ${formatTokens(q.sessionTokens.output)} tokens`}
              {q.windows.length === 0 && '。这个 CLI 不提供额度信息'}
            </p>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
