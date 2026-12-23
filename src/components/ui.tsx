import {
  useEffect,
  useRef,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  AlertCircle,
  Ban,
  Check,
  Circle,
  CircleDashed,
  Hourglass,
  LoaderCircle,
  X,
} from 'lucide-react';
import type {
  AgentStatus,
  PlannedTask,
  ProviderId,
} from '../../shared/types';
import { PROVIDER_META } from '../lib/theme';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: 'primary' | 'plain' | 'ghost' | 'danger';
};

const TONES = {
  primary: 'bg-ink text-invert hover:opacity-85',
  plain: 'border border-line bg-panel text-ink hover:border-line-strong hover:bg-raised',
  ghost: 'text-ink-2 hover:bg-hover hover:text-ink',
  danger: 'border border-danger/40 text-danger hover:bg-danger/10',
};

export function Button({ tone = 'plain', className = '', ...props }: ButtonProps) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium whitespace-nowrap transition disabled:pointer-events-none disabled:opacity-40 ${TONES[tone]} ${className}`}
    />
  );
}

export function IconButton({
  label,
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      {...props}
      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-2 transition hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40 ${className}`}
    />
  );
}

/** Each vendor has its own shape as well as colour, so neither is needed alone. */
const MARKS: Record<ProviderId, ReactNode> = {
  gemini: <path d="M8 1.5c.6 3.9 2.6 5.9 6.5 6.5-3.9.6-5.9 2.6-6.5 6.5C7.4 10.6 5.4 8.6 1.5 8 5.4 7.4 7.4 5.4 8 1.5Z" />,
  gpt: <path d="M8 1.5 13.6 4.75v6.5L8 14.5 2.4 11.25v-6.5L8 1.5Zm0 3.2L5.2 6.35v3.3L8 11.3l2.8-1.65v-3.3L8 4.7Z" fillRule="evenodd" />,
  claude: (
    <path
      d="M8 1.8v12.4M1.8 8h12.4M3.6 3.6l8.8 8.8M12.4 3.6l-8.8 8.8"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      fill="none"
    />
  ),
  deepseek: (
    <path
      d="M1.5 6.2c2.2-3 4.3-3 6.5 0s4.3 3 6.5 0M1.5 11c2.2-3 4.3-3 6.5 0s4.3 3 6.5 0"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      fill="none"
    />
  ),
  qwen: (
    <path
      d="M12.6 8A4.9 4.9 0 1 1 8 3.1 4.9 4.9 0 0 1 12.6 8ZM9.6 9.8l4 4"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      fill="none"
    />
  ),
  kimi: <path d="M13.8 10.3A6.3 6.3 0 1 1 6.2 2.1a5.2 5.2 0 0 0 7.6 8.2Z" />,
  glm: (
    <path
      d="M3 3.2h10L3 12.8h10"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
  ),
  grok: (
    <path
      d="M2.5 13.5 13.5 2.5M5 11a4.3 4.3 0 0 1 5-6.9M11.4 5.4A4.3 4.3 0 0 1 6 11.9"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      fill="none"
    />
  ),
  other: (
    <path
      d="m3 4.5 3.6 3.5L3 11.5M8.5 12H13"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
  ),
};

export function ProviderMark({
  provider,
  size = 24,
}: {
  provider: ProviderId;
  size?: number;
}) {
  const { color, label } = PROVIDER_META[provider];
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="inline-flex shrink-0 items-center justify-center"
      style={{
        width: size,
        height: size,
        color,
        borderRadius: size * 0.3,
        background: `color-mix(in srgb, ${color} 15%, var(--panel))`,
      }}
    >
      <svg viewBox="0 0 16 16" width={size * 0.58} height={size * 0.58} fill="currentColor">
        {MARKS[provider]}
      </svg>
    </span>
  );
}

export function StatusIcon({
  status,
}: {
  status: AgentStatus | PlannedTask['status'];
}) {
  const cls = 'h-3.5 w-3.5 shrink-0';
  switch (status) {
    case 'planning':
    case 'running':
      return <LoaderCircle className={`${cls} animate-spin text-ink`} />;
    case 'waiting':
    case 'pending':
      return <CircleDashed className={`${cls} text-ink-3`} />;
    case 'paused':
      return <Hourglass className={`${cls} text-warn`} />;
    case 'done':
      return <Check className={`${cls} text-ink-2`} strokeWidth={2.5} />;
    case 'error':
      return <AlertCircle className={`${cls} text-danger`} />;
    case 'cancelled':
      return <Ban className={`${cls} text-ink-3`} />;
    default:
      return <Circle className={`${cls} text-ink-3`} />;
  }
}

