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

const CONFIG_DIR =
  process.env.CONFORMISTS_HOME || path.join(os.homedir(), '.theconformists');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const PROJECTS_FILE = path.join(CONFIG_DIR, 'projects.json');

/**
 * Write to a sibling file and rename, so a crash mid-write cannot leave a
 * truncated file. Mode 0600 because the settings can hold an API key.
 */
function writeJsonAtomic(file: string, data: unknown): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmp, file);
}

/** Keep an unreadable file for manual recovery instead of overwriting it. */
function setAsideCorrupt(file: string, err: unknown): void {
  const backup = `${file}.corrupt-${Date.now()}`;
  console.error(`[store] ${file} is unreadable, moved to ${backup}:`, err);
  try {
    fs.renameSync(file, backup);
  } catch {
    // nothing more we can do
  }
}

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
  } catch (err) {
    setAsideCorrupt(CONFIG_FILE, err);
  }
  return defaults;
}

export function saveSettings(settings: AppSettings): void {
  try {
    writeJsonAtomic(CONFIG_FILE, settings);
  } catch (err) {
    console.error('[store] Failed to save settings:', err);
  }
}

/** A run never survives a restart, so nothing may come back as still running. */
function settleAgent(agent: AgentInstance): AgentInstance {
  const wasBusy =
    agent.status === 'running' ||
    agent.status === 'planning' ||
    agent.status === 'waiting';
  return {
    ...agent,
    status: wasBusy ? 'idle' : agent.status,
    progressText: wasBusy ? '上次运行已中断' : agent.progressText,
    progressPercent: wasBusy ? 0 : agent.progressPercent,
    currentTask: undefined,
    startedAt: undefined,
    liveText: undefined,
    stream: (agent.stream || []).slice(-40),
  };
}

function settleProject(p: StoredProject): StoredProject {
  return {
    ...p,
    orchestrator: p.orchestrator ? settleAgent(p.orchestrator) : null,
    executors: (p.executors || []).map(settleAgent),
    tasks: (p.tasks || [])
      .slice(-200)
      .map((t) =>
        t.status === 'pending' || t.status === 'running'
          ? { ...t, status: 'cancelled' as const }
          : t
      ),
    bus: (p.bus || []).slice(-100),
    chat: (p.chat || []).slice(-80),
  };
}

export function loadProjectsState(): StoredProjectsState | null {
  try {
    if (fs.existsSync(PROJECTS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PROJECTS_FILE, 'utf8'));
      if (Array.isArray(parsed.projects) && parsed.projects.length > 0) {
        return {
          activeProjectId: parsed.activeProjectId,
          projects: parsed.projects.map(settleProject),
        };
      }
    }
  } catch (err) {
    setAsideCorrupt(PROJECTS_FILE, err);
  }
  return null;
}

export function saveProjectsState(state: StoredProjectsState): void {
  try {
    writeJsonAtomic(PROJECTS_FILE, {
      activeProjectId: state.activeProjectId,
      projects: state.projects.map(settleProject),
    });
  } catch (err) {
    console.error('[store] Failed to save projects:', err);
  }
}
