import fs from 'node:fs';
import path from 'node:path';
import type { ChangedFile, WorkspaceChanges } from '../shared/types.js';
import { execCapture } from './adapters/base.js';

/** Read-only git, with everything that could run another program turned off. */
function git(cwd: string, args: string[]) {
  return execCapture(
    'git',
    ['-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false', ...args],
    { cwd, timeoutMs: 10_000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }
  );
}

/** The commit to compare with; a repository without one is compared to nothing. */
async function baseOf(cwd: string): Promise<string> {
  const head = await git(cwd, ['rev-parse', '--verify', '-q', 'HEAD']);
  return head.code === 0
    ? head.stdout.trim()
    : '4b825dc642cb6eb9a060e54bf8d69288fbee4904'; // git's empty tree
}

function countLines(file: string): number {
  try {
    if (fs.statSync(file).size > 2_000_000) return 0;
    const data = fs.readFileSync(file);
    if (data.includes(0) || data.length === 0) return 0;
    const lines = data.toString('utf8').split('\n').length;
    return data.at(-1) === 10 ? lines - 1 : lines;
  } catch {
    return 0;
  }
}

/** Uncommitted changes in the workspace. */
export async function listChanges(cwd: string): Promise<WorkspaceChanges> {
  const inside = await git(cwd, ['rev-parse', '--is-inside-work-tree']);
  if (inside.stdout.trim() !== 'true') return { isRepo: false, files: [] };

  const base = await baseOf(cwd);
  const diff = ['--relative', '--no-renames', '--no-ext-diff', '--no-textconv', '-z', base];
  const [branch, names, stats, untracked] = await Promise.all([
    git(cwd, ['branch', '--show-current']),
    git(cwd, ['diff', '--name-status', ...diff]),
    git(cwd, ['diff', '--numstat', ...diff]),
    git(cwd, ['ls-files', '--others', '--exclude-standard', '-z']),
  ]);

  const files = new Map<string, ChangedFile>();
  const parts = names.stdout.split('\0');
  for (let i = 0; i + 1 < parts.length; i += 2) {
    files.set(parts[i + 1], { path: parts[i + 1], status: parts[i][0], added: 0, removed: 0 });
  }
  for (const line of stats.stdout.split('\0')) {
    const m = line.match(/^(\d+|-)\t(\d+|-)\t([\s\S]+)$/);
    const file = m && files.get(m[3]);
    if (!file) continue;
    file.added = Number(m[1]) || 0; // "-" for binary files
    file.removed = Number(m[2]) || 0;
  }
  for (const p of untracked.stdout.split('\0').filter(Boolean).slice(0, 500)) {
    files.set(p, { path: p, status: '?', added: countLines(path.join(cwd, p)), removed: 0 });
  }
  return {
    isRepo: true,
    branch: branch.stdout.trim() || undefined,
    files: [...files.values()].sort((a, b) => a.path.localeCompare(b.path)).slice(0, 1000),
  };
}

const MAX_DIFF_CHARS = 200_000;

/** Unified diff of one file that `listChanges` reported. */
export async function fileDiff(cwd: string, file: string): Promise<string | undefined> {
  const changed = (await listChanges(cwd)).files.find((f) => f.path === file);
  if (!changed) return undefined;
  const res =
    changed.status === '?'
      ? await git(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--no-index', '--', '/dev/null', file])
      : await git(cwd, [
          'diff',
          '--relative',
          '--no-renames',
          '--no-ext-diff',
          '--no-textconv',
          await baseOf(cwd),
          '--',
          `:(literal)${file}`,
        ]);
  return res.stdout.length > MAX_DIFF_CHARS
    ? `${res.stdout.slice(0, MAX_DIFF_CHARS)}\n…（内容过长，已截断）`
    : res.stdout;
}
