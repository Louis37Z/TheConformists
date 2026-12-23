import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Attachment } from '../shared/types.js';
import { CONFIG_DIR } from './store.js';

/**
 * Files dropped into a conversation. They live outside the workspace, so they
 * neither end up in a commit nor get hidden from the CLIs by its .gitignore.
 */
const ROOT = path.join(CONFIG_DIR, 'uploads');
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
/** Text up to this size is put into the prompt, so every model can read it. */
const INLINE_BYTES = 32 * 1024;

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

/** Ids are used in file names, so nothing else may pass for one. */
const ID = /^[a-z0-9-]{1,64}$/i;

export function uploadDir(projectId: string): string {
  if (!ID.test(projectId)) throw new Error('bad project id');
  return path.join(ROOT, projectId);
}

export function saveUpload(projectId: string, rawName: string, data: Buffer): Attachment {
  const dir = uploadDir(projectId);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name =
    path
      .basename(rawName.replace(/\\/g, '/'))
      .replace(/[<>:"/|?*\u0000-\u001f]/g, '_')
      .replace(/^\.+$/, '_')
      .slice(-120) || 'file';
  const id = crypto.randomUUID();
  fs.writeFileSync(path.join(dir, `${id}-${name}`), data, { mode: 0o600 });
  return {
    id,
    name,
    size: data.length,
    mime: IMAGE_TYPES[path.extname(name).toLowerCase()] ?? 'application/octet-stream',
  };
}

export function findUpload(
  projectId: string,
  id: string
): (Attachment & { path: string }) | undefined {
  if (!ID.test(id) || !ID.test(projectId)) return undefined;
  const dir = uploadDir(projectId);
  if (!fs.existsSync(dir)) return undefined;
  const file = fs.readdirSync(dir).find((f) => f.startsWith(`${id}-`));
  if (!file) return undefined;
  const full = path.join(dir, file);
  const name = file.slice(id.length + 1);
  return {
    id,
    name,
    path: full,
    size: fs.statSync(full).size,
    mime: IMAGE_TYPES[path.extname(name).toLowerCase()] ?? 'application/octet-stream',
  };
}

export function deleteUploads(projectId: string): void {
  try {
    fs.rmSync(uploadDir(projectId), { recursive: true, force: true });
  } catch {
    // left behind; harmless
  }
}

function readText(file: string): string | undefined {
  const data = fs.readFileSync(file);
  if (data.includes(0)) return undefined; // binary
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return undefined;
  }
}

/** Attachments as part of a prompt: short text in full, the rest by path. */
export function describeUploads(
  projectId: string,
  attachments: Attachment[] | undefined,
  options: { cloud?: boolean; pathsOnly?: boolean } = {}
): string {
  const parts: string[] = [];
  for (const a of attachments ?? []) {
    const file = findUpload(projectId, a.id);
    if (!file) {
      parts.push(`- ${a.name}（文件已不存在）`);
      continue;
    }
    const text =
      !options.pathsOnly && file.size <= INLINE_BYTES ? readText(file.path) : undefined;
    const where = options.cloud ? '（在用户的电脑上，云端无法读取）' : `：${file.path}`;
    parts.push(
      text === undefined
        ? `- ${a.name}${where}`
        : `- ${a.name}${where}\n<file name="${a.name}">\n${text}\n</file>`
    );
  }
  return parts.length > 0 ? `用户提供的附件：\n${parts.join('\n')}` : '';
}

export function uploadImages(
  projectId: string,
  attachments: Attachment[] | undefined
): Array<{ path: string; mime: string }> {
  return (attachments ?? [])
    .map((a) => findUpload(projectId, a.id))
    .filter((f) => f !== undefined && f.mime.startsWith('image/'))
    .map((f) => ({ path: f!.path, mime: f!.mime }));
}
