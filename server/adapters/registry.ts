import type {
  AppSettings,
  CliBackendId,
  ModelOption,
  ProviderStatus,
} from '../../shared/types.js';
import type { CliAdapter } from './base.js';
import { apiAdapter } from './api.js';
import { moreAdapters } from './more.js';
import { agyAdapter, agyRemoteAdapter } from './agy.js';
import { codexAdapter } from './codex.js';
import { deepseekAdapter } from './deepseek.js';
import { claudeAdapter } from './claude.js';
import {
  geminiCliAdapter,
  geminiWebAdapter,
  getGeminiWebMountedFolders,
} from './gemini.js';

const ADAPTERS: CliAdapter[] = [
  agyAdapter,
  codexAdapter,
  deepseekAdapter,
  claudeAdapter,
  geminiCliAdapter,
  ...moreAdapters,
  apiAdapter,
  geminiWebAdapter,
  agyRemoteAdapter,
];

const ADAPTER_MAP = new Map<CliBackendId, CliAdapter>(
  ADAPTERS.map((a) => [a.backend, a])
);

export function getAdapter(backend: CliBackendId): CliAdapter | undefined {
  return ADAPTER_MAP.get(backend);
}

export async function discoverAll(settings: AppSettings): Promise<{
  providers: ProviderStatus[];
  models: ModelOption[];
  geminiWebMountedDirs: string[];
}> {
  const results = await Promise.all(
    ADAPTERS.map(async (adapter) => {
      try {
        return await adapter.discover(settings);
      } catch (err) {
        return {
          status: {
            backend: adapter.backend,
            provider: 'gemini' as const,
            label: adapter.backend,
            installed: false,
            modelCount: 0,
            note: err instanceof Error ? err.message : String(err),
          },
          models: [] as ModelOption[],
        };
      }
    })
  );

  const providers = results.map((r) => r.status);
  const models: ModelOption[] = [];
  const seenKeys = new Set<string>();

  for (const r of results) {
    for (const m of r.models) {
      if (!seenKeys.has(m.key)) {
        seenKeys.add(m.key);
        models.push(m);
      }
    }
  }

  return {
    providers,
    models,
    geminiWebMountedDirs: getGeminiWebMountedFolders(),
  };
}
