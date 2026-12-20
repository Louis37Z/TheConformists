import { useEffect, useState } from 'react';
import {
  ChevronUp,
  Cloud,
  Folder,
  FolderOpen,
  HardDrive,
  X,
} from 'lucide-react';
import type { CloudConfig, ExecutionMode } from '../../shared/types';

interface DirList {
  current: string;
  parent: string | null;
  dirs: Array<{ name: string; path: string }>;
  roots: string[];
}

interface NewProjectModalProps {
  open: boolean;
  defaultWorkspaceDir: string;
  geminiMountedDirs: string[];
  onCreate: (input: {
    name: string;
    executionMode: ExecutionMode;
    workspaceDir?: string;
    cloudConfig?: CloudConfig;
  }) => Promise<void>;
  onClose: () => void;
}

export function NewProjectModal({
  open,
  defaultWorkspaceDir,
  geminiMountedDirs,
  onCreate,
  onClose,
}: NewProjectModalProps) {
  const [name, setName] = useState('');
  const [mode, setMode] = useState<ExecutionMode>('local');
  const [workspaceDir, setWorkspaceDir] = useState(defaultWorkspaceDir);
  const [agyProject, setAgyProject] = useState('');
  const [codexEnvId, setCodexEnvId] = useState('');
  const [picking, setPicking] = useState(false);
  const [showBrowser, setShowBrowser] = useState(false);
  const [dirData, setDirData] = useState<DirList | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (open) {
      setName('');
      setMode('local');
      setWorkspaceDir(defaultWorkspaceDir);
      setAgyProject('');
      setCodexEnvId('');
      setShowBrowser(false);
    }
  }, [open, defaultWorkspaceDir]);

  const loadDirs = async (target?: string) => {
    const q = target ? `?path=${encodeURIComponent(target)}` : '';
    const res = await fetch(`/api/fs/list-dirs${q}`);
    if (res.ok) {
      setDirData(await res.json());
    }
  };

  const handleNativePick = async () => {
    setPicking(true);
    try {
      const res = await fetch('/api/fs/pick-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initialDir: workspaceDir }),
      });
      const data = await res.json();
      if (data.path) {
        setWorkspaceDir(data.path);
        if (!name.trim()) {
          const base = data.path.split(/[\\/]/).filter(Boolean).pop();
          if (base) setName(base);
        }
      } else if (!data.supported) {
        setShowBrowser(true);
        await loadDirs(workspaceDir);
      }
    } finally {
      setPicking(false);
    }
  };

  const handleToggleBrowser = async () => {
    const next = !showBrowser;
    setShowBrowser(next);
    if (next) await loadDirs(workspaceDir);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const autoName =
        name.trim() ||
        (mode === 'cloud'
          ? agyProject.trim() || '云端项目'
          : workspaceDir.split(/[\\/]/).filter(Boolean).pop() || '新项目');

      await onCreate({
        name: autoName,
        executionMode: mode,
        workspaceDir: mode === 'local' ? workspaceDir.trim() : undefined,
        cloudConfig:
          mode === 'cloud'
            ? {
                agyProject: agyProject.trim() || undefined,
                codexEnvId: codexEnvId.trim() || undefined,
              }
            : undefined,
      });
      onClose();
    } finally {
      setCreating(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-[480px] rounded-xl border border-[var(--border)] bg-[var(--panel)] shadow-2xl"
      >
        <div className="flex h-11 items-center justify-between border-b border-[var(--border)] px-4">
          <span className="text-sm font-semibold text-[var(--text)]">新建项目</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[var(--text-3)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-4 text-xs">
          {/* Name */}
          <div>
            <label className="mb-1 block text-[var(--text-2)]">项目名称</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="留空自动取目录名"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--inset)] px-3 py-1.5 text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
          </div>

          {/* Execution Mode Switch */}
          <div>
            <label className="mb-1 block text-[var(--text-2)]">运行环境</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode('local')}
                className={`flex items-center justify-center gap-1.5 rounded-md border py-2 text-xs font-medium transition ${
                  mode === 'local'
                    ? 'border-[var(--accent)] bg-blue-500/10 text-blue-500'
                    : 'border-[var(--border)] bg-[var(--inset)] text-[var(--text-2)] hover:border-[var(--border-strong)]'
                }`}
              >
                <HardDrive className="h-3.5 w-3.5" />
                <span>本地工作区</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('cloud')}
                className={`flex items-center justify-center gap-1.5 rounded-md border py-2 text-xs font-medium transition ${
                  mode === 'cloud'
                    ? 'border-[var(--accent)] bg-blue-500/10 text-blue-500'
                    : 'border-[var(--border)] bg-[var(--inset)] text-[var(--text-2)] hover:border-[var(--border-strong)]'
                }`}
              >
                <Cloud className="h-3.5 w-3.5" />
                <span>云端模式</span>
              </button>
            </div>
          </div>

          {/* Local Workspace Picker */}
          {mode === 'local' ? (
            <div className="space-y-2">
              <label className="block text-[var(--text-2)]">本地目录</label>
              <div className="flex gap-1.5">
                <input
                  value={workspaceDir}
                  onChange={(e) => setWorkspaceDir(e.target.value)}
                  className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--inset)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  onClick={handleNativePick}
                  disabled={picking}
                  className="flex shrink-0 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text)] hover:border-[var(--border-strong)] disabled:opacity-50"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>{picking ? '选择中' : '选择'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleBrowser}
                  className="shrink-0 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-[11px] text-[var(--text-2)] hover:text-[var(--text)]"
                >
                  浏览
                </button>
              </div>

              {/* Quick chips for Gemini mounted folders */}
              {geminiMountedDirs.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[10px] text-[var(--text-3)]">
                    Gemini 已挂载：
                  </span>
                  {geminiMountedDirs.map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setWorkspaceDir(d)}
                      className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-2)] hover:border-[var(--accent)] hover:text-[var(--text)]"
                    >
                      {d}
                    </button>
                  ))}
                </div>
              )}

              {/* Built-in Cross-platform Directory Browser */}
              {showBrowser && dirData && (
                <div className="rounded-md border border-[var(--border)] bg-[var(--inset)]">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-2.5 py-1.5">
                    <div className="flex items-center gap-1 overflow-x-auto">
                      {dirData.roots.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => loadDirs(r)}
                          className="shrink-0 rounded bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-2)] hover:text-[var(--text)]"
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                    {dirData.parent && (
                      <button
                        type="button"
                        onClick={() => loadDirs(dirData.parent!)}
                        className="flex shrink-0 items-center gap-0.5 text-[10px] text-[var(--text-2)] hover:text-[var(--text)]"
                      >
                        <ChevronUp className="h-3 w-3" />
                        上级
                      </button>
                    )}
                  </div>
                  <div className="max-h-36 overflow-y-auto p-1">
                    {dirData.dirs.map((d) => (
                      <button
                        key={d.path}
                        type="button"
                        onClick={() => {
                          setWorkspaceDir(d.path);
                          loadDirs(d.path);
                        }}
                        className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-[11px] text-[var(--text)] hover:bg-[var(--surface-hover)]"
                      >
                        <Folder className="h-3 w-3 shrink-0 text-[var(--text-3)]" />
                        <span className="truncate">{d.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Cloud Mode Options */
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[var(--text-2)]">
                  AGY 远程项目 ID / 名称（可选）
                </label>
                <input
                  value={agyProject}
                  onChange={(e) => setAgyProject(e.target.value)}
                  placeholder="留空使用默认远程项目 (--remote-agent)"
                  className="w-full rounded-md border border-[var(--border)] bg-[var(--inset)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--text-2)]">
                  Codex Cloud 环境 ID（可选）
                </label>
                <input
                  value={codexEnvId}
                  onChange={(e) => setCodexEnvId(e.target.value)}
                  placeholder="留空使用默认云环境 (codex exec --cloud)"
                  className="w-full rounded-md border border-[var(--border)] bg-[var(--inset)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-4 py-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--text-2)] hover:text-[var(--text)]"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={creating}
            className="rounded-md bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {creating ? '创建中' : '创建'}
          </button>
        </div>
      </form>
    </div>
  );
}
