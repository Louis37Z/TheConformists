import os from 'node:os';
import path from 'node:path';
import type {
  AppSettings,
  CliBackendId,
  ModelOption,
  ProviderId,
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

export function findAgyBinary(settings: AppSettings): string | undefined {
  const home = os.homedir();
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(home, 'AppData', 'Local', 'agy', 'bin', 'agy.exe'),
          path.join(home, '.gemini', 'antigravity', 'bin', 'agy.exe'),
        ]
      : process.platform === 'darwin'
      ? [
          path.join(home, '.gemini', 'antigravity', 'bin', 'agy'),
          path.join(home, 'Library', 'Application Support', 'agy', 'bin', 'agy'),
          '/Applications/Antigravity.app/Contents/Resources/bin/agy',
          '/opt/homebrew/bin/agy',
          '/usr/local/bin/agy',
        ]
      : [
          path.join(home, '.gemini', 'antigravity', 'bin', 'agy'),
          path.join(home, '.local', 'bin', 'agy'),
          '/usr/local/bin/agy',
        ];

  return resolveExecutable(['agy'], settings.customPaths.agy, candidates);
}

function inferAgyProvider(modelId: string, displayName: string): ProviderId {
  const hay = `${modelId} ${displayName}`.toLowerCase();
  if (hay.includes('claude')) return 'claude';
  if (hay.includes('gpt') || hay.includes('o1') || hay.includes('o3')) return 'gpt';
  if (hay.includes('deepseek')) return 'deepseek';
  return 'gemini';
}

async function fetchAgyModels(
  binary: string,
  backend: CliBackendId,
  backendLabel: string
): Promise<ModelOption[]> {
  const res = await execCapture(binary, ['models'], { timeoutMs: 12000 });
  const lines = res.stdout.split(/\r?\n/).filter((l) => l.includes('\t'));
  const models: ModelOption[] = [];

  for (const line of lines) {
    const parts = line.split('\t').map((s) => s.trim());
    if (parts.length < 2 || !parts[0]) continue;
    const [modelId, displayName] = parts;
    const provider = inferAgyProvider(modelId, displayName);
    models.push({
      key: `${backend}:${modelId}`,
      modelId,
      displayName: backend === 'agy-remote' ? `${displayName} (Remote)` : displayName,
      provider,
      backend,
      backendLabel,
      available: true,
      tags: backend === 'agy-remote' ? ['cloud'] : ['local'],
    });
  }
  return models;
}

function makeAgyAdapter(remote: boolean): CliAdapter {
  const backend: CliBackendId = remote ? 'agy-remote' : 'agy';
  const backendLabel = remote ? 'AGY Cloud' : 'AGY CLI';

  return {
    backend,
    async discover(settings: AppSettings): Promise<{
      status: ProviderStatus;
      models: ModelOption[];
    }> {
      const binary = findAgyBinary(settings);
      if (!binary) {
        return {
          status: {
            backend,
            provider: 'gemini',
            label: backendLabel,
            installed: false,
            modelCount: 0,
            note: '未检测到 agy CLI',
          },
          models: [],
        };
      }

      const [verRes, models] = await Promise.all([
        execCapture(binary, ['--version'], { timeoutMs: 5000 }),
        fetchAgyModels(binary, backend, backendLabel),
      ]);

      return {
        status: {
          backend,
          provider: 'gemini',
          label: backendLabel,
          installed: true,
          binaryPath: binary,
          version: verRes.stdout.trim() || undefined,
          modelCount: models.length,
        },
        models,
      };
    },

    async runTurn(params: RunTurnParams): Promise<RunTurnResult> {
      const binary = findAgyBinary(params.settings);
      if (!binary) {
        return { text: '', error: 'agy CLI 未安装或路径无效' };
      }

      const useCloud = remote || params.executionMode === 'cloud';
      const args = [
        '-p',
        params.prompt,
        '--model',
        params.modelId,
        '--output-format',
        'stream-json',
        '--disable-slash-commands',
      ];

      if (params.settings.permissionMode === 'auto') {
        args.push('--mode', 'auto', '--dangerously-skip-permissions');
      } else {
        args.push('--mode', 'accept-edits');
      }

      if (useCloud) {
        args.push('--remote-agent');
        if (params.cloudConfig?.agyProject?.trim()) {
          args.push('--project', params.cloudConfig.agyProject.trim());
        }
      }

      if (params.sessionId) {
        args.push('--conversation', params.sessionId);
      }

      return new Promise((resolve) => {
        const child = spawnSafe(binary, args, {
          cwd: params.cwd,
          env: process.env,
        });

        const detachAbort = attachAbort(child, params.signal);
        let fullText = '';
        let finalResponse = '';
        let sessionId = params.sessionId;
        let usage: RunTurnResult['usage'];
        let stderrBuf = '';
        let errorMsg: string | undefined;

        const parser = createLineParser((line) => {
          try {
            const ev = JSON.parse(line);
            if (ev.conversation_id && !sessionId) {
              sessionId = ev.conversation_id;
              params.onSessionId?.(sessionId!);
            }
            if (ev.event === 'init' && ev.init?.conversation_id) {
              sessionId = ev.init.conversation_id;
              params.onSessionId?.(sessionId!);
            }
            if (ev.event === 'step_update' && ev.step_update) {
              const su = ev.step_update;
              if (su.conversation_id && !sessionId) {
                sessionId = su.conversation_id;
                params.onSessionId?.(sessionId!);
              }
              if (su.step_type === 'agent_response' && typeof su.text_delta === 'string') {
                fullText += su.text_delta;
                params.onTextDelta?.(su.text_delta);
              } else if (
                su.step_type &&
                su.step_type !== 'user_input' &&
                su.step_type !== 'agent_response' &&
                su.state === 'ACTIVE'
              ) {
                params.onToolEvent?.(String(su.step_type));
              }
              if (su.usage) {
                usage = {
                  inputTokens: su.usage.input_tokens || 0,
                  outputTokens: su.usage.output_tokens || 0,
                  totalTokens: su.usage.total_tokens || 0,
                };
              }
            }
            if (ev.event === 'result' && ev.result) {
              const r = ev.result;
              if (r.conversation_id) {
                sessionId = r.conversation_id;
                params.onSessionId?.(sessionId!);
              }
              if (typeof r.response === 'string' && r.response.trim()) {
                finalResponse = r.response;
              }
              if (r.usage) {
                usage = {
                  inputTokens: r.usage.input_tokens || 0,
                  outputTokens: r.usage.output_tokens || 0,
                  totalTokens: r.usage.total_tokens || 0,
                };
              }
              if (r.status && r.status !== 'SUCCESS') {
                errorMsg = r.error || `AGY status: ${r.status}`;
              }
            }
          } catch {
            // ignore non-json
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
          const text = finalResponse || fullText;
          if (!errorMsg && code !== 0 && !text.trim()) {
            errorMsg = stderrBuf.trim() || `agy exited with code ${code}`;
          }
          resolve({ text, sessionId, usage, error: errorMsg });
        });
      });
    },
  };
}

export const agyAdapter = makeAgyAdapter(false);
export const agyRemoteAdapter = makeAgyAdapter(true);
