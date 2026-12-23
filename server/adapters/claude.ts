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

export function findClaudeBinary(settings: AppSettings): string | undefined {
  const home = os.homedir();
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(home, '.local', 'bin', 'claude.exe'),
          path.join(home, 'AppData', 'Roaming', 'npm', 'claude.cmd'),
        ]
      : [
          path.join(home, '.claude', 'local', 'claude'),
          path.join(home, '.local', 'bin', 'claude'),
          '/opt/homebrew/bin/claude',
          '/usr/local/bin/claude',
        ];
  return resolveExecutable(['claude'], settings.customPaths.claude, candidates);
}

function discoverClaudeModels(): ModelOption[] {
  const models: ModelOption[] = [];
  const seen = new Set<string>();

  try {
    const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');
    if (fs.existsSync(settingsPath)) {
      const cfg = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      if (typeof cfg.model === 'string' && cfg.model.trim()) {
        seen.add(cfg.model.trim());
        models.push({
          key: `claude-cli:${cfg.model.trim()}`,
          modelId: cfg.model.trim(),
          displayName: `${cfg.model.trim()} (Default)`,
          provider: 'claude',
          backend: 'claude-cli',
          backendLabel: 'Claude CLI',
          available: true,
        });
      }
    }
  } catch {
    // ignore
  }

  for (const a of [
    { id: 'opus', name: 'Claude Opus (CLI)' },
    { id: 'sonnet', name: 'Claude Sonnet (CLI)' },
    { id: 'haiku', name: 'Claude Haiku (CLI)' },
  ]) {
    if (!seen.has(a.id)) {
      models.push({
        key: `claude-cli:${a.id}`,
        modelId: a.id,
        displayName: a.name,
        provider: 'claude',
        backend: 'claude-cli',
        backendLabel: 'Claude CLI',
        available: true,
      });
    }
  }
  return models;
}

export const claudeAdapter: CliAdapter = {
  backend: 'claude-cli',

  async discover(settings: AppSettings): Promise<{
    status: ProviderStatus;
    models: ModelOption[];
  }> {
    const binary = findClaudeBinary(settings);
    if (!binary) {
      return {
        status: {
          backend: 'claude-cli',
          provider: 'claude',
          label: 'Claude Code CLI',
          installed: false,
          modelCount: 0,
          note: '未安装（可用 AGY 内 Claude）',
        },
        models: [],
      };
    }

    const ver = await execCapture(binary, ['--version'], { timeoutMs: 5000 });
    const models = discoverClaudeModels();

    return {
      status: {
        backend: 'claude-cli',
        provider: 'claude',
        label: 'Claude Code CLI',
        installed: true,
        binaryPath: binary,
        version: ver.stdout.trim() || undefined,
        modelCount: models.length,
      },
      models,
    };
  },

  async runTurn(params: RunTurnParams): Promise<RunTurnResult> {
    const binary = findClaudeBinary(params.settings);
    if (!binary) {
      return { text: '', error: 'Claude Code CLI 未安装' };
    }

    // The prompt goes over stdin: on Windows the CLI is a .cmd shim, and cmd.exe
    // cuts a multi-line argument off at its first newline.
    const args = [
      '-p',
      '--model',
      params.modelId,
      '--output-format',
      'stream-json',
      '--verbose',
    ];

    if (params.settings.permissionMode === 'auto') {
      args.push('--dangerously-skip-permissions');
    }
    if (params.sessionId) {
      args.push('--resume', params.sessionId);
    }
    for (const dir of params.extraDirs ?? []) args.push(`--add-dir=${dir}`);

    return new Promise((resolve) => {
      const child = spawnSafe(binary, args, {
        cwd: params.cwd,
        env: process.env,
      });

      const detachAbort = attachAbort(child, params.signal);
      let fullText = '';
      let finalResult = '';
      let sessionId = params.sessionId;
      let usage: RunTurnResult['usage'];
      let stderrBuf = '';
      let errorMsg: string | undefined;
      let limited = false;
      let limitResetsAt: string | undefined;

      const parser = createLineParser((line) => {
        try {
          const ev = JSON.parse(line);
          if (ev.session_id) {
            sessionId = ev.session_id;
            params.onSessionId?.(sessionId!);
          }
          if (
            ev.type === 'rate_limit_event' &&
            ev.rate_limit_info?.status === 'rejected'
          ) {
            limited = true;
            const at = Number(ev.rate_limit_info.resetsAt);
            if (at > 0) limitResetsAt = new Date(at * 1000).toISOString();
          }
          // The CLI words its own errors as an assistant message.
          if (ev.message?.model === '<synthetic>') return;
          if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
            for (const block of ev.message.content) {
              if (block.type === 'text' && typeof block.text === 'string') {
                const delta = (fullText ? '\n\n' : '') + block.text;
                fullText += delta;
                params.onTextDelta?.(delta);
              } else if (block.type === 'tool_use') {
                params.onToolEvent?.(block.name || 'tool');
              }
            }
          }
          if (ev.type === 'result') {
            if (typeof ev.result === 'string') finalResult = ev.result;
            if (ev.usage) {
              const inp = ev.usage.input_tokens || 0;
              const out = ev.usage.output_tokens || 0;
              usage = {
                inputTokens: inp,
                outputTokens: out,
                totalTokens: inp + out,
              };
            }
            if (ev.is_error) {
              errorMsg = ev.result || 'Claude Code error';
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
        const text = errorMsg ? fullText : finalResult || fullText;
        if (!errorMsg && code !== 0 && !text.trim()) {
          errorMsg = stderrBuf.trim() || `claude exited with code ${code}`;
        }
        resolve({
          text,
          sessionId,
          usage,
          error: errorMsg,
          limited: limited && Boolean(errorMsg),
          limitResetsAt,
        });
      });

      child.stdin?.end(params.prompt);
    });
  },
};
