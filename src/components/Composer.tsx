import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { ArrowUp, File as FileIcon, LoaderCircle, Paperclip, ShieldCheck, ShieldOff, Square, Upload, X } from 'lucide-react';
import type { AppSettings, Attachment, ProviderId } from '../../shared/types';
import { addFiles, filesOf, useDraft, type DraftFile } from '../hooks/drafts';
import { formatSize } from '../lib/theme';
import { Button, IconButton, ProviderMark } from './ui';

/** Lets files be dropped anywhere on a conversation, not just on its input. */
export function DropZone({
  draftId,
  disabled,
  children,
}: {
  draftId: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  // Counted, because moving onto a child leaves the parent as well.
  const depth = useRef(0);
  const [over, setOver] = useState(false);
  const hasFiles = (e: DragEvent) => !disabled && e.dataTransfer.types.includes('Files');
  const reset = () => {
    depth.current = 0;
    setOver(false);
  };

  return (
    <div
      className="relative h-full min-h-0"
      onDragEnter={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth.current += 1;
        setOver(true);
      }}
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(e) => {
        if (hasFiles(e) && --depth.current <= 0) reset();
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        reset();
        void filesOf(e.dataTransfer).then((files) => addFiles(draftId, files));
      }}
    >
      {children}
      {over && (
        <div className="pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-ink-3 bg-bg/90">
          <Upload className="h-6 w-6 text-ink-2" />
          <span className="text-base font-medium">松开以添加附件</span>
          <span className="text-xs text-ink-3">图片、文档、代码都可以，每个不超过 50 MB</span>
        </div>
      )}
    </div>
  );
}

function FileChip({ file, onRemove }: { file: DraftFile; onRemove: () => void }) {
  return (
    <li
      title={file.error ?? file.name}
      className={`flex h-10 max-w-[220px] items-center gap-2 rounded-lg border pr-1 pl-1.5 ${
        file.state === 'error' ? 'border-danger/50' : 'border-line'
      }`}
    >
      {file.state === 'uploading' ? (
        <LoaderCircle className="mx-1.5 h-4 w-4 shrink-0 animate-spin text-ink-3" />
      ) : file.preview ? (
        <img src={file.preview} alt="" className="h-7 w-7 shrink-0 rounded object-cover" />
      ) : (
        <FileIcon className="mx-1.5 h-4 w-4 shrink-0 text-ink-3" />
      )}
      <span className="min-w-0 text-xs leading-4">
        <span className="block truncate">{file.name}</span>
        <span className={file.state === 'error' ? 'text-danger' : 'text-ink-3'}>
          {file.error ?? formatSize(file.size)}
        </span>
      </span>
      <IconButton label={`移除 ${file.name}`} onClick={onRemove} className="!h-6 !w-6">
        <X className="h-3 w-3" />
      </IconButton>
    </li>
  );
}

