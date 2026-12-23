import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AppSettings,
  ModelOption,
  ProviderStatus,
} from '../../shared/types.js';
import {
  attachAbort,
  createLineParser,
  execCapture,
  resolveExecutable,
  spawnSafe,
  type CliAdapter,
  type RunTurnParams,
  type RunTurnResult,
} from './base.js';

export function findGeminiCliBinary(settings: AppSettings): string | undefined {
  const home = os.homedir();
  const candidates =
    process.platform === 'win32'
      ? [path.join(home, 'AppData', 'Roaming', 'npm', 'gemini.cmd')]
      : [
          '/opt/homebrew/bin/gemini',
          '/usr/local/bin/gemini',
          path.join(home, '.npm-global', 'bin', 'gemini'),
        ];
  return resolveExecutable(['gemini'], settings.customPaths.gemini, candidates);
}

/**
 * Cross-platform path for Gemini Web / Desktop Connector connected_folders.json.
 */
function getGeminiConnectedFoldersPath(): string {
  const home = os.homedir();
  if (process.platform === 'win32') {
    return path.join(home, 'AppData', 'Local', 'Gemini', 'connected_folders.json');
  }
  if (process.platform === 'darwin') {
    return path.join(
      home,
      'Library',
      'Application Support',
      'Gemini',
      'connected_folders.json'
    );
  }
  return path.join(home, '.config', 'Gemini', 'connected_folders.json');
}

export function getGeminiWebMountedFolders(): string[] {
  const filePath = getGeminiConnectedFoldersPath();
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const dirs = new Set<string>();
    const accounts = parsed?.accounts || {};
    for (const acc of Object.values(accounts) as Array<{ mounted?: string[] }>) {
      if (Array.isArray(acc?.mounted)) {
        for (const d of acc.mounted) {
          if (typeof d === 'string') dirs.add(d);
        }
      }
    }
    return Array.from(dirs);
  } catch {
    return [];
  }
}

