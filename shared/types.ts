export type ProviderId =
  | 'gemini'
  | 'gpt'
  | 'claude'
  | 'deepseek'
  | 'qwen'
  | 'grok'
  | 'kimi'
  | 'glm'
  | 'other';

export type CliBackendId =
  | 'agy'
  | 'agy-remote'
  | 'gemini-cli'
  | 'gemini-web'
  | 'codex'
  | 'claude-cli'
  | 'dsh'
  | 'opencode'
  | 'kilo'
  | 'copilot'
  | 'qwen-code'
  | 'grok-cli'
  | 'codebuddy'
  | 'api'
  | 'custom-cli';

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

/** `member` is a participant of a direct chat or a chat room. */
export type AgentRole = 'orchestrator' | 'executor' | 'member';

export type AgentStatus =
  | 'idle'
  | 'planning'
  | 'running'
  | 'waiting'
  /** Out of quota; a breakpoint holds what to pick up again */
  | 'paused'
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
  /** Chat rooms: last message this member's session has been given */
  seenMessageId?: string;
}

/** A file the user dropped into a conversation, kept outside the workspace. */
export interface Attachment {
  id: string;
  name: string;
  size: number;
  mime: string;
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
  status: 'pending' | 'running' | 'paused' | 'done' | 'error' | 'cancelled';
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
  attachments?: Attachment[];
}

export type ThreadKind = 'direct' | 'room';

export interface ThreadMessage {
  id: string;
  timestamp: string;
  /** 'user', 'system', or the member's id */
  senderId: string;
  senderName: string;
  provider?: ProviderId;
  modelName?: string;
  content: string;
  level?: 'info' | 'error';
  attachments?: Attachment[];
  /** Cut off by the user */
  interrupted?: boolean;
}

/** A conversation outside the team: with one model, or a room of several. */
export interface Thread {
  id: string;
  kind: ThreadKind;
  title: string;
  members: AgentInstance[];
  messages: ThreadMessage[];
  /** Rooms: how many AI messages may follow each other without the user */
  maxTurns: number;
  /** Rooms: members named with @ and still to speak */
  queue: string[];
  /** Rooms: stopped only because too few members have quota left */
  stalled?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ThreadView extends Thread {
  isRunning: boolean;
}

/** Work cut short by a used-up quota, waiting to be picked up again. */
export interface Breakpoint {
  id: string;
  projectId: string;
  projectName: string;
  threadId?: string;
  threadKind?: ThreadKind;
  agentId: string;
  agentName: string;
  role: AgentRole;
  modelName: string;
  provider: ProviderId;
  /** What was interrupted, in a few words */
  label: string;
  /** The CLI's own message */
  message: string;
  createdAt: string;
  /** When it will be tried again; absent if only the user can fix it */
  resumeAt?: string;
  /** Whether `resumeAt` was stated by the vendor rather than guessed */
  exact: boolean;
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
    opencode?: string;
    kilo?: string;
    copilot?: string;
    qwen?: string;
    grok?: string;
    codebuddy?: string;
  };
  deepseekApiKey?: string;
  deepseekProfile?: string;
  /** Services with an OpenAI-compatible API */
  apiProviders: ApiProvider[];
  /** Any other command that reads a prompt from stdin and prints its answer */
  customClis: CustomCli[];
  /** Pick up interrupted work by itself once the quota is back */
  autoResume: boolean;
  /** Desktop app: closing the window leaves the app running in the tray */
  keepInBackground: boolean;
}

export interface ApiProvider {
  id: string;
  name: string;
  /** Up to and including the version, e.g. https://api.openai.com/v1 */
  baseUrl: string;
  apiKey?: string;
  models: string[];
}

export interface CustomCli {
  id: string;
  name: string;
  /** The program and its arguments, as typed in a terminal */
  command: string;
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
  /** The team itself, leaving out separate chats and rooms */
  teamRunning: boolean;
  /** Only the open thread of each kind carries its messages */
  threads: ThreadView[];
  activeThreads: Partial<Record<ThreadKind, string>>;
  /** Of every project, so that work paused elsewhere is seen too */
  breakpoints: Breakpoint[];
  geminiWebMountedDirs: string[];
  platform: string;
}

export interface ChangedFile {
  path: string;
  /** git's status letter: M, A, D, R, or ? for untracked */
  status: string;
  added: number;
  removed: number;
}

export interface WorkspaceChanges {
  isRepo: boolean;
  branch?: string;
  files: ChangedFile[];
}
