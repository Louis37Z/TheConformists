import { useCallback, useEffect, useState } from 'react';
import { GitBranch, RefreshCw } from 'lucide-react';
import type { AppSnapshot, ChangedFile, WorkspaceChanges } from '../../shared/types';
import { request } from '../hooks/useConformists';
import { baseName } from '../lib/theme';
import { Dialog, IconButton } from './ui';

const STATUS: Record<string, string> = { M: '修改', A: '新增', D: '删除', T: '类型', '?': '新增' };

/** What the agents have changed on disk and not committed yet. */
export function Changes({ snapshot }: { snapshot: AppSnapshot }) {
  const [changes, setChanges] = useState<WorkspaceChanges | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const { isRunning, activeProjectId } = snapshot;

  const load = useCallback(async () => {
    try {
      setChanges(await request<WorkspaceChanges>('GET', '/api/changes'));
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  // Also once more right after a run has ended.
  useEffect(() => {
    void load();
    if (!isRunning) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [load, isRunning, activeProjectId]);

  const files = changes?.files ?? [];
  const added = files.reduce((n, f) => n + f.added, 0);
  const removed = files.reduce((n, f) => n + f.removed, 0);
  const empty = error
    ? error
    : !changes
    ? '正在读取…'
    : !changes.isRepo
    ? '工作目录不是 Git 仓库，无法列出改动'
    : files.length === 0
    ? '工作目录没有未提交的改动'
    : '';

  return (
    <>
      <div className="flex h-9 shrink-0 items-center gap-2 pr-2 pl-4 text-xs text-ink-2">
        {changes?.branch && (
          <span className="flex min-w-0 items-center gap-1">
            <GitBranch className="h-3.5 w-3.5 shrink-0 text-ink-3" />
            <span className="truncate font-mono">{changes.branch}</span>
          </span>
        )}
        <span className="flex-1" />
        {files.length > 0 && (
          <>
            <span>{files.length} 个文件</span>
            <Counts added={added} removed={removed} />
          </>
        )}
        <IconButton label="刷新改动" onClick={() => void load()} className="!h-7 !w-7">
          <RefreshCw className="h-3.5 w-3.5" />
        </IconButton>
      </div>
      {empty ? (
        <p className="m-auto px-6 text-center text-xs text-ink-3">{empty}</p>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {files.map((f) => (
            <li key={f.path}>
              <button
                type="button"
                onClick={() => setOpen(f.path)}
                title={f.path}
                className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-xs hover:bg-raised"
              >
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{baseName(f.path)}</span>
                  <span className="ml-2 text-ink-3">{f.path.split('/').slice(0, -1).join('/')}</span>
                </span>
                <Counts added={f.added} removed={f.removed} />
                <span className="w-7 shrink-0 text-right text-ink-3">{STATUS[f.status] ?? f.status}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <DiffDialog
          file={files.find((f) => f.path === open) ?? { path: open, status: 'M', added: 0, removed: 0 }}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function Counts({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="flex shrink-0 gap-1.5 font-mono text-2xs tabular-nums">
      {added > 0 && <span className="text-add">+{added}</span>}
      {removed > 0 && <span className="text-danger">−{removed}</span>}
    </span>
  );
}

function DiffDialog({ file, onClose }: { file: ChangedFile; onClose: () => void }) {
  const [diff, setDiff] = useState<string | null>(null);
  const [error, setError] = useState('');
  // Fetched again when the file changes while it is open.
  useEffect(() => {
    let current = true;
    request<{ diff: string }>('GET', `/api/changes/diff?path=${encodeURIComponent(file.path)}`).then(
      (res) => current && setDiff(res.diff),
      (err: Error) => current && setError(err.message)
    );
    return () => {
      current = false;
    };
  }, [file.path, file.added, file.removed]);

  return (
    <Dialog
      side
      width={820}
      title={<span className="font-mono text-sm">{file.path}</span>}
      actions={<Counts added={file.added} removed={file.removed} />}
      onClose={onClose}
    >
      {diff === null ? (
        <p className="m-auto text-xs text-ink-3">{error || '正在读取…'}</p>
      ) : (
        <Diff text={diff} />
      )}
    </Dialog>
  );
}

function Diff({ text }: { text: string }) {
  const body = text.indexOf('\n@@');
  if (body === -1) {
    return (
      <p className="m-auto text-xs text-ink-3">
        {/^Binary files/m.test(text) ? '二进制文件，无法显示' : '没有内容上的改动'}
      </p>
    );
  }
  let before = 0;
  let after = 0;
  const lines = text.slice(body + 1).replace(/\n$/, '').split('\n');
  return (
    <div className="min-h-0 flex-1 overflow-auto py-2">
      <table className="min-w-full border-collapse font-mono text-xs leading-5">
        <tbody>
          {lines.map((line, i) => {
            const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)/);
            if (hunk) {
              before = Number(hunk[1]);
              after = Number(hunk[2]);
              return (
                <tr key={i} className="text-ink-3">
                  <td colSpan={2} />
                  <td className="py-1.5 pl-3">⋯{hunk[3]}</td>
                </tr>
              );
            }
            const kind = line[0];
            const left = kind === '+' || kind === '\\' ? '' : before++;
            const right = kind === '-' || kind === '\\' ? '' : after++;
            return (
              <tr
                key={i}
                className={kind === '+' ? 'bg-add/12' : kind === '-' ? 'bg-danger/12' : ''}
              >
                <td className="w-10 pr-2 text-right text-ink-3 select-none">{left}</td>
                <td className="w-10 pr-2 text-right text-ink-3 select-none">{right}</td>
                <td className="pr-4 pl-3 whitespace-pre">{line}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
