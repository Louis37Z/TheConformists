import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import type { ModelOption, ProviderId } from '../../shared/types';
import { PROVIDER_META } from '../lib/theme';
import { ProviderMark } from './ui';

const VENDORS = Object.keys(PROVIDER_META) as ProviderId[];
const WIDTH = 340;
const HEIGHT = 380;

interface ModelPickerProps {
  models: ModelOption[];
  value: string;
  onChange: (modelKey: string) => void;
  /** Name to show if the selected model is no longer detected */
  fallbackName?: string;
  disabled?: boolean;
  /** `chip` sits inside a composer; `button` shows only its own label */
  look?: 'field' | 'chip' | 'button';
  label?: string;
  title?: string;
}

/** A searchable list: with several services there can be hundreds of models. */
export function ModelPicker({
  models,
  value,
  onChange,
  fallbackName,
  disabled,
  look = 'field',
  label = '选择模型',
  title,
}: ModelPickerProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const current = models.find((m) => m.key === value);

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = VENDORS.flatMap((vendor) =>
    models.filter(
      (m) =>
        m.provider === vendor &&
        words.every((w) =>
          `${m.displayName} ${m.modelId} ${m.backendLabel} ${PROVIDER_META[vendor].label}`
            .toLowerCase()
            .includes(w)
        )
    )
  );

  useEffect(() => {
    const el = menu.current;
    if (!open || !el || !trigger.current) return;
    const at = trigger.current.getBoundingClientRect();
    const height = Math.min(HEIGHT, window.innerHeight - 16);
    const below = window.innerHeight - at.bottom > height + 12;
    el.style.width = `${Math.min(WIDTH, window.innerWidth - 16)}px`;
    el.style.maxHeight = `${height}px`;
    el.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - WIDTH - 8))}px`;
    el.style.top = below ? `${at.bottom + 6}px` : '';
    el.style.bottom = below ? '' : `${Math.max(8, window.innerHeight - at.top + 6)}px`;
    el.showPopover();
    el.querySelector('input')?.focus();
  }, [open]);

  useEffect(() => {
    list.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const show = () => {
    setQuery('');
    setActive(Math.max(0, VENDORS.flatMap((v) => models.filter((m) => m.provider === v)).findIndex((m) => m.key === value)));
    setOpen(true);
  };
  const choose = (m: ModelOption) => {
    menu.current?.hidePopover();
    trigger.current?.focus();
    if (m.key !== value) onChange(m.key);
  };

  const name = current?.displayName ?? (value ? `${fallbackName ?? value}（未检测到）` : label);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={look === 'button' ? label : `模型：${name}`}
        title={title ?? (current ? `${current.displayName} · ${current.backendLabel}` : undefined)}
        onClick={show}
        className={
          look === 'field'
            ? 'field flex items-center gap-2 text-left'
            : look === 'chip'
            ? 'inline-flex h-8 min-w-0 items-center gap-1.5 rounded-lg px-2 text-xs text-ink-2 transition hover:bg-hover hover:text-ink disabled:opacity-50'
            : 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-panel px-3 text-sm font-medium transition hover:border-line-strong hover:bg-raised disabled:opacity-40'
        }
      >
        {look !== 'button' && current && <ProviderMark provider={current.provider} size={18} />}
        <span className={look === 'field' ? 'min-w-0 flex-1 truncate' : 'min-w-0 truncate'}>
          {look === 'button' ? label : name}
        </span>
        {look === 'field' && current && (
          <span className="shrink-0 text-xs text-ink-3">{current.backendLabel}</span>
        )}
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-3" />
      </button>

      {open && (
        <div
          ref={menu}
          popover="auto"
          className="menu"
          onToggle={(e) => e.newState === 'closed' && setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setActive((i) => Math.min(found.length - 1, Math.max(0, i + step)));
            } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault(); // it may sit inside a form
              if (found[active]) choose(found[active]);
            } else if (e.key === 'Escape') {
              e.stopPropagation(); // close the list, not the dialog under it
            }
          }}
        >
          <label className="flex shrink-0 items-center gap-2 border-b border-line px-3">
            <Search className="h-3.5 w-3.5 text-ink-3" />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              aria-label="搜索模型"
              placeholder="搜索模型或服务"
              className="h-10 min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink-3"
            />
          </label>
          <div ref={list} role="listbox" aria-label="模型" className="min-h-0 overflow-y-auto p-1.5">
            {found.length === 0 && (
              <p className="px-2 py-6 text-center text-xs text-ink-3">
                {models.length === 0 ? '还没有可用的模型' : '没有匹配的模型'}
              </p>
            )}
            {found.map((m, i) => (
              <div key={m.key}>
                {m.provider !== found[i - 1]?.provider && (
                  <p className="px-2 pt-2 pb-1 text-2xs text-ink-3">
                    {PROVIDER_META[m.provider].label}
                  </p>
                )}
                <button
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={m.key === value}
                  data-active={i === active || undefined}
                  onPointerMove={() => setActive(i)}
                  onClick={() => choose(m)}
                  className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left ${
                    i === active ? 'bg-hover' : ''
                  }`}
                >
                  <ProviderMark provider={m.provider} size={20} />
                  <span className="min-w-0 flex-1 truncate">{m.displayName}</span>
                  <span className="max-w-[40%] shrink-0 truncate text-xs text-ink-3">
                    {m.backendLabel}
                  </span>
                  <Check
                    className={`h-3.5 w-3.5 shrink-0 ${m.key === value ? '' : 'invisible'}`}
                  />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