export const geminiCliAdapter: CliAdapter = {
  backend: 'gemini-cli',

  async discover(settings: AppSettings): Promise<{
    status: ProviderStatus;
    models: ModelOption[];
  }> {
    const binary = findGeminiCliBinary(settings);
    if (!binary) {
      return {
        status: {
          backend: 'gemini-cli',
          provider: 'gemini',
          label: 'Gemini CLI',
          installed: false,
          modelCount: 0,
          note: '未安装（可用 AGY CLI）',
        },
        models: [],
      };
    }

    const [ver, list] = await Promise.all([
      execCapture(binary, ['--version'], { timeoutMs: 5000 }),
      execCapture(binary, ['--list-models'], { timeoutMs: 10000 }),
    ]);
    // "gemini-2.5-pro (Display name)"; older versions have no such option.
    const listed = [...list.stdout.matchAll(/^([a-z][\w.-]*) \((.+)\)\s*$/gm)].map(
      (m) => ({ id: m[1], name: m[2] === m[1] ? m[1] : `${m[2]}` })
    );
    const models: ModelOption[] = (listed.length > 0
      ? listed
      : [
          { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
          { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
        ]
    ).map((m) => ({
      key: `gemini-cli:${m.id}`,
      modelId: m.id,
      displayName: m.id === 'auto' ? 'Gemini 自动选择' : m.name,
      provider: 'gemini',
      backend: 'gemini-cli',
      backendLabel: 'Gemini CLI',
      available: true,
    }));

    return {
      status: {
        backend: 'gemini-cli',
        provider: 'gemini',
        label: 'Gemini CLI',
        installed: true,
        binaryPath: binary,
        version: ver.stdout.trim() || undefined,
        modelCount: models.length,
      },
      models,
    };
  },

  async runTurn(params: RunTurnParams): Promise<RunTurnResult> {
    const binary = findGeminiCliBinary(params.settings);
    if (!binary) {
      return { text: '', error: 'Gemini CLI 未安装' };
    }

    // Prompt over stdin, for the same .cmd reason as the Claude adapter.
    const args = [
      '-m',
      params.modelId,
      '--output-format',
      'stream-json',
    ];
    if (params.settings.permissionMode === 'auto') {
      args.push('--yolo');
    }
    for (const dir of params.extraDirs ?? []) args.push(`--include-directories=${dir}`);

    return new Promise((resolve) => {
      const child = spawnSafe(binary, args, {
        cwd: params.cwd,
        env: process.env,
      });

      const detachAbort = attachAbort(child, params.signal);
      let fullText = '';
      let stderrBuf = '';
      let errorMsg: string | undefined;
      let usage: RunTurnResult['usage'];

      const parser = createLineParser((line) => {
        try {
          const ev = JSON.parse(line);
          // The stream echoes our own prompt back as a user message. Taking it as
          // output would execute the directive examples in the preamble.
          if (ev.role === 'user') return;
          if (ev.type === 'tool_use') {
            params.onToolEvent?.(String(ev.tool_name || ev.name || 'tool'));
          } else if (
            (ev.type === 'error' && ev.severity !== 'warning') ||
            (ev.type === 'result' && ev.status === 'error')
          ) {
            errorMsg = ev.message || ev.error?.message || 'Gemini CLI error';
          } else if (ev.type === 'result' && ev.stats) {
            const inp = ev.stats.input_tokens || 0;
            const out = ev.stats.output_tokens || 0;
            usage = {
              inputTokens: inp,
              outputTokens: out,
              totalTokens: ev.stats.total_tokens || inp + out,
            };
          } else if (typeof ev.content === 'string') {
            fullText += ev.content;
            params.onTextDelta?.(ev.content);
          } else if (typeof ev.response === 'string') {
            fullText = ev.response;
            params.onTextDelta?.(ev.response);
          }
        } catch {
          fullText += line + '\n';
          params.onTextDelta?.(line + '\n');
        }
      });

      child.stdout?.on('data', (d) => parser.push(d.toString('utf8')));
      child.stderr?.on('data', (d) => {
        stderrBuf += d.toString('utf8');
      });

      child.on('error', (err) => {
        detachAbort();
        resolve({ text: fullText, error: err.message });
      });

      child.on('close', (code) => {
        detachAbort();
        parser.flush();
        if (!errorMsg && code !== 0 && !fullText.trim()) {
          errorMsg = stderrBuf.trim() || `gemini exited with code ${code}`;
        }
        resolve({ text: fullText, usage, error: errorMsg });
      });

      child.stdin?.end(params.prompt);
    });
  },
};

export const geminiWebAdapter: CliAdapter = {
  backend: 'gemini-web',

  async discover(settings: AppSettings): Promise<{
    status: ProviderStatus;
    models: ModelOption[];
  }> {
    const mounted = getGeminiWebMountedFolders();
    const normWs = path.resolve(settings.workspaceDir).toLowerCase();
    const isMounted = mounted.some(
      (d) =>
        normWs === path.resolve(d).toLowerCase() ||
        normWs.startsWith(path.resolve(d).toLowerCase() + path.sep)
    );

    const models: ModelOption[] = [
      {
        key: 'gemini-web:task-mode',
        modelId: 'task-mode',
        displayName: 'Gemini 网页版任务模式',
        provider: 'gemini',
        backend: 'gemini-web',
        backendLabel: 'Gemini Web',
        available: true,
        tags: isMounted ? ['mounted', 'cloud'] : ['cloud'],
      },
    ];

    return {
      status: {
        backend: 'gemini-web',
        provider: 'gemini',
        label: 'Gemini 网页版任务模式',
        installed: mounted.length > 0,
        modelCount: models.length,
        note: isMounted
          ? '当前工作区已挂载'
          : mounted.length > 0
          ? `已探测 ${mounted.length} 个挂载目录`
          : '使用工作区桥接目录协作',
      },
      models,
    };
  },

  async runTurn(params: RunTurnParams): Promise<RunTurnResult> {
    const bridgeDir = path.join(params.cwd, '.conformists', 'gemini-web');
    fs.mkdirSync(bridgeDir, { recursive: true });

    const taskId = `task-${Date.now().toString(36)}`;
    const inboxFile = path.join(bridgeDir, `inbox-${taskId}.md`);
    const outboxFile = path.join(bridgeDir, `outbox-${taskId}.md`);

    const handoffDoc = [
      `# Gemini Web Task (${taskId})`,
      '',
      `结果写入：\`${outboxFile}\``,
      '',
      '---',
      '',
      params.prompt,
    ].join('\n');

    fs.writeFileSync(inboxFile, handoffDoc, 'utf8');
    params.onSystemEvent?.(
      `已生成 .conformists/gemini-web/inbox-${taskId}.md，等待写入 outbox-${taskId}.md`
    );

    return new Promise((resolve) => {
      let done = false;
      const cleanup = () => {
        clearInterval(interval);
        params.signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        if (done) return;
        done = true;
        cleanup();
        resolve({ text: '', error: '已取消等待网页端响应' });
      };
      const interval = setInterval(() => {
        if (done) return;
        if (fs.existsSync(outboxFile)) {
          try {
            const content = fs.readFileSync(outboxFile, 'utf8').trim();
            if (content.length > 0) {
              done = true;
              cleanup();
              params.onTextDelta?.(content);
              resolve({ text: content });
            }
          } catch {
            // retry
          }
        }
      }, 1500);

      if (params.signal?.aborted) onAbort();
      else params.signal?.addEventListener('abort', onAbort, { once: true });
    });
  },
};
