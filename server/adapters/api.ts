/**
 * Models reached over an OpenAI-compatible HTTP API. The other adapters start
 * a program that brings its own tools; here a small set is provided, so that an
 * API model can work on files as an executor too.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ApiProvider, ModelOption } from '../../shared/types.js';
import { CONFIG_DIR } from '../store.js';
import {
  attachAbort,
  createLineParser,
  type CliAdapter,
  type RunTurnParams,
  type RunTurnResult,
} from './base.js';
import { vendorOf } from './more.js';

interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}
type Content = string | Array<Record<string, unknown>>;
interface Message {
  role: 'user' | 'assistant' | 'tool';
  content: Content | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  /** Some reasoning models want it back while they are using tools */
  reasoning_content?: string;
}

// --- Conversations ----------------------------------------------------------

/** The API keeps no state, so what a CLI calls a session is a file of ours. */
const SESSIONS = path.join(CONFIG_DIR, 'api-sessions');
const MAX_HISTORY_CHARS = 300_000;

const sessionFile = (id: string) => path.join(SESSIONS, `${id}.json`);

function loadSession(id: string): Message[] | undefined {
  if (!/^api-[a-f0-9-]{36}$/.test(id)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(sessionFile(id), 'utf8'));
  } catch {
    return undefined;
  }
}

