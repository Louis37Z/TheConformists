import { Cloud, Folder, Plus, Trash2 } from 'lucide-react';
import type { AppSnapshot } from '../../shared/types';
import { PROVIDER_META, STATUS_META } from '../lib/theme';
import { ModelSelect } from './ModelSelect';

interface RosterPanelProps {
  snapshot: AppSnapshot;
  onSelectProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onOpenNewProject: () => void;
  onSetOrchestrator: (modelKey: string) => void;
  onAddExecutor: (modelKey: string) => void;
  onUpdateExecutor: (
    id: string,
    patch: { modelKey?: string; name?: string; specialty?: string }
  ) => void;
  onRemoveExecutor: (id: string) => void;
}

export function RosterPanel({
  snapshot,
  onSelectProject,
  onDeleteProject,
  onOpenNewProject,
  onSetOrchestrator,
  onAddExecutor,
  onUpdateExecutor,
  onRemoveExecutor,
}: RosterPanelProps) {
  const {
    projects,
    activeProjectId,
    orchestrator,
    executors,
    models,
    providers,
  } = snapshot;

  const installedCount = providers.filter((p) => p.installed).length;

  const handleAdd = () => {
    const usedKeys = new Set([
      orchestrator?.modelKey,
      ...executors.map((e) => e.modelKey),
    ]);
    const nextModel = models.find((m) => !usedKeys.has(m.key)) || models[0];
    if (nextModel) onAddExecutor(nextModel.key);
  };

  return (
    <aside className="flex w-[264px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--panel)]">
      {/* Projects List */}
      <div className="border-b border-[var(--border)] p-3">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[var(--text-3)]">
            项目
          </span>
          <button
            onClick={onOpenNewProject}
            title="新建项目"
            className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-[var(--text-2)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          >
            <Plus className="h-3 w-3" />
            <span>新建</span>
          </button>
        </div>

        <div className="max-h-[132px] space-y-0.5 overflow-y-auto">
          {projects.map((p) => {
            const active = p.id === activeProjectId;
            return (
              <div
                key={p.id}
                onClick={() => onSelectProject(p.id)}
                className={`group flex cursor-pointer items-center justify-between gap-1.5 rounded-md px-2 py-1.5 text-xs transition ${
                  active
                    ? 'bg-[var(--surface-hover)] font-medium text-[var(--text)]'
                    : 'text-[var(--text-2)] hover:bg-[var(--surface)] hover:text-[var(--text)]'
                }`}
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  {p.executionMode === 'cloud' ? (
                    <Cloud className="h-3.5 w-3.5 shrink-0 text-blue-500" />
                  ) : (
                    <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--text-3)]" />
                  )}
                  <span className="truncate">{p.name}</span>
                  {p.isRunning && (
                    <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500" />
                  )}
                </div>

                {projects.length > 1 && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteProject(p.id);
                    }}
                    title="删除项目"
                    className="rounded p-0.5 text-[var(--text-3)] opacity-0 transition hover:text-rose-500 group-hover:opacity-100"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Orchestrator */}
      <div className="border-b border-[var(--border)] p-3">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[var(--text-3)]">
            统筹
          </span>
          {orchestrator && (
            <span
              className={`flex items-center gap-1 text-[11px] ${
                STATUS_META[orchestrator.status].text
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  STATUS_META[orchestrator.status].dot
                } ${STATUS_META[orchestrator.status].pulse ? 'animate-pulse' : ''}`}
              />
              {STATUS_META[orchestrator.status].label}
            </span>
          )}
        </div>

        <div
          className={`border-l-2 pl-2 ${
            orchestrator
              ? PROVIDER_META[orchestrator.provider].border
              : 'border-l-[var(--border)]'
          }`}
        >
          <ModelSelect
            models={models}
            value={orchestrator?.modelKey || ''}
            onChange={onSetOrchestrator}
          />
        </div>
      </div>

      {/* Executors */}
      <div className="flex min-h-0 flex-1 flex-col p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[var(--text-3)]">
            执行 <span className="font-mono">({executors.length})</span>
          </span>
          <button
            onClick={handleAdd}
            disabled={models.length === 0}
            className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-[var(--text-2)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--text)] disabled:opacity-40"
          >
            <Plus className="h-3 w-3" />
            <span>添加</span>
          </button>
        </div>

        <div className="flex-1 space-y-2.5 overflow-y-auto pr-0.5">
          {executors.map((agent) => {
            const pMeta = PROVIDER_META[agent.provider];
            const sMeta = STATUS_META[agent.status];
            return (
              <div
                key={agent.id}
                className={`group border-l-2 pl-2 ${pMeta.border}`}
              >
                <div className="mb-1 flex items-center justify-between gap-1">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${sMeta.dot} ${
                        sMeta.pulse ? 'animate-pulse' : ''
                      }`}
                    />
                    <input
                      value={agent.name}
                      onChange={(e) =>
                        onUpdateExecutor(agent.id, { name: e.target.value })
                      }
                      className="w-full min-w-0 bg-transparent text-xs font-medium text-[var(--text)] outline-none"
                    />
                  </div>
                  <button
                    onClick={() => onRemoveExecutor(agent.id)}
                    title="移除"
                    className="rounded p-0.5 text-[var(--text-3)] opacity-0 transition hover:text-rose-500 group-hover:opacity-100"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>

                <ModelSelect
                  models={models}
                  value={agent.modelKey}
                  onChange={(modelKey) =>
                    onUpdateExecutor(agent.id, { modelKey })
                  }
                />

                <input
                  value={agent.specialty || ''}
                  placeholder="分工标签"
                  onChange={(e) =>
                    onUpdateExecutor(agent.id, { specialty: e.target.value })
                  }
                  className="mt-1 w-full rounded bg-[var(--inset)] px-2 py-0.5 text-[11px] text-[var(--text-2)] placeholder-[var(--text-3)] outline-none focus:ring-1 focus:ring-[var(--border-strong)]"
                />
              </div>
            );
          })}
        </div>

        <div className="mt-2 flex items-center justify-between border-t border-[var(--border)] pt-2 font-mono text-[10px] text-[var(--text-3)]">
          <span>CLI {installedCount}/{providers.length}</span>
          <span>{models.length} 模型</span>
        </div>
      </div>
    </aside>
  );
}
