export type ProviderId =
  | 'gemini'
  | 'gpt'
  | 'claude'
  | 'deepseek';

export type CliBackendId =
  | 'agy'
  | 'agy-remote'
  | 'gemini-cli'
  | 'gemini-web'
  | 'codex'
  | 'claude-cli'
  | 'dsh';

export type ExecutionMode = 'local' | 'cloud';

export interface CloudConfig {
  agyProject?: string;
  codexEnvId?: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  executionMode: ExecutionMode;
  workspaceDir: string;
  cloudConfig?: CloudConfig;
  agentCount: number;
  isRunning: boolean;
  updatedAt: string;
}

export interface ModelOption {
  /** Unique composite key: `${backend}:${modelId}` */
  key: string;
  modelId: string;
  displayName: string;
  provider: ProviderId;
  backend: CliBackendId;
  backendLabel: string;
  contextWindow?: number;
  available: boolean;
  tags?: string[];
}

export interface ProviderStatus {
  backend: CliBackendId;
  provider: ProviderId;
  label: string;
  installed: boolean;
  binaryPath?: string;
  version?: string;
  modelCount: number;
  note?: string;
}

export interface QuotaWindow {
  label: string;
  remainingPercent: number;
  usedPercent: number;
  resetsAt?: string;
  windowLabel?: string;
}

export interface QuotaBucket {
  id: string;
  provider: ProviderId;
  backend: CliBackendId;
  title: string;
  plan?: string;
  windows: QuotaWindow[];
  sessionTokens: {
    input: number;
    output: number;
    total: number;
    calls: number;
  };
  updatedAt: string;
  source: 'live' | 'session' | 'unavailable';
  note?: string;
}

export type AgentRole = 'orchestrator' | 'executor';

export type AgentStatus =
  | 'idle'
  | 'planning'
  | 'running'
  | 'waiting'
  | 'done'
  | 'error';

export interface AgentStreamEntry {
  id: string;
  timestamp: string;
  kind: 'text' | 'tool' | 'status' | 'system' | 'error';
  content: string;
}

export interface AgentInstance {
  id: string;
  name: string;
  role: AgentRole;
  specialty?: string;
  modelKey: string;
  modelId: string;
  modelName: string;
  provider: ProviderId;
  backend: CliBackendId;
  status: AgentStatus;
  /** Natural-language concise summary reported by the AI */
  progressText: string;
  /** 0..100 visual progress estimate */
  progressPercent: number;
  sessionId?: string;
  currentTask?: string;
  /** ISO time the current turn started; unset while not running */
  startedAt?: string;
  /** Reply text of the turn in progress, with directives stripped. Never persisted. */
  liveText?: string;
  lastUpdatedAt: string;
  tokensUsed: {
    input: number;
    output: number;
    total: number;
  };
  stream: AgentStreamEntry[];
}

export type BusMessageKind =
  | 'dispatch'
  | 'peer'
  | 'progress'
  | 'result'
  | 'handoff'
  | 'system';

export interface BusMessage {
  id: string;
  timestamp: string;
  fromId: string;
  fromName: string;
  fromProvider: ProviderId | 'user' | 'system';
  toId: string; // agentId or 'all'
  toName: string;
  kind: BusMessageKind;
  content: string;
  delivered: boolean;
}

export interface PlannedTask {
  id: string;
  assigneeId: string;
  assigneeName: string;
  title: string;
  instruction: string;
  status: 'pending' | 'running' | 'done' | 'error' | 'cancelled';
  summary?: string;
}

export interface ChatMessage {
  id: string;
  timestamp: string;
  sender: 'user' | 'orchestrator' | 'system';
  senderName: string;
  content: string;
  /** Only for system messages; defaults to 'error' */
  level?: 'info' | 'error';
  dispatchedTasks?: PlannedTask[];
}

/** Shown in place of a stored API key; sending it back leaves the key unchanged */
export const SECRET_MASK = '••••••••';

export interface AppSettings {
  workspaceDir: string;
  permissionMode: 'auto' | 'safe';
  autoOrchestrate: boolean;
  maxCoordinationRounds: number;
  customPaths: {
    agy?: string;
    codex?: string;
    dsh?: string;
    claude?: string;
    gemini?: string;
  };
  deepseekApiKey?: string;
  deepseekProfile?: string;
}

export interface ActiveLink {
  id: string;
  fromId: string;
  toId: string;
  kind: BusMessageKind;
  timestamp: number;
}

export interface AppSnapshot {
  /** Monotonic across server restarts; lets the client drop out-of-order snapshots */
  rev: number;
  /** CLI / model detection is in progress */
  discovering: boolean;
  settings: AppSettings;
  projects: ProjectSummary[];
  activeProjectId: string;
  activeProject: ProjectSummary | null;
  providers: ProviderStatus[];
  models: ModelOption[];
  quotas: QuotaBucket[];
  orchestrator: AgentInstance | null;
  executors: AgentInstance[];
  tasks: PlannedTask[];
  bus: BusMessage[];
  chat: ChatMessage[];
  activeLinks: ActiveLink[];
  isRunning: boolean;
  geminiWebMountedDirs: string[];
  platform: string;
}
