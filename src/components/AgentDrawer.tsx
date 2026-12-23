import { useState } from 'react';
import { ArrowDown, Square, Trash2, Wrench } from 'lucide-react';
import type {
  AgentInstance,
  AgentRole,
  AgentStreamEntry,
  ModelOption,
} from '../../shared/types';
import { useNow, useStickToBottom } from '../hooks/ui';
import {
  formatElapsed,
  formatTime,
  formatTokens,
  isBusy,
  STATUS_LABEL,
} from '../lib/theme';
import { ModelPicker } from './ModelPicker';
import {
  Button,
  Dialog,
  Field,
  FormError,
  ProviderMark,
  StatusIcon,
  Tabs,
} from './ui';

export interface AgentPatch {
  modelKey: string;
  name: string;
  specialty: string;
}

export function AgentDrawer({
  agent,
  models,
  onStop,
  onSave,
  onRemove,
  onClose,
}: {
  agent: AgentInstance;
  models: ModelOption[];
  onStop: () => void;
  onSave: (patch: AgentPatch) => Promise<unknown>;
  /** Absent for the orchestrator, which a project always has */
  onRemove?: () => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'output' | 'config'>(
    agent.stream.length > 0 ? 'output' : 'config'
  );
  const busy = isBusy(agent.status);
  const now = useNow(busy);

  return (
    <Dialog
      side
      width={560}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2.5">
          <ProviderMark provider={agent.provider} />
          <span className="truncate">{agent.name}</span>
        </span>
      }
      actions={
        busy && (
          <Button tone="danger" onClick={onStop}>
            <Square className="h-3 w-3 fill-current" />
            中止
          </Button>
        )
      }
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-line px-4">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'output', label: '输出' },
            { key: 'config', label: '配置' },
          ]}
        />
        <span className="flex min-w-0 items-center gap-2 text-xs text-ink-2">
          <StatusIcon status={agent.status} />
          <span className="shrink-0">{STATUS_LABEL[agent.status]}</span>
          {busy && (
            <span className="font-mono text-2xs tabular-nums">
              {formatElapsed(agent.startedAt, now)}
            </span>
          )}
          {agent.tokensUsed.total > 0 && (
            <span className="truncate font-mono text-2xs text-ink-3">
              {formatTokens(agent.tokensUsed.total)} tokens
            </span>
          )}
        </span>
      </div>
      {tab === 'output' ? (
        <Output agent={agent} />
      ) : (
        <Config
          agent={agent}
          models={models}
          busy={busy}
          onSave={onSave}
          onRemove={onRemove}
        />
      )}
    </Dialog>
  );
}

function Output({ agent }: { agent: AgentInstance }) {
  const last = agent.stream.at(-1);
  const scroll = useStickToBottom<HTMLDivElement>(
    `${last?.id}:${last?.content.length}`
  );

  if (agent.stream.length === 0) {
    return (
      <p className="m-auto px-6 text-center text-xs text-ink-3">
        还没有输出。收到任务后，它的回复和工具调用会实时显示在这里。
      </p>
    );
  }
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroll.ref}
        onScroll={scroll.onScroll}
        className="h-full space-y-2.5 overflow-y-auto px-4 py-4"
      >
        {agent.stream.map((e) => (
          <Entry key={e.id} entry={e} />
        ))}
        {agent.sessionId && (
          <p className="pt-2 font-mono text-2xs break-all text-ink-3 select-all">
            会话 {agent.sessionId}
          </p>
        )}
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

function Entry({ entry: e }: { entry: AgentStreamEntry }) {
  switch (e.kind) {
    case 'status': // the start of a turn
      return (
        <div className="flex items-center gap-3 pt-3 text-xs first:pt-0">
          <span className="font-semibold">{e.content}</span>
          <span className="h-px flex-1 bg-line" />
          <time className="text-2xs text-ink-3">{formatTime(e.timestamp)}</time>
        </div>
      );
    case 'tool':
      return (
        <div className="flex items-start gap-2 font-mono text-xs text-ink-2">
          <Wrench className="mt-0.5 h-3 w-3 shrink-0 text-ink-3" />
          <span className="min-w-0 break-all">{e.content}</span>
        </div>
      );
    case 'error':
      return (
        <div className="rounded-lg bg-danger/10 px-3 py-2 font-mono text-xs break-words whitespace-pre-wrap text-danger">
          {e.content}
        </div>
      );
    case 'system':
      return <p className="text-xs break-words text-ink-3">{e.content}</p>;
    default:
      return (
        <div className="font-mono text-xs leading-5 break-words whitespace-pre-wrap">
          {e.content.trim()}
        </div>
      );
  }
}

