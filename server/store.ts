import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AgentInstance,
  AppSettings,
  BusMessage,
  ChatMessage,
  CloudConfig,
  ExecutionMode,
  PlannedTask,
} from '../shared/types.js';

const CONFIG_DIR = path.join(os.homedir(), '.theconformists');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const PROJECTS_FILE = path.join(CONFIG_DIR, 'projects.json');

export interface StoredProject {
  id: string;
  name: string;
  executionMode: ExecutionMode;
  workspaceDir: string;
  cloudConfig?: CloudConfig;
  orchestrator: AgentInstance | null;
  executors: AgentInstance[];
  tasks: PlannedTask[];
  bus: BusMessage[];
  chat: ChatMessage[];
  updatedAt: string;
}

export interface StoredProjectsState {
  activeProjectId: string;
  projects: StoredProject[];
}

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
    // Fallback to defaults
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

export function loadProjectsState(): StoredProjectsState | null {
  try {
    if (fs.existsSync(PROJECTS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PROJECTS_FILE, 'utf8'));
      if (Array.isArray(parsed.projects) && parsed.projects.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore corrupted file
  }
  return null;
}

export function saveProjectsState(state: StoredProjectsState): void {
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    // Trim heavy stream logs when persisting to disk
    const slim: StoredProjectsState = {
      activeProjectId: state.activeProjectId,
      projects: state.projects.map((p) => ({
        ...p,
        orchestrator: p.orchestrator
          ? {
              ...p.orchestrator,
              status:
                p.orchestrator.status === 'running' ||
                p.orchestrator.status === 'planning'
                  ? 'idle'
                  : p.orchestrator.status,
              stream: p.orchestrator.stream.slice(-40),
            }
          : null,
        executors: p.executors.map((e) => ({
          ...e,
          status:
            e.status === 'running' || e.status === 'planning'
              ? 'idle'
              : e.status,
          stream: e.stream.slice(-40),
        })),
        bus: p.bus.slice(-100),
        chat: p.chat.slice(-80),
      })),
    };
    fs.writeFileSync(PROJECTS_FILE, JSON.stringify(slim, null, 2), 'utf8');
  } catch (err) {
    console.error('[store] Failed to save projects:', err);
  }
}
