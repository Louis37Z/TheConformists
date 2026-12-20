import { Cpu, Crown, Plus, Trash2 } from 'lucide-react';
import type { AppSnapshot } from '../../shared/types';
import { PROVIDER_META, STATUS_META } from '../lib/theme';
import { ModelSelect } from './ModelSelect';

interface RosterPanelProps {
  snapshot: AppSnapshot;
  onSetOrchestrator: (modelKey: string) => void;
  onAddExecutor: (modelKey: string) => void;
  onUpdateExecutor: (
    id: string,
    patch: { modelKey?: string; name?: string; specialty?: string }
  ) => void;
  onRemoveExecutor: (id: string) => void;
  onInspectAgent: (id: string) => void;
}

export function RosterPanel({
  snapshot,
  onSetOrchestrator,
  onAddExecutor,
  onUpdateExecutor,
  onRemoveExecutor,
  onInspectAgent,
}: RosterPanelProps) {
  const { orchestrator, executors, models, providers } = snapshot;

  const installedCount = providers.filter((p) => p.installed).length;

  const handleAdd = () => {
    const usedKeys = new Set([
      orchestrator?.modelKey,
      ...executors.map((e) => e.modelKey),
    ]);
    const nextModel =
      models.find((m) => !usedKeys.has(m.key)) || models[0];
    if (nextModel) {
      onAddExecutor(nextModel.key);
    }
  };

  return (
    <aside className="flex w-[272px] shrink-0 flex-col border-r border-[#1E2433] bg-[#0C0F16]">
      {/* Orchestrator Section */}
      <div className="border-b border-[#1E2433] p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <Crown className="h-3.5 w-3.5 text-amber-400" />
            <span>统筹模型</span>
          </div>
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
          className={`rounded-lg border border-[#242C3F] bg-[#111520] p-2.5 ${
            orchestrator
              ? `border-l-2 ${PROVIDER_META[orchestrator.provider].border}`
              : ''
          }`}
        >
          <ModelSelect
            models={models}
            value={orchestrator?.modelKey || ''}
            onChange={onSetOrchestrator}
          />
          {orchestrator && (
            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
              <span
                className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                  PROVIDER_META[orchestrator.provider].badge
                }`}
              >
                {PROVIDER_META[orchestrator.provider].label}
              </span>
              <button
                onClick={() => onInspectAgent(orchestrator.id)}
                className="font-mono text-[10px] text-slate-500 transition hover:text-slate-200"
              >
                {orchestrator.id}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Executors Section */}
      <div className="flex min-h-0 flex-1 flex-col p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <Cpu className="h-3.5 w-3.5 text-emerald-400" />
            <span>执行模型</span>
            <span className="font-mono text-slate-500">({executors.length})</span>
          </div>
          <button
            onClick={handleAdd}
            disabled={models.length === 0}
            className="flex items-center gap-1 rounded-md border border-[#252D3F] bg-[#131824] px-2 py-0.5 text-[11px] text-slate-300 transition hover:border-blue-500/50 hover:text-white disabled:opacity-40"
          >
            <Plus className="h-3 w-3" />
            <span>添加</span>
          </button>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
          {executors.map((agent) => {
            const pMeta = PROVIDER_META[agent.provider];
            const sMeta = STATUS_META[agent.status];
            return (
              <div
                key={agent.id}
                className={`group rounded-lg border border-[#22293A] bg-[#111520] p-2.5 border-l-2 ${pMeta.border} transition hover:border-[#313B54]`}
              >
                <div className="mb-2 flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${sMeta.dot} ${
                        sMeta.pulse ? 'animate-pulse' : ''
                      }`}
                    />
                    <input
                      value={agent.name}
                      onChange={(e) =>
                        onUpdateExecutor(agent.id, { name: e.target.value })
                      }
                      className="w-full min-w-0 bg-transparent text-xs font-medium text-slate-200 outline-none focus:text-white"
                    />
                  </div>
                  <button
                    onClick={() => onRemoveExecutor(agent.id)}
                    title="移除"
                    className="rounded p-1 text-slate-600 opacity-0 transition hover:bg-rose-500/15 hover:text-rose-400 group-hover:opacity-100"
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

                <div className="mt-2 flex items-center gap-1.5">
                  <input
                    value={agent.specialty || ''}
                    placeholder="分工标签（如：前端/重构）"
                    onChange={(e) =>
                      onUpdateExecutor(agent.id, { specialty: e.target.value })
                    }
                    className="w-full rounded border border-transparent bg-[#0B0E14] px-2 py-1 text-[11px] text-slate-300 placeholder-slate-600 outline-none focus:border-[#2C364D]"
                  />
                </div>
              </div>
            );
          })}
        </div>

        {/* Minimal CLI Status Footer */}
        <div className="mt-3 flex items-center justify-between border-t border-[#1C2230] pt-2.5 text-[11px] text-slate-500">
          <span>本地 CLI</span>
          <span className="font-mono text-slate-400">
            {installedCount}/{providers.length} · {models.length} 模型
          </span>
        </div>
      </div>
    </aside>
  );
}
