/**
 * Adapters for the CLIs that need little beyond a flag list and a reading of
 * their event stream. Flags and events were checked against the real programs.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AppSettings,
  CliBackendId,
  ModelOption,
  ProviderId,
} from '../../shared/types.js';
import { isQuotaError } from '../limits.js';
import {
  execCapture,
  resolveExecutable,
  runJsonCli,
  type CliAdapter,
  type CliRun,
  type RunTurnParams,
  type RunTurnResult,
} from './base.js';

/** Stands for "whatever the CLI is configured to use". */
const DEFAULT_MODEL = 'default';

/** Whose model it is, whichever program or service it is reached through. */
export function vendorOf(modelId: string): ProviderId {
  const id = modelId.toLowerCase();
  if (/claude|anthropic/.test(id)) return 'claude';
  if (/deepseek/.test(id)) return 'deepseek';
  if (/gemini|gemma/.test(id)) return 'gemini';
  if (/qwen|qwq|qvq/.test(id)) return 'qwen';
  if (/grok/.test(id)) return 'grok';
  if (/kimi|moonshot/.test(id)) return 'kimi';
  if (/glm|zhipu/.test(id)) return 'glm';
  if (/gpt|codex|(^|\/)o\d/.test(id)) return 'gpt';
  return 'other';
}

interface Spec {
  backend: CliBackendId;
  provider: ProviderId;
  label: string;
  names: string[];
  pathKey: keyof AppSettings['customPaths'];
  listModels(binary: string): Promise<Array<{ id: string; name?: string }>>;
  run(binary: string, params: RunTurnParams): Promise<RunTurnResult>;
}

function makeAdapter(spec: Spec): CliAdapter {
  const find = (settings: AppSettings) =>
    resolveExecutable(spec.names, settings.customPaths[spec.pathKey]);
  return {
    backend: spec.backend,
    async discover(settings) {
      const base = { backend: spec.backend, provider: spec.provider, label: spec.label };
      const binary = find(settings);
      if (!binary) {
        return { status: { ...base, installed: false, modelCount: 0, note: '未安装' }, models: [] };
      }
      const [version, listed] = await Promise.all([
        execCapture(binary, ['--version'], { timeoutMs: 8000 }),
        spec.listModels(binary).catch(() => []),
      ]);
      const models = (listed.length > 0 ? listed : [{ id: DEFAULT_MODEL }]).map(
        (m): ModelOption => ({
          key: `${spec.backend}:${m.id}`,
          modelId: m.id,
          displayName:
            m.name ?? (m.id === DEFAULT_MODEL ? `${spec.label} 默认模型` : m.id),
          provider: m.id === DEFAULT_MODEL ? spec.provider : vendorOf(m.id),
          backend: spec.backend,
          backendLabel: spec.label,
          available: true,
        })
      );
      return {
        status: {
          ...base,
          installed: true,
          binaryPath: binary,
          version: version.stdout.trim().split('\n')[0] || undefined,
          modelCount: models.length,
        },
        models,
      };
    },
    async runTurn(params) {
      const binary = find(params.settings);
      if (!binary) return { text: '', error: `${spec.label} 未安装` };
      return spec.run(binary, params);
    },
  };
}

const modelArgs = (flag: string, id: string) => (id === DEFAULT_MODEL ? [] : [flag, id]);
const isAuto = (p: RunTurnParams) => p.settings.permissionMode === 'auto';
const tokens = (u: Record<string, unknown> | undefined, ...keys: string[]) =>
  Number(keys.map((k) => u?.[k]).find((v) => typeof v === 'number') ?? 0);

/** Seconds a CLI may spend on its own retries before we call it a pause. */
const PATIENCE_MS = 60_000;

