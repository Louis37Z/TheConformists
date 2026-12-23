import { MessageSquare, MessagesSquare, Moon, Network, Settings, Sun } from 'lucide-react';
import type { AppSnapshot, ThreadKind } from '../../shared/types';
import { IconButton } from './ui';

export type Mode = 'team' | ThreadKind;

const MODES: Array<{ key: Mode; label: string; hint: string; icon: typeof Network }> = [
  { key: 'team', label: '团队', hint: '统筹者拆解任务，执行者分头完成', icon: Network },
  { key: 'direct', label: '对话', hint: '和任意一个模型单独聊', icon: MessageSquare },
  { key: 'room', label: '聊天室', hint: '让几个 AI 互相聊，随时可以插话', icon: MessagesSquare },
];

function activity(snapshot: AppSnapshot, mode: Mode): 'running' | 'paused' | undefined {
  const { threads, breakpoints, activeProjectId } = snapshot;
  const running =
    mode === 'team'
      ? snapshot.teamRunning
      : threads.some((t) => t.kind === mode && t.isRunning);
  if (running) return 'running';
  const paused = breakpoints.some(
    (b) => b.projectId === activeProjectId && (b.threadKind ?? 'team') === mode
  );
  return paused ? 'paused' : undefined;
}

function ModeButtons({
  snapshot,
  mode,
  onMode,
  className,
}: {
  snapshot: AppSnapshot;
  mode: Mode;
  onMode: (mode: Mode) => void;
  className: string;
}) {
  return MODES.map(({ key, label, hint, icon: Icon }) => {
    const state = activity(snapshot, key);
    return (
      <button
        key={key}
        type="button"
        title={hint}
        aria-current={mode === key || undefined}
        onClick={() => onMode(key)}
        className={`relative flex flex-col items-center justify-center gap-0.5 text-2xs transition ${className} ${
          mode === key
            ? 'bg-hover font-semibold text-ink'
            : 'text-ink-3 hover:bg-raised hover:text-ink'
        }`}
      >
        <span className="relative">
          <Icon className="h-[18px] w-[18px]" strokeWidth={mode === key ? 2.2 : 1.8} />
          {state && (
            <span
              role="img"
              aria-label={state === 'running' ? '运行中' : '等待额度'}
              className={`absolute -top-1 -right-1.5 h-2 w-2 rounded-full ring-2 ring-bg ${
                state === 'running' ? 'animate-pulse bg-ink' : 'bg-warn'
              }`}
            />
          )}
        </span>
        {label}
      </button>
    );
  });
}

interface RailProps {
  snapshot: AppSnapshot;
  mode: Mode;
  theme: 'dark' | 'light';
  onMode: (mode: Mode) => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
}

export function Rail({ snapshot, mode, theme, onMode, onToggleTheme, onOpenSettings }: RailProps) {
  return (
    <nav
      aria-label="模式"
      className="hidden w-16 shrink-0 flex-col items-center border-r border-line bg-bg pb-2 md:flex"
    >
      <div className="titlebar flex h-13 w-full shrink-0 items-center justify-center">
        <svg viewBox="0 0 20 20" className="h-6 w-6 text-ink" role="img" aria-label="TheConformists">
          <path
            d="M4 2.5v15M4 6h8M4 14h8"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            fill="none"
          />
          <circle cx="15" cy="6" r="2.8" fill="currentColor" />
          <circle cx="15" cy="14" r="2.8" fill="currentColor" />
        </svg>
      </div>
      <div className="flex flex-1 flex-col gap-1 pt-1">
        <ModeButtons snapshot={snapshot} mode={mode} onMode={onMode} className="h-13 w-13 rounded-xl" />
      </div>
      <IconButton label={theme === 'dark' ? '切换到浅色' : '切换到深色'} onClick={onToggleTheme}>
        {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </IconButton>
      <IconButton label="设置" onClick={onOpenSettings}>
        <Settings className="h-4 w-4" />
      </IconButton>
    </nav>
  );
}

/** The same choice at the bottom of a phone-sized window. */
export function ModeBar(props: Pick<RailProps, 'snapshot' | 'mode' | 'onMode'>) {
  return (
    <nav aria-label="模式" className="flex shrink-0 border-t border-line bg-panel md:hidden">
      <ModeButtons {...props} className="h-13 flex-1" />
    </nav>
  );
}
