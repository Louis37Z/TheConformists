import { useState, type ReactNode } from 'react';
import { AlertCircle, ArrowDown, Check, Copy, Info } from 'lucide-react';
import type { Attachment } from '../../shared/types';
import { useStickToBottom } from '../hooks/ui';
import { formatTime } from '../lib/theme';
import { Attachments } from './Composer';
import { IconButton } from './ui';

/** A scrolling conversation that follows new messages. */
export function MessageList({ watch, children }: { watch: unknown; children: ReactNode }) {
  const scroll = useStickToBottom<HTMLDivElement>(watch);
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scroll.ref} onScroll={scroll.onScroll} className="h-full overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-[760px] flex-col gap-4 px-4 pt-3 pb-8">
          {children}
        </div>
      </div>
      {scroll.away && (
        <button
          type="button"
          onClick={scroll.toBottom}
          className="absolute bottom-3 left-1/2 flex h-8 -translate-x-1/2 items-center gap-1 rounded-full border border-line bg-panel px-3 text-xs font-medium shadow-md hover:bg-raised"
        >
          <ArrowDown className="h-3.5 w-3.5" />
          回到最新
        </button>
      )}
    </div>
  );
}

export function Notice({ level, children }: { level?: 'info' | 'error'; children: ReactNode }) {
  const info = level === 'info';
  const Icon = info ? Info : AlertCircle;
  return (
    <div className={`flex items-start gap-2 text-sm ${info ? 'text-ink-2' : 'text-danger'}`}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="min-w-0 break-words whitespace-pre-wrap">{children}</span>
    </div>
  );
}

export function UserMessage({
  message: m,
  projectId,
}: {
  message: { content: string; timestamp: string; attachments?: Attachment[] };
  projectId: string;
}) {
  return (
    <div className="group flex items-end justify-end gap-2">
      <MessageMeta content={m.content} timestamp={m.timestamp} />
      <div className="max-w-[85%] min-w-0">
        <Attachments items={m.attachments} projectId={projectId} />
        <div className="ml-auto w-fit max-w-full rounded-2xl rounded-br-md bg-hover px-4 py-2.5 text-base break-words whitespace-pre-wrap">
          {m.content}
        </div>
      </div>
    </div>
  );
}

export function MessageMeta({
  content,
  timestamp,
  name,
}: {
  content: string;
  timestamp: string;
  name?: string;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard blocked; the text can still be selected
    }
  };
  return (
    <span className="flex shrink-0 items-center gap-1 text-2xs text-ink-3 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
      <IconButton label={copied ? '已复制' : '复制'} onClick={copy} className="!h-6 !w-6">
        {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      </IconButton>
      {name && <span>{name}</span>}
      <time dateTime={timestamp}>{formatTime(timestamp)}</time>
    </span>
  );
}
