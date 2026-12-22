import { spawn, type ChildProcess } from 'node:child_process';
import crossSpawn from 'cross-spawn';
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

  // cross-spawn quotes .cmd / .bat shims correctly, including paths with spaces.
  const child = crossSpawn(binary, args, {
    cwd: safeCwd,
    env: options.env ?? process.env,
    windowsHide: true,
  });

  // Decode as a stream: a multi-byte character (any Chinese text) can be split
  // across two chunks, and decoding chunks one by one would garble it.
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  // A CLI that exits before reading its prompt makes this pipe emit EPIPE,
  // which would otherwise take the whole server down.
  child.stdin?.on('error', () => {});
  return child;
}

/** Terminate a CLI. On Windows the shell wrapper's children must go too. */
function killTree(child: ChildProcess, signal: NodeJS.Signals): void {
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      }).on('error', () => child.kill(signal));
    } else {
      child.kill(signal);
    }
  } catch {
    // already gone
  }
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
            killTree(child, 'SIGTERM');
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
    killTree(child, 'SIGTERM');
    // `child.killed` only says a signal was sent, so check for an actual exit.
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        killTree(child, 'SIGKILL');
      }
    }, 1500).unref();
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
