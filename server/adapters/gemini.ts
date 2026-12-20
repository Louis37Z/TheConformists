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

export function findGeminiCliBinary(settings: AppSettings): string | undefined {
  const candidates = [
    path.join(os.homedir(), 'AppData', 'Roaming', 'npm', 'gemini.cmd'),
  ];
  return resolveExecutable(['gemini'], settings.customPaths.gemini, candidates);
}

/**
 * Reads mounted local folders from Gemini Web / Desktop Connector
 * (%LOCALAPPDATA%\Gemini\connected_folders.json).
 */
export function getGeminiWebMountedFolders(): string[] {
  const filePath = path.join(
    os.homedir(),
    'AppData',
    'Local',
    'Gemini',
    'connected_folders.json'
  );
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
          note: '未安装独立 gemini CLI（可直接使用 AGY CLI）',
        },
        models: [],
      };
    }

    const ver = await execCapture(binary, ['--version'], { timeoutMs: 5000 });
    const models: ModelOption[] = [
      {
        key: 'gemini-cli:gemini-2.5-pro',
        modelId: 'gemini-2.5-pro',
        displayName: 'Gemini 2.5 Pro (CLI)',
        provider: 'gemini',
        backend: 'gemini-cli',
        backendLabel: 'Gemini CLI',
        available: true,
      },
      {
        key: 'gemini-cli:gemini-2.5-flash',
        modelId: 'gemini-2.5-flash',
        displayName: 'Gemini 2.5 Flash (CLI)',
        provider: 'gemini',
        backend: 'gemini-cli',
        backendLabel: 'Gemini CLI',
        available: true,
      },
    ];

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

    const args = ['-p', params.prompt, '-m', params.modelId, '--output-format', 'stream-json'];
    if (params.settings.permissionMode === 'auto') {
      args.push('--yolo');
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
      let stderrBuf = '';
      let errorMsg: string | undefined;

      const parser = createLineParser((line) => {
        try {
          const ev = JSON.parse(line);
          if (typeof ev.content === 'string') {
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
        resolve({ text: fullText, error: errorMsg });
      });
    });
  },
};

/**
 * Gemini Web Task Mode Bridge:
 * Uses the user's Gemini Web / Desktop connected local folder to hand off tasks
 * via `.conformists/gemini-web/inbox-<id>.md` and watch for `outbox-<id>.md`.
 */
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
        backendLabel: 'Gemini Web Task',
        available: true,
        tags: isMounted ? ['mounted'] : ['bridge'],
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
          ? '当前工作区已挂载至 Gemini 网页版连接器'
          : mounted.length > 0
          ? `已检测到 ${mounted.length} 个挂载目录（任务将通过工作区桥接文件协作）`
          : '使用 .conformists/gemini-web 桥接目录与网页端协作',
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
      `# Gemini Web Task Handoff (${taskId})`,
      '',
      `完成后请将结果写入：\`${outboxFile}\``,
      '',
      '---',
      '',
      params.prompt,
    ].join('\n');

    fs.writeFileSync(inboxFile, handoffDoc, 'utf8');
    params.onSystemEvent?.(
      `已写入任务桥接文件 .conformists/gemini-web/inbox-${taskId}.md，等待网页端写入 outbox-${taskId}.md`
    );

    // Wait for outbox file to appear (or abort)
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
        resolve({ text: '', error: '已取消等待 Gemini 网页端响应' });
      };
      params.signal?.addEventListener('abort', onAbort, { once: true });

      const interval = setInterval(() => {
        if (done) return;
        if (fs.existsSync(outboxFile)) {
          try {
            const content = fs.readFileSync(outboxFile, 'utf8').trim();
            if (content.length > 0) {
              done = true;
              cleanup();
              params.onTextDelta?.(content);
              resolve({ text: content, sessionId: taskId });
            }
          } catch {
            // file may still be flushing
          }
        }
      }, 1500);
    });
  },
};