function saveSession(id: string, messages: Message[]): void {
  fs.mkdirSync(SESSIONS, { recursive: true, mode: 0o700 });
  const tmp = `${sessionFile(id)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(messages), { mode: 0o600 });
  fs.renameSync(tmp, sessionFile(id));
}

/** Drop the oldest exchanges, always cutting in front of a user message. */
function trim(messages: Message[]): Message[] {
  let size = JSON.stringify(messages).length;
  let start = 0;
  while (size > MAX_HISTORY_CHARS) {
    const next = messages.findIndex((m, i) => i > start && m.role === 'user');
    if (next === -1) break;
    size -= JSON.stringify(messages.slice(start, next)).length;
    start = next;
  }
  return messages.slice(start);
}

// --- Tools ------------------------------------------------------------------

const MAX_TOOL_STEPS = 60;
const MAX_TOOL_OUTPUT = 30_000;

const tool = (name: string, description: string, properties: Record<string, string>) => ({
  type: 'function',
  function: {
    name,
    description,
    parameters: {
      type: 'object',
      properties: Object.fromEntries(
        Object.entries(properties).map(([k, d]) => [k, { type: 'string', description: d }])
      ),
      required: Object.keys(properties),
    },
  },
});

const READ_TOOLS = [
  tool('list_files', '列出目录内容，目录名以 / 结尾', { path: '相对工作区的目录，根目录用 .' }),
  tool('read_file', '读取文本文件', { path: '相对工作区的文件路径' }),
];
const WRITE_TOOLS = [
  tool('write_file', '新建或整体覆盖一个文件', { path: '相对工作区的文件路径', content: '完整内容' }),
  tool('edit_file', '替换文件中唯一出现的一段文字', {
    path: '相对工作区的文件路径',
    old_text: '原文，必须在文件中只出现一次',
    new_text: '替换后的内容',
  }),
  tool('run_command', '在工作区运行一条 shell 命令并返回输出', { command: '命令' }),
];

/** Resolve a path the model gave, following links, and keep it inside `roots`. */
function confine(input: string, cwd: string, roots: string[]): string {
  const target = path.resolve(cwd, input);
  let existing = target;
  while (!fs.existsSync(existing)) existing = path.dirname(existing);
  const real = path.join(fs.realpathSync(existing), path.relative(existing, target));
  const inside = roots.some((root) => {
    if (!fs.existsSync(root)) return false;
    const rel = path.relative(fs.realpathSync(root), real);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
  if (!inside) throw new Error(`不能访问工作区以外的路径：${input}`);
  return real;
}

const clip = (text: string) =>
  text.length > MAX_TOOL_OUTPUT ? `${text.slice(0, MAX_TOOL_OUTPUT)}\n…（已截断）` : text;

function runCommand(command: string, params: RunTurnParams): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(command, {
      shell: true,
      cwd: params.cwd,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), 5 * 60_000);
    const detach = [attachAbort(child, params.signal), attachAbort(child, limit.signal)];
    let output = '';
    const collect = (d: Buffer | string) => {
      output = (output + String(d)).slice(-MAX_TOOL_OUTPUT);
    };
    child.stdout.setEncoding('utf8').on('data', collect);
    child.stderr.setEncoding('utf8').on('data', collect);
    const finish = (note: string) => {
      clearTimeout(timer);
      detach.forEach((d) => d());
      resolve(`${output}\n[${note}]`);
    };
    child.on('error', (err) => finish(err.message));
    child.on('close', (code) =>
      finish(limit.signal.aborted ? '超过 5 分钟，已中止' : `退出代码 ${code}`)
    );
  });
}

async function runTool(call: ToolCall, params: RunTurnParams): Promise<string> {
  const { name } = call.function;
  try {
    const args = JSON.parse(call.function.arguments || '{}') as Record<string, unknown>;
    const arg = (key: string) => {
      if (typeof args[key] !== 'string') throw new Error(`缺少参数 ${key}`);
      return args[key] as string;
    };
    const readable = [params.cwd, ...(params.extraDirs ?? [])];
    params.onToolEvent?.(
      `${name} ${String(args.path ?? args.command ?? '').slice(0, 80)}`.trim()
    );
    switch (name) {
      case 'list_files':
        return clip(
          fs
            .readdirSync(confine(arg('path'), params.cwd, readable), { withFileTypes: true })
            .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
            .join('\n') || '（空目录）'
        );
      case 'read_file':
        return clip(fs.readFileSync(confine(arg('path'), params.cwd, readable), 'utf8'));
    }
    // A model can name a tool it was not offered.
    if (params.settings.permissionMode !== 'auto') throw new Error(`没有这个工具：${name}`);
    switch (name) {
      case 'write_file': {
        const file = confine(arg('path'), params.cwd, [params.cwd]);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, arg('content'));
        return '已写入';
      }
      case 'edit_file': {
        const file = confine(arg('path'), params.cwd, [params.cwd]);
        const before = fs.readFileSync(file, 'utf8');
        const count = before.split(arg('old_text')).length - 1;
        if (count !== 1) throw new Error(`old_text 出现了 ${count} 次，需要恰好 1 次`);
        fs.writeFileSync(file, before.replace(arg('old_text'), () => arg('new_text')));
        return '已修改';
      }
      case 'run_command':
        return await runCommand(arg('command'), params);
      default:
        throw new Error(`没有这个工具：${name}`);
    }
  } catch (err) {
    return `错误：${err instanceof Error ? err.message : String(err)}`;
  }
}

// --- Requests ---------------------------------------------------------------

function endpoint(provider: ApiProvider, name: string): string {
  return `${provider.baseUrl.replace(/\/+$/, '')}/${name}`;
}

function headers(provider: ApiProvider): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}),
  };
}

class ApiFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly resetsAt?: string
  ) {
    super(message);
  }
}

async function failureOf(res: Response): Promise<ApiFailure> {
  const body = await res.text().catch(() => '');
  let message = body.slice(0, 500);
  try {
    const parsed = JSON.parse(body);
    const error = parsed.error ?? parsed[0]?.error ?? parsed;
    message = String(typeof error === 'string' ? error : error.message ?? message);
  } catch {
    // not JSON
  }
  const after = res.headers.get('retry-after');
  const wait = Number(after) * 1000 || (after ? Date.parse(after) - Date.now() : NaN);
  return new ApiFailure(
    `HTTP ${res.status}：${message || res.statusText}`,
    res.status,
    wait > 0 ? new Date(Date.now() + wait).toISOString() : undefined
  );
}

/** Model ids the service offers. */
export async function listApiModels(provider: ApiProvider): Promise<string[]> {
  const res = await fetch(endpoint(provider, 'models'), {
    headers: headers(provider),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw await failureOf(res);
  const body = (await res.json()) as { data?: Array<{ id?: unknown }> };
  return (body.data ?? [])
    .map((m) => String(m.id ?? '').replace(/^models\//, ''))
    .filter(Boolean)
    .sort();
}

/** Images are kept as file paths and only read when a request is made. */
function expand(message: Message): Message {
  if (!Array.isArray(message.content)) return message;
  return {
    ...message,
    content: message.content.map((part) => {
      if (part.type !== 'local_image') return part;
      try {
        const data = fs.readFileSync(String(part.path)).toString('base64');
        return { type: 'image_url', image_url: { url: `data:${part.mime};base64,${data}` } };
      } catch {
        return { type: 'text', text: '（图片已不存在）' };
      }
    }),
  };
}

async function complete(
  provider: ApiProvider,
  model: string,
  messages: Message[],
  tools: unknown[],
  params: RunTurnParams,
  addUsage: (u: Record<string, number>) => void
): Promise<Message> {
  const send = (extras: object) =>
    fetch(endpoint(provider, 'chat/completions'), {
      method: 'POST',
      headers: headers(provider),
      signal: params.signal,
      body: JSON.stringify({ model, messages: messages.map(expand), stream: true, ...extras }),
    });
  const usage = { stream_options: { include_usage: true } };
  let res = await send(tools.length > 0 ? { ...usage, tools } : usage);
  if (res.status === 400 || res.status === 404 || res.status === 422) {
    const failure = await failureOf(res);
    if (!/tool|function|stream_options/i.test(failure.message)) throw failure;
    res = await send({}); // a model without tools can still talk
  }
  if (!res.ok || !res.body) throw await failureOf(res);

  const reply: Message = { role: 'assistant', content: '' };
  const calls: ToolCall[] = [];
  let failed: string | undefined;
  const parser = createLineParser((line) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let chunk: any;
    try {
      chunk = JSON.parse(data);
    } catch {
      return;
    }
    if (chunk.error) failed = String(chunk.error.message ?? chunk.error);
    if (chunk.usage) addUsage(chunk.usage);
    const delta = chunk.choices?.[0]?.delta;
    if (!delta) return;
    if (typeof delta.content === 'string' && delta.content) {
      reply.content += delta.content;
      params.onTextDelta?.(delta.content);
    }
    if (typeof delta.reasoning_content === 'string') {
      reply.reasoning_content = (reply.reasoning_content ?? '') + delta.reasoning_content;
    }
    for (const c of delta.tool_calls ?? []) {
      const at = c.index ?? calls.length;
      const call = (calls[at] ??= {
        id: '',
        type: 'function',
        function: { name: '', arguments: '' },
      });
      if (c.id) call.id = c.id;
      if (c.function?.name) call.function.name += c.function.name;
      if (c.function?.arguments) call.function.arguments += c.function.arguments;
    }
  });
  const decoder = new TextDecoder();
  for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) {
    parser.push(decoder.decode(bytes, { stream: true }));
  }
  parser.flush();
  if (failed) throw new ApiFailure(failed, 0);

  const wanted = calls.filter(Boolean);
  wanted.forEach((c) => (c.id ||= `call_${crypto.randomUUID().slice(0, 8)}`));
  if (wanted.length > 0) reply.tool_calls = wanted;
  else delete reply.reasoning_content;
  return reply;
}

export const apiAdapter: CliAdapter = {
  backend: 'api',

  async discover(settings) {
    const models = settings.apiProviders.flatMap((p) =>
      p.models.map(
        (id): ModelOption => ({
          key: `api:${p.id}/${id}`,
          modelId: `${p.id}/${id}`,
          displayName: id,
          provider: vendorOf(id),
          backend: 'api',
          backendLabel: p.name,
          available: true,
        })
      )
    );
    return {
      status: {
        backend: 'api',
        provider: 'other',
        label: 'API 服务',
        installed: models.length > 0,
        modelCount: models.length,
        note:
          settings.apiProviders.map((p) => p.name).join('、') || '未添加',
      },
      models,
    };
  },

  async runTurn(params): Promise<RunTurnResult> {
    const slash = params.modelId.indexOf('/');
    const provider = params.settings.apiProviders.find(
      (p) => p.id === params.modelId.slice(0, slash)
    );
    const model = params.modelId.slice(slash + 1);
    if (!provider) return { text: '', error: '这个 API 服务已被删除' };

    const saved = params.sessionId ? loadSession(params.sessionId) : [];
    if (!saved) return { text: '', error: 'API session 已丢失' }; // retried as a new one
    const sessionId = params.sessionId ?? `api-${crypto.randomUUID()}`;

    const messages = trim(saved);
    const images = params.images ?? [];
    messages.push({
      role: 'user',
      content:
        images.length === 0
          ? params.prompt
          : [
              { type: 'text', text: params.prompt },
              ...images.map((i) => ({ type: 'local_image', path: i.path, mime: i.mime })),
            ],
    });

    const tools =
      params.executionMode === 'cloud'
        ? []
        : params.settings.permissionMode === 'auto'
        ? [...READ_TOOLS, ...WRITE_TOOLS]
        : READ_TOOLS;
    let input = 0;
    let output = 0;
    let text = '';
    let worked = false; // some tools have run, which a later turn must know
    const relay: RunTurnParams = {
      ...params,
      onTextDelta: (delta) => {
        text += delta;
        params.onTextDelta?.(delta);
      },
    };
    const result = (extra: Partial<RunTurnResult> = {}): RunTurnResult => ({
      text,
      sessionId: extra.error && !worked ? params.sessionId : sessionId,
      usage: { inputTokens: input, outputTokens: output, totalTokens: input + output },
      ...extra,
    });

    try {
      for (let step = 0; ; step++) {
        const reply = await complete(
          provider,
          model,
          messages,
          step < MAX_TOOL_STEPS ? tools : [],
          relay,
          (u) => {
            input += u.prompt_tokens ?? 0;
            output += u.completion_tokens ?? 0;
          }
        );
        messages.push(reply);
        if (!reply.tool_calls || step >= MAX_TOOL_STEPS) break;
        for (const call of reply.tool_calls) {
          if (params.signal?.aborted) throw new Error('已中止');
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: await runTool(call, params),
          });
        }
        worked = true;
        if (text && !text.endsWith('\n')) relay.onTextDelta?.('\n\n');
      }
      saveSession(sessionId, messages);
      params.onSessionId?.(sessionId);
      return result();
    } catch (err) {
      if (worked) saveSession(sessionId, messages);
      const status = err instanceof ApiFailure ? err.status : 0;
      const cause = (err as { cause?: Error }).cause;
      return result({
        error: `${err instanceof Error ? err.message : String(err)}${
          cause?.message ? `（${cause.message}）` : ''
        }`,
        limited: status === 429 || status === 402 || undefined,
        limitResetsAt: err instanceof ApiFailure ? err.resetsAt : undefined,
      });
    }
  },
};
