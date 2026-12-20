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
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]">
      <div className="flex h-full w-full max-w-[420px] flex-col border-l border-[#22293A] bg-[#0D1018] shadow-2xl">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#1E2433] px-4">
          <span className="text-sm font-semibold text-slate-100">额度监控</span>
          <div className="flex items-center gap-1.5">
            <button
              onClick={onRefresh}
              disabled={refreshing}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[#242C3F] text-slate-400 hover:text-white"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
              />
            </button>
            <button
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[#242C3F] text-slate-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {quotas.map((bucket) => {
            const pMeta = PROVIDER_META[bucket.provider];
            return (
              <div
                key={bucket.id}
                className={`rounded-xl border border-[#202738] bg-[#121622] p-3.5 border-l-2 ${pMeta.border}`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className={`h-2 w-2 rounded-full ${pMeta.dot}`} />
                    <span className="text-xs font-semibold text-slate-100">
                      {bucket.title}
                    </span>
                    {bucket.plan && (
                      <span className="rounded bg-[#1E2538] px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                        {bucket.plan}
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[10px] text-slate-500">
                    {bucket.source === 'live' ? '实时' : '会话统计'}
                  </span>
                </div>

                {bucket.windows.length > 0 && (
                  <div className="mt-3 space-y-2.5">
                    {bucket.windows.map((w, idx) => (
                      <div key={idx}>
                        <div className="mb-1 flex items-center justify-between text-[11px]">
                          <span className="text-slate-300">
                            {w.label} 剩余
                          </span>
                          <span className="flex items-center gap-2 font-mono">
                            <span className="font-semibold text-slate-100">
                              {w.remainingPercent}%
                            </span>
                            {w.resetsAt && (
                              <span className="text-[10px] text-slate-500">
                                {formatResetCountdown(w.resetsAt)}
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[#1C2334]">
                          <div
                            className={`h-full transition-all ${quotaColorClass(
                              w.remainingPercent
                            )}`}
                            style={{ width: `${w.remainingPercent}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-3 flex items-center justify-between border-t border-[#1D2436] pt-2 font-mono text-[11px] text-slate-400">
                  <span>本次调用 {bucket.sessionTokens.calls} 次</span>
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
