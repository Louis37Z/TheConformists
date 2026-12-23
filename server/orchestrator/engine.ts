import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  ActiveLink,
  AgentInstance,
  AgentRole,
  ApiProvider,
  AppSettings,
  AppSnapshot,
  Attachment,
  Breakpoint,
  BusMessage,
  BusMessageKind,
  CloudConfig,
  ExecutionMode,
  ModelOption,
  PlannedTask,
  ProjectSummary,
  ProviderId,
  ProviderStatus,
  QuotaBucket,
  ThreadKind,
  ThreadView,
} from '../../shared/types.js';
import { SECRET_MASK } from '../../shared/types.js';
import { discoverAll, getAdapter } from '../adapters/registry.js';
import { expandHome } from '../fsPicker.js';
import { guessWait, isQuotaError, parseResetTime } from '../limits.js';
import { collectAllQuotas, recordSessionUsage } from '../quota.js';
import { deleteUploads, describeUploads, uploadDir, uploadImages } from '../uploads.js';
import {
  loadProjectsState,
  loadSettings,
  saveProjectsState,
  saveSettings,
  type PausedWork,
  type StoredBreakpoint,
  type StoredProject,
  type TaskReport,
} from '../store.js';
import {
  buildExecutorPreamble,
  buildOrchestratorPreamble,
  extractNaturalSummary,
  latestStatus,
  parseDirectives,
  visibleText,
  type ParsedDirectives,
} from './protocol.js';
import { ThreadManager } from './threads.js';

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

/** An error the user can act on; reported as a 4xx with an optional code. */
export class UserError extends Error {
  constructor(
    message: string,
    readonly code?: string
  ) {
    super(message);
  }
}

/** One chain of turns set off by a single user action. */
export interface Flow {
  /** 'team', or the id of a thread; each can be stopped without the others */
  scope: string;
  epoch: number;
  round: number;
  /** Failed attempts to resume the work this flow picked up */
  attempts: number;
  peerQueue: Array<{ from: AgentInstance; to: AgentInstance; message: string }>;
}

export interface TurnResult {
  text: string;
  error?: string;
  aborted?: boolean;
  /** Not run to the end for lack of quota */
  limit?: { message: string; resetsAt?: string };
}

export interface Turn {
  label: string;
  status: 'planning' | 'running';
  /**
   * `freshSession` tells whether the CLI session is new, i.e. has no memory of
   * the conversation so far.
   */
  buildPrompt: (freshSession: boolean) => string;
  onStart?: () => void;
  attachments?: Attachment[];
  /** Only talk: no editing files or running commands */
  readOnly?: boolean;
}

const TEAM = 'team';
/** A pause the vendor gives no end for is given up on after this many tries. */
const MAX_ATTEMPTS = 24;
const TICK_MS = 10_000;

/** Put in front of a request that is made again after a pause. */
export function resumeNote(partial?: string): string {
  return [
    '[续接] 你上一次处理下面的请求时因额度用尽而中断，现在额度已恢复。请从中断处继续，已经完成的部分不要重做。',
    partial?.trim() ? `中断前你已经输出：\n${clip(partial.trim(), 4000)}` : '',
    '原请求如下：\n',
  ]
    .filter(Boolean)
    .join('\n');
}

const EMIT_INTERVAL_MS = 80;
const LINK_TTL_MS = 9000;
const MAX_STREAM_ENTRY_CHARS = 8000;

export function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Validate a workspace. Agents run here with write access, so never guess. */
function resolveWorkspace(input: string, createIfMissing = false): string {
  const dir = path.resolve(expandHome(input.trim()));
  if (!fs.existsSync(dir)) {
    if (!createIfMissing) {
      throw new UserError(`目录不存在：${dir}`, 'DIR_MISSING');
    }
    fs.mkdirSync(dir, { recursive: true });
  }
  if (!fs.statSync(dir).isDirectory()) {
    throw new UserError(`不是目录：${dir}`);
  }
  return dir;
}

const CLI_PATH_KEYS = [
  'agy',
  'codex',
  'dsh',
  'claude',
  'gemini',
  'opencode',
  'kilo',
  'copilot',
  'qwen',
  'grok',
  'codebuddy',
] as const;

export class ConformistsEngine extends EventEmitter {
  private settings: AppSettings;
  private providers: ProviderStatus[] = [];
  private models: ModelOption[] = [];
  private quotas: QuotaBucket[] = [];
  private geminiWebMountedDirs: string[] = [];

  private projects: StoredProject[] = [];
  private activeProjectId = '';
  private activeLinks: Array<ActiveLink & { projectId: string }> = [];

  private abortControllers = new Map<string, AbortController>();
  /** Chains of turns in progress, by project. Empty means the project is idle. */
  private flows = new Map<string, Set<Flow>>();
  /** Bumped by a stop; keyed by project id or `${projectId}:${agentId}`. */
  private epochs = new Map<string, number>();
  /** Tail of each agent's turn queue: a CLI session takes one turn at a time. */
  private turnLocks = new Map<string, Promise<void>>();
  readonly threads: ThreadManager;
  private ticker: ReturnType<typeof setInterval> | null = null;

  private rev = Date.now();
  private discovery: Promise<void> | null = null;
  private quotaRefresh: Promise<void> | null = null;
  private quotaTimer: ReturnType<typeof setTimeout> | null = null;
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private lastEmit = 0;
  private loaded = false;

  constructor() {
    super();
    this.settings = loadSettings();
    this.threads = new ThreadManager(this);
  }

  /**
   * Load saved state. Synchronous and done before anything can emit: saving is
   * triggered by emits, so an emit with no projects loaded would erase them.
   */
  init(): void {
    const saved = loadProjectsState();
    if (saved) {
      this.projects = saved.projects;
      this.activeProjectId = saved.projects.some(
        (p) => p.id === saved.activeProjectId
      )
        ? saved.activeProjectId
        : saved.projects[0].id;
      const active = this.getActiveProject();
      if (active.executionMode === 'local') {
        this.settings.workspaceDir = active.workspaceDir;
      }
      this.loaded = true;
    } else {
      this.loaded = true;
      const saved = this.settings.workspaceDir;
      const ws = saved && fs.existsSync(saved) ? saved : process.cwd();
      this.createProject({
        name: path.basename(ws) || '默认项目',
        executionMode: 'local',
        workspaceDir: ws,
      });
    }
    // A plain interval rather than one timer per breakpoint: it also catches up
    // after the computer has been asleep.
    this.ticker = setInterval(() => this.resumeDue(), TICK_MS);
    this.ticker.unref();
    this.emitSnapshot();
  }

  /** Stop every CLI and write pending changes; called when the server exits. */
  shutdown(): void {
    for (const ctrl of this.abortControllers.values()) ctrl.abort();
    if (this.saveTimer) clearTimeout(this.saveTimer);
    if (this.ticker) clearInterval(this.ticker);
    this.persist();
  }

  hasRunningTurns(): boolean {
    return this.abortControllers.size > 0;
  }

  getActiveProject(): StoredProject {
    let proj = this.projects.find((p) => p.id === this.activeProjectId);
    if (!proj) {
      proj = this.projects[0];
      if (proj) this.activeProjectId = proj.id;
    }
    return proj;
  }

  private getProjectById(id: string): StoredProject | undefined {
    return this.projects.find((p) => p.id === id);
  }

