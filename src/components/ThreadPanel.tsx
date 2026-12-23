import { memo, useRef, useState } from 'react';
import { Pencil, Play, Plus, UserPlus, Users, X } from 'lucide-react';
import type {
  AgentInstance,
  AppSnapshot,
  ThreadKind,
  ThreadMessage,
  ThreadView,
} from '../../shared/types';
import { useNow } from '../hooks/ui';
import { formatElapsed, isBusy } from '../lib/theme';
import { BreakpointList, type BreakpointActions } from './Breakpoints';
import { Composer, DropZone, PermissionChip } from './Composer';
import { Markdown } from './Markdown';
import { MessageList, MessageMeta, Notice, UserMessage } from './Messages';
import { ModelPicker } from './ModelPicker';
import { Button, IconButton, ProviderMark, StatusIcon } from './ui';

interface ThreadPanelProps extends BreakpointActions {
  kind: ThreadKind;
  snapshot: AppSnapshot;
  /** Direct chats start at once with this model; rooms open a dialog */
  onCreate: (modelKey?: string) => void;
  onSelect: (id: string) => void;
  onClose: (thread: ThreadView) => void;
  onUpdate: (id: string, patch: { title?: string; maxTurns?: number }) => void;
  onSend: (id: string, message: string, attachments: string[]) => Promise<boolean>;
  onStart: (id: string) => void;
  onStop: (id: string) => void;
  onModel: (thread: string, member: string, modelKey: string) => void;
  onOpenMember: (id: string) => void;
  onAddMember: (thread: string) => void;
  onOpenSettings: () => void;
}

const titleOf = (t: ThreadView) => t.title || (t.kind === 'room' ? '新聊天室' : '新对话');

export function ThreadPanel(props: ThreadPanelProps) {
  const { kind, snapshot, onCreate, onSelect, onClose } = props;
  const threads = snapshot.threads.filter((t) => t.kind === kind);
  const thread = threads.find((t) => t.id === snapshot.activeThreads[kind]);
  const waiting = (id: string) => snapshot.breakpoints.some((b) => b.threadId === id);

  return (
    <section
      aria-label={kind === 'room' ? '聊天室' : '对话'}
      className="flex h-full min-h-0 flex-col bg-bg"
    >
      {threads.length > 0 && (
        <div className="flex h-10 shrink-0 items-stretch border-b border-line bg-panel">
          <div role="tablist" className="flex min-w-0 items-stretch overflow-x-auto [scrollbar-width:none]">
            {threads.map((t) => {
              const active = t === thread;
              return (
                <div
                  key={t.id}
                  ref={active ? (el) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) : undefined}
                  className={`group flex w-44 shrink-0 items-center border-r border-line pr-1 ${
                    active ? 'bg-bg' : 'text-ink-2 hover:bg-raised'
                  }`}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    title={titleOf(t)}
                    onClick={() => onSelect(t.id)}
                    onAuxClick={(e) => e.button === 1 && onClose(t)}
                    className="flex h-full min-w-0 flex-1 items-center gap-2 pl-3 text-left"
                  >
                    {t.isRunning ? (
                      <StatusIcon status="running" />
                    ) : waiting(t.id) ? (
                      <StatusIcon status="paused" />
                    ) : (
                      <ProviderMark provider={t.members[0].provider} size={16} />
                    )}
                    <span className={`truncate ${active ? 'font-medium' : ''}`}>{titleOf(t)}</span>
                  </button>
                  <IconButton
                    label={`删除「${titleOf(t)}」`}
                    onClick={() => onClose(t)}
                    className={`!h-6 !w-6 ${active ? '' : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100'}`}
                  >
                    <X className="h-3 w-3" />
                  </IconButton>
                </div>
              );
            })}
          </div>
          <IconButton
            label={kind === 'room' ? '新建聊天室' : '新对话'}
            onClick={() => onCreate()}
            className="m-1"
          >
            <Plus className="h-4 w-4" />
          </IconButton>
        </div>
      )}
      <div className="min-h-0 flex-1">
        {thread ? (
          <Conversation key={thread.id} {...props} thread={thread} />
        ) : (
          <Welcome kind={kind} snapshot={snapshot} onCreate={onCreate} />
        )}
      </div>
    </section>
  );
}

