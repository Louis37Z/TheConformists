import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AppSettings,
  CliBackendId,
  CloudConfig,
  ExecutionMode,
  ModelOption,
  ProviderStatus,
} from '../../shared/types.js';

export interface RunTurnParams {
  modelId: string;
  prompt: string;
  cwd: string;
  executionMode: ExecutionMode;
  cloudConfig?: CloudConfig;
  sessionId?: string;
  settings: AppSettings;
  signal?: AbortSignal;
  onTextDelta?: (delta: string) => void;
  onToolEvent?: (summary: string) => void;
  onSystemEvent?: (summary: string) => void;
  onSessionId?: (sessionId: string) => void;
}

export interface RunTurnResult {
  text: string;
  sessionId?: string;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  error?: string;
}

export interface CliAdapter {
  readonly backend: CliBackendId;
  discover(settings: AppSettings): Promise<{
    status: ProviderStatus;
    models: ModelOption[];
  }>;
  runTurn(params: RunTurnParams): Promise<RunTurnResult>;
}

/**
 * Standard extra search directories across Windows, macOS, and Linux,
 * covering Homebrew, npm global, ~/.local/bin, Cargo, Volta, etc.
 */
function getCommonBinDirs(): string[] {
  const home = os.homedir();
  if (process.platform === 'win32') {
    return [
      path.join(home, 'AppData', 'Roaming', 'npm'),
      path.join(home, '.local', 'bin'),
      path.join(home, '.cargo', 'bin'),
      path.join(home, 'scoop', 'shims'),
      path.join(home, '.volta', 'bin'),
    ];
  }
  if (process.platform === 'darwin') {
    return [
      '/opt/homebrew/bin',
      '/usr/local/bin',
      path.join(home, '.local', 'bin'),
      path.join(home, '.npm-global', 'bin'),
      path.join(home, '.volta', 'bin'),
      path.join(home, '.cargo', 'bin'),
      path.join(home, '.nvm', 'current', 'bin'),
    ];
  }
  return [
    '/usr/local/bin',
    '/usr/bin',
    path.join(home, '.local', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.cargo', 'bin'),
  ];
}

/**
 * Resolve an executable from custom path, PATH, common OS bin dirs, or candidate paths.
 */
export function resolveExecutable(
  names: string[],
  customPath?: string,
  extraCandidates: string[] = []
): string | undefined {
  if (customPath && customPath.trim() && fs.existsSync(customPath.trim())) {
    return customPath.trim();
  }

  const pathEnv = process.env.PATH || '';
  const searchDirs = Array.from(
    new Set([
      ...pathEnv.split(path.delimiter).filter(Boolean),
      ...getCommonBinDirs(),
    ])
  );
  const exts =
    process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];

  for (const dir of searchDirs) {
    for (const name of names) {
      for (const ext of exts) {
        const candidate = path.join(dir, name.endsWith(ext) ? name : name + ext);
        try {
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return candidate;
          }
        } catch {
          // ignore
        }
      }
    }
  }

  for (const candidate of extraCandidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // ignore
    }
  }

  return undefined;
}

export function needsShell(binaryPath: string): boolean {
  if (process.platform !== 'win32') return false;
  const lower = binaryPath.toLowerCase();
  return lower.endsWith('.cmd') || lower.endsWith('.bat');
}

export function spawnSafe(
  binary: string,
  args: string[],
  options: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
  }
): ChildProcess {
  const safeCwd =
    options.cwd && fs.existsSync(options.cwd) ? options.cwd : os.homedir();

  if (needsShell(binary)) {
    return spawn(
      process.env.ComSpec || 'cmd.exe',
      ['/d', '/s', '/c', binary, ...args],
      {
        cwd: safeCwd,
        env: options.env ?? process.env,
        shell: false,
        windowsHide: true,
      }
    );
  }
  return spawn(binary, args, {
    cwd: safeCwd,
    env: options.env ?? process.env,
    shell: false,
    windowsHide: true,
  });
}

export function execCapture(
  binary: string,
  args: string[],
  options?: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
    stdin?: string;
  }
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve) => {
    const child = spawnSafe(binary, args, {
      cwd: options?.cwd,
      env: options?.env ?? process.env,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = options?.timeoutMs
      ? setTimeout(() => {
          if (!settled) {
            settled = true;
            try {
              child.kill('SIGTERM');
            } catch {
              // ignore
            }
            resolve({ stdout, stderr: stderr + '\nTimed out', code: -1 });
          }
        }, options.timeoutMs)
      : undefined;

    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        if (timer) clearTimeout(timer);
        resolve({ stdout, stderr: stderr + '\n' + err.message, code: -1 });
      }
    });

    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        if (timer) clearTimeout(timer);
        resolve({ stdout, stderr, code });
      }
    });

    if (options?.stdin !== undefined) {
      child.stdin?.write(options.stdin);
      child.stdin?.end();
    } else {
      child.stdin?.end();
    }
  });
}

export function attachAbort(
  child: ChildProcess,
  signal?: AbortSignal
): () => void {
  if (!signal) return () => {};
  const onAbort = () => {
    try {
      child.kill('SIGTERM');
      setTimeout(() => {
        try {
          if (!child.killed) child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, 1500);
    } catch {
      // ignore
    }
  };
  if (signal.aborted) {
    onAbort();
  } else {
    signal.addEventListener('abort', onAbort, { once: true });
  }
  return () => signal.removeEventListener('abort', onAbort);
}

export function createLineParser(onLine: (line: string) => void): {
  push: (chunk: string) => void;
  flush: () => void;
} {
  let buffer = '';
  return {
    push(chunk: string) {
      buffer += chunk;
      let idx: number;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        if (line.trim()) onLine(line);
      }
    },
    flush() {
      const rem = buffer.replace(/\r$/, '').trim();
      buffer = '';
      if (rem) onLine(rem);
    },
  };
}