  private schedulePersist(): void {
    // Not a debounce: a long stream of updates must still reach the disk.
    if (this.saveTimer || !this.loaded) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.persist();
    }, 1000);
  }

  private persist(): void {
    if (!this.loaded) return;
    saveProjectsState({
      activeProjectId: this.activeProjectId,
      projects: this.projects,
    });
    for (const p of this.projects) {
      if (p.id === this.activeProjectId || this.isRunning(p.id)) {
        this.writeBusFile(p);
      }
    }
  }

  isRunning(projectId: string, scope?: string): boolean {
    const flows = [...(this.flows.get(projectId) ?? [])];
    return scope ? flows.some((f) => f.scope === scope) : flows.length > 0;
  }

  private everyAgent(p: StoredProject): AgentInstance[] {
    return [
      ...(p.orchestrator ? [p.orchestrator] : []),
      ...p.executors,
      ...p.threads.flatMap((t) => t.members),
    ];
  }

  /** Give projects created before any CLI was found their default team. */
  private seedEmptyRosters(): void {
    for (const p of this.projects) {
      if (!p.orchestrator && p.executors.length === 0) {
        this.seedDefaultRosterForProject(p, p.executionMode);
      }
    }
  }

  private seedDefaultRosterForProject(
    project: StoredProject,
    executionMode: ExecutionMode
  ): void {
    // The web bridge waits for a person, so it is never a default on its own.
    if (!this.models.some((m) => m.backend !== 'gemini-web')) return;

    const preferredOrch =
      executionMode === 'cloud'
        ? this.models.find(
            (m) => m.backend === 'agy-remote' && m.modelId.includes('orchestrator')
          ) ||
          this.models.find((m) => m.backend === 'agy-remote') ||
          this.models.find((m) => m.backend === 'codex') ||
          this.models[0]
        : this.models.find(
            (m) => m.backend === 'agy' && m.modelId.includes('orchestrator')
          ) ||
          this.models.find((m) => m.modelId.includes('neon-high')) ||
          this.models.find((m) => m.backend === 'codex') ||
          this.models[0];

    if (preferredOrch) {
      project.orchestrator = this.createAgentInstance(
        'orch-1',
        '统筹中枢',
        'orchestrator',
        preferredOrch
      );
    }

    const picked: ModelOption[] = [];
    const checks: Array<(m: ModelOption) => boolean> =
      executionMode === 'cloud'
        ? [
            (m) => m.backend === 'codex' && m.modelId.includes('6.3'),
            (m) => m.backend === 'agy-remote' && m.provider === 'claude',
            (m) => m.backend === 'gemini-web',
          ]
        : [
            (m) => m.backend === 'codex' && m.modelId.includes('6.3'),
            (m) => m.backend === 'agy' && m.provider === 'claude' && m.modelId.includes('sonnet'),
            (m) => m.provider === 'deepseek',
            (m) => m.provider === 'gemini' && m.backend === 'agy' && m.key !== preferredOrch?.key,
          ];

    for (const check of checks) {
      const found = this.models.find(
        (m) => check(m) && !picked.some((p) => p.key === m.key)
      );
      if (found && picked.length < 3) picked.push(found);
    }
    // Without agy: one of each other CLI, or a second instance of the only one.
    if (picked.length === 0 && executionMode === 'local' && preferredOrch) {
      for (const backend of ['codex', 'claude-cli', 'gemini-cli', 'qwen-code', 'grok-cli', 'copilot', 'codebuddy']) {
        const own = this.models.filter((m) => m.backend === backend);
        const found = own.find((m) => m.modelId.includes('sonnet')) ?? own[0];
        if (found && backend !== preferredOrch.backend && picked.length < 2) picked.push(found);
      }
      if (picked.length === 0) picked.push(preferredOrch);
    }

    const names = ['执行者 A', '执行者 B', '执行者 C'];
    project.executors = picked.map((m, idx) =>
      this.createAgentInstance(
        `exec-${idx + 1}`,
        names[idx] || `执行者 ${idx + 1}`,
        'executor',
        m
      )
    );
  }

  createAgentInstance(
    id: string,
    name: string,
    role: AgentRole,
    model: ModelOption,
    specialty?: string
  ): AgentInstance {
    return {
      id,
      name,
      role,
      specialty,
      modelKey: model.key,
      modelId: model.modelId,
      modelName: model.displayName,
      provider: model.provider,
      backend: model.backend,
      status: 'idle',
      progressText: '待命中',
      progressPercent: 0,
      lastUpdatedAt: new Date().toISOString(),
      tokensUsed: { input: 0, output: 0, total: 0 },
      stream: [],
    };
  }

  private toSummary(p: StoredProject): ProjectSummary {
    return {
      id: p.id,
      name: p.name,
      executionMode: p.executionMode,
      workspaceDir: p.workspaceDir,
      cloudConfig: p.cloudConfig,
      agentCount: (p.orchestrator ? 1 : 0) + p.executors.length,
      isRunning: this.isRunning(p.id),
      updatedAt: p.updatedAt,
    };
  }

  getSnapshot(): AppSnapshot {
    const now = Date.now();
    this.activeLinks = this.activeLinks.filter(
      (l) => now - l.timestamp < LINK_TTL_MS
    );
    const active = this.getActiveProject();
    const forClient = (a: AgentInstance): AgentInstance => ({
      ...a,
      stream: a.stream.slice(-80),
    });

    return {
      rev: ++this.rev,
      discovering: this.discovery !== null,
      settings: {
        ...this.settings,
        workspaceDir: active?.workspaceDir || this.settings.workspaceDir,
        deepseekApiKey: this.settings.deepseekApiKey ? SECRET_MASK : '',
        apiProviders: this.settings.apiProviders.map((p) => ({
          ...p,
          apiKey: p.apiKey ? SECRET_MASK : '',
        })),
      },
      projects: this.projects.map((p) => this.toSummary(p)),
      activeProjectId: active?.id || '',
      activeProject: active ? this.toSummary(active) : null,
      providers: this.providers,
      models: this.models,
      quotas: this.quotas,
      orchestrator: active?.orchestrator ? forClient(active.orchestrator) : null,
      executors: active ? active.executors.map(forClient) : [],
      tasks: active ? active.tasks.slice(-200) : [],
      bus: active ? active.bus.slice(-150) : [],
      chat: active ? active.chat.slice(-100) : [],
      activeLinks: this.activeLinks.filter((l) => l.projectId === active?.id),
      isRunning: active ? this.isRunning(active.id) : false,
      teamRunning: active ? this.isRunning(active.id, TEAM) : false,
      threads: active
        ? active.threads.map(
            (t): ThreadView => ({
              ...t,
              members: t.members.map((m) =>
                active.activeThreads[t.kind] === t.id ? m : { ...m, stream: [] }
              ),
              messages:
                active.activeThreads[t.kind] === t.id
                  ? t.messages.slice(-200)
                  : t.messages.slice(-1).map((m) => ({ ...m, content: clip(m.content, 80) })),
              isRunning: this.isRunning(active.id, t.id),
            })
          )
        : [],
      activeThreads: active?.activeThreads ?? {},
      breakpoints: this.projects.flatMap((p) =>
        p.breakpoints.flatMap((b) => this.toBreakpointView(p, b) ?? [])
      ),
      geminiWebMountedDirs: this.geminiWebMountedDirs,
      platform: process.platform,
    };
  }

  /** Broadcast soon; bursts (every streamed token calls this) are coalesced. */
  emitSnapshot(): void {
    this.schedulePersist();
    if (this.emitTimer) return;
    const wait = Math.max(0, EMIT_INTERVAL_MS - (Date.now() - this.lastEmit));
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.lastEmit = Date.now();
      this.emit('snapshot', this.getSnapshot());
    }, wait);
  }

  private writeBusFile(active: StoredProject): void {
    if (active.executionMode !== 'local') return;
    try {
      if (!fs.existsSync(active.workspaceDir)) return;
      const dir = path.join(active.workspaceDir, '.conformists');
      fs.mkdirSync(dir, { recursive: true });
      // Keep our working files out of the user's commits.
      const ignore = path.join(dir, '.gitignore');
      if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n', 'utf8');
      const payload = {
        project: active.name,
        updatedAt: new Date().toISOString(),
        orchestrator: active.orchestrator
          ? {
              id: active.orchestrator.id,
              name: active.orchestrator.name,
              model: active.orchestrator.modelName,
              status: active.orchestrator.status,
              progress: active.orchestrator.progressText,
            }
          : null,
        executors: active.executors.map((e) => ({
          id: e.id,
          name: e.name,
          model: e.modelName,
          status: e.status,
          progress: e.progressText,
        })),
        recentMessages: active.bus.slice(-30),
      };
      fs.writeFileSync(
        path.join(dir, 'bus.json'),
        JSON.stringify(payload, null, 2),
        'utf8'
      );
    } catch {
      // non-fatal
    }
  }

  createProject(input: {
    name: string;
    executionMode: ExecutionMode;
    workspaceDir?: string;
    cloudConfig?: CloudConfig;
    createDir?: boolean;
  }): ProjectSummary {
    const mode: ExecutionMode = input.executionMode === 'cloud' ? 'cloud' : 'local';
    const ws =
      mode === 'cloud'
        ? input.workspaceDir?.trim() || os.homedir()
        : resolveWorkspace(
            input.workspaceDir?.trim() ||
              this.settings.workspaceDir ||
              process.cwd(),
            input.createDir
          );

    const project: StoredProject = {
      id: uid('proj'),
      name: input.name.trim() || (mode === 'cloud' ? '云端项目' : path.basename(ws) || '新项目'),
      executionMode: mode,
      workspaceDir: ws,
      cloudConfig: input.cloudConfig,
      orchestrator: null,
      executors: [],
      tasks: [],
      bus: [],
      chat: [],
      threads: [],
      activeThreads: {},
      breakpoints: [],
      unreported: [],
      updatedAt: new Date().toISOString(),
    };

    this.seedDefaultRosterForProject(project, mode);
    this.projects.unshift(project);
    this.activeProjectId = project.id;
    if (mode === 'local') {
      this.settings.workspaceDir = ws;
      saveSettings(this.settings);
    }
    this.emitSnapshot();
    return this.toSummary(project);
  }

  selectProject(projectId: string): void {
    const target = this.getProjectById(projectId);
    if (!target) throw new UserError('项目不存在');
    this.activeProjectId = target.id;
    if (target.executionMode === 'local') {
      this.settings.workspaceDir = target.workspaceDir;
      saveSettings(this.settings);
    }
    this.emitSnapshot();
  }

  updateProject(
    projectId: string,
    patch: {
      name?: string;
      executionMode?: ExecutionMode;
      workspaceDir?: string;
      cloudConfig?: CloudConfig;
      createDir?: boolean;
    }
  ): void {
    const target = this.getProjectById(projectId);
    if (!target) throw new UserError('项目不存在');

    const mode =
      patch.executionMode === undefined
        ? target.executionMode
        : patch.executionMode === 'cloud'
        ? 'cloud'
        : 'local';
    const dirInput = patch.workspaceDir?.trim();
    const workspaceDir =
      mode === 'local' && dirInput
        ? resolveWorkspace(dirInput, patch.createDir)
        : target.workspaceDir;
    const cloudConfig =
      patch.cloudConfig === undefined ? target.cloudConfig : patch.cloudConfig;

    const environmentChanged =
      mode !== target.executionMode ||
      workspaceDir !== target.workspaceDir ||
      JSON.stringify(cloudConfig ?? {}) !==
        JSON.stringify(target.cloudConfig ?? {});
    if (environmentChanged) {
      if (this.isRunning(projectId)) {
        throw new UserError('项目正在运行，请先中止再修改运行环境');
      }
      target.executionMode = mode;
      target.workspaceDir = workspaceDir;
      target.cloudConfig = cloudConfig;
      // CLI sessions belong to the directory or cloud environment they began in.
      for (const a of this.everyAgent(target)) a.sessionId = undefined;
      if (target.id === this.activeProjectId && mode === 'local') {
        this.settings.workspaceDir = workspaceDir;
        saveSettings(this.settings);
      }
    }
    if (patch.name?.trim()) target.name = patch.name.trim();
    target.updatedAt = new Date().toISOString();
    this.emitSnapshot();
  }

  deleteProject(projectId: string): void {
    if (this.projects.length <= 1) {
      throw new UserError('至少保留一个项目');
    }
    if (!this.getProjectById(projectId)) throw new UserError('项目不存在');
    this.stopProject(projectId);
    this.projects = this.projects.filter((p) => p.id !== projectId);
    deleteUploads(projectId);
    if (this.activeProjectId === projectId) {
      this.activeProjectId = this.projects[0].id;
    }
    this.emitSnapshot();
  }

  /** Detect CLIs and models. Concurrent callers share one run. */
  refreshDiscovery(): Promise<void> {
    this.discovery ??= discoverAll(this.settings)
      .then((res) => {
        this.providers = res.providers;
        this.models = res.models;
        this.geminiWebMountedDirs = res.geminiWebMountedDirs;
        this.seedEmptyRosters();
      })
      .catch((err) => console.error('[discovery] failed:', err))
      .finally(() => {
        this.discovery = null;
        this.emitSnapshot();
      });
    this.emitSnapshot();
    return this.discovery;
  }

  refreshQuotas(): Promise<void> {
    this.quotaRefresh ??= collectAllQuotas(this.settings)
      .then((quotas) => {
        this.quotas = quotas;
      })
      .catch((err) => console.error('[quota] refresh failed:', err))
      .finally(() => {
        this.quotaRefresh = null;
        this.emitSnapshot();
      });
    return this.quotaRefresh;
  }

  /** After a turn. Several agents finishing together need only one refresh. */
  private scheduleQuotaRefresh(): void {
    if (this.quotaTimer) return;
    this.quotaTimer = setTimeout(() => {
      this.quotaTimer = null;
      void this.refreshQuotas();
    }, 1500);
    this.quotaTimer.unref();
  }

  updateSettings(patch: Partial<AppSettings>): void {
    const prev = this.settings;
    const next: AppSettings = { ...prev, customPaths: { ...prev.customPaths } };

    if (patch.permissionMode === 'auto' || patch.permissionMode === 'safe') {
      next.permissionMode = patch.permissionMode;
    }
    if (typeof patch.autoOrchestrate === 'boolean') {
      next.autoOrchestrate = patch.autoOrchestrate;
    }
    if (patch.maxCoordinationRounds !== undefined) {
      const n = Math.round(Number(patch.maxCoordinationRounds));
      if (!Number.isFinite(n) || n < 1 || n > 20) {
        throw new UserError('自动推进轮次需在 1 到 20 之间');
      }
      next.maxCoordinationRounds = n;
    }
    if (
      typeof patch.deepseekApiKey === 'string' &&
      patch.deepseekApiKey !== SECRET_MASK
    ) {
      next.deepseekApiKey = patch.deepseekApiKey.trim();
    }
    if (typeof patch.deepseekProfile === 'string') {
      next.deepseekProfile = patch.deepseekProfile.trim() || 'headless';
    }
    if (typeof patch.autoResume === 'boolean') next.autoResume = patch.autoResume;
    if (typeof patch.keepInBackground === 'boolean') {
      next.keepInBackground = patch.keepInBackground;
    }
    if (Array.isArray(patch.apiProviders)) {
      next.apiProviders = patch.apiProviders.map((p) => this.checkApiProvider(p));
    }
    if (Array.isArray(patch.customClis)) {
      next.customClis = patch.customClis.map((c) => {
        const name = String(c?.name ?? '').trim();
        const command = String(c?.command ?? '').trim();
        if (!name || !command) throw new UserError('自定义命令需要名称和命令');
        return { id: String(c.id || uid('cli')), name, command };
      });
    }
    for (const key of CLI_PATH_KEYS) {
      const value = patch.customPaths?.[key];
      if (typeof value !== 'string') continue;
      const file = expandHome(value.trim());
      if (
        file &&
        file !== prev.customPaths[key] &&
        !(fs.existsSync(file) && fs.statSync(file).isFile())
      ) {
        throw new UserError(`${key} 路径下没有找到可执行文件：${file}`);
      }
      next.customPaths[key] = file;
    }

    this.settings = next;
    saveSettings(next);
    this.emitSnapshot();

    // Detection spawns every CLI and takes seconds, so only redo it when a
    // setting that affects it changed, and do not make the caller wait.
    if (
      JSON.stringify(next.customPaths) !== JSON.stringify(prev.customPaths) ||
      next.deepseekApiKey !== prev.deepseekApiKey ||
      next.deepseekProfile !== prev.deepseekProfile ||
      JSON.stringify(next.apiProviders) !== JSON.stringify(prev.apiProviders) ||
      JSON.stringify(next.customClis) !== JSON.stringify(prev.customClis)
    ) {
      void (this.discovery ?? Promise.resolve())
        .then(() => this.refreshDiscovery())
        .then(() => this.refreshQuotas());
    }
  }

  /** Validate a service from the settings form, filling in the stored key. */
  checkApiProvider(input: Partial<ApiProvider>): ApiProvider {
    const name = String(input?.name ?? '').trim();
    const baseUrl = String(input?.baseUrl ?? '').trim().replace(/\/+$/, '');
    if (!name) throw new UserError('API 服务需要名称');
    if (!/^https?:\/\/[^\s/]+/i.test(baseUrl)) {
      throw new UserError(`「${name}」的接口地址需以 http:// 或 https:// 开头`);
    }
    const id = String(input.id || uid('svc'));
    const stored = this.settings.apiProviders.find((p) => p.id === id);
    let apiKey = String(input.apiKey ?? '').trim();
    if (apiKey === SECRET_MASK) {
      // The key must not follow an address changed under it to another host.
      if (stored?.apiKey && new URL(stored.baseUrl).host !== new URL(baseUrl).host) {
        throw new UserError(`「${name}」换了接口地址，请重新填写 API Key`);
      }
      apiKey = stored?.apiKey ?? '';
    }
    const models = Array.isArray(input.models) ? input.models : [];
    return {
      id,
      name,
      baseUrl,
      apiKey,
      models: [...new Set(models.map((m) => String(m).trim()).filter(Boolean))],
    };
  }

  requireModel(modelKey: string): ModelOption {
    const model = this.models.find((m) => m.key === modelKey);
    if (!model) throw new UserError(`模型不可用：${modelKey}`);
    return model;
  }

  isBusy(project: StoredProject, agentId: string): boolean {
    return this.turnLocks.has(`${project.id}:${agentId}`);
  }

  setOrchestrator(modelKey: string, name?: string): void {
    const active = this.getActiveProject();
    const current = active.orchestrator;
    const nextName = name?.trim() || current?.name || '统筹中枢';
    if (current && current.modelKey === modelKey) {
      current.name = nextName;
    } else {
      const model = this.requireModel(modelKey);
      if (current && this.isBusy(active, current.id)) {
        throw new UserError('统筹者正在运行，请先中止再更换模型');
      }
      active.orchestrator = this.createAgentInstance(
        'orch-1',
        nextName,
        'orchestrator',
        model
      );
      // A pause of the old model is now one the new model can pick up.
      if (current?.status === 'paused') {
        Object.assign(active.orchestrator, {
          status: current.status,
          progressText: current.progressText,
        });
      }
    }
    active.updatedAt = new Date().toISOString();
    this.emitSnapshot();
  }

  addExecutor(modelKey: string, name?: string, specialty?: string): AgentInstance {
    const active = this.getActiveProject();
    const model = this.requireModel(modelKey);
    // Short ids: the models have to copy them into their directives.
    let n = 1;
    while (active.executors.some((e) => e.id === `exec-${n}`)) n += 1;
    const id = `exec-${n}`;
    const names = new Set(active.executors.map((e) => e.name));
    const letter = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find(
      (c) => !names.has(`执行者 ${c}`)
    );
    const agent = this.createAgentInstance(
      id,
      name?.trim() || `执行者 ${letter ?? n}`,
      'executor',
      model,
      specialty?.trim() || undefined
    );
    active.executors.push(agent);
    active.updatedAt = new Date().toISOString();
    this.emitSnapshot();
    return agent;
  }

  updateExecutor(
    id: string,
    patch: { modelKey?: string; name?: string; specialty?: string }
  ): void {
    const active = this.getActiveProject();
    const agent = active.executors.find((e) => e.id === id);
    if (!agent) throw new UserError('执行者不存在');

    if (patch.modelKey && patch.modelKey !== agent.modelKey) {
      const model = this.requireModel(patch.modelKey);
      if (this.isBusy(active, id)) {
        throw new UserError(`${agent.name} 正在运行，请先中止再更换模型`);
      }
      this.assignModel(agent, model);
    }
    if (typeof patch.name === 'string') {
      agent.name = patch.name.trim() || agent.name;
    }
    if (typeof patch.specialty === 'string') {
      agent.specialty = patch.specialty.trim() || undefined;
    }
    active.updatedAt = new Date().toISOString();
    this.emitSnapshot();
  }

  assignModel(agent: AgentInstance, model: ModelOption): void {
    agent.modelKey = model.key;
    agent.modelId = model.modelId;
    agent.modelName = model.displayName;
    agent.provider = model.provider;
    agent.backend = model.backend;
    agent.sessionId = undefined;
    agent.seenMessageId = undefined;
  }

  removeExecutor(id: string): void {
    const active = this.getActiveProject();
    this.stopAgent(id, active.id);
    active.executors = active.executors.filter((e) => e.id !== id);
    active.updatedAt = new Date().toISOString();
    this.emitSnapshot();
  }

  private getAgentById(
    project: StoredProject,
    id: string
  ): AgentInstance | undefined {
    if (project.orchestrator && project.orchestrator.id === id) {
      return project.orchestrator;
    }
    return (
      project.executors.find((e) => e.id === id) ||
      project.executors.find((e) => e.name.toLowerCase() === id.toLowerCase())
    );
  }

  private pushStream(
    agent: AgentInstance,
    kind: 'text' | 'tool' | 'status' | 'system' | 'error',
    content: string
  ): void {
    const last = agent.stream[agent.stream.length - 1];
    if (
      kind === 'text' &&
      last?.kind === 'text' &&
      last.content.length < MAX_STREAM_ENTRY_CHARS
    ) {
      last.content += content;
    } else {
      agent.stream.push({
        id: uid('st'),
        timestamp: new Date().toISOString(),
        kind,
        content,
      });
      if (agent.stream.length > 200) {
        agent.stream = agent.stream.slice(-160);
      }
    }
    agent.lastUpdatedAt = new Date().toISOString();
  }

  private addBusMessage(
    project: StoredProject,
    fromId: string,
    fromName: string,
    fromProvider: ProviderId | 'user' | 'system',
    toId: string,
    toName: string,
    kind: BusMessageKind,
    content: string,
    delivered = true
  ): BusMessage {
    const msg: BusMessage = {
      id: uid('bus'),
      timestamp: new Date().toISOString(),
      fromId,
      fromName,
      fromProvider,
      toId,
      toName,
      kind,
      content,
      delivered,
    };
    project.bus.push(msg);
    project.updatedAt = new Date().toISOString();
    if (
      project.id === this.activeProjectId &&
      fromId !== 'system' &&
      toId !== 'system'
    ) {
      this.activeLinks.push({
        projectId: project.id,
        id: uid('lnk'),
        fromId,
        toId,
        kind,
        timestamp: Date.now(),
      });
      // Nothing else may happen to clear the link once it expires.
      setTimeout(() => this.emitSnapshot(), LINK_TTL_MS + 50).unref();
    }
    this.emitSnapshot();
    return msg;
  }

  notice(
    project: StoredProject,
    content: string,
    level: 'info' | 'error'
  ): void {
    project.chat.push({
      id: uid('chat'),
      timestamp: new Date().toISOString(),
      sender: 'system',
      senderName: '系统',
      content,
      level,
    });
    this.emitSnapshot();
  }

  // ---------------------------------------------------------------- running

  epochOf(key: string): number {
    return this.epochs.get(key) ?? 0;
  }

  isStale(project: StoredProject, flow: Flow): boolean {
    return this.epochOf(`${project.id}/${flow.scope}`) !== flow.epoch;
  }

  /** Run a chain of turns, keeping the project marked as running throughout. */
  async withFlow(
    project: StoredProject,
    run: (flow: Flow) => Promise<void>,
    scope = TEAM
  ): Promise<void> {
    const flow: Flow = {
      scope,
      epoch: this.epochOf(`${project.id}/${scope}`),
      round: 0,
      attempts: 0,
      peerQueue: [],
    };
    const active = this.flows.get(project.id) ?? new Set<Flow>();
    this.flows.set(project.id, active);
    active.add(flow);
    this.emitSnapshot();
    try {
      await run(flow);
    } catch (err) {
      console.error('[engine] flow failed:', err);
      this.notice(
        project,
        `运行中断：${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    } finally {
      active.delete(flow);
      this.emitSnapshot();
    }
  }

  /**
   * Queue a turn for an agent and run it when its earlier turns are done.
   */
  async runAgentTurn(
    project: StoredProject,
    agent: AgentInstance,
    flow: Flow,
    turn: Turn
  ): Promise<TurnResult> {
    const key = `${project.id}:${agent.id}`;
    const agentEpoch = this.epochOf(key);

    const previous = this.turnLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const finished = new Promise<void>((resolve) => (release = resolve));
    const tail = previous.then(() => finished);
    this.turnLocks.set(key, tail);
    await previous;

    try {
      if (this.isStale(project, flow) || this.epochOf(key) !== agentEpoch) {
        return { text: '', aborted: true };
      }
      // An earlier turn in the queue has just run into the limit.
      const paused = project.breakpoints.find((b) => b.agentId === agent.id);
      if (paused) {
        return {
          text: '',
          error: paused.message,
          limit: { message: paused.message, resetsAt: paused.resumeAt },
        };
      }
      turn.onStart?.();

      const resumed = Boolean(agent.sessionId);
      const result = await this.executeTurn(project, agent, turn);
      // A CLI may have expired the session we try to resume. Without this the
      // agent would fail on every turn until the user reset the project.
      if (
        resumed &&
        result.error &&
        !result.aborted &&
        !result.limit &&
        !result.text.trim() &&
        /session|conversation|thread|resume|rollout/i.test(result.error)
      ) {
        agent.sessionId = undefined;
        this.pushStream(agent, 'system', '原会话已失效，改用新会话重试');
        return await this.executeTurn(project, agent, turn);
      }
      if (!result.error) flow.attempts = 0;
      return result;
    } finally {
      if (this.turnLocks.get(key) === tail) this.turnLocks.delete(key);
      release();
      this.emitSnapshot();
    }
  }

  private async executeTurn(
    project: StoredProject,
    agent: AgentInstance,
    turn: Turn
  ): Promise<TurnResult> {
    const key = `${project.id}:${agent.id}`;
    const controller = new AbortController();
    const { signal } = controller;
    this.abortControllers.set(key, controller);

    agent.status = turn.status;
    agent.startedAt = new Date().toISOString();
    agent.liveText = undefined;
    agent.progressPercent = 10;
    agent.progressText =
      turn.status === 'planning' ? '正在思考…' : `开始：${turn.label}`;
    this.pushStream(agent, 'status', turn.label);
    project.updatedAt = agent.startedAt;
    this.emitSnapshot();

    const fail = (message: string): TurnResult => {
      agent.status = 'error';
      agent.progressText = clip(message, 160);
      this.pushStream(agent, 'error', message);
      return { text: '', error: message };
    };

    let buffer = '';
    try {
      const adapter = getAdapter(agent.backend);
      if (!adapter) return fail(`未找到后端适配器：${agent.backend}`);
      if (
        project.executionMode === 'local' &&
        !fs.existsSync(project.workspaceDir)
      ) {
        return fail(`工作区目录不存在：${project.workspaceDir}`);
      }

      const result = await adapter.runTurn({
        modelId: agent.modelId,
        prompt: turn.buildPrompt(!agent.sessionId),
        cwd: project.workspaceDir,
        executionMode: project.executionMode,
        cloudConfig: project.cloudConfig,
        sessionId: agent.sessionId,
        settings: turn.readOnly
          ? { ...this.settings, permissionMode: 'safe' }
          : this.settings,
        signal,
        images: uploadImages(project.id, turn.attachments),
        extraDirs: fs.existsSync(uploadDir(project.id)) ? [uploadDir(project.id)] : [],
        // A stopped CLI keeps talking until it exits; none of that may land on
        // an agent the user has already stopped or reset.
        onSessionId: (sid) => {
          if (!signal.aborted) agent.sessionId = sid;
        },
        onToolEvent: (tool) => {
          if (signal.aborted) return;
          this.pushStream(agent, 'tool', tool);
          agent.progressText = `正在使用工具：${tool}`;
          agent.progressPercent = Math.min(
            85,
            Math.max(agent.progressPercent + 4, 20)
          );
          this.emitSnapshot();
        },
        onSystemEvent: (message) => {
          if (signal.aborted) return;
          this.pushStream(agent, 'system', message);
          agent.progressText = message;
          this.emitSnapshot();
        },
        onTextDelta: (delta) => {
          if (signal.aborted) return;
          buffer += delta;
          this.pushStream(agent, 'text', delta);
          const status = latestStatus(buffer);
          if (status) {
            agent.progressText = status.text;
            agent.progressPercent = status.percent ?? agent.progressPercent;
          }
          if (agent.role !== 'executor') {
            agent.liveText = visibleText(buffer);
          }
          this.emitSnapshot();
        },
      });

      recordSessionUsage(agent.provider, agent.backend, result.usage);
      this.scheduleQuotaRefresh();
      if (result.usage) {
        agent.tokensUsed.input += result.usage.inputTokens;
        agent.tokensUsed.output += result.usage.outputTokens;
        agent.tokensUsed.total += result.usage.totalTokens;
      }
      if (signal.aborted) return { text: result.text, aborted: true };
      if (result.sessionId) agent.sessionId = result.sessionId;

      if (result.error && (result.limited || isQuotaError(result.error))) {
        agent.status = 'paused';
        agent.progressPercent = 0;
        agent.progressText = '额度用尽，等待恢复';
        this.pushStream(agent, 'error', result.error);
        return {
          text: result.text,
          error: result.error,
          limit: {
            message: result.error,
            resetsAt: result.limitResetsAt ?? parseResetTime(result.error),
          },
        };
      }
      if (result.error) {
        return { ...fail(result.error), text: result.text };
      }

      const parsed = parseDirectives(result.text);
      agent.progressText =
        parsed.doneSummary ||
        extractNaturalSummary(parsed.cleanText) ||
        parsed.statuses.at(-1)?.text ||
        '已完成';
      agent.progressPercent = 100;
      agent.status = 'done';
      return { text: result.text };
    } catch (err) {
      if (signal.aborted) return { text: '', aborted: true };
      return fail(err instanceof Error ? err.message : String(err));
    } finally {
      if (this.abortControllers.get(key) === controller) {
        this.abortControllers.delete(key);
      }
      if (!signal.aborted) {
        agent.startedAt = undefined;
        agent.liveText = undefined;
      }
      this.emitSnapshot();
    }
  }

  /** Recent conversation, for an orchestrator whose CLI session is new. */
  private historyNote(project: StoredProject, skipLast: number): string {
    const lines = project.chat
      .slice(0, skipLast > 0 ? -skipLast : undefined)
      .filter((m) => m.sender !== 'system')
      .slice(-12)
      .map((m) => `${m.sender === 'user' ? '用户' : '统筹者'}：${clip(m.content, 1500)}`);
    return lines.length > 0
      ? `此前对话（供参考，不必复述）：\n${lines.join('\n')}\n`
      : '';
  }

  private describeReports(reports: TaskReport[]): string {
    return reports
      .map(
        (r) =>
          `- ${r.agentName} (${r.agentId}) [${r.title}] 状态=${
            { done: '完成', error: '失败', cancelled: '被用户中止' }[
              r.status as 'done' | 'error' | 'cancelled'
            ] ?? r.status
          }：${r.summary}${
            r.detail && r.detail !== r.summary
              ? `\n  详情：${clip(r.detail, 1500)}`
              : ''
          }`
      )
      .join('\n');
  }

  /**
   * Throws at once if the message cannot be sent; the returned promise settles
   * when everything it set off has finished, and never rejects.
   */
  sendUserChat(
    message: string,
    forceDispatch = false,
    attachments: Attachment[] = []
  ): Promise<void> {
    const project = this.getActiveProject();
    const text = message.trim() || (attachments.length > 0 ? '请查看附件。' : '');
    if (!text) throw new UserError('消息不能为空');
    if (!project.orchestrator) throw new UserError('请先选择统筹模型');
    if (forceDispatch && project.executors.length === 0) {
      throw new UserError('请至少添加一个执行者');
    }

    // Writing on takes the place of what was paused; an unanswered message goes
    // along with the new one.
    const unanswered = project.breakpoints.flatMap((b) =>
      b.agentId === project.orchestrator!.id && b.work.kind === 'chat' ? [b.work] : []
    );
    this.dropBreakpoints(project, (b) => b.agentId === project.orchestrator!.id);

    project.chat.push({
      id: uid('chat'),
      timestamp: new Date().toISOString(),
      sender: 'user',
      senderName: '你',
      content: text,
      attachments: attachments.length > 0 ? attachments : undefined,
    });
    project.updatedAt = new Date().toISOString();

    return this.withFlow(project, (flow) =>
      this.runChat(project, flow, {
        text: [
          ...unanswered.map((w) => `（你还没有回复的上一条消息：${w.text}）`),
          text,
        ].join('\n'),
        dispatch: forceDispatch,
        attachments: [...unanswered.flatMap((w) => w.attachments ?? []), ...attachments],
      })
    );
  }

  private async runChat(
    project: StoredProject,
    flow: Flow,
    chat: { text: string; dispatch: boolean; attachments?: Attachment[] },
    resumed?: StoredBreakpoint
  ): Promise<void> {
    const orchestrator = project.orchestrator;
    if (!orchestrator) return;
    const reports = [...project.unreported];
    const label = chat.dispatch ? '拆解并派发任务' : '回复用户';
    const res = await this.runAgentTurn(project, orchestrator, flow, {
      label,
      status: 'planning',
      attachments: chat.attachments,
      buildPrompt: (fresh) =>
        [
          buildOrchestratorPreamble(
            orchestrator,
            project.executors,
            chat.dispatch ? 'dispatch' : 'chat'
          ),
          project.executionMode === 'cloud'
            ? '[环境: 云端模式]'
            : `[工作区: ${project.workspaceDir}]`,
          fresh ? this.historyNote(project, 1) : '',
          reports.length > 0
            ? `上次沟通之后的任务结果：\n${this.describeReports(reports)}\n`
            : '',
          resumed ? resumeNote(resumed.partial) : '',
          `用户消息：\n${chat.text}`,
          this.describeUploads(project, chat.attachments),
        ]
          .filter(Boolean)
          .join('\n'),
    });
    if (res.limit) {
      this.pause(project, orchestrator, flow, res, label, { kind: 'chat', ...chat });
      return;
    }
    if (!res.aborted && !res.error) this.markReported(project, reports);
    await this.handleOrchestratorResponse(project, flow, res, chat.dispatch);
  }

  describeUploads(
    project: StoredProject,
    attachments?: Attachment[],
    pathsOnly = false
  ): string {
    return describeUploads(project.id, attachments, {
      cloud: project.executionMode === 'cloud',
      pathsOnly,
    });
  }

  private markReported(project: StoredProject, reports: TaskReport[]): void {
    project.unreported = project.unreported.filter((r) => !reports.includes(r));
  }

  triggerDispatch(note?: string): Promise<void> {
    return this.sendUserChat(
      note?.trim() ||
        '请根据已确定的方案，立即拆解任务并派发给对应执行者开始执行。',
      true
    );
  }

  /** Put an agent's SEND directives on the bus and queue them for delivery. */
  private routeSends(
    project: StoredProject,
    flow: Flow,
    from: AgentInstance,
    sends: ParsedDirectives['sends'],
    deliver = true
  ): void {
    const everyone = [
      ...(project.orchestrator ? [project.orchestrator] : []),
      ...project.executors,
    ];
    for (const s of sends) {
      const named = this.getAgentById(project, s.toId);
      const targets =
        s.toId.toLowerCase() === 'all' ? everyone : named ? [named] : [];
      for (const to of targets) {
        if (to.id === from.id) continue;
        this.addBusMessage(
          project,
          from.id,
          from.name,
          from.provider,
          to.id,
          to.name,
          'peer',
          s.message
        );
        // The orchestrator reads its messages in the next round's report.
        if (deliver && to.role === 'executor') {
          flow.peerQueue.push({ from, to, message: s.message });
        }
      }
    }
  }

  private async handleOrchestratorResponse(
    project: StoredProject,
    flow: Flow,
    res: TurnResult,
    expectDispatch = false
  ): Promise<void> {
    const orchestrator = project.orchestrator;
    if (!orchestrator || res.aborted || this.isStale(project, flow)) return;

    if (res.error) {
      this.notice(project, `统筹者调用失败：${res.error}`, 'error');
      if (!res.text.trim()) return;
    }

    const parsed = parseDirectives(res.text);
    const created: PlannedTask[] = [];
    const unknown: string[] = [];

    for (const d of parsed.dispatches) {
      const target = this.getAgentById(project, d.toId);
      if (!target || target.role !== 'executor') {
        unknown.push(`「${d.title}」→ ${d.toId}`);
        continue;
      }
      const task: PlannedTask = {
        id: uid('task'),
        assigneeId: target.id,
        assigneeName: target.name,
        title: d.title,
        instruction: d.instruction,
        status: 'pending',
      };
      project.tasks.push(task);
      created.push(task);
      this.addBusMessage(
        project,
        orchestrator.id,
        orchestrator.name,
        orchestrator.provider,
        target.id,
        target.name,
        'dispatch',
        `【${d.title}】${d.instruction}`
      );
    }
    this.routeSends(project, flow, orchestrator, parsed.sends);

    const body = [
      parsed.cleanText,
      parsed.doneSummary && !parsed.cleanText.includes(parsed.doneSummary)
        ? parsed.doneSummary
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    project.chat.push({
      id: uid('chat'),
      timestamp: new Date().toISOString(),
      sender: 'orchestrator',
      senderName: orchestrator.name,
      content:
        body ||
        (created.length > 0
          ? `已派发 ${created.length} 项任务。`
          : parsed.sends.length > 0
          ? '已向执行者发送消息。'
          : '（没有返回内容）'),
      dispatchedTasks: created.length > 0 ? created : undefined,
    });
    if (unknown.length > 0) {
      this.notice(
        project,
        `以下任务指向不存在的执行者，没有派发：${unknown.join('、')}`,
        'error'
      );
    } else if (expectDispatch && created.length === 0) {
      this.notice(
        project,
        '统筹者这次没有派发任务。可以补充说明后再点「派发执行」。',
        'info'
      );
    }
    this.emitSnapshot();

    if (created.length > 0) {
      await this.executeTasks(project, flow, created);
    } else {
      await this.drainPeerQueue(project, flow);
    }
  }

  private async executeTasks(
    project: StoredProject,
    flow: Flow,
    tasks: PlannedTask[]
  ): Promise<void> {
    const reports = await Promise.all(
      tasks.map((task) => this.executeTask(project, flow, task))
    );
    if (this.isStale(project, flow)) return;

    await this.drainPeerQueue(project, flow);
    if (this.isStale(project, flow)) return;

    project.unreported.push(...reports.filter((r) => r !== null));
    await this.advance(project, flow);
  }

  /** Let the orchestrator decide what comes next, if it is time for that. */
  private async advance(project: StoredProject, flow: Flow): Promise<void> {
    // It judges the round as a whole, so tasks still waiting for quota hold it.
    if (project.tasks.some((t) => t.status === 'paused')) return;
    // If the user stopped every task, they do not want the orchestrator to
    // carry on and hand them out again.
    if (!project.unreported.some((r) => r.status !== 'cancelled')) return;
    if (!this.settings.autoOrchestrate) return;
    if (flow.round >= this.settings.maxCoordinationRounds) {
      this.notice(
        project,
        `已自动推进 ${flow.round} 轮，达到上限后暂停。发送消息可继续。`,
        'info'
      );
      return;
    }
    await this.coordinate(project, flow);
  }

  private async executeTask(
    project: StoredProject,
    flow: Flow,
    task: PlannedTask,
    resumed?: StoredBreakpoint
  ): Promise<TaskReport | null> {
    const agent = this.getAgentById(project, task.assigneeId);
    if (!agent) {
      task.status = 'error';
      task.summary = '执行者已被移除';
      return null;
    }
    const report = (detail: string): TaskReport => ({
      taskId: task.id,
      agentId: agent.id,
      agentName: agent.name,
      title: task.title,
      status: task.status,
      summary: task.summary ?? '',
      detail,
    });
    const files = project.chat
      .slice(-20)
      .flatMap((m) => m.attachments ?? [])
      .slice(-10);

    const res = await this.runAgentTurn(project, agent, flow, {
      label: task.title,
      status: 'running',
      onStart: () => {
        task.status = 'running';
        agent.currentTask = task.title;
      },
      buildPrompt: () =>
        `${buildExecutorPreamble(
          agent,
          project.orchestrator,
          project.executors
        )}\n${resumed ? resumeNote(resumed.partial) : ''}来自统筹者 ${
          project.orchestrator?.name ?? ''
        } 的任务【${task.title}】：\n${task.instruction}\n${this.describeUploads(
          project,
          files,
          true
        )}`.trimEnd(),
      attachments: files,
    });
    if (agent.currentTask === task.title) agent.currentTask = undefined;

    if (res.aborted) {
      task.status = 'cancelled';
      task.summary = '已中止';
      return report('');
    }
    if (res.limit) {
      task.status = 'paused';
      task.summary = '额度用尽，恢复后继续';
      this.pause(project, agent, flow, res, task.title, { kind: 'task', taskId: task.id });
      return null;
    }

    const parsed = parseDirectives(res.text);
    this.routeSends(project, flow, agent, parsed.sends);
    task.status = res.error ? 'error' : 'done';
    task.summary = res.error
      ? clip(res.error, 300)
      : parsed.doneSummary || extractNaturalSummary(parsed.cleanText) || '已完成';

    if (project.orchestrator) {
      this.addBusMessage(
        project,
        agent.id,
        agent.name,
        agent.provider,
        project.orchestrator.id,
        project.orchestrator.name,
        'result',
        `【${task.title}】${res.error ? '失败：' : ''}${task.summary}`
      );
    }
    return report(parsed.cleanText);
  }

  /** Report results to the orchestrator and act on its decision. */
  private async coordinate(
    project: StoredProject,
    flow: Flow,
    resumed?: StoredBreakpoint
  ): Promise<void> {
    const orchestrator = project.orchestrator;
    if (!orchestrator) return;
    flow.round += 1;

    const reports = [...project.unreported];
    const recentPeer = project.bus
      .filter((b) => b.kind === 'peer')
      .slice(-8)
      .map((b) => `- ${b.fromName} → ${b.toName}：${clip(b.content, 400)}`)
      .join('\n');

    const res = await this.runAgentTurn(project, orchestrator, flow, {
      label: `第 ${flow.round} 轮回报`,
      status: 'planning',
      buildPrompt: (fresh) =>
        [
          buildOrchestratorPreamble(
            orchestrator,
            project.executors,
            'coordinate'
          ),
          fresh ? this.historyNote(project, 0) : '',
          resumed ? resumeNote(resumed.partial) : '',
          `第 ${flow.round} 轮执行回报：`,
          this.describeReports(reports),
          recentPeer ? `\n期间 AI 间沟通记录：\n${recentPeer}` : '',
          `\n请统筹下一步：如需继续派发或协调请输出指令；若目标已达成请输出简洁最终总结并附 [[DONE: ...]]。`,
        ]
          .filter(Boolean)
          .join('\n'),
    });
    if (res.limit) {
      flow.round -= 1; // the round has not happened yet
      this.pause(project, orchestrator, flow, res, '汇总执行结果', { kind: 'coordinate' });
      return;
    }
    if (!res.aborted && !res.error) this.markReported(project, reports);
    await this.handleOrchestratorResponse(project, flow, res);
  }

  /** Deliver queued messages between agents, and the replies they lead to. */
  private async drainPeerQueue(
    project: StoredProject,
    flow: Flow
  ): Promise<void> {
    // Bounded, so that two polite agents cannot thank each other forever.
    for (let hop = 1; hop <= 4 && flow.peerQueue.length > 0; hop++) {
      const byTarget = new Map<string, Flow['peerQueue']>();
      for (const item of flow.peerQueue.splice(0)) {
        const list = byTarget.get(item.to.id) ?? [];
        list.push(item);
        byTarget.set(item.to.id, list);
      }

      await Promise.all(
        [...byTarget.values()].map(async (items) => {
          const { to } = items[0];
          const senders = [...new Set(items.map((i) => i.from))];
          await this.deliver(
            project,
            flow,
            to,
            `来自 ${senders.map((f) => f.name).join('、')} 的消息`,
            {
              kind: 'message',
              body: `${items
                .map((i) => `来自伙伴 ${i.from.name} (${i.from.id}) 的消息：\n${i.message}`)
                .join('\n\n')}\n\n请简明处理或回复。`,
              replyTo: senders.map((f) => f.id),
            },
            hop < 4
          );
        })
      );
      if (this.isStale(project, flow)) return;
    }
    flow.peerQueue.length = 0;
  }

  /** Give an executor a message from the bus and put its answer back on it. */
  private async deliver(
    project: StoredProject,
    flow: Flow,
    to: AgentInstance,
    label: string,
    work: Extract<PausedWork, { kind: 'message' }>,
    relay = true,
    resumed?: StoredBreakpoint
  ): Promise<void> {
    const res = await this.runAgentTurn(project, to, flow, {
      label,
      status: 'running',
      buildPrompt: () =>
        `${buildExecutorPreamble(to, project.orchestrator, project.executors)}\n${
          resumed ? resumeNote(resumed.partial) : ''
        }${work.body}`,
    });
    if (res.limit) {
      this.pause(project, to, flow, res, label, work);
      return;
    }
    const fromUser = work.replyTo.includes('user');
    if (res.aborted || (res.error && !fromUser)) return;

    const parsed = parseDirectives(res.text);
    this.routeSends(project, flow, to, parsed.sends, relay);
    const reply = res.error
      ? `失败：${res.error}`
      : parsed.cleanText || (fromUser ? parsed.doneSummary : '');
    // Between agents, an explicit SEND is the answer.
    if (!reply || (!fromUser && parsed.sends.length > 0)) return;
    for (const id of work.replyTo) {
      const target = id === 'user' ? { id, name: '你' } : this.getAgentById(project, id);
      if (!target) continue;
      this.addBusMessage(
        project,
        to.id,
        to.name,
        to.provider,
        target.id,
        target.name,
        fromUser ? 'progress' : 'peer',
        clip(reply, 2000)
      );
    }
  }

  /** Same contract as `sendUserChat`. */
  sendDirectBusMessage(toId: string, content: string): Promise<void> {
    const project = this.getActiveProject();
    const trimmed = content.trim();
    if (!trimmed) throw new UserError('消息不能为空');

    const named = this.getAgentById(project, toId);
    const targets =
      toId === 'all'
        ? [
            ...(project.orchestrator ? [project.orchestrator] : []),
            ...project.executors,
          ]
        : named
        ? [named]
        : [];
    if (targets.length === 0) throw new UserError('没有可接收消息的 AI');

    this.addBusMessage(
      project,
      'user',
      '你',
      'user',
      toId === 'all' ? 'all' : targets[0].id,
      toId === 'all' ? '全体 AI' : targets[0].name,
      'peer',
      trimmed
    );

    return this.withFlow(project, async (flow) => {
      let fromOrchestrator: TurnResult | undefined;

      await Promise.all(
        targets.map(async (target) => {
          const body = `用户通过总线发来消息：\n${trimmed}`;
          if (target.role !== 'orchestrator') {
            await this.deliver(project, flow, target, '来自用户的消息', {
              kind: 'message',
              body,
              replyTo: ['user'],
            });
            return;
          }
          const res = await this.runAgentTurn(project, target, flow, {
            label: '来自用户的消息',
            status: 'planning',
            buildPrompt: (fresh) =>
              [
                buildOrchestratorPreamble(target, project.executors, 'coordinate'),
                fresh ? this.historyNote(project, 0) : '',
                body,
              ]
                .filter(Boolean)
                .join('\n'),
          });
          if (res.aborted) return;
          if (res.limit) {
            this.pause(project, target, flow, res, '来自用户的消息', {
              kind: 'chat',
              text: trimmed,
              dispatch: false,
            });
            return;
          }

          const parsed = parseDirectives(res.text);
          const reply = res.error
            ? `失败：${res.error}`
            : parsed.cleanText || parsed.doneSummary;
          if (reply) {
            this.addBusMessage(
              project,
              target.id,
              target.name,
              target.provider,
              'user',
              '你',
              'progress',
              clip(reply, 2000)
            );
          }
          if (parsed.dispatches.length > 0 || parsed.sends.length > 0) {
            fromOrchestrator = res;
          }
        })
      );
      if (this.isStale(project, flow)) return;

      if (fromOrchestrator) {
        await this.handleOrchestratorResponse(project, flow, fromOrchestrator);
      } else {
        await this.drainPeerQueue(project, flow);
      }
    });
  }

  /** Run a failed or stopped task again. Same contract as `sendUserChat`. */
  retryTask(taskId: string): Promise<void> {
    const project = this.getActiveProject();
    const task = project.tasks.find((t) => t.id === taskId);
    if (!task) throw new UserError('任务不存在');
    if (task.status !== 'error' && task.status !== 'cancelled') {
      throw new UserError('只能重试失败或已中止的任务');
    }
    const agent = this.getAgentById(project, task.assigneeId);
    if (!agent) throw new UserError(`执行者「${task.assigneeName}」已被移除`);

    task.status = 'pending';
    task.summary = undefined;
    task.assigneeName = agent.name;
    // The retry replaces the earlier outcome.
    project.unreported = project.unreported.filter((r) => r.taskId !== taskId);
    return this.withFlow(project, (flow) =>
      this.executeTasks(project, flow, [task])
    );
  }

  // ------------------------------------------------------------ breakpoints

  private toBreakpointView(
    project: StoredProject,
    b: StoredBreakpoint
  ): Breakpoint | undefined {
    const agent = this.everyAgent(project).find((a) => a.id === b.agentId);
    if (!agent) return undefined;
    return {
      id: b.id,
      projectId: project.id,
      projectName: project.name,
      threadId: b.threadId,
      threadKind: project.threads.find((t) => t.id === b.threadId)?.kind,
      agentId: agent.id,
      agentName: agent.name,
      role: agent.role,
      modelName: agent.modelName,
      provider: agent.provider,
      label: b.label,
      message: b.message,
      createdAt: b.createdAt,
      resumeAt: b.resumeAt,
      exact: b.exact,
    };
  }

  /** Keep what a turn was doing when its quota ran out. */
  pause(
    project: StoredProject,
    agent: AgentInstance,
    flow: Flow,
    res: TurnResult,
    label: string,
    work: PausedWork
  ): void {
    const message = res.limit?.message ?? res.error ?? '';
    const stated = res.limit?.resetsAt ?? this.quotaReset(agent);
    const wait =
      flow.attempts < MAX_ATTEMPTS ? guessWait(message, flow.attempts) : undefined;
    agent.status = 'paused';
    agent.progressText = '额度用尽，等待恢复';
    agent.currentTask = undefined;
    project.breakpoints.push({
      id: uid('bp'),
      agentId: agent.id,
      threadId: flow.scope === TEAM ? undefined : flow.scope,
      label,
      message: clip(message, 500),
      createdAt: new Date().toISOString(),
      resumeAt:
        stated ?? (wait === undefined ? undefined : new Date(Date.now() + wait).toISOString()),
      exact: stated !== undefined,
      attempts: flow.attempts + 1,
      round: flow.round,
      partial: res.text.trim() ? clip(visibleText(res.text), 4000) : undefined,
      work,
    });
    void this.refreshQuotas(); // the bars should agree with what just happened
    this.emitSnapshot();
  }

  /** Reset time of an empty quota window that covers this agent. */
  private quotaReset(agent: AgentInstance): string | undefined {
    const times = this.quotas
      .filter((q) => q.backend === agent.backend && q.provider === agent.provider)
      .flatMap((q) => q.windows)
      .filter((w) => w.remainingPercent <= 1 && w.resetsAt)
      .map((w) => parseResetTime(`resets ${w.resetsAt}`))
      .filter((t) => t !== undefined);
    return times.sort().at(-1); // all of them have to be open again
  }

  private dropBreakpoints(
    project: StoredProject,
    match: (b: StoredBreakpoint) => boolean
  ): StoredBreakpoint[] {
    const dropped = project.breakpoints.filter(match);
    project.breakpoints = project.breakpoints.filter((b) => !dropped.includes(b));
    for (const agent of this.everyAgent(project)) {
      if (agent.status !== 'paused' || !dropped.some((b) => b.agentId === agent.id)) continue;
      agent.status = 'idle';
      agent.progressText = '待命中';
    }
    return dropped;
  }

  private findBreakpoint(id: string): [StoredProject, StoredBreakpoint] {
    for (const project of this.projects) {
      const found = project.breakpoints.find((b) => b.id === id);
      if (found) return [project, found];
    }
    throw new UserError('这个断点已经处理过了');
  }

  /**
   * Pick up everything an agent left unfinished, optionally with another model.
   * Same contract as `sendUserChat`.
   */
  resumeBreakpoint(id: string, modelKey?: string): Promise<void> {
    const [project, target] = this.findBreakpoint(id);
    const agent = this.everyAgent(project).find((a) => a.id === target.agentId);
    if (!agent) throw new UserError('对应的 AI 已被移除');
    if (modelKey && modelKey !== agent.modelKey) {
      this.assignModel(agent, this.requireModel(modelKey));
    }
    const all = this.dropBreakpoints(project, (b) => b.agentId === agent.id);
    this.emitSnapshot();
    if (target.threadId) return this.threads.resume(project, target.threadId, all[0]);

    return this.withFlow(project, async (flow) => {
      flow.round = Math.max(...all.map((b) => b.round));
      flow.attempts = Math.max(...all.map((b) => b.attempts));
      const tasks = all.flatMap((b) => {
        const taskId = b.work.kind === 'task' ? b.work.taskId : undefined;
        const task = project.tasks.find((t) => t.id === taskId);
        return task ? [{ task, from: b }] : [];
      });
      for (const { task } of tasks) {
        task.status = 'pending';
        task.summary = undefined;
        task.assigneeName = agent.name;
      }
      const reports = await Promise.all([
        ...tasks.map(({ task, from }) => this.executeTask(project, flow, task, from)),
        ...all.map(async (b) => {
          if (b.work.kind === 'message') {
            await this.deliver(project, flow, agent, b.label, b.work, true, b);
          } else if (b.work.kind === 'chat') {
            await this.runChat(project, flow, b.work, b);
          } else if (b.work.kind === 'coordinate') {
            await this.coordinate(project, flow, b);
          }
          return null;
        }),
      ]);
      if (this.isStale(project, flow)) return;
      await this.drainPeerQueue(project, flow);
      if (this.isStale(project, flow) || tasks.length === 0) return;
      project.unreported.push(...reports.filter((r) => r !== null));
      await this.advance(project, flow);
    });
  }

  /** Give up on what was paused. Same contract as `sendUserChat`. */
  dismissBreakpoint(id: string): Promise<void> {
    const [project, target] = this.findBreakpoint(id);
    const dropped = this.dropBreakpoints(project, (b) => b.agentId === target.agentId);
    const cancelled = this.cancelTasks(project, dropped);
    this.emitSnapshot();
    if (cancelled.length === 0) return Promise.resolve();
    project.unreported.push(...cancelled);
    // The rest of the round may have been waiting for just this.
    return this.withFlow(project, async (flow) => {
      flow.round = target.round;
      await this.advance(project, flow);
    });
  }

  private cancelTasks(project: StoredProject, from: StoredBreakpoint[]): TaskReport[] {
    return from.flatMap((b) => {
      const taskId = b.work.kind === 'task' ? b.work.taskId : undefined;
      const task = project.tasks.find((t) => t.id === taskId);
      if (!task || task.status !== 'paused') return [];
      task.status = 'cancelled';
      task.summary = '额度用尽后已放弃';
      return [
        {
          taskId: task.id,
          agentId: task.assigneeId,
          agentName: task.assigneeName,
          title: task.title,
          status: task.status,
          summary: task.summary,
          detail: '',
        },
      ];
    });
  }

  /** Resume whatever is due. Called on a timer. */
  resumeDue(now = Date.now()): void {
    if (!this.settings.autoResume) return;
    for (const project of this.projects) {
      for (const b of [...project.breakpoints]) {
        if (!b.resumeAt || Date.parse(b.resumeAt) > now) continue;
        // One of the same agent may have taken it along already.
        if (!project.breakpoints.includes(b)) continue;
        try {
          void this.resumeBreakpoint(b.id);
        } catch (err) {
          console.error('[engine] resume failed:', err);
          b.resumeAt = undefined;
        }
      }
    }
  }

  private settleStopped(agent: AgentInstance): void {
    if (!['running', 'planning', 'paused'].includes(agent.status)) return;
    agent.status = 'idle';
    agent.progressText = '已中止';
    agent.progressPercent = 0;
    agent.currentTask = undefined;
    agent.startedAt = undefined;
    agent.liveText = undefined;
    this.pushStream(agent, 'system', '已中止');
  }

  stopAgent(id: string, projectId?: string): void {
    const project = projectId
      ? this.getProjectById(projectId)
      : this.getActiveProject();
    if (!project) return;
    const agent =
      this.everyAgent(project).find((a) => a.id === id) ??
      this.getAgentById(project, id);
    if (!agent) return;

    const key = `${project.id}:${agent.id}`;
    this.epochs.set(key, this.epochOf(key) + 1);
    this.abortControllers.get(key)?.abort();
    for (const t of project.tasks) {
      if (
        t.assigneeId === agent.id &&
        ['running', 'pending', 'paused'].includes(t.status)
      ) {
        t.status = 'cancelled';
        t.summary = '已中止';
      }
    }
    this.settleStopped(agent);
    this.dropBreakpoints(project, (b) => b.agentId === agent.id);
    this.emitSnapshot();
  }

  stopProject(projectId?: string): void {
    const project = projectId
      ? this.getProjectById(projectId)
      : this.getActiveProject();
    if (!project) return;

    this.stopScope(project, TEAM);
    for (const t of project.threads) this.stopScope(project, t.id);
    this.emitSnapshot();
  }

  /** Stop the team or one thread, along with anything it had paused. */
  stopScope(project: StoredProject, scope: string): void {
    // Invalidates its flows, so nothing queued behind the aborted turns runs.
    const key = `${project.id}/${scope}`;
    this.epochs.set(key, this.epochOf(key) + 1);
    const flows = this.flows.get(project.id);
    for (const flow of [...(flows ?? [])]) {
      if (flow.scope === scope) flows!.delete(flow);
    }
    const agents =
      scope === TEAM
        ? [project.orchestrator, ...project.executors]
        : project.threads.find((t) => t.id === scope)?.members ?? [];
    if (scope === TEAM) {
      this.activeLinks = this.activeLinks.filter((l) => l.projectId !== project.id);
    }
    for (const a of agents) if (a) this.stopAgent(a.id, project.id);
  }

  resetSession(): void {
    const project = this.getActiveProject();
    this.stopScope(project, TEAM);
    project.unreported = [];
    project.tasks = [];
    project.bus = [];
    project.chat = [];
    for (const a of [project.orchestrator, ...project.executors]) {
      if (!a) continue;
      a.sessionId = undefined;
      a.status = 'idle';
      a.progressText = '待命中';
      a.progressPercent = 0;
      a.currentTask = undefined;
      a.tokensUsed = { input: 0, output: 0, total: 0 };
      a.stream = [];
    }
    project.updatedAt = new Date().toISOString();
    this.emitSnapshot();
  }
}
