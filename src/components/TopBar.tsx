import {
  Cloud,
  Folder,
  Moon,
  RefreshCw,
  Settings,
  Square,
  Sun,
} from 'lucide-react';
import type { AppSnapshot } from '../../shared/types';
import { PROVIDER_META, quotaColorClass } from '../lib/theme';

interface TopBarProps {
  snapshot: AppSnapshot;
  connected: boolean;
  refreshing: boolean;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onRefresh: () => void;
  onOpenQuotas: () => void;
  onOpenSettings: () => void;
  onStopAll: () => void;
}

export function TopBar({
  snapshot,
  connected,
  refreshing,
  theme,
  onToggleTheme,
  onRefresh,
  onOpenQuotas,
  onOpenSettings,
  onStopAll,
}: TopBarProps) {
  const liveBuckets = snapshot.quotas.filter((q) => q.windows.length > 0);
  const proj = snapshot.activeProject;
  const wsShort =
    proj?.workspaceDir.split(/[\\/]/).filter(Boolean).slice(-2).join('/') ||
    proj?.workspaceDir ||
    '';

  return (
    <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--panel)] px-3.5">
      {/* Brand + Active Project Context */}
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex items-center gap-1.5">
          <span
            className={`h-2 w-2 rounded-full ${
              connected ? 'bg-emerald-500' : 'bg-rose-500'
            }`}
          />
          <span className="text-[13px] font-semibold tracking-tight text-[var(--text)]">
            TheConformists
          </span>
        </div>

        {proj && (
          <div className="hidden items-center gap-1.5 border-l border-[var(--border)] pl-2.5 text-xs text-[var(--text-2)] md:flex">
            {proj.executionMode === 'cloud' ? (
              <span className="flex items-center gap-1 rounded bg-blue-500/12 px-1.5 py-0.5 text-[11px] font-medium text-blue-500">
                <Cloud className="h-3 w-3" />
                云端
              </span>
            ) : (
              <span className="flex items-center gap-1 font-mono text-[11px] text-[var(--text-2)]">
                <Folder className="h-3 w-3 text-[var(--text-3)]" />
                <span className="max-w-[180px] truncate" title={proj.workspaceDir}>
                  {wsShort}
                </span>
              </span>
            )}
          </div>
        )}
      </div>

      {/* Live Quota Strip */}
      <button
        onClick={onOpenQuotas}
        className="flex min-w-0 items-center gap-3 overflow-x-auto rounded-md border border-[var(--border)] bg-[var(--inset)] px-2.5 py-1 text-[11px] transition hover:border-[var(--border-strong)]"
        title="额度详情"
      >
        {liveBuckets.length === 0 ? (
          <span className="text-[var(--text-3)]">额度</span>
        ) : (
          liveBuckets.map((bucket) => {
            const meta = PROVIDER_META[bucket.provider];
            const primary = bucket.windows[0];
            const secondary = bucket.windows[1];
            return (
              <span key={bucket.id} className="flex shrink-0 items-center gap-1.5">
                <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                <span className="font-medium text-[var(--text-2)]">
                  {meta.label}
                </span>
                {primary && (
                  <span className="flex items-center gap-1 font-mono text-[var(--text)]">
                    <span className="text-[var(--text-3)]">{primary.label}</span>
                    <span>{primary.remainingPercent}%</span>
                    <span className="inline-block h-1 w-7 overflow-hidden rounded-full bg-[var(--track)]">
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
                  <span className="hidden items-center gap-1 font-mono text-[var(--text-3)] xl:flex">
                    <span>{secondary.label}</span>
                    <span>{secondary.remainingPercent}%</span>
                  </span>
                )}
              </span>
            );
          })
        )}
      </button>

      {/* Minimal Right Controls */}
      <div className="flex shrink-0 items-center gap-1">
        {snapshot.isRunning && (
          <button
            onClick={onStopAll}
            className="flex items-center gap-1 rounded bg-rose-500/15 px-2 py-1 text-[11px] font-medium text-rose-500 transition hover:bg-rose-500/25"
          >
            <Square className="h-3 w-3 fill-current" />
            <span>中止</span>
          </button>
        )}
        <button
          onClick={onToggleTheme}
          title={theme === 'dark' ? '日间模式' : '夜间模式'}
          className="flex h-7 w-7 items-center justify-center rounded text-[var(--text-2)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
        >
          {theme === 'dark' ? (
            <Sun className="h-3.5 w-3.5" />
          ) : (
            <Moon className="h-3.5 w-3.5" />
          )}
        </button>
        <button
          onClick={onRefresh}
          disabled={refreshing}
          title="刷新模型与额度"
          className="flex h-7 w-7 items-center justify-center rounded text-[var(--text-2)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--text)] disabled:opacity-40"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
        <button
          onClick={onOpenSettings}
          title="设置"
          className="flex h-7 w-7 items-center justify-center rounded text-[var(--text-2)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}
