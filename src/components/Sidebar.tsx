import { Cloud, Folder, Plus, Settings2, Trash2 } from 'lucide-react';
import type { AppSnapshot, Breakpoint, ProjectSummary } from '../../shared/types';
import { formatWhen, shortPath } from '../lib/theme';
import { byAgent } from './Breakpoints';
import type { Mode } from './Rail';
import { Button, IconButton, ProviderMark, StatusIcon } from './ui';

interface SidebarProps {
  snapshot: AppSnapshot;
  mode: Mode;
  onSelect: (id: string) => void;
  onNew: () => void;
  onEdit: (project: ProjectSummary) => void;
  onDelete: (project: ProjectSummary) => void;
  onOpenConversation: (mode: Mode, threadId?: string) => void;
  onOpenBreakpoint: (breakpoint: Breakpoint) => void;
}

export function Sidebar({
  snapshot,
  mode,
  onSelect,
  onNew,
  onEdit,
  onDelete,
  onOpenConversation,
  onOpenBreakpoint,
}: SidebarProps) {
  const { projects, activeProjectId, breakpoints, settings } = snapshot;

  return (
    <nav aria-label="项目" className="flex h-full min-h-0 flex-col bg-bg">
      <div className="titlebar flex h-13 shrink-0 items-center justify-between pr-2 pl-4">
        <span className="text-base font-semibold tracking-tight">TheConformists</span>
        <IconButton label="新建项目" onClick={onNew}>
          <Plus className="h-4 w-4" />
        </IconButton>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {breakpoints.length > 0 && (
          <section aria-label="等待额度" className="mb-3">
            <h2 className="px-2 py-1.5 text-xs text-ink-3">等待额度</h2>
            <ul className="space-y-0.5">
              {byAgent(breakpoints).map(([b]) => (
                <li key={b.id}>
                  <button
                    type="button"
                    onClick={() => onOpenBreakpoint(b)}
                    className="flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-raised"
                  >
                    <span className="flex h-5 items-center">
                      <StatusIcon status="paused" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{b.agentName}</span>
                      <span className="block truncate text-xs text-ink-3">
                        {b.projectId !== activeProjectId && `${b.projectName} · `}
                        {!b.resumeAt
                          ? '需要处理'
                          : settings.autoResume
                          ? `${formatWhen(b.resumeAt)} 自动继续`
                          : `${formatWhen(b.resumeAt)} 后可继续`}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <h2 className="px-2 py-1.5 text-xs text-ink-3">项目</h2>
        <ul className="space-y-0.5">
          {projects.map((p) => {
            const active = p.id === activeProjectId;
            const Icon = p.executionMode === 'cloud' ? Cloud : Folder;
            return (
              <li key={p.id} className={active ? 'rounded-xl bg-raised pb-1' : ''}>
                <div
                  className={`group relative rounded-lg transition ${
                    active ? '' : 'hover:bg-raised'
                  }`}
                >
                  <button
                    type="button"
                    aria-current={active || undefined}
                    onClick={() => onSelect(p.id)}
                    className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left"
                  >
                    <span className="flex h-5 items-center">
                      {p.isRunning && !active ? (
                        <StatusIcon status="running" />
                      ) : (
                        <Icon className="h-3.5 w-3.5 text-ink-3" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate ${active ? 'font-semibold' : ''}`}>
                        {p.name}
                      </span>
                      <span className="block truncate text-xs text-ink-3">
                        {p.executionMode === 'cloud' ? '云端' : shortPath(p.workspaceDir)}
                      </span>
                    </span>
                  </button>
                  <span className="absolute top-1.5 right-1.5 flex rounded-md bg-hover opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
                    <IconButton
                      label={`编辑项目「${p.name}」`}
                      className="!h-7 !w-7"
                      onClick={() => onEdit(p)}
                    >
                      <Settings2 className="h-3.5 w-3.5" />
                    </IconButton>
                    {projects.length > 1 && (
                      <IconButton
                        label={`删除项目「${p.name}」`}
                        className="!h-7 !w-7 hover:!text-danger"
                        onClick={() => onDelete(p)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </IconButton>
                    )}
                  </span>
                </div>
                {active && (
                  <Conversations snapshot={snapshot} mode={mode} onOpen={onOpenConversation} />
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="shrink-0 border-t border-line p-2">
        <Button tone="ghost" onClick={onNew} className="w-full !justify-start !px-2">
          <Plus className="h-4 w-4" />
          新建项目
        </Button>
      </div>
    </nav>
  );
}

/** Everything going on in the open project, whichever mode it belongs to. */
function Conversations({
  snapshot,
  mode,
  onOpen,
}: {
  snapshot: AppSnapshot;
  mode: Mode;
  onOpen: SidebarProps['onOpenConversation'];
}) {
  const { orchestrator, executors, threads, activeThreads, breakpoints, activeProjectId } = snapshot;
  const waiting = (threadId?: string) =>
    breakpoints.some((b) => b.projectId === activeProjectId && b.threadId === threadId);
  const items = [
    {
      key: 'team',
      mode: 'team' as Mode,
      threadId: undefined as string | undefined,
      title: '团队协作',
      note: executors.length > 0 ? `${executors.length + 1} 个 AI` : '',
      provider: orchestrator?.provider,
      running: snapshot.teamRunning,
      current: mode === 'team',
    },
    ...[...threads]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 12)
      .map((t) => ({
        key: t.id,
        mode: t.kind as Mode,
        threadId: t.id as string | undefined,
        title: t.title || (t.kind === 'room' ? '新聊天室' : '新对话'),
        note: t.kind === 'room' ? `${t.members.length} 人` : t.members[0].modelName,
        provider: t.members[0].provider,
        running: t.isRunning,
        current: mode === t.kind && activeThreads[t.kind] === t.id,
      })),
  ];
  return (
    <ul aria-label="进行中的对话" className="px-1.5">
      {items.map((i) => (
        <li key={i.key}>
          <button
            type="button"
            aria-current={i.current || undefined}
            onClick={() => onOpen(i.mode, i.threadId)}
            className={`flex h-8 w-full items-center gap-2 rounded-lg pr-2 pl-1.5 text-left text-xs ${
              i.current ? 'bg-hover text-ink' : 'text-ink-2 hover:bg-hover'
            }`}
          >
            <span className="flex w-4 justify-center">
              {i.running ? (
                <StatusIcon status="running" />
              ) : waiting(i.threadId) ? (
                <StatusIcon status="paused" />
              ) : (
                i.provider && <ProviderMark provider={i.provider} size={16} />
              )}
            </span>
            <span className="min-w-0 flex-1 truncate">{i.title}</span>
            <span className="max-w-[45%] shrink-0 truncate text-2xs text-ink-3">{i.note}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
