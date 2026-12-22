import { memo, useEffect, useRef, useState, type RefObject } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Copy,
  Info,
  Play,
  RotateCcw,
  SquarePen,
  Square,
} from 'lucide-react';
import type {
  AgentInstance,
  AppSnapshot,
  ChatMessage,
  PlannedTask,
  ProviderStatus,
} from '../../shared/types';
import { useNow, useStickToBottom } from '../hooks/ui';
import { formatElapsed, formatTime, TASK_STATUS_LABEL } from '../lib/theme';
import { Markdown } from './Markdown';
import { Button, IconButton, ProviderMark, StatusIcon, Switch } from './ui';

interface ChatPanelProps {
  snapshot: AppSnapshot;
  /** Resolves to whether the message was accepted */
  onSend: (message: string, dispatch: boolean) => Promise<boolean>;
  onDispatch: () => Promise<boolean>;
  onStop: (agentId: string) => void;
  onRetryTask: (taskId: string) => void;
  onToggleAuto: (next: boolean) => void;
  onReset: () => void;
  onRefresh: () => void;
  onOpenAgent: (id: string) => void;
  onAddExecutor: () => void;
}

/** Unsent text by project, so switching projects does not lose it. */
function useDraft(projectId: string): [string, (text: string) => void] {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const setDraft = (text: string) =>
    setDrafts((prev) => ({ ...prev, [projectId]: text }));
  return [drafts[projectId] ?? '', setDraft];
}

const EXAMPLES = [
  '先看一遍这个项目，告诉我它的结构和最值得改进的三个地方',
  '给登录流程补上测试，并修掉测试暴露出的问题',
  '新增一个设置页，前端和接口分给不同的执行者',
];

export function ChatPanel(props: ChatPanelProps) {
  const { snapshot, onReset, onOpenAgent } = props;
  const { chat, tasks, orchestrator, executors } = snapshot;
  const liveText = orchestrator?.liveText;
  const planning = orchestrator?.status === 'planning';
  const scroll = useStickToBottom<HTMLDivElement>(
    `${chat.at(-1)?.id}:${liveText?.length}:${planning}`
  );
  const now = useNow(planning);
  const [draft, setDraft] = useDraft(snapshot.activeProjectId);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  return (
    <section aria-label="统筹对话" className="flex h-full min-h-0 flex-col bg-bg">
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 px-4">
        {orchestrator ? (
          <button
            type="button"
            onClick={() => onOpenAgent(orchestrator.id)}
            title="查看统筹者"
            className="-ml-1.5 flex min-w-0 items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-hover"
          >
            <ProviderMark provider={orchestrator.provider} size={20} />
            <span className="shrink-0 font-medium">{orchestrator.name}</span>
            <span className="truncate text-xs text-ink-3">{orchestrator.modelName}</span>
          </button>
        ) : (
          <span />
        )}
        {chat.length > 0 && (
          <Button tone="ghost" onClick={onReset} className="!h-7 !px-2 text-xs">
            <SquarePen className="h-3.5 w-3.5" />
            新会话
          </Button>
        )}
      </div>

      <div className="relative min-h-0 flex-1">
        <div
          ref={scroll.ref}
          onScroll={scroll.onScroll}
          className="h-full overflow-y-auto"
        >
          <div className="mx-auto flex min-h-full w-full max-w-[760px] flex-col gap-4 px-4 pt-3 pb-8">
            {chat.length === 0 && !planning && (
              <EmptyState
                {...props}
                onPickExample={(text) => {
                  setDraft(text);
                  inputRef.current?.focus();
                }}
              />
            )}

            {chat.map((m) => (
              <Message
                key={m.id}
                message={m}
                orchestrator={orchestrator}
                tasks={tasks}
                executors={executors}
                onRetryTask={props.onRetryTask}
              />
            ))}

            {planning && (
              <div className="space-y-2">
                {liveText && <Markdown text={liveText} />}
                <div className="flex items-center gap-2 text-xs text-ink-2">
                  <StatusIcon status="planning" />
                  <span className="truncate">{orchestrator.progressText}</span>
                  <span className="font-mono text-2xs text-ink-3 tabular-nums">
                    {formatElapsed(orchestrator.startedAt, now)}
                  </span>
                </div>
              </div>
            )}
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

      <Composer
        {...props}
        planning={planning}
        input={draft}
        setInput={setDraft}
        inputRef={inputRef}
      />
    </section>
  );
}