/** Qwen Code, CodeBuddy and Grok print the same events as Claude Code. */
function onClaudeStyleEvent(ev: any, run: CliRun, params: RunTurnParams): void {
  if (ev.type === 'user' || ev.parent_tool_use_id) return;
  run.setSession(ev.session_id);
  if (ev.type === 'system' && ev.subtype === 'retry') {
    // Qwen Code sleeps for as long as the server asks, which can be hours.
    const delay = Number(ev.data?.delayMs) || 0;
    if (delay >= PATIENCE_MS) {
      run.giveUp('额度已用尽', new Date(Date.now() + delay).toISOString());
    }
  } else if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
    for (const block of ev.message.content) {
      if (block.type === 'text' && block.text) {
        run.say((run.text ? '\n\n' : '') + block.text);
      } else if (block.type === 'tool_use') {
        params.onToolEvent?.(block.name || 'tool');
      }
    }
  } else if (ev.type === 'result') {
    if (ev.usage) {
      run.setUsage(
        tokens(ev.usage, 'input_tokens', 'inputTokens'),
        tokens(ev.usage, 'output_tokens', 'outputTokens')
      );
    }
    if (ev.is_error) {
      run.error ??= String(ev.error?.message ?? ev.result ?? ev.errors?.[0] ?? '调用失败');
    } else if (!run.text && typeof ev.result === 'string') {
      run.say(ev.result);
    }
  }
}

function readJson(file: string): any {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

const qwenAdapter = makeAdapter({
  backend: 'qwen-code',
  provider: 'qwen',
  label: 'Qwen Code',
  names: ['qwen'],
  pathKey: 'qwen',
  async listModels() {
    const cfg = readJson(path.join(os.homedir(), '.qwen', 'settings.json'));
    const ids = new Set<string>();
    if (typeof cfg?.model?.name === 'string') ids.add(cfg.model.name);
    for (const list of Object.values(cfg?.modelProviders ?? {})) {
      if (!Array.isArray(list)) continue;
      for (const m of list) if (typeof m?.id === 'string') ids.add(m.id);
    }
    return [{ id: DEFAULT_MODEL }, ...[...ids].map((id) => ({ id }))];
  },
  run: (binary, params) =>
    runJsonCli(
      binary,
      [
        ...modelArgs('-m', params.modelId),
        '--output-format',
        'stream-json',
        ...(isAuto(params) ? ['--yolo'] : []),
        ...(params.sessionId ? ['--resume', params.sessionId] : []),
        ...(params.extraDirs ?? []).map((d) => `--include-directories=${d}`),
      ],
      params,
      {
        name: 'Qwen Code',
        env: { QWEN_CODE_SUPPRESS_YOLO_WARNING: '1' },
        onEvent: (ev, run) => onClaudeStyleEvent(ev, run, params),
      }
    ),
});

const codebuddyAdapter = makeAdapter({
  backend: 'codebuddy',
  provider: 'other',
  label: 'CodeBuddy',
  names: ['codebuddy', 'cbc'],
  pathKey: 'codebuddy',
  async listModels(binary) {
    const { stdout } = await execCapture(binary, ['--help'], { timeoutMs: 8000 });
    const list = stdout.match(/Currently supported:\s*\(([^)]+)\)/)?.[1] ?? '';
    return list.split(',').map((s) => ({ id: s.trim() })).filter((m) => m.id);
  },
  run: (binary, params) =>
    runJsonCli(
      binary,
      [
        '-p',
        ...modelArgs('--model', params.modelId),
        '--output-format',
        'stream-json',
        ...(isAuto(params) ? ['-y'] : []),
        ...(params.sessionId ? ['--resume', params.sessionId] : []),
        ...(params.extraDirs ?? []).map((d) => `--add-dir=${d}`),
      ],
      params,
      { name: 'CodeBuddy', onEvent: (ev, run) => onClaudeStyleEvent(ev, run, params) }
    ),
});

