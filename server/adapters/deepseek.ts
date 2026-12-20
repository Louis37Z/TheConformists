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

export function findDshBinary(settings: AppSettings): string | undefined {
  const home = os.homedir();
  const candidates =
    process.platform === 'win32'
      ? [
          'D:\\Tools\\DeepSeekHarness\\resources\\runtime\\cli\\bin\\dsh.cmd',
          'C:\\Program Files\\DeepSeek Harness\\resources\\runtime\\cli\\bin\\dsh.cmd',
          path.join(
            home,
            'AppData',
            'Local',
            'Programs',
            'DeepSeek Harness',
            'resources',
            'runtime',
            'cli',
            'bin',
            'dsh.cmd'
          ),
        ]
      : process.platform === 'darwin'
      ? [
          '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
          path.join(home, 'Applications', 'DeepSeek Harness.app', 'Contents', 'Resources', 'runtime', 'cli', 'bin', 'dsh'),
          '/opt/homebrew/bin/dsh',
          '/usr/local/bin/dsh',
        ]
      : [
          '/opt/DeepSeekHarness/resources/runtime/cli/bin/dsh',
          '/usr/local/bin/dsh',
          path.join(home, '.local', 'bin', 'dsh'),
        ];

  return resolveExecutable(
    ['dsh', 'deepseek'],
    settings.customPaths.dsh,
    candidates
  );
}

async function discoverDshModels(
  binary: string,
  profile: string
): Promise<ModelOption[]> {
  const dump = await execCapture(
    binary,
    ['--profile', profile, '--dump-config'],
    { timeoutMs: 8000 }
  );

  const detected = new Set<string>();
  const regex = /^\s*model:\s*['"]?([a-zA-Z0-9._-]+)['"]?/gm;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(dump.stdout)) !== null) {
    if (match[1]) detected.add(match[1]);
  }

  const defaults: Array<{ id: string; name: string }> = [
    { id: 'deepseek-flash', name: 'DeepSeek Flash' },
    { id: 'deepseek-chat', name: 'DeepSeek Chat' },
    { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' },
  ];

  const models: ModelOption[] = [];
  const added = new Set<string>();

  for (const id of detected) {
    added.add(id);
    const known = defaults.find((d) => d.id === id);
    models.push({
      key: `dsh:${id}`,
      modelId: id,
      displayName: known ? known.name : id,
      provider: 'deepseek',
      backend: 'dsh',
      backendLabel: 'DeepSeek',
      available: true,
    });
  }

  for (const d of defaults) {
    if (!added.has(d.id)) {
      models.push({
        key: `dsh:${d.id}`,
        modelId: d.id,
        displayName: d.name,
        provider: 'deepseek',
        backend: 'dsh',
        backendLabel: 'DeepSeek',
        available: true,
      });
    }
  }

  return models;
}

export const deepseekAdapter: CliAdapter = {
  backend: 'dsh',

  async discover(settings: AppSettings): Promise<{
    status: ProviderStatus;
    models: ModelOption[];
  }> {
    const binary = findDshBinary(settings);
    if (!binary) {
      return {
        status: {
          backend: 'dsh',
          provider: 'deepseek',
          label: 'DeepSeek Harness',
          installed: false,
          modelCount: 0,
          note: '未检测到 dsh / deepseek CLI',
        },
        models: [],
      };
    }

    const profile = settings.deepseekProfile || 'headless';
    const [ver, models] = await Promise.all([
      execCapture(binary, ['--version'], { timeoutMs: 5000 }),
      discoverDshModels(binary, profile),
    ]);

    const hasApiKey = Boolean(
      settings.deepseekApiKey || process.env.DEEPSEEK_API_KEY
    );

    return {
      status: {
        backend: 'dsh',
        provider: 'deepseek',
        label: 'DeepSeek Harness',
        installed: true,
        binaryPath: binary,
        version: ver.stdout.trim() || undefined,
        modelCount: models.length,
        note: hasApiKey ? undefined : '需配置 DEEPSEEK_API_KEY',
      },
      models,
    };
  },

  async runTurn(params: RunTurnParams): Promise<RunTurnResult> {
    const binary = findDshBinary(params.settings);
    if (!binary) {
      return { text: '', error: 'DeepSeek Harness (dsh) 未安装' };
    }

    const profile = params.settings.deepseekProfile || 'headless';
    const args = ['--profile', profile, '--json', '--approval-policy', 'never'];
    if (params.sessionId) {
      args.push('--session-id', params.sessionId);
    }
    args.push('-');

    const env: NodeJS.ProcessEnv = { ...process.env };
    if (params.settings.deepseekApiKey) {
      env.DEEPSEEK_API_KEY = params.settings.deepseekApiKey;
    }

    return new Promise((resolve) => {
      const child = spawnSafe(binary, args, {
        cwd: params.cwd,
        env,
      });

      const detachAbort = attachAbort(child, params.signal);
      let fullText = '';
      let finalText = '';
      let sessionId = params.sessionId;
      let usage: RunTurnResult['usage'];
      let stderrBuf = '';
      let errorMsg: string | undefined;

      const parser = createLineParser((line) => {
        try {
          const ev = JSON.parse(line);
          if (ev.type === 'session' && ev.sessionId) {
            sessionId = ev.sessionId;
            params.onSessionId?.(sessionId!);
          }
          if (ev.type === 'delta' && typeof ev.text === 'string') {
            fullText += ev.text;
            params.onTextDelta?.(ev.text);
          }
          if (ev.type === 'message' && typeof ev.text === 'string') {
            fullText += ev.text;
            params.onTextDelta?.(ev.text);
          }
          if (ev.type === 'tool_call' || ev.type === 'tool') {
            params.onToolEvent?.(ev.name || ev.tool || 'tool');
          }
          if (ev.type === 'status' && ev.reason?.kind === 'error') {
            errorMsg = ev.reason.error?.message || 'DeepSeek error';
          }
          if (ev.type === 'final') {
            if (typeof ev.text === 'string' && ev.text) {
              finalText = ev.text;
              if (!fullText) params.onTextDelta?.(ev.text);
            }
            if (ev.usage) {
              const inp = ev.usage.inputTokens || ev.usage.input_tokens || 0;
              const out = ev.usage.outputTokens || ev.usage.output_tokens || 0;
              usage = {
                inputTokens: inp,
                outputTokens: out,
                totalTokens: inp + out,
              };
            }
            if (ev.reason?.kind === 'error') {
              errorMsg = ev.reason.error?.message || errorMsg || 'DeepSeek failed';
            }
          }
        } catch {
          // ignore
        }
      });

      child.stdout?.on('data', (d) => parser.push(d.toString('utf8')));
      child.stderr?.on('data', (d) => {
        stderrBuf += d.toString('utf8');
      });

      child.on('error', (err) => {
        detachAbort();
        resolve({ text: fullText, sessionId, usage, error: err.message });
      });

      child.on('close', (code) => {
        detachAbort();
        parser.flush();
        const text = finalText || fullText;
        if (!errorMsg && code !== 0 && !text.trim()) {
          errorMsg = stderrBuf.trim() || `dsh exited with code ${code}`;
        }
        resolve({ text, sessionId, usage, error: errorMsg });
      });

      child.stdin?.write(params.prompt);
      child.stdin?.end();
    });
  },
};
