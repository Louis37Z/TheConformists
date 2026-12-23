import { useCallback, useSyncExternalStore } from 'react';
import type { Attachment } from '../../shared/types';

export interface DraftFile {
  key: number;
  name: string;
  size: number;
  /** Object URL of an image, for a thumbnail */
  preview?: string;
  state: 'uploading' | 'ready' | 'error';
  error?: string;
  attachment?: Attachment;
}

export interface Draft {
  text: string;
  files: DraftFile[];
}

const EMPTY: Draft = { text: '', files: [] };
const MAX_FILES = 20;
const MAX_BYTES = 50 * 1024 * 1024;

// Outside React: what is being written survives switching to another
// conversation, mode or project, and an upload goes on meanwhile.
const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();
let nextKey = 1;

function change(id: string, edit: (draft: Draft) => Draft): void {
  drafts.set(id, edit(drafts.get(id) ?? EMPTY));
  listeners.forEach((l) => l());
}

function patchFile(id: string, key: number, patch: Partial<DraftFile>): void {
  change(id, (d) => ({
    ...d,
    files: d.files.map((f) => (f.key === key ? { ...f, ...patch } : f)),
  }));
}

async function upload(id: string, key: number, file: File): Promise<void> {
  try {
    const res = await fetch(`/api/uploads?name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || `上传失败（${res.status}）`);
    patchFile(id, key, { state: 'ready', attachment: body as Attachment });
  } catch (err) {
    patchFile(id, key, { state: 'error', error: (err as Error).message });
  }
}

export function appendToDraft(id: string, text: string): void {
  change(id, (d) => ({ ...d, text: d.text.trim() ? `${d.text.trimEnd()}\n${text}` : text }));
}

export function addFiles(id: string, files: File[]): void {
  const room = MAX_FILES - (drafts.get(id)?.files.length ?? 0);
  for (const file of files.slice(0, Math.max(0, room))) {
    const key = nextKey++;
    const tooBig = file.size > MAX_BYTES;
    change(id, (d) => ({
      ...d,
      files: [
        ...d.files,
        {
          key,
          name: file.name || '粘贴的图片.png',
          size: file.size,
          preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined,
          state: tooBig ? 'error' : 'uploading',
          error: tooBig ? '超过 50 MB' : undefined,
        },
      ],
    }));
    if (!tooBig) void upload(id, key, file);
  }
}

function release(files: DraftFile[]): void {
  for (const f of files) if (f.preview) URL.revokeObjectURL(f.preview);
}

export function useDraft(id: string) {
  const draft = useSyncExternalStore(
    useCallback((notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    }, []),
    () => drafts.get(id) ?? EMPTY
  );
  return {
    ...draft,
    setText: (text: string) => change(id, (d) => ({ ...d, text })),
    removeFile: (key: number) =>
      change(id, (d) => {
        release(d.files.filter((f) => f.key === key));
        return { ...d, files: d.files.filter((f) => f.key !== key) };
      }),
    clear: () => {
      release(drafts.get(id)?.files ?? []);
      change(id, () => EMPTY);
    },
  };
}

/** Files of a drop, including those inside dropped folders. */
export async function filesOf(data: DataTransfer): Promise<File[]> {
  const entries = [...data.items].map((i) => i.webkitGetAsEntry?.() ?? null);
  if (!entries.some((e) => e?.isDirectory)) return [...data.files];

  const files: File[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (files.length >= MAX_FILES || /^(\.git|node_modules|\.DS_Store)$/.test(entry.name)) return;
    if (entry.isFile) {
      files.push(
        await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no))
      );
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
      if (batch.length === 0) return;
      for (const child of batch) await walk(child);
    }
  };
  for (const entry of entries) if (entry) await walk(entry);
  return files;
}