const grokAdapter = makeAdapter({
  backend: 'grok-cli',
  provider: 'grok',
  label: 'Grok CLI',
  names: ['grok'],
  pathKey: 'grok',
  async listModels(binary) {
    const { stdout } = await execCapture(binary, ['models'], { timeoutMs: 8000 });
    return [...stdout.matchAll(/^\s+[*-]\s+(\S+)/gm)].map((m) => ({ id: m[1] }));
  },
  async run(binary, params) {
    // It has no way to take the prompt on stdin.
    const file = path.join(os.tmpdir(), `conformists-${crypto.randomUUID()}.txt`);
    fs.writeFileSync(file, params.prompt, { mode: 0o600 });
    try {
      return await runJsonCli(
        binary,
        [
          '--prompt-file',
          file,
          ...modelArgs('-m', params.modelId),
          '--output-format',
          'stream-json',
          ...(isAuto(params) ? ['--always-approve'] : []),
          // --add-dir is in its help, but refused without a terminal.
          ...(params.sessionId ? ['--resume', params.sessionId] : []),
        ],
        params,
        { name: 'Grok CLI', onEvent: (ev, run) => onClaudeStyleEvent(ev, run, params) }
      );
    } finally {
      fs.rmSync(file, { force: true });
    }
  },
});

/** Kilo is built on OpenCode and shares its interface. */
function makeOpenCodeAdapter(
  backend: 'opencode' | 'kilo',
  label: string
): CliAdapter {
  return makeAdapter({
    backend,
    provider: 'other',
    label,
    names: [backend],
    pathKey: backend,
    async listModels(binary) {
      const { stdout } = await execCapture(binary, ['models'], { timeoutMs: 15000 });
      return [...stdout.matchAll(/^([\w.-]+\/\S+)\s*$/gm)].map((m) => ({ id: m[1] }));
    },
    run(binary, params) {
      let waiting: ReturnType<typeof setTimeout> | undefined;
      return runJsonCli(
        binary,
        [
          'run',
          '--format',
          'json',
          ...modelArgs('-m', params.modelId),
          ...(isAuto(params) ? ['--auto'] : []),
          ...(params.sessionId ? ['--session', params.sessionId] : []),
          '--print-logs',
          '--log-level',
          'ERROR',
        ],
        params,
        {
          name: label,
          onEvent(ev, run) {
            clearTimeout(waiting);
            run.setSession(ev.sessionID);
            const part = ev.part ?? {};
            if (ev.type === 'text' && part.text) {
              run.say((run.text ? '\n\n' : '') + part.text);
            } else if (ev.type === 'tool_use') {
              params.onToolEvent?.(part.tool || 'tool');
            } else if (ev.type === 'step_finish' && part.tokens) {
              const u = run.usage;
              run.setUsage(
                (u?.inputTokens ?? 0) + tokens(part.tokens, 'input'),
                (u?.outputTokens ?? 0) + tokens(part.tokens, 'output')
              );
            } else if (ev.type === 'error') {
              run.error = String(
                ev.error?.data?.message ?? ev.error?.message ?? ev.error?.name ?? '调用失败'
              );
            }
          },
          // Out of quota, it waits for as long as the server asks without
          // printing an event. Only its log tells.
          onStderrLine(line, run) {
            if (!/stream error/.test(line) || !isQuotaError(line)) return;
            const message = line.match(/error\.error="(?:\w+:\s*)?([^"]+)"/)?.[1] ?? '额度已用尽';
            clearTimeout(waiting);
            waiting = setTimeout(() => run.giveUp(message), 20_000);
          },
        }
      ).finally(() => clearTimeout(waiting));
    },
  });
}

