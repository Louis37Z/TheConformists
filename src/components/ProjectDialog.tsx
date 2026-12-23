import { useState } from 'react';
import { ChevronUp, Cloud, Folder, FolderOpen, HardDrive } from 'lucide-react';
import type { ExecutionMode, ProjectSummary } from '../../shared/types';
import {
  ApiError,
  request,
  type ProjectInput,
} from '../hooks/useConformists';
import { baseName } from '../lib/theme';
import { Button, Dialog, Field, FormError } from './ui';

interface DirList {
  current: string;
  parent: string | null;
  dirs: Array<{ name: string; path: string }>;
  roots: string[];
  missing?: boolean;
  truncated?: boolean;
}

export function ProjectDialog({
  project,
  defaultWorkspaceDir,
  geminiMountedDirs,
  onSubmit,
  onClose,
}: {
  /** The project to edit; absent when creating one */
  project?: ProjectSummary;
  defaultWorkspaceDir: string;
  geminiMountedDirs: string[];
  onSubmit: (input: ProjectInput) => Promise<unknown>;
  onClose: () => void;
}) {
  const [name, setName] = useState(project?.name ?? '');
  const [mode, setMode] = useState<ExecutionMode>(project?.executionMode ?? 'local');
  const [dir, setDir] = useState(project?.workspaceDir ?? defaultWorkspaceDir);
  const [agyProject, setAgyProject] = useState(project?.cloudConfig?.agyProject ?? '');
  const [codexEnvId, setCodexEnvId] = useState(project?.cloudConfig?.codexEnvId ?? '');
  const [picking, setPicking] = useState(false);
  const [listing, setListing] = useState<DirList | null>(null);
  const [error, setError] = useState<{ text: string; missingDir?: boolean } | null>(null);
  const [saving, setSaving] = useState(false);

  const locked = Boolean(project?.isRunning);
  const fallbackName =
    mode === 'cloud' ? agyProject.trim() || '云端项目' : baseName(dir) || '新项目';

  const changeDir = (next: string) => {
    setDir(next);
    setError(null);
  };

  const browse = async (target: string, select: boolean) => {
    try {
      const list = await request<DirList>(
        'GET',
        `/api/fs/list-dirs?path=${encodeURIComponent(target)}`
      );
      setListing(list);
      if (select) changeDir(list.current);
    } catch (err) {
      setError({ text: (err as Error).message });
    }
  };

  const pickNative = async () => {
    setPicking(true);
    try {
      const picked = await request<{ path: string | null; supported: boolean }>(
        'POST',
        '/api/fs/pick-folder',
        { initialDir: dir }
      );
      if (picked.path) changeDir(picked.path);
      else if (!picked.supported) await browse(dir, false);
    } catch (err) {
      setError({ text: (err as Error).message });
    } finally {
      setPicking(false);
    }
  };

  const submit = async (createDir: boolean) => {
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        name: name.trim() || fallbackName,
        executionMode: mode,
        workspaceDir: mode === 'local' ? dir.trim() : undefined,
        cloudConfig:
          mode === 'cloud'
            ? {
                agyProject: agyProject.trim() || undefined,
                codexEnvId: codexEnvId.trim() || undefined,
              }
            : undefined,
        createDir,
      });
      onClose();
    } catch (err) {
      setError({
        text: (err as Error).message,
        missingDir: err instanceof ApiError && err.code === 'DIR_MISSING',
      });
      setSaving(false);
    }
  };

  return (
    <Dialog
      title={project ? '编辑项目' : '新建项目'}
      width={540}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          {error?.missingDir ? (
            <Button tone="primary" disabled={saving} onClick={() => submit(true)}>
              创建目录并继续
            </Button>
          ) : (
            <Button type="submit" form="project-form" tone="primary" disabled={saving}>
              {project ? '保存' : '创建'}
            </Button>
          )}
        </>
      }
    >
      <form
        id="project-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(false);
        }}
        className="space-y-5 p-4"
      >
        <fieldset disabled={locked} className="space-y-5">
          <div role="radiogroup" aria-label="运行环境" className="grid grid-cols-2 gap-2">
            {(
              [
                ['local', HardDrive, '本地', '在这台电脑的目录里工作'],
                ['cloud', Cloud, '云端', '交给 AGY 或 Codex 的云环境'],
              ] as const
            ).map(([key, Icon, title, text]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={mode === key}
                onClick={() => {
                  setMode(key);
                  setError(null);
                }}
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition disabled:opacity-50 ${
                  mode === key
                    ? 'border-ink bg-raised'
                    : 'border-line text-ink-2 hover:border-line-strong'
                }`}
              >
                <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  <span className="block font-medium">{title}</span>
                  <span className="block text-xs text-ink-3">{text}</span>
                </span>
              </button>
            ))}
          </div>

          {mode === 'local' ? (
            <div className="space-y-2">
              <Field label="工作目录">
                <input
                  className="field font-mono !text-xs"
                  value={dir}
                  spellCheck={false}
                  onChange={(e) => changeDir(e.target.value)}
                />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button onClick={pickNative} disabled={picking}>
                  <FolderOpen className="h-3.5 w-3.5" />
                  {picking ? '等待选择…' : '选择文件夹'}
                </Button>
                <Button
                  tone="ghost"
                  onClick={() => (listing ? setListing(null) : browse(dir, false))}
                >
                  {listing ? '收起目录' : '在这里浏览'}
                </Button>
              </div>

              {geminiMountedDirs.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                  Gemini 已挂载
                  {geminiMountedDirs.map((d) => (
                    <button
                      key={d}
                      type="button"
                      title={d}
                      onClick={() => changeDir(d)}
                      className="rounded-md bg-hover px-2 py-0.5 text-ink-2 hover:text-ink"
                    >
                      {baseName(d) || d}
                    </button>
                  ))}
                </div>
              )}

              {listing && (
                <div className="overflow-hidden rounded-xl border border-line">
                  <div className="flex items-center gap-1 border-b border-line bg-raised px-1.5 py-1">
                    <Button
                      tone="ghost"
                      className="!h-7 !px-2 text-xs"
                      disabled={!listing.parent}
                      onClick={() => listing.parent && browse(listing.parent, true)}
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                      上级
                    </Button>
                    <span className="flex-1" />
                    {listing.roots.map((r, i) => (
                      <button
                        key={r}
                        type="button"
                        title={r}
                        onClick={() => browse(r, true)}
                        className="rounded-md px-2 py-0.5 text-xs text-ink-2 hover:bg-hover hover:text-ink"
                      >
                        {i === 0 ? '主目录' : r}
                      </button>
                    ))}
                  </div>
                  {listing.missing && (
                    <p className="border-b border-line px-3 py-1.5 text-xs text-ink-3">
                      填写的目录不存在，下面是主目录。
                    </p>
                  )}
                  <div className="h-44 overflow-y-auto p-1">
                    {listing.dirs.length === 0 && (
                      <p className="py-6 text-center text-xs text-ink-3">没有子目录</p>
                    )}
                    {listing.dirs.map((d) => (
                      <button
                        key={d.path}
                        type="button"
                        onClick={() => browse(d.path, true)}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-hover"
                      >
                        <Folder className="h-3.5 w-3.5 shrink-0 text-ink-3" />
                        <span className="truncate">{d.name}</span>
                      </button>
                    ))}
                    {listing.truncated && (
                      <p className="px-2 py-1 text-xs text-ink-3">
                        目录太多，只列出一部分。可以直接填写路径。
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              <Field label="AGY 远程项目" hint="留空则使用默认的远程项目">
                <input
                  className="field font-mono !text-xs"
                  value={agyProject}
                  placeholder="项目 ID 或名称"
                  onChange={(e) => setAgyProject(e.target.value)}
                />
              </Field>
              <Field label="Codex 云环境" hint="留空则使用默认的云环境">
                <input
                  className="field font-mono !text-xs"
                  value={codexEnvId}
                  placeholder="环境 ID"
                  onChange={(e) => setCodexEnvId(e.target.value)}
                />
              </Field>
            </>
          )}
        </fieldset>

        {locked && (
          <p className="text-xs text-ink-3">项目正在运行，中止后才能修改运行环境。</p>
        )}

        <Field label="项目名称">
          <input
            className="field"
            value={name}
            maxLength={60}
            placeholder={fallbackName}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <FormError>{error?.text}</FormError>
      </form>
    </Dialog>
  );
}
