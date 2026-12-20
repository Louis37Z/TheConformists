import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppSettings } from '../shared/types.js';

const CONFIG_DIR = path.join(os.homedir(), '.theconformists');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

export function getDefaultSettings(): AppSettings {
  return {
    workspaceDir: process.cwd(),
    permissionMode: 'auto',
    autoOrchestrate: true,
    maxCoordinationRounds: 6,
    customPaths: {},
    deepseekProfile: 'headless',
  };
}

export function loadSettings(): AppSettings {
  const defaults = getDefaultSettings();
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      return {
        ...defaults,
        ...raw,
        customPaths: {
          ...defaults.customPaths,
          ...(raw.customPaths || {}),
        },
      };
    }
  } catch {
    // Fallback to defaults on corrupted config
  }
  return defaults;
}

export function saveSettings(settings: AppSettings): void {
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(settings, null, 2), 'utf8');
  } catch (err) {
    console.error('[store] Failed to save settings:', err);
  }
}