function Welcome({
  kind,
  snapshot,
  onCreate,
}: Pick<ThreadPanelProps, 'kind' | 'snapshot' | 'onCreate'>) {
  const { models, discovering } = snapshot;
  if (models.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-ink-2">
        {discovering ? '正在检测可用模型…' : '还没有可用的模型。在「团队」里查看如何安装，或在设置里添加 API 服务。'}
      </div>
    );
  }
  if (kind === 'room') {
    return (
      <div className="flex h-full overflow-y-auto px-4 py-6">
        <div className="m-auto w-full max-w-[520px]">
          <h1 className="text-xl font-semibold">让几个 AI 一起聊</h1>
          <p className="mt-2 text-base text-ink-2">
            抛一个话题，它们会轮流发言、互相回应。你随时可以插话，用 @ 点名让谁先说。聊天室里的 AI
            不会动你的文件。
          </p>
          <Button tone="primary" onClick={() => onCreate()} className="mt-5">
            <Plus className="h-4 w-4" />
            新建聊天室
          </Button>
        </div>
      </div>
    );
  }
  // One of each vendor's first; the rest are in the picker.
  const picks = models.filter((m, i) => models.findIndex((x) => x.provider === m.provider) === i);
  return (
    <div className="flex h-full overflow-y-auto px-4 py-6">
      <div className="m-auto w-full max-w-[520px]">
        <h1 className="text-xl font-semibold">和谁聊？</h1>
        <p className="mt-2 text-base text-ink-2">
          每个对话各自独立，可以同时进行。聊到一半也能换模型，之前的内容会一起带过去。
        </p>
        <ul className="mt-5 grid gap-2 sm:grid-cols-2">
          {picks.map((m) => (
            <li key={m.key}>
              <button
                type="button"
                onClick={() => onCreate(m.key)}
                className="flex w-full items-center gap-3 rounded-xl border border-line bg-panel px-3 py-2.5 text-left transition hover:border-line-strong"
              >
                <ProviderMark provider={m.provider} size={24} />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{m.displayName}</span>
                  <span className="block truncate text-xs text-ink-3">{m.backendLabel}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {models.length > picks.length && (
          <div className="mt-3">
            <ModelPicker
              models={models}
              value=""
              look="button"
              label={`全部 ${models.length} 个模型`}
              onChange={onCreate}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function Conversation({ thread, ...props }: ThreadPanelProps & { thread: ThreadView }) {
  const { snapshot, onSend, onStart, onStop, onOpenMember } = props;
  const [showMembers, setShowMembers] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const room = thread.kind === 'room';
  const speaking = thread.members.filter((m) => isBusy(m.status));
  const live = speaking.map((m) => m.liveText?.length ?? 0).join();
  const paused = snapshot.breakpoints.filter((b) => b.threadId === thread.id);
  const [first] = thread.members;
  const started = thread.messages.some((m) => m.senderId !== 'system');

  const body = (
    <DropZone draftId={thread.id}>
      <div className="flex h-full min-h-0 flex-col">
        {room && (
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 px-4 lg:hidden">
            <span className="flex -space-x-1">
              {thread.members.map((m) => (
                <ProviderMark key={m.id} provider={m.provider} size={20} />
              ))}
            </span>
            <Button tone="ghost" onClick={() => setShowMembers(!showMembers)} aria-expanded={showMembers} className="!h-7 text-xs">
              <Users className="h-3.5 w-3.5" />
              成员
            </Button>
          </div>
        )}
        {room && showMembers && (
          <div className="max-h-[50%] shrink-0 overflow-y-auto border-y border-line lg:hidden">
            <Members {...props} thread={thread} />
          </div>
        )}
        <MessageList watch={`${thread.messages.at(-1)?.id}:${live}:${speaking.length}`}>
          {!started && (
            <div className="m-auto max-w-[420px] text-center">
              <p className="text-lg font-semibold">
                {room ? '给大家起个话题' : `和 ${first.modelName} 开始对话`}
              </p>
              <p className="mt-1.5 text-ink-2">
                {room
                  ? `${thread.members.map((m) => m.name).join('、')} 已经就位。发出第一句话，它们就会接着聊下去。`
                  : '它在当前项目的工作目录里运行，可以读到里面的文件。'}
              </p>
            </div>
          )}
          {thread.messages.map((m) => (
            <ThreadEntry
              key={m.id}
              message={m}
              room={room}
              projectId={snapshot.activeProjectId}
            />
          ))}
          {speaking.map((m) => (
            <Speaking key={m.id} member={m} room={room} onOpen={onOpenMember} />
          ))}
        </MessageList>
        <Composer
          draftId={thread.id}
          inputRef={input}
          label={room ? '在聊天室里发言' : `给 ${first.modelName} 的消息`}
          placeholder={
            room ? (thread.isRunning ? '随时插话，@ 点名让谁先说' : '说点什么，@ 点名让谁先说') : '输入消息，文件可以直接拖进来'
          }
          blocked={!room && thread.isRunning}
          busy={thread.isRunning}
          stopLabel={room ? '停止聊天' : '停止回复'}
          onStop={() => onStop(thread.id)}
          onSend={({ text, attachments }) => onSend(thread.id, text, attachments)}
          mentions={room ? thread.members : []}
          above={
            <BreakpointList
              items={paused}
              snapshot={snapshot}
              onResume={props.onResume}
              onDismiss={props.onDismiss}
            />
          }
          tools={
            room ? undefined : (
              <>
                <PermissionChip
                  mode={snapshot.settings.permissionMode}
                  onClick={props.onOpenSettings}
                />
                <span className="flex-1" />
                <ModelPicker
                  look="chip"
                  models={snapshot.models}
                  value={first.modelKey}
                  fallbackName={first.modelName}
                  disabled={thread.isRunning}
                  onChange={(key) => props.onModel(thread.id, first.id, key)}
                />
              </>
            )
          }
          actions={({ filled }) =>
            room &&
            started &&
            !thread.isRunning && (
              <Button tone={filled ? 'ghost' : 'primary'} onClick={() => onStart(thread.id)}>
                <Play className="h-3 w-3 fill-current" />
                继续聊
              </Button>
            )
          }
        />
      </div>
    </DropZone>
  );

  if (!room) return body;
  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1">{body}</div>
      <aside className="hidden w-72 shrink-0 overflow-y-auto border-l border-line bg-panel lg:block">
        <Members {...props} thread={thread} />
      </aside>
    </div>
  );
}

const ThreadEntry = memo(
  function ThreadEntry({
    message: m,
    room,
    projectId,
  }: {
    message: ThreadMessage;
    room: boolean;
    projectId: string;
  }) {
    if (m.senderId === 'system') return <Notice level={m.level}>{m.content}</Notice>;
    if (m.senderId === 'user') return <UserMessage message={m} projectId={projectId} />;
    const cut = m.interrupted && <p className="mt-1 text-xs text-ink-3">（已被中止）</p>;
    if (!room) {
      return (
        <div className="group">
          <Markdown text={m.content} />
          {cut}
          <div className="mt-1.5 -ml-1.5">
            <MessageMeta content={m.content} timestamp={m.timestamp} name={m.modelName} />
          </div>
        </div>
      );
    }
    return (
      <Bubble
        name={m.senderName}
        model={m.modelName}
        provider={m.provider ?? 'other'}
        meta={<MessageMeta content={m.content} timestamp={m.timestamp} />}
      >
        <Markdown text={m.content} />
        {cut}
      </Bubble>
    );
  },
  (a, b) => a.message.id === b.message.id && a.message.content === b.message.content
);

function Bubble({
  name,
  model,
  provider,
  meta,
  children,
}: {
  name: string;
  model?: string;
  provider: AgentInstance['provider'];
  meta?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <article className="group flex items-start gap-3">
      <ProviderMark provider={provider} size={32} />
      <div className="min-w-0 flex-1">
        <div className="flex h-5 items-center gap-2">
          <span className="truncate font-semibold">{name}</span>
          {model !== name && <span className="truncate text-xs text-ink-3">{model}</span>}
          {meta}
        </div>
        <div className="mt-1 w-fit max-w-full rounded-2xl rounded-tl-md border border-line bg-panel px-4 py-2.5">
          {children}
        </div>
      </div>
    </article>
  );
}

function Speaking({
  member: m,
  room,
  onOpen,
}: {
  member: AgentInstance;
  room: boolean;
  onOpen: (id: string) => void;
}) {
  const now = useNow(true);
  const status = (
    <button
      type="button"
      onClick={() => onOpen(m.id)}
      title="查看过程"
      className="flex max-w-full items-center gap-2 rounded text-xs text-ink-2 hover:text-ink"
    >
      {!room && <StatusIcon status="running" />}
      <span className="truncate">{room ? '正在发言' : m.progressText}</span>
      <span className="font-mono text-2xs text-ink-3 tabular-nums">
        {formatElapsed(m.startedAt, now)}
      </span>
    </button>
  );
  if (!room) {
    return (
      <div className="space-y-2">
        {m.liveText && <Markdown text={m.liveText} />}
        {status}
      </div>
    );
  }
  return (
    <Bubble name={m.name} model={m.modelName} provider={m.provider} meta={status}>
      {m.liveText && !m.liveText.startsWith('[[') ? (
        <Markdown text={m.liveText} />
      ) : (
        <span role="img" aria-label="正在输入" className="typing flex h-6 items-center text-ink-3">
          <span />
          <span />
          <span />
        </span>
      )}
    </Bubble>
  );
}

function Members({
  thread,
  snapshot,
  onOpenMember,
  onAddMember,
  onUpdate,
}: ThreadPanelProps & { thread: ThreadView }) {
  return (
    <div className="p-3">
      <RoomTitle key={thread.title} title={titleOf(thread)} onSave={(title) => onUpdate(thread.id, { title })} />
      <div className="mt-3 flex items-center justify-between">
        <h3 className="px-1 text-xs text-ink-3">成员 {thread.members.length}</h3>
        <Button
          tone="ghost"
          onClick={() => onAddMember(thread.id)}
          disabled={thread.members.length >= 8}
          className="!h-7 !px-2 text-xs"
        >
          <UserPlus className="h-3.5 w-3.5" />
          添加
        </Button>
      </div>
      <ul className="mt-1 space-y-0.5">
        {thread.members.map((m) => {
          const paused = snapshot.breakpoints.some((b) => b.agentId === m.id);
          return (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => onOpenMember(m.id)}
                title="查看过程，修改模型与角色"
                className="flex w-full items-start gap-2.5 rounded-lg px-1.5 py-2 text-left hover:bg-raised"
              >
                <ProviderMark provider={m.provider} size={24} />
                <span className="min-w-0 flex-1">
                  <span className="flex h-6 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium">{m.name}</span>
                    {isBusy(m.status) ? (
                      <StatusIcon status="running" />
                    ) : paused ? (
                      <StatusIcon status="paused" />
                    ) : (
                      thread.queue.includes(m.id) && (
                        <span className="shrink-0 text-2xs text-ink-3">下一个</span>
                      )
                    )}
                  </span>
                  <span className="block truncate text-xs text-ink-3">{m.modelName}</span>
                  {m.specialty && (
                    <span className="mt-0.5 line-clamp-2 text-xs text-ink-2">{m.specialty}</span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <label className="mt-3 flex items-center justify-between gap-3 border-t border-line px-1 pt-3 text-xs text-ink-2">
        <span>
          连续聊几条后停下
          <span className="block text-ink-3">你说话后重新计数</span>
        </span>
        <input
          key={thread.maxTurns}
          type="number"
          min={1}
          max={200}
          defaultValue={thread.maxTurns}
          onBlur={(e) => {
            const n = Number(e.target.value);
            if (n !== thread.maxTurns) onUpdate(thread.id, { maxTurns: n });
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          className="field !w-18"
        />
      </label>
    </div>
  );
}

function RoomTitle({ title, onSave }: { title: string; onSave: (title: string) => void }) {
  const [editing, setEditing] = useState(false);
  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        title="重命名"
        className="group flex w-full items-center gap-2 rounded-lg px-1 py-1 text-left hover:bg-raised"
      >
        <span className="min-w-0 flex-1 truncate font-semibold">{title}</span>
        <Pencil className="h-3 w-3 shrink-0 text-ink-3 opacity-0 group-hover:opacity-100" />
      </button>
    );
  }
  return (
    <input
      autoFocus
      aria-label="聊天室名称"
      defaultValue={title}
      maxLength={40}
      onFocus={(e) => e.target.select()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Escape') e.currentTarget.value = title;
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
      }}
      onBlur={(e) => {
        setEditing(false);
        const next = e.target.value.trim();
        if (next && next !== title) onSave(next);
      }}
      className="field font-semibold"
    />
  );
}

