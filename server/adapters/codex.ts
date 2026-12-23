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

let cachedWindowsAppsCodex: string | undefined | null = null;

async function findWindowsAppsCodex(): Promise<string | undefined> {
  if (process.platform !== 'win32') return undefined;
  if (cachedWindowsAppsCodex !== null) return cachedWindowsAppsCodex;

  const ps = await execCapture(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Get-AppxPackage *Codex* -ErrorAction SilentlyContinue | ForEach-Object { $p = Join-Path $_.InstallLocation 'app\\resources\\codex.exe'; if (Test-Path $p) { Write-Output $p } }`,
    ],
    { timeoutMs: 8000 }
  );

  const first = ps.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s && fs.existsSync(s));

  cachedWindowsAppsCodex = first;
  return first;
}

export async function findCodexBinary(
  settings: AppSettings
): Promise<string | undefined> {
  const home = os.homedir();
  const extra =
    process.platform === 'darwin'
      ? [
          '/Applications/Codex.app/Contents/Resources/codex',
          '/opt/homebrew/bin/codex',
          '/usr/local/bin/codex',
          path.join(home, '.local', 'bin', 'codex'),
        ]
      : process.platform === 'linux'
      ? ['/usr/local/bin/codex', path.join(home, '.local', 'bin', 'codex')]
      : [];

  const fromPath = resolveExecutable(['codex'], settings.customPaths.codex, extra);
  if (fromPath) return fromPath;
  return findWindowsAppsCodex();
}

function readCodexModelsFromCache(): ModelOption[] {
  const cachePath = path.join(os.homedir(), '.codex', 'models_cache.json');
  if (!fs.existsSync(cachePath)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    const rawModels = Array.isArray(data.models) ? data.models : [];
    const visible = rawModels.filter(
      (m: { visibility?: string; slug?: string }) =>
        m.slug && m.visibility !== 'hide'
    );
    const list = visible.length > 0 ? visible : rawModels;
    return list
      .filter((m: { slug?: string }) => typeof m.slug === 'string')
      .map(
        (m: {
          slug: string;
          display_name?: string;
          context_window?: number;
        }) => ({
          key: `codex:${m.slug}`,
          modelId: m.slug,
          displayName: m.display_name || m.slug,
          provider: 'gpt' as const,
          backend: 'codex' as const,
          backendLabel: 'Codex CLI',
          contextWindow: m.context_window,
          available: true,
        })
      );
  } catch {
    return [];
  }
}

export const codexAdapter: CliAdapter = {
  backend: 'codex',

  async discover(settings: AppSettings): Promise<{
    status: ProviderStatus;
    models: ModelOption[];
  }> {
    const binary = await findCodexBinary(settings);
    const cachedModels = readCodexModelsFromCache();

    if (!binary) {
      return {
        status: {
          backend: 'codex',
          provider: 'gpt',
          label: 'Codex CLI',
          installed: false,
          modelCount: 0,
          note: '未检测到 codex CLI',
        },
        models: [],
      };
    }

    const ver = await execCapture(binary, ['--version'], { timeoutMs: 5000 });
    const models =
      cachedModels.length > 0
        ? cachedModels
        : [
            {
              key: 'codex:gpt-5',
              modelId: 'gpt-5',
              displayName: 'GPT-5 (Codex Default)',
              provider: 'gpt' as const,
              backend: 'codex' as const,
              backendLabel: 'Codex CLI',
              available: true,
            },
          ];

    return {
      status: {
        backend: 'codex',
        provider: 'gpt',
        label: 'Codex CLI',
        installed: true,
        binaryPath: binary,
        version: ver.stdout.trim() || undefined,
        modelCount: models.length,
      },
      models,
    };
  },

  async runTurn(params: RunTurnParams): Promise<RunTurnResult> {
    const binary = await findCodexBinary(params.settings);
    if (!binary) {
      return { text: '', error: 'Codex CLI 未安装或路径无效' };
    }

    const args: string[] = [];
    if (params.sessionId) {
      args.push(
        'exec',
        'resume',
        params.sessionId,
        '--json',
        '-m',
        params.modelId,
        '--skip-git-repo-check'
      );
    } else {
      args.push(
        'exec',
        '--json',
        '-m',
        params.modelId,
        '--skip-git-repo-check'
      );

      if (params.executionMode === 'cloud') {
        args.push('--cloud');
        if (params.cloudConfig?.codexEnvId?.trim()) {
          args.push('--env', params.cloudConfig.codexEnvId.trim());
        }
      } else {
        args.push('-C', params.cwd);
      }
    }

    // Through -c, because `exec resume` does not accept -s.
    if (params.executionMode !== 'cloud') {
      if (params.settings.permissionMode === 'auto') {
        args.push('-c', 'sandbox_mode="workspace-write"', '-c', 'approval_policy="never"');
      } else {
        args.push('-c', 'sandbox_mode="read-only"', '-c', 'approval_policy="never"');
      }
    }
    for (const image of params.images ?? []) args.push(`--image=${image.path}`);

    args.push('-');

    return new Promise((resolve) => {
      const child = spawnSafe(binary, args, {
        cwd: params.cwd,
        env: process.env,
      });

      const detachAbort = attachAbort(child, params.signal);
      let fullText = '';
      let sessionId = params.sessionId;
      let usage: RunTurnResult['usage'];
      let stderrBuf = '';
      let errorMsg: string | undefined;

      const parser = createLineParser((line) => {
        try {
          const ev = JSON.parse(line);
          if (ev.type === 'thread.started' && ev.thread_id) {
            sessionId = ev.thread_id;
            params.onSessionId?.(sessionId!);
          }
          if (ev.type === 'item.started' && ev.item) {
            if (ev.item.type === 'command_execution' && ev.item.command) {
              params.onToolEvent?.(`cmd: ${String(ev.item.command).slice(0, 80)}`);
            } else if (ev.item.type === 'file_change') {
              params.onToolEvent?.('editing files');
            }
          }
          if (ev.type === 'item.completed' && ev.item) {
            if (
              ev.item.type === 'agent_message' &&
              typeof ev.item.text === 'string'
            ) {
              const delta = (fullText ? '\n' : '') + ev.item.text;
              fullText += delta;
              params.onTextDelta?.(delta);
            }
          }
          if (ev.type === 'turn.completed' && ev.usage) {
            const input = ev.usage.input_tokens || 0;
            const output = ev.usage.output_tokens || 0;
            usage = {
              inputTokens: input,
              outputTokens: output,
              totalTokens: input + output,
            };
          }
          if (ev.type === 'error' || ev.type === 'turn.failed') {
            errorMsg = ev.message || ev.error?.message || JSON.stringify(ev);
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
        if (!errorMsg && code !== 0 && !fullText.trim()) {
          errorMsg = stderrBuf.trim() || `codex exited with code ${code}`;
        }
        resolve({ text: fullText, sessionId, usage, error: errorMsg });
      });

      child.stdin?.write(params.prompt);
      child.stdin?.end();
    });
  },
};
