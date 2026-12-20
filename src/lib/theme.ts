import type { AgentStatus, BusMessageKind, ProviderId } from '../../shared/types';

export const PROVIDER_META: Record<
  ProviderId,
  {
    label: string;
    color: string;
    dot: string;
    bar: string;
    border: string;
    pill: string;
  }
> = {
  gemini: {
    label: 'Gemini',
    color: '#3B82F6',
    dot: 'bg-blue-500',
    bar: 'bg-blue-500',
    border: 'border-l-blue-500',
    pill: 'bg-blue-500/12 text-blue-500',
  },
  gpt: {
    label: 'GPT',
    color: '#10B981',
    dot: 'bg-emerald-500',
    bar: 'bg-emerald-500',
    border: 'border-l-emerald-500',
    pill: 'bg-emerald-500/12 text-emerald-500',
  },
  claude: {
    label: 'Claude',
    color: '#F59E0B',
    dot: 'bg-amber-500',
    bar: 'bg-amber-500',
    border: 'border-l-amber-500',
    pill: 'bg-amber-500/12 text-amber-500',
  },
  deepseek: {
    label: 'DeepSeek',
    color: '#6366F1',
    dot: 'bg-indigo-500',
    bar: 'bg-indigo-500',
    border: 'border-l-indigo-500',
    pill: 'bg-indigo-500/12 text-indigo-500',
  },
};

export const STATUS_META: Record<
  AgentStatus,
  { label: string; dot: string; text: string; pulse?: boolean }
> = {
  idle: { label: '待命', dot: 'bg-slate-400', text: 'text-[var(--text-3)]' },
  planning: {
    label: '统筹中',
    dot: 'bg-blue-500',
    text: 'text-blue-500',
    pulse: true,
  },
  running: {
    label: '执行中',
    dot: 'bg-emerald-500',
    text: 'text-emerald-500',
    pulse: true,
  },
  waiting: {
    label: '等待',
    dot: 'bg-amber-500',
    text: 'text-amber-500',
    pulse: true,
  },
  done: { label: '完成', dot: 'bg-teal-500', text: 'text-teal-500' },
  error: { label: '异常', dot: 'bg-rose-500', text: 'text-rose-500' },
};

export const BUS_KIND_META: Record<
  BusMessageKind,
  { label: string; pill: string }
> = {
  dispatch: { label: '派发', pill: 'bg-blue-500/12 text-blue-500' },
  peer: { label: '互传', pill: 'bg-violet-500/12 text-violet-500' },
  progress: { label: '进度', pill: 'bg-cyan-500/12 text-cyan-500' },
  result: { label: '回报', pill: 'bg-emerald-500/12 text-emerald-500' },
  handoff: { label: '交接', pill: 'bg-amber-500/12 text-amber-500' },
  system: { label: '系统', pill: 'bg-slate-500/12 text-slate-500' },
};

export function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('zh-CN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

export function formatResetCountdown(iso?: string): string {
  if (!iso) return '';
  const diff = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(diff) || diff <= 0) return '已重置';
  const mins = Math.floor(diff / 60000);
  const hrs = Math.floor(mins / 60);
  const days = Math.floor(hrs / 24);
  if (days > 0) return `${days}d ${hrs % 24}h 后重置`;
  if (hrs > 0) return `${hrs}h ${mins % 60}m 后重置`;
  return `${mins}m 后重置`;
}

export function formatTokens(n: number): string {
  if (!n) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function quotaColorClass(remaining: number): string {
  if (remaining <= 15) return 'bg-rose-500';
  if (remaining <= 40) return 'bg-amber-500';
  return 'bg-emerald-500';
}
