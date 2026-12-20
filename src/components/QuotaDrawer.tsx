import { RefreshCw, X } from 'lucide-react';
import type { QuotaBucket } from '../../shared/types';
import {
  formatResetCountdown,
  formatTokens,
  PROVIDER_META,
  quotaColorClass,
} from '../lib/theme';

interface QuotaDrawerProps {
  open: boolean;
  quotas: QuotaBucket[];
  refreshing: boolean;
  onRefresh: () => void;
  onClose: () => void;
}

export function QuotaDrawer({
  open,
  quotas,
  refreshing,
  onRefresh,
  onClose,
}: QuotaDrawerProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-[400px] flex-col border-l border-[var(--border)] bg-[var(--panel)] shadow-2xl">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--border)] px-4">
          <span className="text-sm font-semibold text-[var(--text)]">额度</span>
          <div className="flex items-center gap-1">
            <button
              onClick={onRefresh}
              disabled={refreshing}
              className="flex h-7 w-7 items-center justify-center rounded text-[var(--text-2)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded text-[var(--text-2)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
          {quotas.map((bucket) => {
            const pMeta = PROVIDER_META[bucket.provider];
            return (
              <div
                key={bucket.id}
                className={`rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 border-l-2 ${pMeta.border}`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className={`h-2 w-2 rounded-full ${pMeta.dot}`} />
                    <span className="text-xs font-semibold text-[var(--text)]">
                      {bucket.title}
                    </span>
                    {bucket.plan && (
                      <span className="rounded bg-[var(--inset)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-2)]">
                        {bucket.plan}
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[10px] text-[var(--text-3)]">
                    {bucket.source === 'live' ? '实时' : '会话'}
                  </span>
                </div>

                {bucket.windows.length > 0 && (
                  <div className="mt-2.5 space-y-2">
                    {bucket.windows.map((w, idx) => (
                      <div key={idx}>
                        <div className="mb-1 flex items-center justify-between text-[11px]">
                          <span className="text-[var(--text-2)]">{w.label}</span>
                          <span className="flex items-center gap-2 font-mono">
                            <span className="font-semibold text-[var(--text)]">
                              {w.remainingPercent}%
                            </span>
                            {w.resetsAt && (
                              <span className="text-[10px] text-[var(--text-3)]">
                                {formatResetCountdown(w.resetsAt)}
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--track)]">
                          <div
                            className={`h-full ${quotaColorClass(
                              w.remainingPercent
                            )}`}
                            style={{ width: `${w.remainingPercent}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-2.5 flex items-center justify-between border-t border-[var(--border)] pt-2 font-mono text-[10px] text-[var(--text-3)]">
                  <span>{bucket.sessionTokens.calls} 次调用</span>
                  <span>
                    {formatTokens(bucket.sessionTokens.total)} tok (
                    {formatTokens(bucket.sessionTokens.input)}↑ /{' '}
                    {formatTokens(bucket.sessionTokens.output)}↓)
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
