import { useState } from 'react';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { AppSettings, AppSnapshot } from '../../shared/types';
import { ApiProviders } from './ApiProviders';
import { Button, Dialog, Field, FormError, IconButton, ProviderMark, Switch, Tabs } from './ui';

const CLI_KEYS = [
  ['agy', 'AGY'],
  ['codex', 'Codex'],
  ['claude', 'Claude Code'],
  ['gemini', 'Gemini CLI'],
  ['dsh', 'DeepSeek Harness'],
  ['qwen', 'Qwen Code'],
  ['grok', 'Grok CLI'],
  ['opencode', 'OpenCode'],
  ['kilo', 'Kilo Code'],
  ['copilot', 'GitHub Copilot'],
  ['codebuddy', 'CodeBuddy'],
] as const;

export function SettingsDialog({
  snapshot,
  onSave,
  onRefresh,
  onClose,
}: {
  snapshot: AppSnapshot;
  onSave: (patch: Partial<AppSettings>) => Promise<void>;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const s = snapshot.settings;
  const [form, setForm] = useState({
    permissionMode: s.permissionMode,
    maxCoordinationRounds: String(s.maxCoordinationRounds),
    deepseekApiKey: s.deepseekApiKey ?? '',
    deepseekProfile: s.deepseekProfile ?? 'headless',
    customPaths: Object.fromEntries(
      CLI_KEYS.map(([key]) => [key, s.customPaths[key] ?? ''])
    ),
    autoResume: s.autoResume,
    keepInBackground: s.keepInBackground,
    apiProviders: s.apiProviders,
    customClis: s.customClis,
  });
  const [tab, setTab] = useState<'run' | 'cli' | 'api'>('run');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onSave({
        ...form,
        maxCoordinationRounds: Number(form.maxCoordinationRounds),
      });
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <Dialog
      title="设置"
      width={600}
      onClose={onClose}
      footer={
        <>
          <div className="min-w-0 flex-1">
            <FormError>{error}</FormError>
          </div>
          <Button onClick={onClose}>取消</Button>
          <Button type="submit" form="settings-form" tone="primary" disabled={saving}>
            保存
          </Button>
        </>
      }
    >
      <div className="sticky top-0 z-10 flex h-10 shrink-0 border-b border-line bg-panel px-4">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'run', label: '运行' },
            { key: 'cli', label: '命令行工具' },
            { key: 'api', label: 'API 服务', count: form.apiProviders.length },
          ]}
        />
      </div>
      <form id="settings-form" onSubmit={submit} className="space-y-7 p-4">
        {tab === 'run' && (
          <section className="space-y-4">
            <div role="radiogroup" aria-label="执行权限" className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  [
                    'auto',
                    '自动执行',
                    '跳过各 CLI 的权限确认，AI 可以直接改文件、运行命令。请只用于有版本管理的目录。',
                  ],
                  [
                    'safe',
                    '受限执行',
                    'Codex 与 API 模型只读；Claude、Gemini、Qwen 等按各自的默认权限，未获许可的操作会被拒绝。AGY 仍可修改文件，DeepSeek 与自定义命令不受此项影响。',
                  ],
                ] as const
              ).map(([key, title, text]) => (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={form.permissionMode === key}
                  onClick={() => setForm({ ...form, permissionMode: key })}
                  className={`flex flex-col rounded-xl border p-3 text-left transition ${
                    form.permissionMode === key
                      ? 'border-ink bg-raised'
                      : 'border-line text-ink-2 hover:border-line-strong'
                  }`}
                >
                  <span className="block font-medium">{title}</span>
                  <span className="mt-0.5 block text-xs text-ink-3">{text}</span>
                </button>
              ))}
            </div>
            <Field
              label="自动推进上限（轮）"
              hint="一轮指执行者全部回报后，统筹者决定下一步。达到上限会暂停，等你发消息。"
            >
              <input
                type="number"
                min={1}
                max={20}
                required
                className="field !w-24"
                value={form.maxCoordinationRounds}
                onChange={(e) =>
                  setForm({ ...form, maxCoordinationRounds: e.target.value })
                }
              />
            </Field>
            <div className="space-y-3 border-t border-line pt-4">
              <Option
                checked={form.autoResume}
                onChange={(autoResume) => setForm({ ...form, autoResume })}
                label="额度恢复后自动继续"
                hint="额度用尽时记下断点，到恢复时间后从断点接着做。关闭后需要手动点「立即继续」。"
              />
              {window.desktop && (
                <Option
                  checked={form.keepInBackground}
                  onChange={(keepInBackground) => setForm({ ...form, keepInBackground })}
                  label="关闭窗口后在后台运行"
                  hint="AI 会继续工作，从托盘图标可以重新打开或退出。"
                />
              )}
            </div>
          </section>
        )}

        {tab === 'cli' && (
          <>
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">命令行工具</h3>
                <Button
                  tone="ghost"
                  onClick={onRefresh}
                  disabled={snapshot.discovering}
                  className="!h-7 !px-2 text-xs"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${snapshot.discovering ? 'animate-spin' : ''}`}
                  />
                  {snapshot.discovering ? '检测中…' : '重新检测'}
                </Button>
              </div>
              <ul className="divide-y divide-line rounded-xl border border-line">
                {snapshot.providers.map((p) => (
                  <li key={p.backend} className="flex items-center gap-3 px-3 py-2.5">
                    <span className={p.installed ? '' : 'opacity-40 grayscale'}>
                      <ProviderMark provider={p.provider} size={22} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className="font-medium">{p.label}</span>
                        {p.version && (
                          <span className="truncate font-mono text-2xs text-ink-3">{p.version}</span>
                        )}
                      </span>
                      {(p.note || p.binaryPath) && (
                        <span
                          className="block truncate text-xs text-ink-3"
                          title={p.binaryPath}
                        >
                          {[p.note, p.binaryPath].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-xs text-ink-2">
                      {p.installed ? `${p.modelCount} 个模型` : '未就绪'}
                    </span>
                  </li>
                ))}
              </ul>
              <details>
                <summary className="text-xs text-ink-2 hover:text-ink">
                  手动指定可执行文件路径
                </summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {CLI_KEYS.map(([key, label]) => (
                    <Field key={key} label={label}>
                      <input
                        className="field font-mono !text-xs"
                        value={form.customPaths[key]}
                        spellCheck={false}
                        placeholder="自动检测"
                        onChange={(e) =>
                          setForm({
                            ...form,
                            customPaths: { ...form.customPaths, [key]: e.target.value },
                          })
                        }
                      />
                    </Field>
                  ))}
                </div>
              </details>
            </section>

            <section className="space-y-3">
              <h3 className="font-semibold">DeepSeek</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="API Key" hint="留空则读取 DEEPSEEK_API_KEY">
                  <input
                    type="password"
                    autoComplete="off"
                    className="field font-mono !text-xs"
                    value={form.deepseekApiKey}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setForm({ ...form, deepseekApiKey: e.target.value })}
                  />
                </Field>
                <Field label="Profile" hint="实际使用的模型由 Profile 决定">
                  <input
                    className="field font-mono !text-xs"
                    value={form.deepseekProfile}
                    placeholder="headless"
                    onChange={(e) => setForm({ ...form, deepseekProfile: e.target.value })}
                  />
                </Field>
              </div>
            </section>

            <section className="space-y-3">
              <div>
                <h3 className="font-semibold">自定义命令</h3>
                <p className="mt-0.5 text-xs text-ink-3">
                  任何能从标准输入读提示词、把回答打印出来的程序。例如 llm -m mistral
                </p>
              </div>
              {form.customClis.map((c) => {
                const patch = (change: Partial<typeof c>) =>
                  setForm({
                    ...form,
                    customClis: form.customClis.map((x) => (x.id === c.id ? { ...x, ...change } : x)),
                  });
                return (
                  <div key={c.id} className="flex items-center gap-2">
                    <input
                      aria-label="命令的名称"
                      className="field !w-36"
                      value={c.name}
                      placeholder="名称"
                      onChange={(e) => patch({ name: e.target.value })}
                    />
                    <input
                      aria-label="命令"
                      className="field min-w-0 flex-1 font-mono !text-xs"
                      value={c.command}
                      spellCheck={false}
                      placeholder="程序 参数…"
                      onChange={(e) => patch({ command: e.target.value })}
                    />
                    <IconButton
                      label={`删除 ${c.name || '这条命令'}`}
                      onClick={() =>
                        setForm({ ...form, customClis: form.customClis.filter((x) => x.id !== c.id) })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </IconButton>
                  </div>
                );
              })}
              <Button
                className="!h-7 !px-2.5 text-xs"
                onClick={() =>
                  setForm({
                    ...form,
                    customClis: [
                      ...form.customClis,
                      { id: `cli-${crypto.randomUUID().slice(0, 8)}`, name: '', command: '' },
                    ],
                  })
                }
              >
                <Plus className="h-3 w-3" />
                添加命令
              </Button>
            </section>
          </>
        )}

        {tab === 'api' && (
          <ApiProviders
            value={form.apiProviders}
            onChange={(apiProviders) => setForm({ ...form, apiProviders })}
          />
        )}
      </form>
    </Dialog>
  );
}

function Option({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint: string;
}) {
  return (
    <div>
      <Switch checked={checked} onChange={onChange}>
        <span className="text-sm text-ink">{label}</span>
      </Switch>
      <p className="pl-[42px] text-xs text-ink-3">{hint}</p>
    </div>
  );
}
