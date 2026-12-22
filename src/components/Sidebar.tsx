import { Cloud, Folder, Plus, Settings2, Trash2 } from 'lucide-react';
import type { AppSnapshot, ProjectSummary } from '../../shared/types';
import { shortPath } from '../lib/theme';
import { Button, IconButton, StatusIcon } from './ui';

interface SidebarProps {
  snapshot: AppSnapshot;
  onSelect: (id: string) => void;
  onNew: () => void;
  onEdit: (project: ProjectSummary) => void;
  onDelete: (project: ProjectSummary) => void;
  onOpenSettings: () => void;
}

export function Sidebar({
  snapshot,
  onSelect,
  onNew,
  onEdit,
  onDelete,
  onOpenSettings,
}: SidebarProps) {
  const { projects, activeProjectId, providers, discovering } = snapshot;
  const installed = providers.filter((p) => p.installed).length;

  return (
    <nav aria-label="项目" className="flex h-full min-h-0 flex-col bg-bg">
      <div className="titlebar flex h-13 shrink-0 items-center gap-2.5 px-4">
        <svg viewBox="0 0 20 20" className="h-5 w-5 text-ink" aria-hidden>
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
        <span className="text-base font-semibold tracking-tight">TheConformists</span>
      </div>

      <div className="px-3 pb-2">
        <Button onClick={onNew} className="w-full">
          <Plus className="h-4 w-4" />
          新建项目
        </Button>
      </div>

      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3 pt-1 pb-3">
        {projects.map((p) => {
          const active = p.id === activeProjectId;
          const Icon = p.executionMode === 'cloud' ? Cloud : Folder;
          return (
            <li
              key={p.id}
              className={`group relative rounded-lg transition ${
                active ? 'bg-hover' : 'hover:bg-raised'
              }`}
            >
              <button
                type="button"
                aria-current={active || undefined}
                onClick={() => onSelect(p.id)}
                className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left"
              >
                <span className="flex h-5 items-center">
                  {p.isRunning ? (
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
            </li>
          );
        })}
      </ul>

      <button
        type="button"
        onClick={onOpenSettings}
        className="flex h-11 shrink-0 items-center justify-between border-t border-line px-4 text-xs text-ink-3 hover:text-ink"
      >
        <span>{discovering ? '正在检测 CLI…' : `已连接 ${installed} 个 CLI`}</span>
        <span>设置</span>
      </button>
    </nav>
  );
}