function Composer({
  snapshot,
  planning,
  input,
  setInput,
  inputRef: ref,
  onSend,
  onDispatch,
  onStop,
  onToggleAuto,
}: ChatPanelProps & {
  planning: boolean;
  input: string;
  setInput: (text: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const [sending, setSending] = useState(false);
  const { orchestrator, executors, chat, settings } = snapshot;

  // Grow with the text up to a third of the window.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, window.innerHeight / 3)}px`;
  }, [input]);

  const text = input.trim();
  const canSend = Boolean(orchestrator) && !planning && !sending;
  const hasPlan = chat.some((m) => m.sender === 'orchestrator');
  const canDispatch =
    canSend && executors.length > 0 && (Boolean(text) || hasPlan);

  const submit = async (dispatch: boolean) => {
    if (dispatch ? !canDispatch : !canSend || !text) return;
    setSending(true);
    // Cleared only once accepted, so a failure never eats what was written.
    const accepted = text ? await onSend(text, dispatch) : await onDispatch();
    if (accepted && text) setInput('');
    setSending(false);
    ref.current?.focus();
  };

  return (
    <div className="shrink-0 px-4 pb-4">
      <div className="mx-auto max-w-[760px] rounded-2xl border border-line bg-panel transition focus-within:border-ink-3">
        <textarea
          ref={ref}
          value={input}
          rows={2}
          aria-label="给统筹者的消息"
          disabled={!orchestrator}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            // Enter also confirms a word in Chinese input methods; keyCode 229
            // covers Safari, which ends the composition before this event.
            if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) {
              return;
            }
            if (e.metaKey || e.ctrlKey) {
              e.preventDefault();
              void submit(true);
            } else if (!e.shiftKey) {
              e.preventDefault();
              void submit(false);
            }
          }}
          placeholder={
            orchestrator ? '说明你想完成什么，或继续讨论方案' : '先为项目选择统筹模型'
          }
          className="block w-full resize-none bg-transparent px-4 pt-3 pb-1 text-base outline-none placeholder:text-ink-3"
        />
        <div className="flex items-center gap-2 p-2 pl-2.5">
          <Switch
            checked={settings.autoOrchestrate}
            onChange={onToggleAuto}
            title={`执行者完成后自动向统筹者回报，并由它决定下一步，最多 ${settings.maxCoordinationRounds} 轮`}
          >
            自动推进
          </Switch>
          <span className="flex-1" />
          <Button
            tone={text ? 'ghost' : canDispatch ? 'primary' : 'ghost'}
            onClick={() => submit(true)}
            disabled={!canDispatch}
            title={
              executors.length === 0
                ? '先添加至少一个执行者'
                : text
                ? '发送这条消息，并立即拆成任务派发（Ctrl / ⌘ + Enter）'
                : hasPlan
                ? '把讨论好的方案拆成任务，派发给执行者'
                : '先描述要做的事'
            }
          >
            <Play className="h-3 w-3 fill-current" />
            {text ? '直接派发' : '派发执行'}
          </Button>
          {planning ? (
            <Button
              tone="primary"
              aria-label="停止统筹者"
              title="停止统筹者"
              onClick={() => orchestrator && onStop(orchestrator.id)}
              className="!w-8 !px-0"
            >
              <Square className="h-3 w-3 fill-current" />
            </Button>
          ) : (
            <Button
              tone={text ? 'primary' : 'plain'}
              aria-label="发送"
              title="发送（Enter），换行用 Shift + Enter"
              onClick={() => submit(false)}
              disabled={!canSend || !text}
              className="!w-8 !px-0"
            >
              <ArrowUp className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

const Message = memo(
  function Message({
    message: m,
    orchestrator,
    tasks,
    executors,
    onRetryTask,
  }: {
    message: ChatMessage;
    orchestrator: AgentInstance | null;
    tasks: PlannedTask[];
    executors: AgentInstance[];
    onRetryTask: (id: string) => void;
  }) {
    if (m.sender === 'system') {
      const info = m.level === 'info';
      return (
        <div
          className={`flex items-start gap-2 text-sm ${info ? 'text-ink-2' : 'text-danger'}`}
        >
          {info ? (
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span className="min-w-0 break-words whitespace-pre-wrap">{m.content}</span>
        </div>
      );
    }

    if (m.sender === 'user') {
      return (
        <div className="group flex items-end justify-end gap-2">
          <MessageMeta message={m} />
          <div className="max-w-[85%] rounded-2xl rounded-br-md bg-hover px-4 py-2.5 text-base break-words whitespace-pre-wrap">
            {m.content}
          </div>
        </div>
      );
    }

    return (
      <div className="group">
        <Markdown text={m.content} />
        {m.dispatchedTasks && (
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
            {m.dispatchedTasks.map((t) => (
              <TaskRow
                key={t.id}
                task={tasks.find((x) => x.id === t.id) ?? t}
                assignee={executors.find((e) => e.id === t.assigneeId)}
                onRetry={onRetryTask}
              />
            ))}
          </ul>
        )}
        <div className="mt-1.5 -ml-1.5 flex items-center">
          <MessageMeta message={m} name={orchestrator?.name !== m.senderName ? m.senderName : undefined} />
        </div>
      </div>
    );
  },
  // Snapshots arrive many times a second while agents stream, and each brings
  // new objects; only what a message shows is compared.
  (a, b) =>
    a.message.id === b.message.id &&
    a.message.content === b.message.content &&
    a.orchestrator?.name === b.orchestrator?.name &&
    (!a.message.dispatchedTasks ||
      (JSON.stringify(a.tasks) === JSON.stringify(b.tasks) &&
        a.executors.map((e) => e.id + e.name + e.provider).join() ===
          b.executors.map((e) => e.id + e.name + e.provider).join()))
);

function MessageMeta({ message, name }: { message: ChatMessage; name?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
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
      <time dateTime={message.timestamp}>{formatTime(message.timestamp)}</time>
    </span>
  );
}

export function TaskRow({
  task: t,
  assignee,
  onRetry,
}: {
  task: PlannedTask;
  assignee?: AgentInstance;
  onRetry: (id: string) => void;
}) {
  const retryable = (t.status === 'error' || t.status === 'cancelled') && assignee;
  return (
    <li className="flex items-start">
      <details className="group/task min-w-0 flex-1">
        <summary className="flex list-none items-start gap-2.5 px-3.5 py-2.5 hover:bg-raised [&::-webkit-details-marker]:hidden">
          <span className="flex h-5 items-center" title={TASK_STATUS_LABEL[t.status]}>
            <StatusIcon status={t.status} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-medium break-words">{t.title}</span>
            <span
              className={`block text-xs break-words ${
                t.status === 'error' ? 'text-danger' : 'text-ink-3'
              }`}
            >
              {t.summary || TASK_STATUS_LABEL[t.status]}
            </span>
          </span>
          <span className="flex h-5 shrink-0 items-center gap-1.5 text-xs text-ink-2">
            {assignee && <ProviderMark provider={assignee.provider} size={16} />}
            {assignee?.name ?? t.assigneeName}
            <ChevronRight className="h-3.5 w-3.5 text-ink-3 transition group-open/task:rotate-90" />
          </span>
        </summary>
        <p className="px-3.5 pb-3 pl-[38px] text-xs break-words whitespace-pre-wrap text-ink-2">
          {t.instruction}
        </p>
      </details>
      {retryable && (
        <Button
          tone="ghost"
          onClick={() => onRetry(t.id)}
          className="my-1.5 mr-1.5 !h-7 !px-2 text-xs"
        >
          <RotateCcw className="h-3 w-3" />
          重试
        </Button>
      )}
    </li>
  );
}

const INSTALL: Partial<Record<ProviderStatus['backend'], string>> = {
  codex: 'npm i -g @openai/codex',
  'claude-cli': 'npm i -g @anthropic-ai/claude-code',
  'gemini-cli': 'npm i -g @google/gemini-cli',
};

function EmptyState({
  snapshot,
  onRefresh,
  onAddExecutor,
  onPickExample,
}: ChatPanelProps & { onPickExample: (text: string) => void }) {
  const { orchestrator, executors, providers, discovering } = snapshot;

  if (!orchestrator) {
    if (discovering) {
      return (
        <div className="m-auto flex items-center gap-2 text-ink-2">
          <StatusIcon status="running" />
          正在检测本机的 AI CLI…
        </div>
      );
    }
    return (
      <div className="m-auto w-full max-w-[520px]">
        <h1 className="text-xl font-semibold">先连接一个 AI CLI</h1>
        <p className="mt-2 text-base text-ink-2">
          TheConformists 调用你本机已登录的命令行工具。安装并登录其中任意一个，再重新检测。
        </p>
        <ul className="mt-5 divide-y divide-line rounded-xl border border-line bg-panel">
          {providers
            .filter((p) => p.backend !== 'gemini-web' && p.backend !== 'agy-remote')
            .map((p) => (
              <li key={p.backend} className="flex items-center gap-3 px-3.5 py-2.5">
                <ProviderMark provider={p.provider} size={20} />
                <span className="shrink-0 font-medium">{p.label}</span>
                <span className="min-w-0 flex-1 text-right text-xs text-ink-3">
                  {p.installed ? (
                    '已安装'
                  ) : INSTALL[p.backend] ? (
                    <code className="font-mono break-all select-all">{INSTALL[p.backend]}</code>
                  ) : (
                    '未检测到'
                  )}
                </span>
              </li>
            ))}
        </ul>
        <div className="mt-4 flex items-center gap-3">
          <Button tone="primary" onClick={onRefresh}>
            重新检测
          </Button>
          <span className="text-xs text-ink-3">装在其他位置？在设置里填写路径。</span>
        </div>
      </div>
    );
  }

  return (
    <div className="m-auto w-full max-w-[520px]">
      <h1 className="text-xl font-semibold">想让这支团队做什么？</h1>
      <p className="mt-2 text-base text-ink-2">
        先和{orchestrator.name}讨论方案，满意后点「派发执行」，它会把任务分给
        {executors.length > 0 ? ` ${executors.length} 个执行者` : '执行者'}并汇总结果。
      </p>
      {executors.length === 0 ? (
        <Button tone="primary" onClick={onAddExecutor} className="mt-5">
          添加第一个执行者
        </Button>
      ) : (
        <ul className="mt-5 space-y-2">
          {EXAMPLES.map((text) => (
            <li key={text}>
              <button
                type="button"
                onClick={() => onPickExample(text)}
                className="w-full rounded-xl border border-line bg-panel px-4 py-2.5 text-left text-ink-2 transition hover:border-line-strong hover:text-ink"
              >
                {text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
