import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { AppSettings, AppSnapshot } from '../../shared/types';
import { Button, Dialog, Field, FormError, ProviderMark } from './ui';

const CLI_KEYS = [
  ['agy', 'AGY'],
  ['codex', 'Codex'],
  ['claude', 'Claude Code'],
  ['gemini', 'Gemini CLI'],
  ['dsh', 'DeepSeek Harness'],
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
  });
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
      <form id="settings-form" onSubmit={submit} className="space-y-7 p-4">
        <section className="space-y-4">
          <h3 className="font-semibold">运行</h3>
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
                  'Codex 只读；Claude 与 Gemini 按各自的默认权限；AGY 仍可修改文件。DeepSeek 不受此项影响。',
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
        </section>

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
      </form>
    </Dialog>
  );
}