/** Attachments of a message that has been sent. */
export function Attachments({ items, projectId }: { items?: Attachment[]; projectId: string }) {
  if (!items?.length) return null;
  return (
    <ul className="mb-1.5 flex flex-wrap justify-end gap-1.5">
      {items.map((a) => {
        const url = `/api/uploads/${encodeURIComponent(projectId)}/${encodeURIComponent(a.id)}`;
        return (
          <li key={a.id}>
            <a href={url} target="_blank" rel="noreferrer" title={a.name} className="block">
              {a.mime.startsWith('image/') ? (
                <img
                  src={url}
                  alt={a.name}
                  className="max-h-40 max-w-[240px] rounded-xl border border-line object-cover"
                />
              ) : (
                <span className="flex h-9 max-w-[240px] items-center gap-2 rounded-lg border border-line bg-panel px-2.5 text-xs">
                  <FileIcon className="h-3.5 w-3.5 shrink-0 text-ink-3" />
                  <span className="truncate">{a.name}</span>
                  <span className="shrink-0 text-ink-3">{formatSize(a.size)}</span>
                </span>
              )}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** What the agents may do, in view where the work is handed out. */
export function PermissionChip({
  mode,
  onClick,
}: {
  mode: AppSettings['permissionMode'];
  onClick: () => void;
}) {
  const auto = mode === 'auto';
  const Icon = auto ? ShieldOff : ShieldCheck;
  return (
    <button
      type="button"
      onClick={onClick}
      title={auto ? 'AI 可以直接改文件、运行命令。点击更改' : 'AI 的改动受限。点击更改'}
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs text-ink-2 transition hover:bg-hover hover:text-ink"
    >
      <Icon className="h-3.5 w-3.5" />
      <span className="max-sm:hidden">{auto ? '自动执行' : '受限执行'}</span>
    </button>
  );
}

export interface Submission {
  text: string;
  attachments: string[];
}

export function Composer({
  draftId,
  label,
  placeholder,
  disabled,
  blocked,
  busy,
  onSend,
  onAltSend,
  onStop,
  stopLabel = '停止',
  mentions = [],
  tools,
  actions,
  above,
  inputRef,
}: {
  draftId: string;
  label: string;
  placeholder: string;
  /** Nothing to write to */
  disabled?: boolean;
  /** Writing is fine, sending has to wait */
  blocked?: boolean;
  /** Shows a stop button; next to the send button unless that is blocked */
  busy?: boolean;
  /** Resolves to whether the message was accepted */
  onSend: (message: Submission) => Promise<boolean>;
  /** Ctrl / ⌘ + Enter */
  onAltSend?: (message: Submission) => Promise<boolean>;
  onStop?: () => void;
  stopLabel?: string;
  /** Who can be named with @ */
  mentions?: Array<{ id: string; name: string; provider: ProviderId }>;
  tools?: ReactNode;
  /** Right-hand buttons; given the way to submit through the second route */
  actions?: (state: { filled: boolean; submitAlt: () => void }) => ReactNode;
  above?: ReactNode;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
}) {
  const draft = useDraft(draftId);
  const ownRef = useRef<HTMLTextAreaElement>(null);
  const ref = inputRef ?? ownRef;
  const picker = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(false);
  const [naming, setNaming] = useState<{ from: number; text: string } | null>(null);
  const [choice, setChoice] = useState(0);

  // Grow with the text up to a third of the window.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, window.innerHeight / 3)}px`;
  }, [draft.text, ref]);

  const ready = draft.files.filter((f) => f.state === 'ready');
  const uploading = draft.files.some((f) => f.state === 'uploading');
  const filled = Boolean(draft.text.trim()) || ready.length > 0;
  const canSend = filled && !uploading && !disabled && !blocked && !sending;

  const submit = async (send: typeof onSend) => {
    if (!canSend) return;
    setSending(true);
    // Cleared only once accepted, so a failure never eats what was written.
    const accepted = await send({
      text: draft.text.trim(),
      attachments: ready.map((f) => f.attachment!.id),
    });
    if (accepted) draft.clear();
    setSending(false);
    ref.current?.focus();
  };

  const options = naming
    ? mentions.filter((m) => m.name.toLowerCase().includes(naming.text.toLowerCase()))
    : [];
  const lookForName = (el: HTMLTextAreaElement) => {
    const typed = el.value.slice(0, el.selectionStart).match(/@([^\s@]*)$/);
    setNaming(
      typed && mentions.length > 0
        ? { from: el.selectionStart - typed[0].length, text: typed[1] }
        : null
    );
    setChoice(0);
  };
  const insertName = (name: string) => {
    const el = ref.current;
    if (!el || !naming) return;
    const before = `${draft.text.slice(0, naming.from)}@${name} `;
    draft.setText(before + draft.text.slice(el.selectionStart).trimStart());
    setNaming(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(before.length, before.length);
    });
  };

  return (
    <div className="shrink-0 px-4 pb-4">
      <div className="mx-auto max-w-[760px]">
        {above}
        <div className="relative rounded-2xl border border-line bg-panel transition focus-within:border-ink-3">
          {options.length > 0 && (
            <ul
              role="listbox"
              aria-label="成员"
              className="absolute bottom-full left-3 z-10 mb-1.5 max-h-56 min-w-48 overflow-y-auto rounded-xl border border-line-strong bg-panel p-1 shadow-lg"
            >
              {options.map((m, i) => (
                <li key={m.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={i === choice}
                    // Keep the focus in the text.
                    onPointerDown={(e) => {
                      e.preventDefault();
                      insertName(m.name);
                    }}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left ${
                      i === choice ? 'bg-hover' : 'hover:bg-raised'
                    }`}
                  >
                    <ProviderMark provider={m.provider} size={20} />
                    {m.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {draft.files.length > 0 && (
            <ul aria-label="附件" className="flex flex-wrap gap-2 px-3 pt-3">
              {draft.files.map((f) => (
                <FileChip key={f.key} file={f} onRemove={() => draft.removeFile(f.key)} />
              ))}
            </ul>
          )}
          <textarea
            ref={ref}
            value={draft.text}
            rows={2}
            aria-label={label}
            disabled={disabled}
            onChange={(e) => {
              draft.setText(e.target.value);
              lookForName(e.target);
            }}
            onBlur={() => setNaming(null)}
            onPaste={(e) => {
              const files = [...e.clipboardData.files];
              // Copied table cells come with a picture of themselves as well.
              if (files.length === 0 || e.clipboardData.types.includes('text/plain')) return;
              e.preventDefault();
              addFiles(draftId, files);
            }}
            onKeyDown={(e) => {
              if (options.length > 0) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  const step = e.key === 'ArrowDown' ? 1 : -1;
                  setChoice((choice + step + options.length) % options.length);
                  return;
                }
                if (e.key === 'Escape') return setNaming(null);
              }
              // Enter also confirms a word in Chinese input methods; keyCode 229
              // covers Safari, which ends the composition before this event.
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (options.length > 0) {
                e.preventDefault();
                insertName(options[choice].name);
              } else if (e.metaKey || e.ctrlKey) {
                e.preventDefault();
                void submit(onAltSend ?? onSend);
              } else if (!e.shiftKey) {
                e.preventDefault();
                void submit(onSend);
              }
            }}
            placeholder={placeholder}
            className="block w-full resize-none bg-transparent px-4 pt-3 pb-1 text-base outline-none placeholder:text-ink-3"
          />
          <div className="flex items-center gap-1 p-2">
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                addFiles(draftId, [...(e.target.files ?? [])]);
                e.target.value = ''; // so the same file can be chosen again
              }}
            />
            <IconButton
              label="添加附件（也可以拖进来或粘贴）"
              disabled={disabled}
              onClick={() => picker.current?.click()}
            >
              <Paperclip className="h-4 w-4" />
            </IconButton>
            <div className="flex min-w-0 flex-1 items-center gap-1">{tools}</div>
            {actions?.({ filled, submitAlt: () => void submit(onAltSend ?? onSend) })}
            {busy && onStop && (
              <Button
                tone={blocked ? 'primary' : 'plain'}
                aria-label={stopLabel}
                title={stopLabel}
                onClick={onStop}
                className="!w-8 !rounded-full !px-0"
              >
                <Square className="h-3 w-3 fill-current" />
              </Button>
            )}
            {!(busy && blocked) && (
              <Button
                tone={filled ? 'primary' : 'plain'}
                aria-label="发送"
                title={uploading ? '附件还在上传' : '发送（Enter），换行用 Shift + Enter'}
                onClick={() => void submit(onSend)}
                disabled={!canSend}
                className="!w-8 !rounded-full !px-0"
              >
                <ArrowUp className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
