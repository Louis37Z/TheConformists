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
      className={`w-full rounded-md border border-[#252D3F] bg-[#0B0E14] px-2.5 py-1.5 text-xs text-slate-200 outline-none transition-colors hover:border-[#37435E] focus:border-blue-500/70 ${className}`}
    >
      {grouped.length === 0 && <option value="">无可用模型</option>}
      {grouped.map((g) => (
        <optgroup key={g.provider} label={g.label} className="bg-[#0F1219] text-slate-400">
          {g.items.map((m) => (
            <option
              key={m.key}
              value={m.key}
              className="bg-[#0F1219] text-slate-100"
            >
              {m.displayName} · {m.backendLabel}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
