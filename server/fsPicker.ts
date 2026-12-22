import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execCapture } from './adapters/base.js';

/** Resolve a leading `~`, which people type but only a shell understands. */
export function expandHome(dir: string): string {
  return dir === '~' || /^~[\\/]/.test(dir)
    ? path.join(os.homedir(), dir.slice(1))
    : dir;
}

function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Opens the OS-native folder selection dialog (Windows, macOS, Linux).
 * Returns the selected directory path, or null if canceled/unavailable.
 */
export async function pickNativeFolder(
  initialDir?: string
): Promise<{ path: string | null; supported: boolean; error?: string }> {
  if (process.platform === 'win32') {
    const startDir =
      initialDir && fs.existsSync(initialDir) ? initialDir : os.homedir();
    const escaped = startDir.replace(/'/g, "''");
    const script = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
      `$dlg.SelectedPath = '${escaped}'`,
      '$dlg.ShowNewFolderButton = $true',
      '$top = New-Object System.Windows.Forms.Form',
      '$top.TopMost = $true',
      '$result = $dlg.ShowDialog($top)',
      'if ($result -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }',
    ].join('; ');

    const res = await execCapture(
      'powershell',
      ['-NoProfile', '-STA', '-Command', script],
      { timeoutMs: 120000 }
    );
    const picked = res.stdout.trim();
    return { path: picked || null, supported: true };
  }

  if (process.platform === 'darwin') {
    const startDir =
      initialDir && fs.existsSync(initialDir) ? initialDir : os.homedir();
    const escaped = startDir.replace(/[\\"]/g, '\\$&');
    const res = await execCapture(
      'osascript',
      [
        '-e',
        `POSIX path of (choose folder with prompt "选择工作区目录" default location POSIX file "${escaped}")`,
      ],
      { timeoutMs: 120000 }
    );
    const picked = res.stdout.trim().replace(/\/$/, '');
    return { path: picked || null, supported: true };
  }

  // Linux: try zenity, then kdialog
  const zenity = await execCapture(
    'zenity',
    ['--file-selection', '--directory', '--title=选择工作区目录'],
    { timeoutMs: 120000 }
  );
  if (zenity.code === 0 && zenity.stdout.trim()) {
    return { path: zenity.stdout.trim(), supported: true };
  }
  const kdialog = await execCapture(
    'kdialog',
    ['--getexistingdirectory', initialDir || os.homedir()],
    { timeoutMs: 120000 }
  );
  if (kdialog.code === 0 && kdialog.stdout.trim()) {
    return { path: kdialog.stdout.trim(), supported: true };
  }
  return { path: null, supported: false, error: '当前环境不支持系统原生目录弹窗，请使用内置目录浏览器' };
}

export interface DirListResult {
  current: string;
  parent: string | null;
  dirs: Array<{ name: string; path: string }>;
  roots: string[];
  /** The requested directory does not exist, so another one is listed */
  missing?: boolean;
  /** Only the first entries are returned */
  truncated?: boolean;
}

const MAX_DIRS = 500;

export function listDirectories(targetDir?: string): DirListResult {
  const home = os.homedir();
  const requested = targetDir?.trim()
    ? path.resolve(expandHome(targetDir.trim()))
    : home;
  const resolved = isDirectory(requested) ? requested : home;

  const parsed = path.parse(resolved);
  const parent =
    resolved === parsed.root ? null : path.dirname(resolved);

  const dirs: Array<{ name: string; path: string }> = [];
  try {
    const entries = fs.readdirSync(resolved, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const linked =
        entry.isSymbolicLink() && isDirectory(path.join(resolved, entry.name));
      if (!entry.isDirectory() && !linked) continue;
      dirs.push({
        name: entry.name,
        path: path.join(resolved, entry.name),
      });
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    // unreadable dir
  }

  const roots: string[] = [home];
  if (process.platform === 'win32') {
    for (const letter of ['C', 'D', 'E', 'F']) {
      const drive = `${letter}:\\`;
      if (fs.existsSync(drive)) roots.push(drive);
    }
  } else {
    roots.push('/');
    if (fs.existsSync('/Volumes')) roots.push('/Volumes');
  }

  return {
    current: resolved,
    parent,
    dirs: dirs.slice(0, MAX_DIRS),
    truncated: dirs.length > MAX_DIRS,
    missing: resolved !== requested,
    roots: Array.from(new Set(roots)),
  };
}
