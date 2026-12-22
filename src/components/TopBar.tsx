import {
  Cloud,
  Folder,
  Menu,
  Moon,
  RefreshCw,
  Settings,
  Square,
  Sun,
} from 'lucide-react';
import type { AppSnapshot } from '../../shared/types';
import { PROVIDER_META, quotaColor, shortPath } from '../lib/theme';
import { Button, IconButton } from './ui';

interface TopBarProps {
  snapshot: AppSnapshot;
  refreshing: boolean;
  theme: 'dark' | 'light';
  onOpenMenu: () => void;
  onEditProject: () => void;
  onToggleTheme: () => void;
  onRefresh: () => void;
  onOpenQuotas: () => void;
  onOpenSettings: () => void;
  onStopAll: () => void;
}

export function TopBar({
  snapshot,
  refreshing,
  theme,
  onOpenMenu,
  onEditProject,
  onToggleTheme,
  onRefresh,
  onOpenQuotas,
  onOpenSettings,
  onStopAll,
}: TopBarProps) {
  // The tightest window of each is the one that will stop the work.
  const limited = snapshot.quotas
    .filter((q) => q.windows.length > 0)
    .map((q) => ({
      id: q.id,
      label: PROVIDER_META[q.provider].label,
      remaining: Math.min(...q.windows.map((w) => w.remainingPercent)),
    }));
  const lowest = Math.min(...limited.map((q) => q.remaining));
  const project = snapshot.activeProject;
  const cloud = project?.executionMode === 'cloud';
  const busy = refreshing || snapshot.discovering;

  return (
    <header className="titlebar titlebar-end flex h-13 shrink-0 items-center gap-2 border-b border-line bg-panel pr-2.5 pl-2.5 lg:pl-4">
      <IconButton label="项目列表" onClick={onOpenMenu} className="lg:hidden">
        <Menu className="h-4 w-4" />
      </IconButton>

      {project && (
        <button
          type="button"
          onClick={onEditProject}
          title={cloud ? '编辑项目' : `${project.workspaceDir}\n点击编辑项目`}
          className="-ml-1.5 flex min-w-0 items-baseline gap-2.5 rounded-lg px-1.5 py-1 text-left hover:bg-hover"
        >
          <span className="truncate text-base font-semibold">{project.name}</span>
          <span className="hidden min-w-0 items-center gap-1 self-center text-xs text-ink-3 md:flex">
            {cloud ? (
              <Cloud className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="truncate">
              {cloud ? '云端' : shortPath(project.workspaceDir)}
            </span>
          </span>
        </button>
      )}

      <div className="flex-1" />

      {limited.length > 0 ? (
        <button
          type="button"
          onClick={onOpenQuotas}
          title="查看额度"
          className="flex h-8 shrink-0 items-center gap-4 rounded-lg px-2 text-xs hover:bg-hover"
        >
          {limited.map((q) => (
            <span
              key={q.id}
              className={`flex items-center gap-2 ${
                q.remaining === lowest ? '' : 'max-sm:hidden'
              }`}
            >
              <span className="text-ink-2">{q.label}</span>
              <span className="h-1 w-9 overflow-hidden rounded-full bg-line max-sm:hidden">
                <span
                  className="block h-full rounded-full"
                  style={{
                    width: `${q.remaining}%`,
                    background: quotaColor(q.remaining),
                  }}
                />
              </span>
              <span className="font-mono text-2xs tabular-nums">
                {Math.round(q.remaining)}%
              </span>
            </span>
          ))}
        </button>
      ) : (
        <Button tone="ghost" onClick={onOpenQuotas}>
          额度
        </Button>
      )}

      {snapshot.isRunning && (
        <Button tone="danger" onClick={onStopAll}>
          <Square className="h-3 w-3 fill-current" />
          全部中止
        </Button>
      )}
      <IconButton
        label={busy ? '正在检测模型与额度' : '重新检测模型与额度'}
        onClick={onRefresh}
        disabled={busy}
      >
        <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
      </IconButton>
      <IconButton
        label={theme === 'dark' ? '切换到浅色' : '切换到深色'}
        onClick={onToggleTheme}
      >
        {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </IconButton>
      <IconButton label="设置" onClick={onOpenSettings}>
        <Settings className="h-4 w-4" />
      </IconButton>
    </header>
  );
}
