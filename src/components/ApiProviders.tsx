import { useState } from 'react';
import { ChevronDown, Plus, Trash2, X } from 'lucide-react';
import type { ApiProvider } from '../../shared/types';
import { request } from '../hooks/useConformists';
import { Button, Field, FormError, IconButton } from './ui';

const PRESETS: Array<[name: string, baseUrl: string]> = [
  ['OpenAI', 'https://api.openai.com/v1'],
  ['OpenRouter', 'https://openrouter.ai/api/v1'],
  ['DeepSeek', 'https://api.deepseek.com/v1'],
  ['Moonshot（Kimi）', 'https://api.moonshot.cn/v1'],
  ['阿里云百炼', 'https://dashscope.aliyuncs.com/compatible-mode/v1'],
  ['智谱', 'https://open.bigmodel.cn/api/paas/v4'],
  ['硅基流动', 'https://api.siliconflow.cn/v1'],
  ['xAI', 'https://api.x.ai/v1'],
  ['Gemini API', 'https://generativelanguage.googleapis.com/v1beta/openai'],
  ['Ollama（本机）', 'http://127.0.0.1:11434/v1'],
  ['LM Studio（本机）', 'http://127.0.0.1:1234/v1'],
  ['其他兼容服务', ''],
];

const newId = () => `svc-${crypto.randomUUID().slice(0, 8)}`;

export function ApiProviders({
  value,
  onChange,
}: {
  value: ApiProvider[];
  onChange: (next: ApiProvider[]) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="space-y-3">
      <div>
        <h3 className="font-semibold">API 服务</h3>
        <p className="mt-0.5 text-xs text-ink-3">
          任何兼容 OpenAI 接口的服务都能接入，包括本机的 Ollama。Key 只保存在这台电脑上。
        </p>
      </div>
      {value.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {value.map((p) => (
            <li key={p.id}>
              <div className="flex items-center gap-1 pr-1.5">
                <button
                  type="button"
                  aria-expanded={open === p.id}
                  onClick={() => setOpen(open === p.id ? null : p.id)}
                  className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2.5 text-left"
                >
                  <ChevronDown
                    className={`h-3.5 w-3.5 shrink-0 text-ink-3 transition ${open === p.id ? '' : '-rotate-90'}`}
                  />
                  <span className="shrink-0 font-medium">{p.name || '未命名'}</span>
                  <span className="min-w-0 flex-1 truncate text-xs text-ink-3">{p.baseUrl}</span>
                  <span className="shrink-0 text-xs text-ink-2">{p.models.length} 个模型</span>
                </button>
                <IconButton
                  label={`删除 ${p.name}`}
                  onClick={() => onChange(value.filter((x) => x !== p))}
                  className="hover:!text-danger"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </IconButton>
              </div>
              {open === p.id && (
                <Editor
                  value={p}
                  onChange={(next) => onChange(value.map((x) => (x.id === p.id ? next : x)))}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map(([name, baseUrl]) => (
          <Button
            key={name}
            className="!h-7 !px-2.5 text-xs"
            onClick={() => {
              const id = newId();
              onChange([...value, { id, name: baseUrl ? name.replace(/（.*/, '') : '', baseUrl, apiKey: '', models: [] }]);
              setOpen(id);
            }}
          >
            <Plus className="h-3 w-3" />
            {name}
          </Button>
        ))}
      </div>
    </section>
  );
}

function Editor({ value: p, onChange }: { value: ApiProvider; onChange: (next: ApiProvider) => void }) {
  const [offered, setOffered] = useState<string[] | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      setOffered((await request<{ models: string[] }>('POST', '/api/api-models', p)).models);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };
  const toggle = (id: string) =>
    onChange({
      ...p,
      models: p.models.includes(id) ? p.models.filter((m) => m !== id) : [...p.models, id],
    });
  const typed = query.trim();
  const shown = (offered ?? []).filter((m) => m.toLowerCase().includes(typed.toLowerCase()));

  return (
    <div className="space-y-3 px-3 pb-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="名称">
          <input className="field" value={p.name} onChange={(e) => onChange({ ...p, name: e.target.value })} />
        </Field>
        <Field label="API Key" hint="本机服务可以留空">
          <input
            type="password"
            autoComplete="off"
            className="field font-mono !text-xs"
            value={p.apiKey ?? ''}
            onFocus={(e) => e.target.select()}
            onChange={(e) => onChange({ ...p, apiKey: e.target.value })}
          />
        </Field>
      </div>
      <Field label="接口地址">
        <input
          className="field font-mono !text-xs"
          value={p.baseUrl}
          spellCheck={false}
          placeholder="https://…/v1"
          onChange={(e) => onChange({ ...p, baseUrl: e.target.value })}
        />
      </Field>
      <div>
        <span className="mb-1 block text-xs font-medium text-ink-2">要使用的模型</span>
        {p.models.length > 0 && (
          <ul className="mb-2 flex flex-wrap gap-1.5">
            {p.models.map((m) => (
              <li key={m} className="flex items-center rounded-md bg-hover pl-2 font-mono text-2xs">
                {m}
                <IconButton label={`移除 ${m}`} onClick={() => toggle(m)} className="!h-6 !w-6">
                  <X className="h-3 w-3" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-2">
          <input
            aria-label="筛选或输入模型名"
            className="field font-mono !text-xs"
            value={query}
            spellCheck={false}
            placeholder={offered ? '筛选，或输入模型名后回车' : '输入模型名后回车'}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (typed && !p.models.includes(typed)) toggle(typed);
              setQuery('');
            }}
          />
          <Button onClick={load} disabled={loading || !p.baseUrl}>
            {loading ? '获取中…' : '获取模型列表'}
          </Button>
        </div>
        {offered && (
          <ul className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-line p-1">
            {shown.slice(0, 200).map((m) => (
              <li key={m}>
                <label className="flex items-center gap-2 rounded-md px-2 py-1 font-mono text-xs hover:bg-raised">
                  <input type="checkbox" checked={p.models.includes(m)} onChange={() => toggle(m)} />
                  <span className="truncate">{m}</span>
                </label>
              </li>
            ))}
            {shown.length === 0 && (
              <li className="px-2 py-3 text-center text-xs text-ink-3">没有匹配的模型</li>
            )}
          </ul>
        )}
      </div>
      <FormError>{error}</FormError>
    </div>
  );
}
