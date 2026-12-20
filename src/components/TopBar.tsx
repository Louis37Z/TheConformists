import {
  Activity,
  Folder,
  RefreshCw,
  Settings,
  Square,
  Waypoints,
} from 'lucide-react';
import type { AppSnapshot } from '../../shared/types';
import { PROVIDER_META, quotaColorClass } from '../lib/theme';

interface TopBarProps {
  snapshot: AppSnapshot;
  connected: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenQuotas: () => void;
  onOpenSettings: () => void;
  onStopAll: () => void;
}

export function TopBar({
  snapshot,
  connected,
  refreshing,
  onRefresh,
  onOpenQuotas,
  onOpenSettings,
  onStopAll,
}: TopBarProps) {
  const liveBuckets = snapshot.quotas.filter((q) => q.windows.length > 0);
  const wsShort =
    snapshot.settings.workspaceDir.split(/[\\/]/).filter(Boolean).slice(-2).join('/') ||
    snapshot.settings.workspaceDir;

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[#1E2433] bg-[#0C0F16] px-4">
      {/* Left: Brand + Workspace */}
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500/20 to-indigo-500/20 ring-1 ring-blue-500/35">
            <Waypoints className="h-4 w-4 text-blue-400" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-slate-100">
            TheConformists
          </span>
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              connected ? 'bg-emerald-400' : 'bg-rose-500'
            }`}
            title={connected ? '已连接' : '连接中断'}
          />
        </div>

        <button
          onClick={onOpenSettings}
          title={snapshot.settings.workspaceDir}
          className="hidden items-center gap-1.5 rounded-md border border-[#22293A] bg-[#111520] px-2.5 py-1 text-xs text-slate-400 transition hover:border-[#34405A] hover:text-slate-200 md:flex"
        >
          <Folder className="h-3.5 w-3.5 text-slate-500" />
          <span className="max-w-[200px] truncate font-mono">{wsShort}</span>
        </button>
      </div>

      {/* Center: Live Quota Pills */}
      <button
        onClick={onOpenQuotas}
        className="flex min-w-0 items-center gap-2 overflow-x-auto rounded-lg border border-[#1F2636] bg-[#10141E] px-2.5 py-1 transition hover:border-[#323D57]"
        title="点击查看详细额度"
      >
        <Activity className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        {liveBuckets.length === 0 ? (
          <span className="text-xs text-slate-400">额度</span>
        ) : (
          <div className="flex items-center gap-3">
            {liveBuckets.map((bucket) => {
              const meta = PROVIDER_META[bucket.provider];
              const primary = bucket.windows[0];
              const secondary = bucket.windows[1];
              return (
                <div
                  key={bucket.id}
                  className="flex shrink-0 items-center gap-1.5 text-[11px]"
                >
                  <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
                  <span className="font-medium text-slate-300">
                    {meta.label}
                  </span>
                  {primary && (
                    <span className="flex items-center gap-1 font-mono text-slate-200">
                      <span className="text-slate-500">{primary.label}</span>
                      <span>{primary.remainingPercent}%</span>
                      <span className="inline-block h-1.5 w-8 overflow-hidden rounded-full bg-[#1E2433]">
                        <span
                          className={`block h-full ${quotaColorClass(
                            primary.remainingPercent
                          )}`}
                          style={{ width: `${primary.remainingPercent}%` }}
                        />
                      </span>
                    </span>
                  )}
                  {secondary && (
                    <span className="hidden items-center gap-1 font-mono text-slate-400 xl:flex">
                      <span className="text-slate-500">{secondary.label}</span>
                      <span>{secondary.remainingPercent}%</span>
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </button>

      {/* Right: Actions */}
      <div className="flex shrink-0 items-center gap-1.5">
        {snapshot.isRunning && (
          <button
            onClick={onStopAll}
            className="flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs font-medium text-rose-300 transition hover:bg-rose-500/25"
          >
            <Square className="h-3 w-3 fill-current" />
            <span>全部中止</span>
          </button>
        )}
        <button
          onClick={onRefresh}
          disabled={refreshing}
          title="刷新本地模型与额度"
          className="flex h-8 w-8 items-center justify-center rounded-md border border-[#22293A] bg-[#111520] text-slate-400 transition hover:border-[#34405A] hover:text-slate-100 disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
          />
        </button>
        <button
          onClick={onOpenSettings}
          title="CLI 路径与设置"
          className="flex h-8 w-8 items-center justify-center rounded-md border border-[#22293A] bg-[#111520] text-slate-400 transition hover:border-[#34405A] hover:text-slate-100"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}
