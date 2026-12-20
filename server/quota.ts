import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AppSettings,
  CliBackendId,
  ProviderId,
  QuotaBucket,
  QuotaWindow,
} from '../shared/types.js';
import { execCapture } from './adapters/base.js';
import { findAgyBinary } from './adapters/agy.js';

interface TokenLedgerEntry {
  input: number;
  output: number;
  total: number;
  calls: number;
}

const sessionLedger = new Map<string, TokenLedgerEntry>();

function ledgerKey(provider: ProviderId, backend: CliBackendId): string {
  return `${provider}:${backend}`;
}

export function recordSessionUsage(
  provider: ProviderId,
  backend: CliBackendId,
  usage?: { inputTokens: number; outputTokens: number; totalTokens: number }
): void {
  const key = ledgerKey(provider, backend);
  const prev = sessionLedger.get(key) || {
    input: 0,
    output: 0,
    total: 0,
    calls: 0,
  };
  prev.calls += 1;
  if (usage) {
    prev.input += usage.inputTokens || 0;
    prev.output += usage.outputTokens || 0;
    prev.total +=
      usage.totalTokens || (usage.inputTokens || 0) + (usage.outputTokens || 0);
  }
  sessionLedger.set(key, prev);
}

function getLedger(provider: ProviderId, backend: CliBackendId): TokenLedgerEntry {
  return (
    sessionLedger.get(ledgerKey(provider, backend)) || {
      input: 0,
      output: 0,
      total: 0,
      calls: 0,
    }
  );
}

async function collectAgyQuotas(settings: AppSettings): Promise<QuotaBucket[]> {
  const binary = findAgyBinary(settings);
  if (!binary) return [];

  const res = await execCapture(binary, ['usage'], { timeoutMs: 10000 });
  const lines = res.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.includes('\t'));

  const groups = new Map<string, QuotaWindow[]>();

  for (const line of lines) {
    const parts = line.split('\t').map((s) => s.trim());
    if (parts.length < 3) continue;
    const [groupName, metricLabel, pctRaw, resetRaw] = parts;
    const pctMatch = pctRaw.match(/(\d+(?:\.\d+)?)%/);
    if (!pctMatch) continue;
    const remaining = Math.max(0, Math.min(100, Number(pctMatch[1])));
    const lower = metricLabel.toLowerCase();
    const shortLabel = lower.includes('five hour')
      ? '5h'
      : lower.includes('weekly')
      ? '7d'
      : metricLabel;

    const list = groups.get(groupName) || [];
    list.push({
      label: shortLabel,
      remainingPercent: remaining,
      usedPercent: Math.round((100 - remaining) * 10) / 10,
      resetsAt: resetRaw || undefined,
      windowLabel: metricLabel,
    });
    groups.set(groupName, list);
  }

  const now = new Date().toISOString();
  const buckets: QuotaBucket[] = [];

  for (const [groupName, windows] of groups.entries()) {
    const isClaudeGroup = groupName.toLowerCase().includes('claude');
    const provider: ProviderId = isClaudeGroup ? 'claude' : 'gemini';
    buckets.push({
      id: isClaudeGroup ? 'agy-claude' : 'agy-gemini',
      provider,
      backend: 'agy',
      title: isClaudeGroup ? 'AGY · Claude' : 'AGY · Gemini',
      windows,
      sessionTokens: getLedger(provider, 'agy'),
      updatedAt: now,
      source: 'live',
    });
  }

  return buckets;
}

function walkNewestJsonl(dir: string, limit = 6): string[] {
  if (!fs.existsSync(dir)) return [];
  const files: Array<{ p: string; mtime: number }> = [];

  function walk(current: string, depth: number) {
    if (depth > 4) return;
    try {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          walk(full, depth + 1);
        } else if (entry.name.endsWith('.jsonl')) {
          try {
            files.push({ p: full, mtime: fs.statSync(full).mtimeMs });
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
  }

  walk(dir, 0);
  return files
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, limit)
    .map((f) => f.p);
}

function collectCodexQuota(): QuotaBucket | null {
  const sessionsDir = path.join(os.homedir(), '.codex', 'sessions');
  const files = walkNewestJsonl(sessionsDir, 8);
  const now = new Date().toISOString();

  for (const file of files) {
    try {
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.trim().split('\n').reverse();
      for (const line of lines) {
        if (!line.includes('rate_limits')) continue;
        const parsed = JSON.parse(line);
        const rl = parsed?.payload?.rate_limits;
        if (!rl) continue;

        const windows: QuotaWindow[] = [];
        if (rl.primary && typeof rl.primary.used_percent === 'number') {
          const used = rl.primary.used_percent;
          const hrs = Math.round((rl.primary.window_minutes || 300) / 60);
          windows.push({
            label: `${hrs}h`,
            usedPercent: used,
            remainingPercent: Math.max(0, 100 - used),
            resetsAt: rl.primary.resets_at
              ? new Date(rl.primary.resets_at * 1000).toISOString()
              : undefined,
            windowLabel: `${hrs} Hour Window`,
          });
        }
        if (rl.secondary && typeof rl.secondary.used_percent === 'number') {
          const used = rl.secondary.used_percent;
          const days = Math.round((rl.secondary.window_minutes || 10080) / 1440);
          windows.push({
            label: `${days}d`,
            usedPercent: used,
            remainingPercent: Math.max(0, 100 - used),
            resetsAt: rl.secondary.resets_at
              ? new Date(rl.secondary.resets_at * 1000).toISOString()
              : undefined,
            windowLabel: `${days} Day Window`,
          });
        }

        if (windows.length > 0) {
          return {
            id: 'codex-gpt',
            provider: 'gpt',
            backend: 'codex',
            title: 'Codex · GPT',
            plan: rl.plan_type ? String(rl.plan_type).toUpperCase() : undefined,
            windows,
            sessionTokens: getLedger('gpt', 'codex'),
            updatedAt: now,
            source: 'live',
          };
        }
      }
    } catch {
      // ignore corrupted line
    }
  }

  return {
    id: 'codex-gpt',
    provider: 'gpt',
    backend: 'codex',
    title: 'Codex · GPT',
    windows: [],
    sessionTokens: getLedger('gpt', 'codex'),
    updatedAt: now,
    source: 'session',
    note: '本次运行 token 统计',
  };
}

export async function collectAllQuotas(
  settings: AppSettings
): Promise<QuotaBucket[]> {
  const now = new Date().toISOString();
  const [agyBuckets] = await Promise.all([collectAgyQuotas(settings)]);
  const buckets: QuotaBucket[] = [...agyBuckets];

  const codexBucket = collectCodexQuota();
  if (codexBucket) buckets.push(codexBucket);

  // Always include DeepSeek session bucket
  buckets.push({
    id: 'dsh-deepseek',
    provider: 'deepseek',
    backend: 'dsh',
    title: 'DeepSeek',
    windows: [],
    sessionTokens: getLedger('deepseek', 'dsh'),
    updatedAt: now,
    source: 'session',
    note: '按会话统计用量',
  });

  // Include standalone Claude CLI bucket if any calls recorded
  const claudeCliLedger = getLedger('claude', 'claude-cli');
  if (claudeCliLedger.calls > 0) {
    buckets.push({
      id: 'claude-cli',
      provider: 'claude',
      backend: 'claude-cli',
      title: 'Claude Code',
      windows: [],
      sessionTokens: claudeCliLedger,
      updatedAt: now,
      source: 'session',
    });
  }

  return buckets;
}
