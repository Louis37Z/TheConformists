import { Square } from 'lucide-react';
import type { AgentInstance, AppSnapshot } from '../../shared/types';
import { formatTokens, PROVIDER_META, STATUS_META } from '../lib/theme';

interface ProgressCanvasProps {
  snapshot: AppSnapshot;
  onInspectAgent: (id: string) => void;
  onStopAgent: (id: string) => void;
}

export function ProgressCanvas({
  snapshot,
  onInspectAgent,
  onStopAgent,
}: ProgressCanvasProps) {
  const { orchestrator, executors, activeLinks } = snapshot;
  const allAgents: AgentInstance[] = [
    ...(orchestrator ? [orchestrator] : []),
    ...executors,
  ];

  const svgWidth = 680;
  const svgHeight = 76;
  const orchX = 110;
  const orchY = svgHeight / 2;

  const execPositions = executors.map((e, i) => {
    const count = Math.max(1, executors.length);
    const x = count === 1 ? 520 : 300 + (i / (count - 1)) * 300;
    const y = count > 2 && i % 2 === 1 ? 50 : 26;
    return { agent: e, x, y };
  });

  const posMap = new Map<string, { x: number; y: number }>();
  if (orchestrator) posMap.set(orchestrator.id, { x: orchX, y: orchY });
  for (const ep of execPositions) posMap.set(ep.agent.id, { x: ep.x, y: ep.y });

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden border-b border-[var(--border)] bg-[var(--bg)]">
      {/* Minimal Live Topology */}
      {allAgents.length > 0 && (
        <div className="shrink-0 border-b border-[var(--border)] bg-[var(--panel)] px-4 py-1.5">
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="h-[68px] w-full select-none"
          >
            {orchestrator &&
              execPositions.map((ep) => {
                const isActive = activeLinks.some(
                  (l) =>
                    (l.fromId === orchestrator.id && l.toId === ep.agent.id) ||
                    (l.fromId === ep.agent.id && l.toId === orchestrator.id)
                );
                const color = PROVIDER_META[ep.agent.provider].color;
                return (
                  <line
                    key={`l-${ep.agent.id}`}
                    x1={orchX}
                    y1={orchY}
                    x2={ep.x}
                    y2={ep.y}
                    stroke={isActive ? color : 'var(--link-idle)'}
                    strokeWidth={isActive ? 2 : 1.2}
                    strokeDasharray={isActive ? '5 5' : undefined}
                    className={isActive ? 'animate-dash-flow' : undefined}
                  />
                );
              })}

            {activeLinks
              .filter(
                (l) =>
                  l.fromId !== orchestrator?.id &&
                  l.toId !== orchestrator?.id &&
                  posMap.has(l.fromId) &&
                  posMap.has(l.toId)
              )
              .map((l) => {
                const a = posMap.get(l.fromId)!;
                const b = posMap.get(l.toId)!;
                return (
                  <path
                    key={l.id}
                    d={`M ${a.x} ${a.y} Q ${(a.x + b.x) / 2} ${
                      Math.min(a.y, b.y) - 20
                    } ${b.x} ${b.y}`}
                    fill="none"
                    stroke="#8B5CF6"
                    strokeWidth={2}
                    strokeDasharray="4 4"
                    className="animate-dash-flow"
                  />
                );
              })}

            {orchestrator && (
              <g
                className="cursor-pointer"
                onClick={() => onInspectAgent(orchestrator.id)}
              >
                <circle
                  cx={orchX}
                  cy={orchY}
                  r={orchestrator.status === 'planning' ? 14 : 12}
                  fill="var(--node-fill)"
                  stroke={PROVIDER_META[orchestrator.provider].color}
                  strokeWidth={2}
                />
                <circle
                  cx={orchX}
                  cy={orchY}
                  r={3.5}
                  fill={PROVIDER_META[orchestrator.provider].color}
                />
                <text
                  x={orchX}
                  y={orchY + 24}
                  textAnchor="middle"
                  fill="var(--text)"
                  fontSize={10.5}
                  fontWeight={500}
                >
                  {orchestrator.name}
                </text>
              </g>
            )}

            {execPositions.map((ep) => {
              const color = PROVIDER_META[ep.agent.provider].color;
              const busy = ep.agent.status === 'running';
              return (
                <g
                  key={ep.agent.id}
                  className="cursor-pointer"
                  onClick={() => onInspectAgent(ep.agent.id)}
                >
                  <circle
                    cx={ep.x}
                    cy={ep.y}
                    r={busy ? 11.5 : 9.5}
                    fill="var(--node-fill)"
                    stroke={color}
                    strokeWidth={busy ? 2.2 : 1.5}
                  />
                  <circle cx={ep.x} cy={ep.y} r={3} fill={color} />
                  <text
                    x={ep.x}
                    y={ep.y + 20}
                    textAnchor="middle"
                    fill="var(--text-2)"
                    fontSize={10}
                  >
                    {ep.agent.name}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}

      {/* Flat, High-Clarity Agent Progress Cards */}
      <div className="grid flex-1 auto-rows-max grid-cols-1 gap-2.5 overflow-y-auto p-3.5 xl:grid-cols-2">
        {allAgents.map((agent) => {
          const pMeta = PROVIDER_META[agent.provider];
          const sMeta = STATUS_META[agent.status];
          const isBusy =
            agent.status === 'running' || agent.status === 'planning';

          return (
            <div
              key={agent.id}
              onClick={() => onInspectAgent(agent.id)}
              className={`flex cursor-pointer flex-col justify-between rounded-lg border border-[var(--border)] bg-[var(--panel)] p-3 border-l-[3px] ${pMeta.border} transition hover:border-[var(--border-strong)]`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-[13px] font-semibold text-[var(--text)]">
                    {agent.name}
                  </span>
                  <span className="text-[10px] text-[var(--text-3)]">
                    {agent.role === 'orchestrator' ? '统筹' : '执行'}
                  </span>
                  {agent.specialty && (
                    <span className="truncate rounded bg-[var(--inset)] px-1.5 py-0.5 text-[10px] text-[var(--text-2)]">
                      {agent.specialty}
                    </span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <span
                    className={`flex items-center gap-1 text-[11px] font-medium ${sMeta.text}`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${sMeta.dot} ${
                        sMeta.pulse ? 'animate-pulse' : ''
                      }`}
                    />
                    {sMeta.label}
                  </span>
                  {isBusy && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onStopAgent(agent.id);
                      }}
                      title="中止"
                      className="rounded p-0.5 text-rose-500 hover:bg-rose-500/15"
                    >
                      <Square className="h-3 w-3 fill-current" />
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-3)]">
                {agent.modelName}
              </div>

              {/* Natural-Language Progress Summary */}
              <div className="my-2.5 min-h-[34px] text-xs leading-relaxed text-[var(--text)]">
                {agent.currentTask && (
                  <span className="mr-1.5 font-medium text-[var(--accent)]">
                    [{agent.currentTask}]
                  </span>
                )}
                <span className="line-clamp-2">{agent.progressText}</span>
              </div>

              <div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--track)]">
                  <div
                    className={`h-full transition-all duration-300 ${
                      agent.status === 'error' ? 'bg-rose-500' : pMeta.bar
                    }`}
                    style={{
                      width: `${
                        agent.status === 'done'
                          ? 100
                          : Math.max(agent.progressPercent, isBusy ? 14 : 0)
                      }%`,
                    }}
                  />
                </div>
                <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-[var(--text-3)]">
                  <span>{agent.progressPercent}%</span>
                  {agent.tokensUsed.total > 0 && (
                    <span>{formatTokens(agent.tokensUsed.total)} tok</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
