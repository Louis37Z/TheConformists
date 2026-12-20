import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ActiveLink,
  AgentInstance,
  AgentRole,
  AppSettings,
  AppSnapshot,
  BusMessage,
  BusMessageKind,
  ChatMessage,
  ModelOption,
  PlannedTask,
  ProviderId,
  ProviderStatus,
  QuotaBucket,
} from '../../shared/types.js';
import { discoverAll, getAdapter } from '../adapters/registry.js';
import { collectAllQuotas, recordSessionUsage } from '../quota.js';
import { loadSettings, saveSettings } from '../store.js';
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

  private orchestrator: AgentInstance | null = null;
  private executors: AgentInstance[] = [];
  private tasks: PlannedTask[] = [];
  private bus: BusMessage[] = [];
  private chat: ChatMessage[] = [];
  private activeLinks: ActiveLink[] = [];

  private abortControllers = new Map<string, AbortController>();
  private runningAgents = new Set<string>();
  private coordinationRound = 0;
  private pendingPeerQueue: Array<{
    from: AgentInstance;
    to: AgentInstance;
    message: string;
  }> = [];

  constructor() {
    super();
    this.settings = loadSettings();
  }

  async init(): Promise<void> {
    await this.refreshDiscovery();
    await this.refreshQuotas();
    this.seedDefaultRosterIfEmpty();
    this.emitSnapshot();
  }

  private seedDefaultRosterIfEmpty(): void {
    if (this.orchestrator || this.models.length === 0) return;

    // Pick a strong default orchestrator (prefer Orchestrator or Neon or GPT-6.3 or first)
    const orchModel =
      this.models.find((m) => m.modelId.includes('orchestrator')) ||
      this.models.find((m) => m.modelId.includes('neon-high')) ||
      this.models.find((m) => m.backend === 'codex') ||
      this.models[0];

    if (orchModel) {
      this.orchestrator = this.createAgentInstance(
        'orch-1',
        '统筹中枢',
        'orchestrator',
        orchModel
      );
    }

    // Seed up to 3 diverse executors across available providers
    const picked: ModelOption[] = [];
    const preferredChecks: Array<(m: ModelOption) => boolean> = [
      (m) => m.backend === 'codex' && m.modelId.includes('6.3'),
      (m) => m.provider === 'claude' && m.modelId.includes('sonnet'),
      (m) => m.provider === 'deepseek',
      (m) => m.provider === 'gemini' && m.backend === 'agy' && m.key !== orchModel?.key,
    ];

    for (const check of preferredChecks) {
      const found = this.models.find(
        (m) => check(m) && !picked.some((p) => p.key === m.key)
      );
      if (found && picked.length < 3) picked.push(found);
    }

    const defaultNames = ['执行者 A', '执行者 B', '执行者 C'];
    picked.forEach((m, idx) => {
      this.executors.push(
        this.createAgentInstance(
          `exec-${idx + 1}`,
          defaultNames[idx] || `执行者 ${idx + 1}`,
          'executor',
          m
        )
      );
    });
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

  getSnapshot(): AppSnapshot {
    const now = Date.now();
    this.activeLinks = this.activeLinks.filter((l) => now - l.timestamp < 9000);
    return {
      settings: {
        ...this.settings,
        deepseekApiKey: this.settings.deepseekApiKey ? '••••••••' : '',
      },
      providers: this.providers,
      models: this.models,
      quotas: this.quotas,
      orchestrator: this.orchestrator,
      executors: this.executors,
      tasks: this.tasks,
      bus: this.bus.slice(-150),
      chat: this.chat.slice(-100),
      activeLinks: this.activeLinks,
      isRunning: this.runningAgents.size > 0,
      geminiWebMountedDirs: this.geminiWebMountedDirs,
    };
  }

  private emitSnapshot(): void {
    this.emit('snapshot', this.getSnapshot());
    this.persistBusFile();
  }

  private persistBusFile(): void {
    try {
      const dir = path.join(this.settings.workspaceDir, '.conformists');
      if (!fs.existsSync(this.settings.workspaceDir)) return;
      fs.mkdirSync(dir, { recursive: true });
      const payload = {
        updatedAt: new Date().toISOString(),
        orchestrator: this.orchestrator
          ? {
              id: this.orchestrator.id,
              name: this.orchestrator.name,
              model: this.orchestrator.modelName,
              status: this.orchestrator.status,
              progress: this.orchestrator.progressText,
            }
          : null,
        executors: this.executors.map((e) => ({
          id: e.id,
          name: e.name,
          model: e.modelName,
          status: e.status,
          progress: e.progressText,
        })),
        recentMessages: this.bus.slice(-30),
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
    // Keep existing secret if UI sent masked dots
    if (patch.deepseekApiKey === '••••••••') {
      next.deepseekApiKey = this.settings.deepseekApiKey;
    }
    this.settings = next;
    saveSettings(next);
    await this.refreshDiscovery();
    await this.refreshQuotas();
  }

  setOrchestrator(modelKey: string, name?: string): void {
    const model = this.models.find((m) => m.key === modelKey);
    if (!model) throw new Error(`Model not found: ${modelKey}`);
    const prevName = name || this.orchestrator?.name || '统筹中枢';
    this.orchestrator = this.createAgentInstance(
      'orch-1',
      prevName,
      'orchestrator',
      model
    );
    this.emitSnapshot();
  }

  addExecutor(modelKey: string, name?: string, specialty?: string): AgentInstance {
    const model = this.models.find((m) => m.key === modelKey);
    if (!model) throw new Error(`Model not found: ${modelKey}`);
    const idx = this.executors.length + 1;
    const id = `exec-${Date.now().toString(36).slice(-4)}`;
    const agent = this.createAgentInstance(
      id,
      name?.trim() || `执行者 ${idx}`,
      'executor',
      model,
      specialty?.trim() || undefined
    );
    this.executors.push(agent);
    this.emitSnapshot();
    return agent;
  }

  updateExecutor(
    id: string,
    patch: { modelKey?: string; name?: string; specialty?: string }
  ): void {
    const agent = this.executors.find((e) => e.id === id);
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
    this.emitSnapshot();
  }

  removeExecutor(id: string): void {
    this.stopAgent(id);
    this.executors = this.executors.filter((e) => e.id !== id);
    this.emitSnapshot();
  }

  private getAgentById(id: string): AgentInstance | undefined {
    if (this.orchestrator && this.orchestrator.id === id) return this.orchestrator;
    return (
      this.executors.find((e) => e.id === id) ||
      this.executors.find(
        (e) => e.name.toLowerCase() === id.toLowerCase()
      )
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
    this.bus.push(msg);
    if (fromId !== 'system' && toId !== 'system') {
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
    agent: AgentInstance,
    prompt: string,
    statusLabel: 'planning' | 'running'
  ): Promise<{ text: string; error?: string }> {
    const adapter = getAdapter(agent.backend);
    if (!adapter) {
      return { text: '', error: `未找到后端适配器: ${agent.backend}` };
    }

    const controller = new AbortController();
    this.abortControllers.set(agent.id, controller);
    this.runningAgents.add(agent.id);

    const prevStatus = agent.status;
    agent.status = statusLabel;
    agent.progressPercent = Math.max(agent.progressPercent, 10);
    if (agent.progressText === '待命中' || prevStatus === 'idle') {
      agent.progressText =
        statusLabel === 'planning' ? '正在思考与统筹方案…' : '正在启动任务…';
    }
    this.emitSnapshot();

    let liveBuffer = '';
    let lastEmit = 0;

    try {
      const result = await adapter.runTurn({
        modelId: agent.modelId,
        prompt,
        cwd: this.settings.workspaceDir,
        sessionId: agent.sessionId,
        settings: this.settings,
        signal: controller.signal,
        onSessionId: (sid) => {
          agent.sessionId = sid;
        },
        onToolEvent: (toolSummary) => {
          this.pushStream(agent, 'tool', toolSummary);
          agent.progressText = `执行工具：${toolSummary}`;
          agent.progressPercent = Math.min(85, Math.max(agent.progressPercent + 6, 30));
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

          // Live-parse STATUS tags as soon as they close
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
      this.abortControllers.delete(agent.id);
      this.runningAgents.delete(agent.id);
      this.emitSnapshot();
      // Refresh quotas asynchronously after each turn
      this.refreshQuotas().catch(() => {});
    }
  }

  /**
   * User talks directly to the Orchestrator to plan or instruct.
   */
  async sendUserChat(message: string, forceDispatch = false): Promise<void> {
    if (!this.orchestrator) {
      throw new Error('请先选择统筹模型');
    }

    const trimmed = message.trim();
    if (!trimmed) return;

    this.chat.push({
      id: uid('chat'),
      timestamp: new Date().toISOString(),
      sender: 'user',
      senderName: '你',
      content: trimmed,
    });
    this.emitSnapshot();

    this.coordinationRound = 0;
    const mode = forceDispatch ? 'dispatch' : 'chat';
    const preamble = buildOrchestratorPreamble(
      this.orchestrator,
      this.executors,
      mode
    );
    const fullPrompt = `${preamble}\n用户消息：\n${trimmed}`;

    const res = await this.runAgentTurn(this.orchestrator, fullPrompt, 'planning');
    await this.handleOrchestratorResponse(res.text, res.error);
  }

  /**
   * Trigger the Orchestrator to decompose the discussed plan and dispatch tasks to Executors.
   */
  async triggerDispatch(extraNote?: string): Promise<void> {
    if (!this.orchestrator) throw new Error('请先选择统筹模型');
    if (this.executors.length === 0) throw new Error('请至少添加一个执行模型');

    const promptText =
      extraNote?.trim() ||
      '请根据我们刚刚确定的方案，立即拆解任务并派发给最合适的执行者开始执行。';
    await this.sendUserChat(promptText, true);
  }

  private async handleOrchestratorResponse(
    rawText: string,
    error?: string
  ): Promise<void> {
    if (!this.orchestrator) return;

    if (error && !rawText.trim()) {
      this.chat.push({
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
      const target = this.getAgentById(d.toId);
      if (!target || target.role !== 'executor') continue;
      const task: PlannedTask = {
        id: uid('task'),
        assigneeId: target.id,
        assigneeName: target.name,
        title: d.title,
        instruction: d.instruction,
        status: 'pending',
      };
      this.tasks.push(task);
      createdTasks.push(task);
      this.addBusMessage(
        this.orchestrator.id,
        this.orchestrator.name,
        this.orchestrator.provider,
        target.id,
        target.name,
        'dispatch',
        `【${d.title}】${d.instruction}`
      );
    }

    // Queue any direct SEND messages from orchestrator to executors
    for (const s of parsed.sends) {
      const targets =
        s.toId.toLowerCase() === 'all'
          ? this.executors
          : [this.getAgentById(s.toId)].filter(Boolean) as AgentInstance[];
      for (const target of targets) {
        this.addBusMessage(
          this.orchestrator.id,
          this.orchestrator.name,
          this.orchestrator.provider,
          target.id,
          target.name,
          'peer',
          s.message
        );
        this.pendingPeerQueue.push({
          from: this.orchestrator,
          to: target,
          message: s.message,
        });
      }
    }

    this.chat.push({
      id: uid('chat'),
      timestamp: new Date().toISOString(),
      sender: 'orchestrator',
      senderName: this.orchestrator.name,
      content: parsed.cleanText || parsed.doneSummary || rawText,
      dispatchedTasks: createdTasks.length > 0 ? createdTasks : undefined,
    });
    this.emitSnapshot();

    // Execute dispatched tasks in parallel!
    if (createdTasks.length > 0) {
      await this.executeTasks(createdTasks);
    } else if (this.pendingPeerQueue.length > 0) {
      await this.drainPeerQueue();
    }
  }

  private async executeTasks(tasksToRun: PlannedTask[]): Promise<void> {
    if (!this.orchestrator) return;

    const reports: Array<{
      agent: AgentInstance;
      task: PlannedTask;
      summary: string;
      error?: string;
    }> = [];

    await Promise.all(
      tasksToRun.map(async (task) => {
        const agent = this.getAgentById(task.assigneeId);
        if (!agent) return;

        task.status = 'running';
        agent.currentTask = task.title;
        agent.progressPercent = 15;
        agent.progressText = `开始执行：${task.title}`;
        this.emitSnapshot();

        const preamble = buildExecutorPreamble(
          agent,
          this.orchestrator,
          this.executors
        );
        const prompt = `${preamble}\n来自统筹者 ${this.orchestrator!.name} 的任务【${task.title}】：\n${task.instruction}`;

        const res = await this.runAgentTurn(agent, prompt, 'running');
        const parsed = parseDirectives(res.text);

        // Route inter-AI SEND messages emitted by this executor
        for (const s of parsed.sends) {
          const targets =
            s.toId.toLowerCase() === 'all'
              ? [this.orchestrator!, ...this.executors.filter((e) => e.id !== agent.id)]
              : [this.getAgentById(s.toId)].filter(Boolean) as AgentInstance[];
          for (const target of targets) {
            this.addBusMessage(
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
          agent.id,
          agent.name,
          agent.provider,
          this.orchestrator!.id,
          this.orchestrator!.name,
          'result',
          `【${task.title}】${summary}`
        );

        reports.push({ agent, task, summary, error: res.error });
      })
    );

    // Deliver any inter-AI peer messages that were queued during execution
    if (this.pendingPeerQueue.length > 0) {
      await this.drainPeerQueue();
    }

    // Feed execution results back to Orchestrator for autonomous coordination
    if (
      this.settings.autoOrchestrate &&
      this.coordinationRound < this.settings.maxCoordinationRounds &&
      this.orchestrator
    ) {
      this.coordinationRound += 1;
      const summaryBlock = reports
        .map(
          (r) =>
            `- ${r.agent.name} (${r.agent.id}) [${r.task.title}] 状态=${r.task.status}：${r.summary}`
        )
        .join('\n');

      const recentPeer = this.bus
        .slice(-8)
        .filter((b) => b.kind === 'peer')
        .map((b) => `- ${b.fromName} → ${b.toName}：${b.content}`)
        .join('\n');

      const preamble = buildOrchestratorPreamble(
        this.orchestrator,
        this.executors,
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
        this.orchestrator,
        coordPrompt,
        'planning'
      );
      await this.handleOrchestratorResponse(nextRes.text, nextRes.error);
    }
  }

  private async drainPeerQueue(): Promise<void> {
    let safety = 0;
    while (this.pendingPeerQueue.length > 0 && safety < 8) {
      safety += 1;
      const batch = this.pendingPeerQueue.splice(0, this.pendingPeerQueue.length);

      await Promise.all(
        batch.map(async ({ from, to, message }) => {
          const preamble = buildExecutorPreamble(
            to,
            this.orchestrator,
            this.executors
          );
          const prompt = `${preamble}\n来自伙伴 ${from.name} (${from.id}) 的消息：\n${message}\n\n请简明处理或回复。`;
          const res = await this.runAgentTurn(to, prompt, 'running');
          const parsed = parseDirectives(res.text);

          for (const s of parsed.sends) {
            const target = this.getAgentById(s.toId);
            if (target) {
              this.addBusMessage(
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
                  from: to,
                  to: target,
                  message: s.message,
                });
              }
            }
          }

          if (parsed.cleanText && parsed.sends.length === 0) {
            this.addBusMessage(
              to.id,
              to.name,
              to.provider,
              from.id,
              from.name,
              'peer',
              extractNaturalSummary(parsed.cleanText) || parsed.cleanText.slice(0, 140)
            );
          }
        })
      );
    }
  }

  /**
   * Allow the user to inject a direct message to a specific AI or broadcast to all AIs on the bus.
   */
  async sendDirectBusMessage(toId: string, content: string): Promise<void> {
    const trimmed = content.trim();
    if (!trimmed) return;

    const targets =
      toId === 'all'
        ? [
            ...(this.orchestrator ? [this.orchestrator] : []),
            ...this.executors,
          ]
        : [this.getAgentById(toId)].filter(Boolean) as AgentInstance[];

    if (targets.length === 0) return;

    this.addBusMessage(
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
            ? buildOrchestratorPreamble(target, this.executors, 'coordinate')
            : buildExecutorPreamble(target, this.orchestrator, this.executors);
        const res = await this.runAgentTurn(
          target,
          `${preamble}\n用户通过总线发来消息：\n${trimmed}`,
          target.role === 'orchestrator' ? 'planning' : 'running'
        );
        const parsed = parseDirectives(res.text);
        if (parsed.cleanText || parsed.doneSummary) {
          this.addBusMessage(
            target.id,
            target.name,
            target.provider,
            'user',
            '你',
            'progress',
            parsed.doneSummary || extractNaturalSummary(parsed.cleanText) || parsed.cleanText.slice(0, 180)
          );
        }
      })
    );
  }

  stopAgent(id: string): void {
    const ctrl = this.abortControllers.get(id);
    if (ctrl) {
      ctrl.abort();
      this.abortControllers.delete(id);
    }
    const agent = this.getAgentById(id);
    if (agent && (agent.status === 'running' || agent.status === 'planning')) {
      agent.status = 'idle';
      agent.progressText = '已中止';
    }
    this.emitSnapshot();
  }

  stopAll(): void {
    for (const [, ctrl] of this.abortControllers) {
      ctrl.abort();
    }
    this.abortControllers.clear();
    this.pendingPeerQueue = [];
    if (this.orchestrator) {
      this.orchestrator.status = 'idle';
      this.orchestrator.progressText = '已中止';
    }
    for (const e of this.executors) {
      if (e.status === 'running' || e.status === 'planning') {
        e.status = 'idle';
        e.progressText = '已中止';
      }
    }
    this.emitSnapshot();
  }

  resetSession(): void {
    this.stopAll();
    this.tasks = [];
    this.bus = [];
    this.chat = [];
    this.activeLinks = [];
    if (this.orchestrator) {
      this.orchestrator.sessionId = undefined;
      this.orchestrator.status = 'idle';
      this.orchestrator.progressText = '待命中';
      this.orchestrator.progressPercent = 0;
      this.orchestrator.stream = [];
    }
    for (const e of this.executors) {
      e.sessionId = undefined;
      e.status = 'idle';
      e.progressText = '待命中';
      e.progressPercent = 0;
      e.currentTask = undefined;
      e.stream = [];
    }
    this.emitSnapshot();
  }
}