function Config({
  agent,
  models,
  busy,
  onSave,
  onRemove,
}: {
  agent: AgentInstance;
  models: ModelOption[];
  busy: boolean;
  onSave: (patch: AgentPatch) => Promise<unknown>;
  onRemove?: () => void;
}) {
  const [form, setForm] = useState<AgentPatch>({
    modelKey: agent.modelKey,
    name: agent.name,
    specialty: agent.specialty ?? '',
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dirty =
    form.modelKey !== agent.modelKey ||
    form.name.trim() !== agent.name ||
    form.specialty.trim() !== (agent.specialty ?? '');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onSave(form);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4 p-4">
      <AgentFields
        form={form}
        setForm={setForm}
        models={models}
        fallbackName={agent.modelName}
        role={agent.role}
        modelDisabled={busy}
        modelHint={
          busy
            ? '运行中不能更换模型'
            : agent.sessionId && form.modelKey !== agent.modelKey
            ? agent.role !== 'executor'
              ? '更换后会开启新会话，并带上此前的对话'
              : '更换后会开启新会话，之前的上下文不再保留'
            : undefined
        }
      />
      <FormError>{error}</FormError>
      <div className="flex items-center gap-2 pt-1">
        <Button type="submit" tone="primary" disabled={!dirty || !form.name.trim() || saving}>
          {saving ? '保存中…' : '保存'}
        </Button>
        <span className="flex-1" />
        {onRemove && (
          <Button tone="ghost" onClick={onRemove} className="hover:!text-danger">
            <Trash2 className="h-3.5 w-3.5" />
            {agent.role === 'member' ? '移出聊天室' : '移除执行者'}
          </Button>
        )}
      </div>
    </form>
  );
}

export function AgentFields({
  form,
  setForm,
  models,
  fallbackName,
  role,
  modelDisabled,
  modelHint,
}: {
  form: AgentPatch;
  setForm: (next: AgentPatch) => void;
  models: ModelOption[];
  fallbackName?: string;
  role: AgentRole;
  modelDisabled?: boolean;
  modelHint?: string;
}) {
  return (
    <>
      <Field label="模型" hint={modelHint}>
        <ModelPicker
          models={models}
          value={form.modelKey}
          fallbackName={fallbackName}
          disabled={modelDisabled}
          onChange={(modelKey) => setForm({ ...form, modelKey })}
        />
      </Field>
      <Field label="名称">
        <input
          className="field"
          value={form.name}
          maxLength={40}
          placeholder={role === 'orchestrator' ? undefined : '自动命名'}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
      </Field>
      {role !== 'orchestrator' && (
        <Field
          label={role === 'member' ? '角色设定' : '分工'}
          hint={role === 'member' ? '它会以这个身份参与聊天' : '统筹者会按分工决定把任务派给谁'}
        >
          <input
            className="field"
            value={form.specialty}
            maxLength={role === 'member' ? 300 : 60}
            placeholder={role === 'member' ? '例如：说话直接的资深后端' : '例如：前端、接口、测试'}
            onChange={(e) => setForm({ ...form, specialty: e.target.value })}
          />
        </Field>
      )}
    </>
  );
}

export function AddAgentDialog({
  role,
  models,
  usedKeys,
  onAdd,
  onClose,
}: {
  role: 'executor' | 'member';
  models: ModelOption[];
  usedKeys: string[];
  onAdd: (input: AgentPatch) => Promise<unknown>;
  onClose: () => void;
}) {
  const [form, setForm] = useState<AgentPatch>(() => ({
    modelKey:
      models.find((m) => !usedKeys.includes(m.key) && m.backend !== 'gemini-web')
        ?.key ??
      models[0]?.key ??
      '',
    name: '',
    specialty: '',
  }));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onAdd(form);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <Dialog
      title={role === 'member' ? '添加成员' : '添加执行者'}
      width={440}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button type="submit" form="add-executor" tone="primary" disabled={saving || !form.modelKey}>
            添加
          </Button>
        </>
      }
    >
      <form id="add-executor" onSubmit={submit} className="space-y-4 p-4">
        <AgentFields form={form} setForm={setForm} models={models} role={role} />
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  );
}
