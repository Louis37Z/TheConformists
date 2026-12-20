import type { ModelOption, ProviderId } from '../../shared/types';
import { PROVIDER_META } from '../lib/theme';

interface ModelSelectProps {
  models: ModelOption[];
  value: string;
  onChange: (modelKey: string) => void;
  className?: string;
}

const GROUP_ORDER: ProviderId[] = ['gemini', 'gpt', 'claude', 'deepseek'];

export function ModelSelect({
  models,
  value,
  onChange,
  className = '',
}: ModelSelectProps) {
  const grouped = GROUP_ORDER.map((provider) => ({
    provider,
    label: PROVIDER_META[provider].label,
    items: models.filter((m) => m.provider === provider),
  })).filter((g) => g.items.length > 0);

  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`w-full rounded border border-[var(--border)] bg-[var(--inset)] px-2 py-1 text-xs text-[var(--text)] outline-none transition hover:border-[var(--border-strong)] focus:border-[var(--accent)] ${className}`}
    >
      {grouped.length === 0 && <option value="">无可用模型</option>}
      {grouped.map((g) => (
        <optgroup key={g.provider} label={g.label}>
          {g.items.map((m) => (
            <option key={m.key} value={m.key}>
              {m.displayName} · {m.backendLabel}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