const copilotAdapter = makeAdapter({
  backend: 'copilot',
  provider: 'other',
  label: 'GitHub Copilot',
  names: ['copilot'],
  pathKey: 'copilot',
  async listModels(binary) {
    const { stdout } = await execCapture(binary, ['help', 'config'], { timeoutMs: 8000 });
    const section = stdout.match(/`model`:[\s\S]*?(?=\n\s*\n|\n\s*`\w)/)?.[0] ?? '';
    return [
      { id: DEFAULT_MODEL },
      ...[...section.matchAll(/^\s+- "([^"]+)"/gm)].map((m) => ({ id: m[1] })),
    ];
  },
  run: (binary, params) =>
    runJsonCli(
      binary,
      [
        '--output-format',
        'json',
        '--no-ask-user',
        ...modelArgs('--model', params.modelId),
        ...(isAuto(params) ? ['--allow-all'] : []),
        ...(params.sessionId ? [`--resume=${params.sessionId}`] : []),
        ...(params.extraDirs ?? []).map((d) => `--add-dir=${d}`),
      ],
      params,
      {
        name: 'GitHub Copilot',
        onEvent(ev, run) {
          const d = ev.data ?? {};
          if (ev.type === 'session.start') run.setSession(d.sessionId);
          else if (ev.type === 'result') run.setSession(ev.sessionId);
          else if (ev.type === 'assistant.message_start' && run.text) run.say('\n\n');
          else if (ev.type === 'assistant.message_delta') run.say(d.deltaContent ?? '');
          else if (ev.type === 'tool.execution_start') {
            params.onToolEvent?.(d.toolName || 'tool');
          } else if (ev.type === 'assistant.message') {
            // Without streaming there are no deltas to have built the text from.
            if (d.content && !run.text.includes(d.content)) run.say(d.content);
            run.setUsage(
              (run.usage?.inputTokens ?? 0) + tokens(d, 'inputTokens'),
              (run.usage?.outputTokens ?? 0) + tokens(d, 'outputTokens')
            );
          } else if (ev.type === 'session.error') {
            run.error = String(d.message ?? '调用失败');
            run.limited = d.errorType === 'rate_limit' || d.errorType === 'quota';
          }
        },
      }
    ),
});

/** Split a command line on spaces, keeping quoted parts whole. */
export function splitCommand(command: string): string[] {
  return [...command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(
    (m) => m[1] ?? m[2] ?? m[3]
  );
}

/** Any other command: prompt in on stdin, answer out as text. */
const customCliAdapter: CliAdapter = {
  backend: 'custom-cli',
  async discover(settings) {
    const models = settings.customClis.map(
      (c): ModelOption => ({
        key: `custom-cli:${c.id}`,
        modelId: c.id,
        displayName: c.name,
        provider: vendorOf(`${c.name} ${c.command}`),
        backend: 'custom-cli',
        backendLabel: '自定义命令',
        available: true,
      })
    );
    return {
      status: {
        backend: 'custom-cli',
        provider: 'other',
        label: '自定义命令',
        installed: models.length > 0,
        modelCount: models.length,
        note: models.length > 0 ? undefined : '未添加',
      },
      models,
    };
  },
  async runTurn(params) {
    const cli = params.settings.customClis.find((c) => c.id === params.modelId);
    const [program, ...args] = splitCommand(cli?.command ?? '');
    if (!cli || !program) return { text: '', error: '这个自定义命令已被删除' };
    const binary = resolveExecutable([program], program);
    if (!binary) return { text: '', error: `找不到命令：${program}` };
    const plain = (line: string, run: CliRun) => run.say(`${line}\n`);
    const res = await runJsonCli(binary, args, params, {
      name: cli.name,
      onPlainLine: plain,
      // An answer may happen to contain a line of JSON.
      onEvent: (ev, run) => plain(JSON.stringify(ev), run),
    });
    return { ...res, text: res.text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').trim() };
  },
};

export const moreAdapters: CliAdapter[] = [
  qwenAdapter,
  makeOpenCodeAdapter('opencode', 'OpenCode'),
  copilotAdapter,
  grokAdapter,
  codebuddyAdapter,
  makeOpenCodeAdapter('kilo', 'Kilo Code'),
  customCliAdapter,
];