export function Dialog({
  title,
  side = false,
  width,
  onClose,
  actions,
  footer,
  children,
}: {
  title: ReactNode;
  /** A sheet on the right edge. It holds nothing to lose, so a click outside closes it. */
  side?: boolean;
  width: number;
  onClose: () => void;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className="sheet"
      data-side={side || undefined}
      style={{ width }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (side && e.target === e.currentTarget) onClose();
      }}
    >
      <header className="flex h-13 shrink-0 items-center gap-2 border-b border-line pr-2.5 pl-4">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{title}</h2>
        {actions}
        <IconButton label="关闭" onClick={onClose}>
          <X className="h-4 w-4" />
        </IconButton>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
      {footer && (
        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-4 py-3">
          {footer}
        </footer>
      )}
    </dialog>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-3">{hint}</span>}
    </label>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
      {children}
    </p>
  );
}

export function Switch({
  checked,
  onChange,
  children,
  title,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  children: ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      title={title}
      onClick={() => onChange(!checked)}
      className="inline-flex h-8 shrink-0 items-center gap-2 rounded-lg px-1.5 text-xs text-ink-2 hover:text-ink"
    >
      <span
        className={`relative h-4 w-7 rounded-full transition ${
          checked ? 'bg-ink' : 'bg-line-strong'
        }`}
      >
        <span
          className={`absolute top-0.5 h-3 w-3 rounded-full bg-panel transition-all ${
            checked ? 'left-3.5' : 'left-0.5'
          }`}
        />
      </span>
      {children}
    </button>
  );
}

export function Tabs<K extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: Array<{ key: K; label: string; count?: number }>;
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <div role="tablist" className="flex h-full items-stretch gap-4">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={t.key === value}
          onClick={() => onChange(t.key)}
          className={`-mb-px flex items-center gap-1.5 border-b-2 text-sm font-medium transition ${
            t.key === value
              ? 'border-ink text-ink'
              : 'border-transparent text-ink-3 hover:text-ink'
          }`}
        >
          {t.label}
          {t.count !== undefined && t.count > 0 && (
            <span className="font-mono text-2xs font-normal text-ink-3">{t.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

/** Drag handle between two panels; also works with the arrow keys. */
export function Splitter({
  axis,
  value,
  min,
  max,
  label,
  onChange,
}: {
  axis: 'x' | 'y';
  /** Size of the panel after the handle, so it grows as the handle moves back */
  value: number;
  min: number;
  max: number;
  label: string;
  onChange: (n: number) => void;
}) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const start = useRef<{ at: number; size: number } | null>(null);

  const onKeyDown = (e: KeyboardEvent) => {
    const back = axis === 'x' ? 'ArrowLeft' : 'ArrowUp';
    const forward = axis === 'x' ? 'ArrowRight' : 'ArrowDown';
    if (e.key !== back && e.key !== forward) return;
    e.preventDefault();
    onChange(clamp(value + (e.key === back ? 24 : -24)));
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = {
          at: axis === 'x' ? e.clientX : e.clientY,
          size: clamp(value),
        };
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        const at = axis === 'x' ? e.clientX : e.clientY;
        onChange(clamp(start.current.size + start.current.at - at));
      }}
      onLostPointerCapture={() => (start.current = null)}
      className={`relative z-10 shrink-0 touch-none bg-line transition-colors hover:bg-line-strong ${
        axis === 'x'
          ? 'w-px cursor-col-resize before:absolute before:inset-y-0 before:-inset-x-1'
          : 'h-px cursor-row-resize before:absolute before:inset-x-0 before:-inset-y-1'
      }`}
    />
  );
}

export interface Toast {
  id: number;
  text: string;
  error: boolean;
}

export function Toasts({ items }: { items: Toast[] }) {
  const ref = useRef<HTMLDivElement>(null);
  // Re-opened for each toast so that it lands above any dialog opened since.
  useEffect(() => {
    const el = ref.current;
    if (!el?.showPopover) return;
    if (el.matches(':popover-open')) el.hidePopover();
    if (items.length > 0) el.showPopover();
  }, [items]);

  return (
    <div ref={ref} popover="manual" className="toasts" role="status">
      <div className="flex flex-col items-center gap-2">
        {items.map((t) => (
          <div
            key={t.id}
            className={`flex max-w-[520px] items-start gap-2 rounded-xl bg-ink px-4 py-2.5 text-sm text-invert shadow-lg`}
          >
            {t.error ? (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <Check className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span className="break-words">{t.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
