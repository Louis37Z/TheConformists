import { Square, Terminal } from 'lucide-react';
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

  // Compute compact topology node positions
  const svgWidth = 680;
  const svgHeight = 96;
  const orchX = 110;
  const orchY = svgHeight / 2;

  const execPositions = executors.map((e, i) => {
    const count = Math.max(1, executors.length);
    const x =
      count === 1
        ? 520
        : 310 + (i / (count - 1)) * 290;
    const y = count > 2 && i % 2 === 1 ? 66 : 34;
    return { agent: e, x, y };
  });

  const posMap = new Map<string, { x: number; y: number; color: string }>();
  if (orchestrator) {
    posMap.set(orchestrator.id, {
      x: orchX,
      y: orchY,
      color: PROVIDER_META[orchestrator.provider].color,
    });
  }
  for (const ep of execPositions) {
    posMap.set(ep.agent.id, {
      x: ep.x,
      y: ep.y,
      color: PROVIDER_META[ep.agent.provider].color,
    });
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden border-b border-[#1E2433] bg-[#090B10]">
      {/* Compact Visual Topology Strip */}
      <div className="shrink-0 border-b border-[#1A202E] bg-[#0B0E15] px-4 py-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            协作拓扑与实时进度
          </span>
          <div className="flex items-center gap-3 text-[11px] text-slate-500">
            {(['gemini', 'gpt', 'claude', 'deepseek'] as const).map((p) => (
              <span key={p} className="flex items-center gap-1">
                <span className={`h-1.5 w-1.5 rounded-full ${PROVIDER_META[p].dot}`} />
                <span>{PROVIDER_META[p].label}</span>
              </span>
            ))}
          </div>
        </div>

        {allAgents.length > 0 && (
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="mt-1 h-[84px] w-full select-none"
          >
            {/* Base links: Orchestrator -> Executors */}
            {orchestrator &&
              execPositions.map((ep) => {
                const isActive = activeLinks.some(
                  (l) =>
                    (l.fromId === orchestrator.id && l.toId === ep.agent.id) ||
                    (l.fromId === ep.agent.id && l.toId === orchestrator.id)
                );
                const activeColor = PROVIDER_META[ep.agent.provider].color;
                return (
                  <g key={`base-${ep.agent.id}`}>
                    <line
                      x1={orchX}
                      y1={orchY}
                      x2={ep.x}
                      y2={ep.y}
                      stroke={isActive ? activeColor : '#222A3C'}
                      strokeWidth={isActive ? 2 : 1.25}
                      strokeDasharray={isActive ? '6 6' : undefined}
                      className={isActive ? 'animate-dash-flow' : undefined}
                    />
                  </g>
                );
              })}

            {/* Peer-to-peer active communication arcs */}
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
                const midX = (a.x + b.x) / 2;
                const midY = Math.min(a.y, b.y) - 24;
                return (
                  <path
                    key={l.id}
                    d={`M ${a.x} ${a.y} Q ${midX} ${midY} ${b.x} ${b.y}`}
                    fill="none"
                    stroke="#A78BFA"
                    strokeWidth={2}
                    strokeDasharray="5 5"
                    className="animate-dash-flow"
                  />
                );
              })}

            {/* Orchestrator Node */}
            {orchestrator && (
              <g
                className="cursor-pointer"
                onClick={() => onInspectAgent(orchestrator.id)}
              >
                <circle
                  cx={orchX}
                  cy={orchY}
                  r={orchestrator.status === 'planning' ? 18 : 15}
                  fill="#121826"
                  stroke={PROVIDER_META[orchestrator.provider].color}
                  strokeWidth={2.2}
                />
                <circle
                  cx={orchX}
                  cy={orchY}
                  r={4.5}
                  fill={PROVIDER_META[orchestrator.provider].color}
                />
                <text
                  x={orchX}
                  y={orchY + 29}
                  textAnchor="middle"
                  className="fill-slate-200 text-[11px] font-medium"
                >
                  {orchestrator.name}
                </text>
              </g>
            )}

            {/* Executor Nodes */}
            {execPositions.map((ep) => {
              const color = PROVIDER_META[ep.agent.provider].color;
              const running = ep.agent.status === 'running';
              return (
                <g
                  key={ep.agent.id}
                  className="cursor-pointer"
                  onClick={() => onInspectAgent(ep.agent.id)}
                >
                  <circle
                    cx={ep.x}
                    cy={ep.y}
                    r={running ? 14 : 11.5}
                    fill="#121826"
                    stroke={color}
                    strokeWidth={running ? 2.4 : 1.6}
                  />
                  <circle cx={ep.x} cy={ep.y} r={3.5} fill={color} />
                  <text
                    x={ep.x}
                    y={ep.y + 24}
                    textAnchor="middle"
                    className="fill-slate-300 text-[10.5px]"
                  >
                    {ep.agent.name}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>

      {/* Agent Progress Cards */}
      <div className="grid flex-1 auto-rows-max grid-cols-1 gap-3 overflow-y-auto p-4 xl:grid-cols-2">
        {allAgents.map((agent) => {
          const pMeta = PROVIDER_META[agent.provider];
          const sMeta = STATUS_META[agent.status];
          const isBusy =
            agent.status === 'running' || agent.status === 'planning';

          return (
            <div
              key={agent.id}
              onClick={() => onInspectAgent(agent.id)}
              className={`group relative flex cursor-pointer flex-col justify-between rounded-xl border border-[#202738] bg-[#10141E] p-3.5 border-l-[3px] ${pMeta.border} transition hover:border-[#333F5C] hover:bg-[#131826]`}
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold text-slate-100">
                      {agent.name}
                    </span>
                    <span className="rounded bg-[#1B2233] px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                      {agent.role === 'orchestrator' ? '统筹' : '执行'}
                    </span>
                    {agent.specialty && (
                      <span className="truncate rounded border border-[#283148] px-1.5 py-0.5 text-[10px] text-slate-400">
                        {agent.specialty}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400">
                    <span className={`h-1.5 w-1.5 rounded-full ${pMeta.dot}`} />
                    <span className="truncate font-mono">{agent.modelName}</span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <span
                    className={`flex items-center gap-1.5 rounded-full bg-[#171D2B] px-2 py-0.5 text-[11px] font-medium ${sMeta.text}`}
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
                      className="rounded p-1 text-rose-400 hover:bg-rose-500/20"
                    >
                      <Square className="h-3 w-3 fill-current" />
                    </button>
                  )}
                </div>
              </div>

              {/* Natural-Language Progress Quote */}
              <div className="my-3 min-h-[38px] rounded-lg bg-[#0A0D14] px-3 py-2 text-xs leading-relaxed text-slate-200 ring-1 ring-[#1C2232]">
                {agent.currentTask && (
                  <div className="mb-0.5 text-[10px] font-medium text-blue-400">
                    {agent.currentTask}
                  </div>
                )}
                <p className="line-clamp-2">{agent.progressText}</p>
              </div>

              {/* Progress Bar + Tokens */}
              <div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1B2233]">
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
                <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-slate-500">
                  <span>{agent.progressPercent}%</span>
                  <span className="flex items-center gap-2">
                    {agent.tokensUsed.total > 0 && (
                      <span>{formatTokens(agent.tokensUsed.total)} tok</span>
                    )}
                    <Terminal className="h-3 w-3 text-slate-600 group-hover:text-slate-300" />
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
