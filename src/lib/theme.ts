import type {
  AgentStatus,
  BusMessageKind,
  PlannedTask,
  ProviderId,
} from '../../shared/types';

export const PROVIDER_META: Record<ProviderId, { label: string; color: string }> = {
  gemini: { label: 'Gemini', color: 'var(--gemini)' },
  gpt: { label: 'GPT', color: 'var(--gpt)' },
  claude: { label: 'Claude', color: 'var(--claude)' },
  deepseek: { label: 'DeepSeek', color: 'var(--deepseek)' },
  qwen: { label: '通义千问', color: 'var(--qwen)' },
  kimi: { label: 'Kimi', color: 'var(--kimi)' },
  glm: { label: '智谱 GLM', color: 'var(--glm)' },
  grok: { label: 'Grok', color: 'var(--grok)' },
  other: { label: '其他', color: 'var(--other)' },
};

export const STATUS_LABEL: Record<AgentStatus, string> = {
  idle: '待命',
  planning: '统筹中',
  running: '执行中',
  waiting: '等待中',
  paused: '等额度',
  done: '已完成',
  error: '出错',
};

export const TASK_STATUS_LABEL: Record<PlannedTask['status'], string> = {
  pending: '排队中',
  running: '执行中',
  paused: '等额度恢复',
  done: '已完成',
  error: '失败',
  cancelled: '已中止',
};

export const BUS_KIND_LABEL: Record<BusMessageKind, string> = {
  dispatch: '派发',
  peer: '互传',
  progress: '回复',
  result: '回报',
  handoff: '交接',
  system: '系统',
};

export function isBusy(status: AgentStatus): boolean {
  return status === 'running' || status === 'planning';
}

export function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('zh-CN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

/** "14:30", or with the day if it is not today. */
export function formatWhen(iso: string): string {
  const d = new Date(iso);
  const time = formatTime(iso);
  const days = Math.round(
    (new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5
  );
  if (days === 0) return time;
  if (days === 1) return `明天 ${time}`;
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${time}`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export function formatResetCountdown(iso?: string): string {
  if (!iso) return '';
  const diff = new Date(iso).getTime() - Date.now();
  // Some CLIs report a phrase ("in 2 hours") rather than a date.
  if (!Number.isFinite(diff)) return iso;
  if (diff <= 0) return '已重置';
  const mins = Math.floor(diff / 60000);
  const hrs = Math.floor(mins / 60);
  const days = Math.floor(hrs / 24);
  if (days > 0) return `${days} 天 ${hrs % 24} 小时后重置`;
  if (hrs > 0) return `${hrs} 小时 ${mins % 60} 分后重置`;
  return `${mins} 分钟后重置`;
}

export function formatTokens(n: number): string {
  if (!n) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function formatElapsed(startedAt: string | undefined, now: number): string {
  if (!startedAt) return '';
  const s = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000));
  const pad = (n: number) => String(n).padStart(2, '0');
  return s >= 3600
    ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`
    : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

/** Bar colour by what is left: only a low quota deserves attention. */
export function quotaColor(remaining: number): string {
  if (remaining <= 15) return 'var(--danger)';
  if (remaining <= 40) return 'var(--warn)';
  return 'var(--ink-2)';
}

export function shortPath(dir: string): string {
  return dir.split(/[\\/]/).filter(Boolean).slice(-2).join('/') || dir;
}

export function baseName(dir: string): string {
  return dir.split(/[\\/]/).filter(Boolean).pop() ?? '';
}
