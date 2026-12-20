import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  ActiveLink,
  AgentInstance,
  AgentRole,
  AppSettings,
  AppSnapshot,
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
} from '../../shared/types.js';
import { discoverAll, getAdapter } from '../adapters/registry.js';
import { collectAllQuotas, recordSessionUsage } from '../quota.js';
import {
  loadProjectsState,
  loadSettings,
  saveProjectsState,
  saveSettings,
  type StoredProject,
} from '../store.js';
import {
  buildExecutorPreamble,
  buildOrchestratorPreamble,
  extractNaturalSummary,
  parseDirectives,
} from './protocol.js';

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export class ConformistsEngine extends EventEmitter {
  private settings: AppSettings;
  private providers: ProviderStatus[] = [];
  private models: ModelOption[] = [];
  private quotas: QuotaBucket[] = [];
  private geminiWebMountedDirs: string[] = [];

  private projects: StoredProject[] = [];
  private activeProjectId = '';
  private activeLinks: ActiveLink[] = [];

  private abortControllers = new Map<string, AbortController>();
  private runningByProject = new Map<string, Set<string>>();
  private coordinationRound = 0;
  private pendingPeerQueue: Array<{
    projectId: string;
    from: AgentInstance;
    to: AgentInstance;
    message: string;
  }> = [];
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    super();
    this.settings = loadSettings();
  }

  async init(): Promise<void> {
    await this.refreshDiscovery();
    await this.refreshQuotas();

    const saved = loadProjectsState();
    if (saved && saved.projects.length > 0) {
      this.projects = saved.projects;
      this.activeProjectId =
        saved.projects.some((p) => p.id === saved.activeProjectId)
          ? saved.activeProjectId
          : saved.projects[0].id;
      const active = this.getActiveProject();
      if (active && active.executionMode === 'local') {
        this.settings.workspaceDir = active.workspaceDir;
      }
    } else {
      const ws = this.settings.workspaceDir || process.cwd();
      const folderName = path.basename(ws) || '默认项目';
      this.createProject({
        name: folderName,
        executionMode: 'local',
        workspaceDir: ws,
      });
    }

    this.emitSnapshot();
  }

  private getActiveProject(): StoredProject {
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

  private schedulePersistProjects(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      saveProjectsState({
        activeProjectId: this.activeProjectId,
        projects: this.projects,
      });
    }, 350);
  }

  private seedDefaultRosterForProject(
    project: StoredProject,
    executionMode: ExecutionMode
  ): void {
    if (this.models.length === 0) return;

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

  private createAgentInstance(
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
    const runningSet = this.runningByProject.get(p.id);
    return {
      id: p.id,
      name: p.name,
      executionMode: p.executionMode,
      workspaceDir: p.workspaceDir,
      cloudConfig: p.cloudConfig,
      agentCount: (p.orchestrator ? 1 : 0) + p.executors.length,
      isRunning: Boolean(runningSet && runningSet.size > 0),
      updatedAt: p.updatedAt,
    };
  }

  getSnapshot(): AppSnapshot {
    const now = Date.now();
    this.activeLinks = this.activeLinks.filter((l) => now - l.timestamp < 9000);
    const active = this.getActiveProject();
    const activeRunning = active
      ? this.runningByProject.get(active.id)
      : undefined;

    return {
      settings: {
        ...this.settings,
        workspaceDir: active?.workspaceDir || this.settings.workspaceDir,
        deepseekApiKey: this.settings.deepseekApiKey ? '••••••••' : '',
      },
      projects: this.projects.map((p) => this.toSummary(p)),
      activeProjectId: active?.id || '',
      activeProject: active ? this.toSummary(active) : null,
      providers: this.providers,
      models: this.models,
      quotas: this.quotas,
      orchestrator: active?.orchestrator || null,
      executors: active?.executors || [],
      tasks: active?.tasks || [],
      bus: active ? active.bus.slice(-150) : [],
      chat: active ? active.chat.slice(-100) : [],
      activeLinks: this.activeLinks,
      isRunning: Boolean(activeRunning && activeRunning.size > 0),
      geminiWebMountedDirs: this.geminiWebMountedDirs,
      platform: process.platform,
    };
  }

  private emitSnapshot(): void {
    this.emit('snapshot', this.getSnapshot());
    this.persistBusFile();
    this.schedulePersistProjects();
  }

  private persistBusFile(): void {
    const active = this.getActiveProject();
    if (!active || active.executionMode !== 'local') return;
    try {
      if (!fs.existsSync(active.workspaceDir)) return;
      const dir = path.join(active.workspaceDir, '.conformists');
      fs.mkdirSync(dir, { recursive: true });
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
  }): ProjectSummary {
    const mode: ExecutionMode = input.executionMode === 'cloud' ? 'cloud' : 'local';
    const ws =
      mode === 'cloud'
        ? input.workspaceDir?.trim() || os.homedir()
        : input.workspaceDir?.trim() || this.settings.workspaceDir || process.cwd();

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
    if (!target) throw new Error('项目不存在');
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
    }
  ): void {
    const target = this.getProjectById(projectId);
    if (!target) return;
    if (patch.name !== undefined && patch.name.trim()) {
      target.name = patch.name.trim();
    }
    if (patch.executionMode !== undefined) {
      target.executionMode = patch.executionMode;
    }
    if (patch.workspaceDir !== undefined && patch.workspaceDir.trim()) {
      target.workspaceDir = patch.workspaceDir.trim();
      if (target.id === this.activeProjectId) {
        this.settings.workspaceDir = target.workspaceDir;
        saveSettings(this.settings);
      }
    }
    if (patch.cloudConfig !== undefined) {
      target.cloudConfig = patch.cloudConfig;
    }
    target.updatedAt = new Date().toISOString();
    this.emitSnapshot();
  }

  deleteProject(projectId: string): void {
    if (this.projects.length <= 1) {
      throw new Error('至少保留一个项目');
    }
    this.stopProject(projectId);
    this.projects = this.projects.filter((p) => p.id !== projectId);
    if (this.activeProjectId === projectId) {
      this.activeProjectId = this.projects[0].id;
    }
    this.emitSnapshot();
  }

  async refreshDiscovery(): Promise<void> {
    const res = await discoverAll(this.settings);
    this.providers = res.providers;
    this.models = res.models;
    this.geminiWebMountedDirs = res.geminiWebMountedDirs;
    this.emitSnapshot();
  }

  async refreshQuotas(): Promise<void> {
    this.quotas = await collectAllQuotas(this.settings);
    this.emitSnapshot();
  }

  async updateSettings(patch: Partial<AppSettings>): Promise<void> {
    const next: AppSettings = {
      ...this.settings,
      ...patch,
      customPaths: {
        ...this.settings.customPaths,
        ...(patch.customPaths || {}),
      },
    };
    if (patch.deepseekApiKey === '••••••••') {
      next.deepseekApiKey = this.settings.deepseekApiKey;
    }
    this.settings = next;
    saveSettings(next);

    const active = this.getActiveProject();
    if (active && patch.workspaceDir?.trim()) {
      active.workspaceDir = patch.workspaceDir.trim();
      active.updatedAt = new Date().toISOString();
    }

    await this.refreshDiscovery();
    await this.refreshQuotas();
  }

  setOrchestrator(modelKey: string, name?: string): void {
    const active = this.getActiveProject();
    const model = this.models.find((m) => m.key === modelKey);
    if (!model) throw new Error(`Model not found: ${modelKey}`);
    const prevName = name || active.orchestrator?.name || '统筹中枢';
    active.orchestrator = this.createAgentInstance(
      'orch-1',
      prevName,
      'orchestrator',
      model
    );
    active.updatedAt = new Date().toISOString();
    this.emitSnapshot();
  }

  addExecutor(modelKey: string, name?: string, specialty?: string): AgentInstance {
    const active = this.getActiveProject();
    const model = this.models.find((m) => m.key === modelKey);
    if (!model) throw new Error(`Model not found: ${modelKey}`);
    const idx = active.executors.length + 1;
    const id = `exec-${Date.now().toString(36).slice(-4)}`;
    const agent = this.createAgentInstance(
      id,
      name?.trim() || `执行者 ${idx}`,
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
    if (!agent) return;
    if (patch.name !== undefined) agent.name = patch.name.trim() || agent.name;
    if (patch.specialty !== undefined)
      agent.specialty = patch.specialty.trim() || undefined;
    if (patch.modelKey && patch.modelKey !== agent.modelKey) {
      const model = this.models.find((m) => m.key === patch.modelKey);
      if (model) {
        agent.modelKey = model.key;
        agent.modelId = model.modelId;
        agent.modelName = model.displayName;
        agent.provider = model.provider;
        agent.backend = model.backend;
        agent.sessionId = undefined;
      }
    }
    active.updatedAt = new Date().toISOString();
    this.emitSnapshot();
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
    if (kind === 'text' && last && last.kind === 'text') {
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
        id: uid('lnk'),
        fromId,
        toId,
        kind,
        timestamp: Date.now(),
      });
    }
    this.emitSnapshot();
    return msg;
  }

  private async runAgentTurn(
    project: StoredProject,
    agent: AgentInstance,
    prompt: string,
    statusLabel: 'planning' | 'running'
  ): Promise<{ text: string; error?: string }> {
    const adapter = getAdapter(agent.backend);
    if (!adapter) {
      return { text: '', error: `未找到后端适配器: ${agent.backend}` };
    }

    const ctrlKey = `${project.id}:${agent.id}`;
    const controller = new AbortController();
    this.abortControllers.set(ctrlKey, controller);

    let runningSet = this.runningByProject.get(project.id);
    if (!runningSet) {
      runningSet = new Set();
      this.runningByProject.set(project.id, runningSet);
    }
    runningSet.add(agent.id);

    const prevStatus = agent.status;
    agent.status = statusLabel;
    agent.progressPercent = Math.max(agent.progressPercent, 10);
    if (agent.progressText === '待命中' || prevStatus === 'idle') {
      agent.progressText =
        statusLabel === 'planning' ? '正在思考与统筹方案…' : '正在启动任务…';
    }
    project.updatedAt = new Date().toISOString();
    this.emitSnapshot();

    let liveBuffer = '';
    let lastEmit = 0;

    try {
      const result = await adapter.runTurn({
        modelId: agent.modelId,
        prompt,
        cwd: project.workspaceDir,
        executionMode: project.executionMode,
        cloudConfig: project.cloudConfig,
        sessionId: agent.sessionId,
        settings: this.settings,
        signal: controller.signal,
        onSessionId: (sid) => {
          agent.sessionId = sid;
        },
        onToolEvent: (toolSummary) => {
          this.pushStream(agent, 'tool', toolSummary);
          agent.progressText = `执行工具：${toolSummary}`;
          agent.progressPercent = Math.min(
            85,
            Math.max(agent.progressPercent + 6, 30)
          );
          this.emitSnapshot();
        },
        onSystemEvent: (sysMsg) => {
          this.pushStream(agent, 'system', sysMsg);
          agent.progressText = sysMsg;
          this.emitSnapshot();
        },
        onTextDelta: (delta) => {
          liveBuffer += delta;
          this.pushStream(agent, 'text', delta);

          const statusMatches = liveBuffer.match(/\[\[STATUS:\s*([^\]]+?)\]\]/gi);
          if (statusMatches && statusMatches.length > 0) {
            const latest = statusMatches[statusMatches.length - 1];
            const parsed = parseDirectives(latest);
            if (parsed.statuses[0]) {
              agent.progressText = parsed.statuses[0].text;
              if (parsed.statuses[0].percent !== undefined) {
                agent.progressPercent = parsed.statuses[0].percent;
              }
            }
          } else {
            const snippet = extractNaturalSummary(liveBuffer);
            if (snippet) {
              agent.progressText = snippet;
            }
          }

          const now = Date.now();
          if (now - lastEmit > 160) {
            lastEmit = now;
            this.emitSnapshot();
          }
        },
      });

      if (result.sessionId) agent.sessionId = result.sessionId;

      if (result.usage) {
        agent.tokensUsed.input += result.usage.inputTokens;
        agent.tokensUsed.output += result.usage.outputTokens;
        agent.tokensUsed.total += result.usage.totalTokens;
        recordSessionUsage(agent.provider, agent.backend, result.usage);
      } else {
        recordSessionUsage(agent.provider, agent.backend);
      }

      if (result.error) {
        agent.status = 'error';
        agent.progressText = result.error.slice(0, 90);
        this.pushStream(agent, 'error', result.error);
      } else {
        const parsed = parseDirectives(result.text);
        if (parsed.statuses.length > 0) {
          const lastSt = parsed.statuses[parsed.statuses.length - 1];
          agent.progressText = lastSt.text;
          if (lastSt.percent !== undefined) {
            agent.progressPercent = lastSt.percent;
          }
        }
        if (parsed.doneSummary) {
          agent.progressText = parsed.doneSummary;
          agent.progressPercent = 100;
        } else if (parsed.cleanText) {
          agent.progressText =
            extractNaturalSummary(parsed.cleanText) || agent.progressText;
          agent.progressPercent = 100;
        }
        agent.status = 'done';
      }

      return { text: result.text, error: result.error };
    } finally {
      this.abortControllers.delete(ctrlKey);
      runningSet.delete(agent.id);
      this.emitSnapshot();
      this.refreshQuotas().catch(() => {});
    }
  }

  async sendUserChat(message: string, forceDispatch = false): Promise<void> {
    const project = this.getActiveProject();
    if (!project.orchestrator) {
      throw new Error('请先选择统筹模型');
    }

    const trimmed = message.trim();
    if (!trimmed) return;

    project.chat.push({
      id: uid('chat'),
      timestamp: new Date().toISOString(),
      sender: 'user',
      senderName: '你',
      content: trimmed,
    });
    project.updatedAt = new Date().toISOString();
    this.emitSnapshot();

    this.coordinationRound = 0;
    const mode = forceDispatch ? 'dispatch' : 'chat';
    const preamble = buildOrchestratorPreamble(
      project.orchestrator,
      project.executors,
      mode
    );
    const envNote =
      project.executionMode === 'cloud'
        ? `[环境: 云端模式]`
        : `[工作区: ${project.workspaceDir}]`;
    const fullPrompt = `${preamble}\n${envNote}\n用户消息：\n${trimmed}`;

    const res = await this.runAgentTurn(
      project,
      project.orchestrator,
      fullPrompt,
      'planning'
    );
    await this.handleOrchestratorResponse(project, res.text, res.error);
  }

  async triggerDispatch(extraNote?: string): Promise<void> {
    const project = this.getActiveProject();
    if (!project.orchestrator) throw new Error('请先选择统筹模型');
    if (project.executors.length === 0) throw new Error('请至少添加一个执行模型');

    const promptText =
      extraNote?.trim() ||
      '请根据已确定的方案，立即拆解任务并派发给对应执行者开始执行。';
    await this.sendUserChat(promptText, true);
  }

  private async handleOrchestratorResponse(
    project: StoredProject,
    rawText: string,
    error?: string
  ): Promise<void> {
    if (!project.orchestrator) return;

    if (error && !rawText.trim()) {
      project.chat.push({
        id: uid('chat'),
        timestamp: new Date().toISOString(),
        sender: 'system',
        senderName: '系统',
        content: `统筹者调用失败：${error}`,
      });
      this.emitSnapshot();
      return;
    }

    const parsed = parseDirectives(rawText);
    const createdTasks: PlannedTask[] = [];

    for (const d of parsed.dispatches) {
      const target = this.getAgentById(project, d.toId);
      if (!target || target.role !== 'executor') continue;
      const task: PlannedTask = {
        id: uid('task'),
        assigneeId: target.id,
        assigneeName: target.name,
        title: d.title,
        instruction: d.instruction,
        status: 'pending',
      };
      project.tasks.push(task);
      createdTasks.push(task);
      this.addBusMessage(
        project,
        project.orchestrator.id,
        project.orchestrator.name,
        project.orchestrator.provider,
        target.id,
        target.name,
        'dispatch',
        `【${d.title}】${d.instruction}`
      );
    }

    for (const s of parsed.sends) {
      const targets =
        s.toId.toLowerCase() === 'all'
          ? project.executors
          : ([this.getAgentById(project, s.toId)].filter(
              Boolean
            ) as AgentInstance[]);
      for (const target of targets) {
        this.addBusMessage(
          project,
          project.orchestrator.id,
          project.orchestrator.name,
          project.orchestrator.provider,
          target.id,
          target.name,
          'peer',
          s.message
        );
        this.pendingPeerQueue.push({
          projectId: project.id,
          from: project.orchestrator,
          to: target,
          message: s.message,
        });
      }
    }

    project.chat.push({
      id: uid('chat'),
      timestamp: new Date().toISOString(),
      sender: 'orchestrator',
      senderName: project.orchestrator.name,
      content: parsed.cleanText || parsed.doneSummary || rawText,
      dispatchedTasks: createdTasks.length > 0 ? createdTasks : undefined,
    });
    this.emitSnapshot();

    if (createdTasks.length > 0) {
      await this.executeTasks(project, createdTasks);
    } else if (this.pendingPeerQueue.some((q) => q.projectId === project.id)) {
      await this.drainPeerQueue(project);
    }
  }

  private async executeTasks(
    project: StoredProject,
    tasksToRun: PlannedTask[]
  ): Promise<void> {
    if (!project.orchestrator) return;

    const reports: Array<{
      agent: AgentInstance;
      task: PlannedTask;
      summary: string;
      error?: string;
    }> = [];

    await Promise.all(
      tasksToRun.map(async (task) => {
        const agent = this.getAgentById(project, task.assigneeId);
        if (!agent) return;

        task.status = 'running';
        agent.currentTask = task.title;
        agent.progressPercent = 15;
        agent.progressText = `开始执行：${task.title}`;
        this.emitSnapshot();

        const preamble = buildExecutorPreamble(
          agent,
          project.orchestrator,
          project.executors
        );
        const prompt = `${preamble}\n来自统筹者 ${project.orchestrator!.name} 的任务【${task.title}】：\n${task.instruction}`;

        const res = await this.runAgentTurn(project, agent, prompt, 'running');
        const parsed = parseDirectives(res.text);

        for (const s of parsed.sends) {
          const targets =
            s.toId.toLowerCase() === 'all'
              ? [
                  project.orchestrator!,
                  ...project.executors.filter((e) => e.id !== agent.id),
                ]
              : ([this.getAgentById(project, s.toId)].filter(
                  Boolean
                ) as AgentInstance[]);
          for (const target of targets) {
            this.addBusMessage(
              project,
              agent.id,
              agent.name,
              agent.provider,
              target.id,
              target.name,
              'peer',
              s.message
            );
            if (target.role === 'executor') {
              this.pendingPeerQueue.push({
                projectId: project.id,
                from: agent,
                to: target,
                message: s.message,
              });
            }
          }
        }

        const summary =
          parsed.doneSummary ||
          extractNaturalSummary(parsed.cleanText) ||
          (res.error ? `失败：${res.error}` : '已完成');

        task.status = res.error ? 'error' : 'done';
        task.summary = summary;
        agent.currentTask = undefined;

        this.addBusMessage(
          project,
          agent.id,
          agent.name,
          agent.provider,
          project.orchestrator!.id,
          project.orchestrator!.name,
          'result',
          `【${task.title}】${summary}`
        );

        reports.push({ agent, task, summary, error: res.error });
      })
    );

    if (this.pendingPeerQueue.some((q) => q.projectId === project.id)) {
      await this.drainPeerQueue(project);
    }

    if (
      this.settings.autoOrchestrate &&
      this.coordinationRound < this.settings.maxCoordinationRounds &&
      project.orchestrator
    ) {
      this.coordinationRound += 1;
      const summaryBlock = reports
        .map(
          (r) =>
            `- ${r.agent.name} (${r.agent.id}) [${r.task.title}] 状态=${r.task.status}：${r.summary}`
        )
        .join('\n');

      const recentPeer = project.bus
        .slice(-8)
        .filter((b) => b.kind === 'peer')
        .map((b) => `- ${b.fromName} → ${b.toName}：${b.content}`)
        .join('\n');

      const preamble = buildOrchestratorPreamble(
        project.orchestrator,
        project.executors,
        'coordinate'
      );
      const coordPrompt = [
        preamble,
        `第 ${this.coordinationRound} 轮执行回报：`,
        summaryBlock,
        recentPeer ? `\n期间 AI 间沟通记录：\n${recentPeer}` : '',
        `\n请统筹下一步：如需继续派发或协调请输出指令；若目标已达成请输出简洁最终总结并附 [[DONE: ...]]。`,
      ].join('\n');

      const nextRes = await this.runAgentTurn(
        project,
        project.orchestrator,
        coordPrompt,
        'planning'
      );
      await this.handleOrchestratorResponse(project, nextRes.text, nextRes.error);
    }
  }

  private async drainPeerQueue(project: StoredProject): Promise<void> {
    let safety = 0;
    while (
      this.pendingPeerQueue.some((q) => q.projectId === project.id) &&
      safety < 8
    ) {
      safety += 1;
      const batch = this.pendingPeerQueue.filter(
        (q) => q.projectId === project.id
      );
      this.pendingPeerQueue = this.pendingPeerQueue.filter(
        (q) => q.projectId !== project.id
      );

      await Promise.all(
        batch.map(async ({ from, to, message }) => {
          const preamble = buildExecutorPreamble(
            to,
            project.orchestrator,
            project.executors
          );
          const prompt = `${preamble}\n来自伙伴 ${from.name} (${from.id}) 的消息：\n${message}\n\n请简明处理或回复。`;
          const res = await this.runAgentTurn(project, to, prompt, 'running');
          const parsed = parseDirectives(res.text);

          for (const s of parsed.sends) {
            const target = this.getAgentById(project, s.toId);
            if (target) {
              this.addBusMessage(
                project,
                to.id,
                to.name,
                to.provider,
                target.id,
                target.name,
                'peer',
                s.message
              );
              if (target.role === 'executor' && safety < 4) {
                this.pendingPeerQueue.push({
                  projectId: project.id,
                  from: to,
                  to: target,
                  message: s.message,
                });
              }
            }
          }

          if (parsed.cleanText && parsed.sends.length === 0) {
            this.addBusMessage(
              project,
              to.id,
              to.name,
              to.provider,
              from.id,
              from.name,
              'peer',
              extractNaturalSummary(parsed.cleanText) ||
                parsed.cleanText.slice(0, 140)
            );
          }
        })
      );
    }
  }

  async sendDirectBusMessage(toId: string, content: string): Promise<void> {
    const project = this.getActiveProject();
    const trimmed = content.trim();
    if (!trimmed) return;

    const targets =
      toId === 'all'
        ? [
            ...(project.orchestrator ? [project.orchestrator] : []),
            ...project.executors,
          ]
        : ([this.getAgentById(project, toId)].filter(
            Boolean
          ) as AgentInstance[]);

    if (targets.length === 0) return;

    this.addBusMessage(
      project,
      'user',
      '你',
      'user',
      toId,
      toId === 'all' ? '全体 AI' : targets[0].name,
      'peer',
      trimmed
    );

    await Promise.all(
      targets.map(async (target) => {
        const preamble =
          target.role === 'orchestrator'
            ? buildOrchestratorPreamble(target, project.executors, 'coordinate')
            : buildExecutorPreamble(
                target,
                project.orchestrator,
                project.executors
              );
        const res = await this.runAgentTurn(
          project,
          target,
          `${preamble}\n用户通过总线发来消息：\n${trimmed}`,
          target.role === 'orchestrator' ? 'planning' : 'running'
        );
        const parsed = parseDirectives(res.text);
        if (parsed.cleanText || parsed.doneSummary) {
          this.addBusMessage(
            project,
            target.id,
            target.name,
            target.provider,
            'user',
            '你',
            'progress',
            parsed.doneSummary ||
              extractNaturalSummary(parsed.cleanText) ||
              parsed.cleanText.slice(0, 180)
          );
        }
      })
    );
  }

  stopAgent(id: string, projectId?: string): void {
    const project = projectId
      ? this.getProjectById(projectId)
      : this.getActiveProject();
    if (!project) return;
    const ctrlKey = `${project.id}:${id}`;
    const ctrl = this.abortControllers.get(ctrlKey);
    if (ctrl) {
      ctrl.abort();
      this.abortControllers.delete(ctrlKey);
    }
    const agent = this.getAgentById(project, id);
    if (agent && (agent.status === 'running' || agent.status === 'planning')) {
      agent.status = 'idle';
      agent.progressText = '已中止';
    }
    this.emitSnapshot();
  }

  stopProject(projectId?: string): void {
    const project = projectId
      ? this.getProjectById(projectId)
      : this.getActiveProject();
    if (!project) return;

    for (const [k, ctrl] of this.abortControllers.entries()) {
      if (k.startsWith(`${project.id}:`)) {
        ctrl.abort();
        this.abortControllers.delete(k);
      }
    }
    this.pendingPeerQueue = this.pendingPeerQueue.filter(
      (q) => q.projectId !== project.id
    );
    if (project.orchestrator) {
      project.orchestrator.status = 'idle';
      project.orchestrator.progressText = '已中止';
    }
    for (const e of project.executors) {
      if (e.status === 'running' || e.status === 'planning') {
        e.status = 'idle';
        e.progressText = '已中止';
      }
    }
    this.emitSnapshot();
  }

  resetSession(): void {
    const project = this.getActiveProject();
    this.stopProject(project.id);
    project.tasks = [];
    project.bus = [];
    project.chat = [];
    this.activeLinks = [];
    if (project.orchestrator) {
      project.orchestrator.sessionId = undefined;
      project.orchestrator.status = 'idle';
      project.orchestrator.progressText = '待命中';
      project.orchestrator.progressPercent = 0;
      project.orchestrator.stream = [];
    }
    for (const e of project.executors) {
      e.sessionId = undefined;
      e.status = 'idle';
      e.progressText = '待命中';
      e.progressPercent = 0;
      e.currentTask = undefined;
      e.stream = [];
    }
    project.updatedAt = new Date().toISOString();
    this.emitSnapshot();
  }
}
