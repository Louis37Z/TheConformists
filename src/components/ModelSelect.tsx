import type { ModelOption, ProviderId } from '../../shared/types';
import { PROVIDER_META } from '../lib/theme';

interface ModelSelectProps {
  models: ModelOption[];
  value: string;
  onChange: (modelKey: string) => void;
  /** Name to show if the selected model is no longer detected */
  fallbackName?: string;
  disabled?: boolean;
}

const GROUP_ORDER: ProviderId[] = ['gemini', 'gpt', 'claude', 'deepseek'];

export function ModelSelect({
  models,
  value,
  onChange,
  fallbackName,
  disabled,
}: ModelSelectProps) {
  const missing = !models.some((m) => m.key === value);

  return (
    <select
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className="field"
    >
      {missing && (
        <option value={value} disabled>
          {value ? `${fallbackName ?? value}（未检测到）` : '选择模型'}
        </option>
      )}
      {GROUP_ORDER.map((provider) => {
        const items = models.filter((m) => m.provider === provider);
        return (
          items.length > 0 && (
            <optgroup key={provider} label={PROVIDER_META[provider].label}>
              {items.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.displayName} · {m.backendLabel}
                </option>
              ))}
            </optgroup>
          )
        );
      })}
    </select>
  );
}
