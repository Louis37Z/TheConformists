import { memo, useRef } from 'react';
import { ChevronRight, Play, RotateCcw, SquarePen } from 'lucide-react';
import type {
  AgentInstance,
  AppSnapshot,
  ChatMessage,
  PlannedTask,
  ProviderStatus,
} from '../../shared/types';
import { appendToDraft } from '../hooks/drafts';
import { useNow } from '../hooks/ui';
import { formatElapsed, TASK_STATUS_LABEL } from '../lib/theme';
import { BreakpointList, type BreakpointActions } from './Breakpoints';
import { Composer, DropZone, PermissionChip } from './Composer';
import { Markdown } from './Markdown';
import { MessageList, MessageMeta, Notice, UserMessage } from './Messages';
import { ModelPicker } from './ModelPicker';
import { Button, ProviderMark, StatusIcon, Switch } from './ui';

interface ChatPanelProps extends BreakpointActions {
  snapshot: AppSnapshot;
  /** Resolves to whether the message was accepted */
  onSend: (message: string, dispatch: boolean, attachments: string[]) => Promise<boolean>;
  onDispatch: () => Promise<boolean>;
  onStop: (agentId: string) => void;
  onRetryTask: (taskId: string) => void;
  onToggleAuto: (next: boolean) => void;
  onReset: () => void;
  onRefresh: () => void;
  onOpenAgent: (id: string) => void;
  onAddExecutor: () => void;
  onModel: (modelKey: string) => void;
  onOpenSettings: () => void;
}

const EXAMPLES = [
  '先看一遍这个项目，告诉我它的结构和最值得改进的三个地方',
  '给登录流程补上测试，并修掉测试暴露出的问题',
  '新增一个设置页，前端和接口分给不同的执行者',
];

export function ChatPanel(props: ChatPanelProps) {
  const { snapshot, onReset, onOpenAgent, onSend, onDispatch, onStop } = props;
  const { chat, tasks, orchestrator, executors, settings, activeProjectId } = snapshot;
  const liveText = orchestrator?.liveText;
  const planning = orchestrator?.status === 'planning';
  const now = useNow(planning);
  const draftId = `team:${activeProjectId}`;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const hasPlan = chat.some((m) => m.sender === 'orchestrator');
  const paused = snapshot.breakpoints.filter(
    (b) => b.projectId === activeProjectId && !b.threadId
  );

  return (
    <section aria-label="统筹对话" className="h-full bg-bg">
      <DropZone draftId={draftId} disabled={!orchestrator}>
        <div className="flex h-full min-h-0 flex-col">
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

          <MessageList watch={`${chat.at(-1)?.id}:${liveText?.length}:${planning}`}>
            {chat.length === 0 && !planning && (
              <EmptyState
                {...props}
                onPickExample={(text) => {
                  appendToDraft(draftId, text);
                  inputRef.current?.focus();
                }}
              />
            )}

            {chat.map((m) => (
              <Message
                key={m.id}
                message={m}
                projectId={activeProjectId}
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
          </MessageList>

          <Composer
            draftId={draftId}
            inputRef={inputRef}
            label="给统筹者的消息"
            placeholder={
              orchestrator ? '说明你想完成什么，文件可以直接拖进来' : '先为项目选择统筹模型'
            }
            disabled={!orchestrator}
            blocked={planning}
            busy={planning}
            stopLabel="停止统筹者"
            onStop={() => orchestrator && onStop(orchestrator.id)}
            onSend={({ text, attachments }) => onSend(text, false, attachments)}
            onAltSend={({ text, attachments }) =>
              onSend(text, executors.length > 0, attachments)
            }
            above={
              <BreakpointList
                items={paused}
                snapshot={snapshot}
                onResume={props.onResume}
                onDismiss={props.onDismiss}
              />
            }
            tools={
              <>
                <PermissionChip mode={settings.permissionMode} onClick={props.onOpenSettings} />
                <Switch
                  checked={settings.autoOrchestrate}
                  onChange={props.onToggleAuto}
                  title={`执行者完成后自动向统筹者回报，并由它决定下一步，最多 ${settings.maxCoordinationRounds} 轮`}
                >
                  自动推进
                </Switch>
                <span className="flex-1" />
                {orchestrator && (
                  <span className="flex min-w-0 max-sm:hidden">
                    <ModelPicker
                      look="chip"
                      models={snapshot.models}
                      value={orchestrator.modelKey}
                      fallbackName={orchestrator.modelName}
                      disabled={planning}
                      onChange={props.onModel}
                    />
                  </span>
                )}
              </>
            }
            actions={({ filled, submitAlt }) => (
              <Button
                tone={!filled && hasPlan && !planning ? 'primary' : 'ghost'}
                onClick={() => (filled ? submitAlt() : void onDispatch())}
                disabled={
                  !orchestrator || planning || executors.length === 0 || !(filled || hasPlan)
                }
                title={
                  executors.length === 0
                    ? '先添加至少一个执行者'
                    : filled
                    ? '发送这条消息，并立即拆成任务派发（Ctrl / ⌘ + Enter）'
                    : hasPlan
                    ? '把讨论好的方案拆成任务，派发给执行者'
                    : '先描述要做的事'
                }
              >
                <Play className="h-3 w-3 fill-current" />
                {filled ? '直接派发' : '派发执行'}
              </Button>
            )}
          />
        </div>
      </DropZone>
    </section>
  );
}

const Message = memo(
  function Message({
    message: m,
    projectId,
    orchestrator,
    tasks,
    executors,
    onRetryTask,
  }: {
    message: ChatMessage;
    projectId: string;
    orchestrator: AgentInstance | null;
    tasks: PlannedTask[];
    executors: AgentInstance[];
    onRetryTask: (id: string) => void;
  }) {
    if (m.sender === 'system') return <Notice level={m.level}>{m.content}</Notice>;
    if (m.sender === 'user') return <UserMessage message={m} projectId={projectId} />;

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
          <MessageMeta
            content={m.content}
            timestamp={m.timestamp}
            name={orchestrator?.name !== m.senderName ? m.senderName : undefined}
          />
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
  'qwen-code': 'npm i -g @qwen-code/qwen-code',
  opencode: 'npm i -g opencode-ai',
  copilot: 'npm i -g @github/copilot',
  kilo: 'npm i -g @kilocode/cli',
  codebuddy: 'npm i -g @tencent-ai/codebuddy-code',
};

function EmptyState({
  snapshot,
  onRefresh,
  onAddExecutor,
  onPickExample,
  onOpenSettings,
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
          <Button tone="ghost" onClick={onOpenSettings}>
            装在其他位置，或想用 API Key？
          </Button>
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
