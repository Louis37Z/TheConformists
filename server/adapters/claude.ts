import { spawn } from 'node:child_process';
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
  needsShell,
  resolveExecutable,
  type CliAdapter,
  type RunTurnParams,
  type RunTurnResult,
} from './base.js';

export function findClaudeBinary(settings: AppSettings): string | undefined {
  const candidates = [
    path.join(os.homedir(), '.local', 'bin', 'claude.exe'),
    path.join(os.homedir(), 'AppData', 'Roaming', 'npm', 'claude.cmd'),
  ];
  return resolveExecutable(['claude'], settings.customPaths.claude, candidates);
}

function discoverClaudeModels(): ModelOption[] {
  const models: ModelOption[] = [];
  const seen = new Set<string>();

  // Check ~/.claude/settings.json for custom configured model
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
          backendLabel: 'Claude Code',
          available: true,
        });
      }
    }
  } catch {
    // ignore
  }

  const aliases = [
    { id: 'opus', name: 'Claude Opus (CLI)' },
    { id: 'sonnet', name: 'Claude Sonnet (CLI)' },
    { id: 'haiku', name: 'Claude Haiku (CLI)' },
  ];

  for (const a of aliases) {
    if (!seen.has(a.id)) {
      models.push({
        key: `claude-cli:${a.id}`,
        modelId: a.id,
        displayName: a.name,
        provider: 'claude',
        backend: 'claude-cli',
        backendLabel: 'Claude Code',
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
          note: '未安装独立 claude CLI（可直接使用 AGY 内的 Claude 模型）',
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

    const args = [
      '-p',
      params.prompt,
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

    return new Promise((resolve) => {
      const useShell = needsShell(binary);
      const child = spawn(useShell ? `"${binary}"` : binary, args, {
        cwd: params.cwd,
        env: process.env,
        shell: useShell,
        windowsHide: true,
      });

      const detachAbort = attachAbort(child, params.signal);
      let fullText = '';
      let finalResult = '';
      let sessionId = params.sessionId;
      let usage: RunTurnResult['usage'];
      let stderrBuf = '';
      let errorMsg: string | undefined;

      const parser = createLineParser((line) => {
        try {
          const ev = JSON.parse(line);
          if (ev.session_id) {
            sessionId = ev.session_id;
            params.onSessionId?.(sessionId!);
          }
          if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
            for (const block of ev.message.content) {
              if (block.type === 'text' && typeof block.text === 'string') {
                fullText += block.text;
                params.onTextDelta?.(block.text);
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
        const text = finalResult || fullText;
        if (!errorMsg && code !== 0 && !text.trim()) {
          errorMsg = stderrBuf.trim() || `claude exited with code ${code}`;
        }
        resolve({ text, sessionId, usage, error: errorMsg });
      });
    });
  },
};
