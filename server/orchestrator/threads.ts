/**
 * Conversations outside the team: a chat with one model, and rooms in which
 * several models talk to each other while the user drops in.
 */
import type {
  AgentInstance,
  Attachment,
  Thread,
  ThreadKind,
  ThreadMessage,
} from '../../shared/types.js';
import type { StoredBreakpoint, StoredProject } from '../store.js';
import {
  clip,
  resumeNote,
  uid,
  UserError,
  type ConformistsEngine,
  type Flow,
} from './engine.js';
import { visibleText } from './protocol.js';

export const DEFAULT_MAX_TURNS = 20;
const HISTORY_MESSAGES = 40;
const PASS = /^\s*\[\[?\s*PASS\s*\]?\]\s*$/i;

/** Members named with @ in a text, in order. Longer names win over their prefixes. */
export function mentionsIn(
  text: string,
  members: Array<{ id: string; name: string }>
): string[] {
  if (/@(所有人|全体|all\b)/i.test(text)) return members.map((m) => m.id);
  const byLength = [...members].sort((a, b) => b.name.length - a.name.length);
  const found: string[] = [];
  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    const rest = text.slice(at + 1).toLowerCase();
    const hit = byLength.find((m) => rest.startsWith(m.name.toLowerCase()));
    if (hit && !found.includes(hit.id)) found.push(hit.id);
  }
  return found;
}

/**
 * Who speaks next. Someone named with @ goes first and otherwise it is whoever
 * has been silent longest, so two members naming each other cannot shut the
 * rest out for long.
 */
export function nextSpeaker(thread: Thread, available: AgentInstance[]): AgentInstance | undefined {
  const spoken = thread.messages.filter((m) => m.senderId !== 'system');
  const last = spoken.at(-1)?.senderId;
  const candidates = available.filter((m) => m.id !== last);
  const silence = (m: AgentInstance) => {
    const at = spoken.findLastIndex((x) => x.senderId === m.id);
    return at === -1 ? Infinity : spoken.length - at;
  };
  const neglected = candidates.find(
    (m) => Number.isFinite(silence(m)) && silence(m) > thread.members.length * 2
  );
  if (neglected) return neglected;
  const named = thread.queue.find((id) => candidates.some((m) => m.id === id));
  if (named) return candidates.find((m) => m.id === named);
  return candidates.reduce<AgentInstance | undefined>(
    (best, m) => (!best || silence(m) > silence(best) ? m : best),
    undefined
  );
}

export class ThreadManager {
  /** Rooms whose loop will still look for new messages before it ends. */
  private looping = new Map<string, symbol>();
  /** AI messages since the user last spoke or pressed continue. */
  private turns = new Map<string, number>();

  constructor(private engine: ConformistsEngine) {}

  private find(id: string): [StoredProject, Thread] {
    const project = this.engine.getActiveProject();
    const thread = project.threads.find((t) => t.id === id);
    if (!thread) throw new UserError('这个对话不存在');
    return [project, thread];
  }

  private touch(project: StoredProject, thread: Thread): void {
    thread.updatedAt = project.updatedAt = new Date().toISOString();
    this.engine.emitSnapshot();
  }

  private newMember(
    thread: Pick<Thread, 'id' | 'members' | 'kind'>,
    input: { modelKey: string; name?: string; specialty?: string }
  ): AgentInstance {
    const model = this.engine.requireModel(input.modelKey);
    const taken = new Set(thread.members.map((m) => m.name));
    const wanted = input.name?.trim().replace(/[@\s]+/g, '') || model.displayName.replace(/[@\s]+/g, '-');
    let name = wanted;
    for (let n = 2; taken.has(name); n++) name = `${wanted}-${n}`;
    return this.engine.createAgentInstance(
      uid(thread.id),
      name,
      'member',
      model,
      input.specialty?.trim() || undefined
    );
  }

  create(input: {
    kind: ThreadKind;
    title?: string;
    members: Array<{ modelKey: string; name?: string; specialty?: string }>;
    maxTurns?: number;
  }): Thread {
    const project = this.engine.getActiveProject();
    if (input.kind === 'direct' ? input.members.length !== 1 : input.members.length < 2) {
      throw new UserError(
        input.kind === 'direct' ? '请选择一个模型' : '聊天室至少需要两位成员'
      );
    }
    if (input.members.length > 8) throw new UserError('聊天室最多 8 位成员');
    const now = new Date().toISOString();
    const thread: Thread = {
      id: uid('th'),
      kind: input.kind,
      title: input.title?.trim() || '',
      members: [],
      messages: [],
      maxTurns: this.checkMaxTurns(input.maxTurns ?? DEFAULT_MAX_TURNS),
      queue: [],
      createdAt: now,
      updatedAt: now,
    };
    for (const m of input.members) thread.members.push(this.newMember(thread, m));
    project.threads.push(thread);
    project.activeThreads[thread.kind] = thread.id;
    this.touch(project, thread);
    return thread;
  }

  private checkMaxTurns(value: unknown): number {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n) || n < 1 || n > 200) {
      throw new UserError('连续发言条数需在 1 到 200 之间');
    }
    return n;
  }

  select(id: string): void {
    const [project, thread] = this.find(id);
    project.activeThreads[thread.kind] = id;
    this.engine.emitSnapshot();
  }

  update(id: string, patch: { title?: unknown; maxTurns?: unknown }): void {
    const [project, thread] = this.find(id);
    if (patch.maxTurns !== undefined) thread.maxTurns = this.checkMaxTurns(patch.maxTurns);
    if (typeof patch.title === 'string') thread.title = patch.title.trim();
    this.touch(project, thread);
  }

  remove(id: string): void {
    const [project, thread] = this.find(id);
    this.engine.stopScope(project, id);
    const at = project.threads.indexOf(thread);
    project.threads.splice(at, 1);
    if (project.activeThreads[thread.kind] === id) {
      const rest = project.threads.filter((t) => t.kind === thread.kind);
      project.activeThreads[thread.kind] = (
        project.threads.slice(at).find((t) => t.kind === thread.kind) ?? rest.at(-1)
      )?.id;
    }
    this.engine.emitSnapshot();
  }

  addMember(id: string, input: { modelKey: string; name?: string; specialty?: string }): void {
    const [project, thread] = this.find(id);
    if (thread.kind !== 'room') throw new UserError('只有聊天室可以添加成员');
    if (thread.members.length >= 8) throw new UserError('聊天室最多 8 位成员');
    const member = this.newMember(thread, input);
    thread.members.push(member);
    this.say(project, thread, `${member.name}（${member.modelName}）加入了聊天室`);
  }

  updateMember(
    id: string,
    memberId: string,
    patch: { modelKey?: string; name?: string; specialty?: string }
  ): void {
    const [project, thread] = this.find(id);
    const member = thread.members.find((m) => m.id === memberId);
    if (!member) throw new UserError('成员不存在');
    if (patch.modelKey && patch.modelKey !== member.modelKey) {
      const model = this.engine.requireModel(patch.modelKey);
      if (this.engine.isBusy(project, member.id)) {
        throw new UserError('它正在回复，请先停止再更换模型');
      }
      this.engine.assignModel(member, model);
      if (thread.kind === 'direct') member.name = model.displayName;
      if (thread.messages.length > 0) {
        this.say(
          project,
          thread,
          thread.kind === 'direct'
            ? `已切换到 ${model.displayName}，它会看到此前的对话`
            : `${member.name} 换成了 ${model.displayName}`
        );
      }
    }
    if (typeof patch.name === 'string' && patch.name.trim()) {
      const name = patch.name.trim().replace(/[@\s]+/g, '');
      if (thread.members.some((m) => m !== member && m.name === name)) {
        throw new UserError(`已经有成员叫「${name}」`);
      }
      if (name) member.name = name;
    }
    if (typeof patch.specialty === 'string') {
      const persona = patch.specialty.trim() || undefined;
      // It is only told who it is at the start of a session.
      if (persona !== member.specialty) member.sessionId = undefined;
      member.specialty = persona;
    }
    this.touch(project, thread);
  }

  removeMember(id: string, memberId: string): void {
    const [project, thread] = this.find(id);
    const member = thread.members.find((m) => m.id === memberId);
    if (!member) throw new UserError('成员不存在');
    if (thread.members.length <= 2) throw new UserError('聊天室至少需要两位成员');
    this.engine.stopAgent(member.id, project.id);
    thread.members = thread.members.filter((m) => m !== member);
    thread.queue = thread.queue.filter((x) => x !== member.id);
    this.say(project, thread, `${member.name} 离开了聊天室`);
  }

  private push(project: StoredProject, thread: Thread, m: Omit<ThreadMessage, 'id' | 'timestamp'>): void {
    thread.messages.push({ id: uid('msg'), timestamp: new Date().toISOString(), ...m });
    if (thread.messages.length > 400) thread.messages.splice(0, 100);
    this.touch(project, thread);
  }

  private say(
    project: StoredProject,
    thread: Thread,
    content: string,
    level: 'info' | 'error' = 'info'
  ): void {
    this.push(project, thread, { senderId: 'system', senderName: '系统', content, level });
  }

  /**
   * A message from the user. Allowed at any moment in a room: whoever is
   * speaking finishes, and the next one already answers it.
   */
  send(id: string, text: string, attachments: Attachment[] = []): Promise<void> {
    const [project, thread] = this.find(id);
    const content = text.trim() || (attachments.length > 0 ? '请查看附件。' : '');
    if (!content) throw new UserError('消息不能为空');
    if (thread.kind === 'direct' && this.engine.isRunning(project.id, thread.id)) {
      throw new UserError('它还在回复，请等它说完或先停止');
    }
    if (!thread.title) thread.title = clip(content.split('\n')[0], 24);
    this.push(project, thread, {
      senderId: 'user',
      senderName: '你',
      content,
      attachments: attachments.length > 0 ? attachments : undefined,
    });
    if (thread.kind === 'direct') {
      // Writing on takes the place of what was paused; the model gets both.
      this.engine.stopScope(project, thread.id);
      return this.engine.withFlow(project, (flow) => this.reply(project, thread, flow), thread.id);
    }
    thread.queue = mentionsIn(content, thread.members);
    return this.startRoom(project, thread);
  }

  /** Let a room go on without a new message. */
  start(id: string): Promise<void> {
    const [project, thread] = this.find(id);
    if (thread.kind !== 'room') throw new UserError('只有聊天室可以继续');
    if (!thread.messages.some((m) => m.senderId !== 'system')) {
      throw new UserError('先说点什么，给大家一个话题');
    }
    return this.startRoom(project, thread);
  }

  stop(id: string): void {
    const [project, thread] = this.find(id);
    thread.stalled = false;
    this.engine.stopScope(project, id);
    this.looping.delete(id);
    this.engine.emitSnapshot();
  }

  /** Pick up after a pause; called by the engine once the breakpoint is gone. */
  resume(project: StoredProject, threadId: string, from: StoredBreakpoint): Promise<void> {
    const thread = project.threads.find((t) => t.id === threadId);
    if (!thread) return Promise.resolve();
    if (thread.kind === 'direct') {
      return this.engine.withFlow(
        project,
        (flow) => {
          flow.attempts = from.attempts;
          return this.reply(project, thread, flow, from);
        },
        thread.id
      );
    }
    // In a room that went on without this member there is nothing to restart.
    return thread.stalled
      ? this.startRoom(project, thread, from.attempts)
      : Promise.resolve();
  }

  /** The conversation since `sinceId`, or its recent part. */
  private transcript(
    project: StoredProject,
    thread: Thread,
    self: AgentInstance,
    sinceId?: string
  ): string {
    const at = sinceId ? thread.messages.findIndex((m) => m.id === sinceId) : -1;
    return thread.messages
      .slice(at + 1)
      .slice(-HISTORY_MESSAGES)
      .filter((m) => m.senderId !== 'system' && !(at !== -1 && m.senderId === self.id))
      .map((m) => {
        const files = this.engine.describeUploads(project, m.attachments);
        const who =
          m.senderId === 'user' ? '用户' : m.senderId === self.id ? `${m.senderName}（你）` : m.senderName;
        return `${who}：${clip(m.content, 8000)}${files ? `\n${files}` : ''}`;
      })
      .join('\n\n');
  }

  /** The user's messages the model has not answered yet. */
  private unanswered(thread: Thread): ThreadMessage[] {
    const last = thread.messages.findLastIndex(
      (m) => m.senderId !== 'user' && m.senderId !== 'system'
    );
    return thread.messages.slice(last + 1).filter((m) => m.senderId === 'user');
  }

  private async reply(
    project: StoredProject,
    thread: Thread,
    flow: Flow,
    resumed?: StoredBreakpoint
  ): Promise<void> {
    const [member] = thread.members;
    const open = this.unanswered(thread);
    const attachments = open.flatMap((m) => m.attachments ?? []);
    const res = await this.engine.runAgentTurn(project, member, flow, {
      label: '回复用户',
      status: 'running',
      attachments,
      buildPrompt: (fresh) => {
        const history = thread.messages.filter((m) => m.senderId !== 'system' && !open.includes(m));
        const before =
          fresh && history.length > 0
            ? `此前的对话（供参考，不必复述）：\n${history
                .slice(-HISTORY_MESSAGES)
                .map((m) => `${m.senderId === 'user' ? '用户' : m.modelName ?? 'AI'}：${clip(m.content, 4000)}`)
                .join('\n\n')}\n\n---\n`
            : '';
        return [
          fresh && member.specialty ? `你的角色设定：${member.specialty}\n` : '',
          before,
          resumed ? resumeNote(resumed.partial) : '',
          open.map((m) => m.content).join('\n\n'),
          this.engine.describeUploads(project, attachments),
        ]
          .filter(Boolean)
          .join('\n');
      },
    });
    if (res.limit) {
      this.engine.pause(project, member, flow, res, '回复用户', { kind: 'thread' });
      return;
    }
    this.record(project, thread, member, res.text, Boolean(res.aborted));
    if (res.error && !res.aborted) {
      this.say(project, thread, `调用失败：${res.error}`, 'error');
    }
  }

  private record(
    project: StoredProject,
    thread: Thread,
    member: AgentInstance,
    raw: string,
    interrupted: boolean
  ): void {
    let content = visibleText(raw);
    // Models like to sign what they say, although the name is shown already.
    for (const sign of [`${member.name}：`, `${member.name}:`, `**${member.name}**：`]) {
      if (content.startsWith(sign)) content = content.slice(sign.length).trimStart();
    }
    if (!content || !project.threads.includes(thread)) return;
    this.push(project, thread, {
      senderId: member.id,
      senderName: member.name,
      provider: member.provider,
      modelName: member.modelName,
      content,
      interrupted: interrupted || undefined,
    });
  }

  private roomPrompt(project: StoredProject, thread: Thread, self: AgentInstance, fresh: boolean): string {
    const news = this.transcript(project, thread, self, fresh ? undefined : self.seenMessageId);
    if (!fresh) {
      return `${news || '（没有新消息）'}\n\n轮到你（${self.name}）发言。没有新的内容要补充就只回复 [[PASS]]。`;
    }
    const others = thread.members
      .filter((m) => m !== self)
      .map((m) => `${m.name}（${m.modelName}${m.specialty ? `，${m.specialty}` : ''}）`)
      .join('、');
    return [
      `你正在一个多人聊天室里，名字是「${self.name}」。其他成员：${others}，还有随时可能插话的用户。`,
      self.specialty ? `你的角色设定：${self.specialty}` : '',
      '聊天规则：',
      '- 像真人群聊一样说话：一次只说一两个要点，通常几句话，不写长文、不列大纲，除非用户要求。',
      '- 接着别人的话说：可以赞同、反驳、追问或换个角度，不要重复已经说过的内容，也不要一味附和。',
      '- 只以自己的身份发言，不替别人说话，不在开头写自己的名字。',
      '- 想让某人回应就写 @名字。用户说了话要优先回应。',
      '- 这里只聊天：可以查看资料，但不要修改文件或运行会改动环境的命令。',
      '- 没有新的内容要补充时，只回复 [[PASS]]。',
      '',
      '到目前为止的聊天：',
      news,
      '',
      `轮到你（${self.name}）发言。`,
    ]
      .filter((line, i, all) => line || all[i - 1])
      .join('\n');
  }

  private startRoom(project: StoredProject, thread: Thread, attempts = 0): Promise<void> {
    this.turns.set(thread.id, 0);
    thread.stalled = false;
    if (this.looping.has(thread.id)) return Promise.resolve(); // it will see the message
    const token = Symbol(thread.id);
    this.looping.set(thread.id, token);
    return this.engine.withFlow(
      project,
      async (flow) => {
        flow.attempts = attempts;
        try {
          await this.talk(project, thread, flow);
        } finally {
          // A stopped room may have been started again meanwhile.
          if (this.looping.get(thread.id) === token) this.looping.delete(thread.id);
        }
      },
      thread.id
    );
  }

  private async talk(project: StoredProject, thread: Thread, flow: Flow): Promise<void> {
    const failed = new Set<string>();
    /** Had nothing to add since the last thing that was said */
    const passed = new Set<string>();
    let lastSeen = '';
    /** End the loop. Synchronous with the decision, so no message slips between. */
    const end = (note: string, level: 'info' | 'error' = 'info') => {
      this.looping.delete(thread.id);
      this.say(project, thread, note, level);
    };

    while (!this.engine.isStale(project, flow)) {
      const newest = thread.messages.findLast((m) => m.senderId === 'user')?.id ?? '';
      if (newest !== lastSeen) {
        lastSeen = newest;
        passed.clear();
        failed.clear();
      }
      if ((this.turns.get(thread.id) ?? 0) >= thread.maxTurns) {
        return end(`已连续聊了 ${thread.maxTurns} 条，先停一下。插句话，或点「继续聊」。`);
      }
      const out = (m: AgentInstance) => project.breakpoints.some((b) => b.agentId === m.id);
      const speaker = nextSpeaker(
        thread,
        thread.members.filter((m) => !failed.has(m.id) && !passed.has(m.id) && !out(m))
      );
      if (!speaker) {
        if (passed.size > 0) {
          return end('大家暂时没有要补充的了。说点什么，或点「继续聊」。');
        }
        thread.stalled = thread.members.some(out);
        return thread.stalled
          ? end('剩下的成员不够继续聊，等额度恢复后再接着聊。')
          : end('没有其他能发言的成员，聊天已停下。', 'error');
      }
      thread.queue = thread.queue.filter((id) => id !== speaker.id);

      let shown: string | undefined;
      const res = await this.engine.runAgentTurn(project, speaker, flow, {
        label: '聊天室发言',
        status: 'running',
        readOnly: true,
        attachments: this.newAttachments(thread, speaker),
        buildPrompt: (fresh) => {
          shown = thread.messages.at(-1)?.id;
          return this.roomPrompt(project, thread, speaker, fresh);
        },
      });
      if (res.aborted) {
        this.record(project, thread, speaker, res.text, true);
      } else if (res.limit) {
        this.engine.pause(project, speaker, flow, res, '聊天室发言', { kind: 'thread' });
        this.say(project, thread, `${speaker.name} 的额度用尽，恢复后会回来。`);
      } else if (res.error) {
        failed.add(speaker.id);
        this.say(project, thread, `${speaker.name} 调用失败：${res.error}`, 'error');
      } else {
        speaker.seenMessageId = shown;
        if (PASS.test(res.text) || !visibleText(res.text)) {
          passed.add(speaker.id);
          continue;
        }
        passed.clear();
        this.turns.set(thread.id, (this.turns.get(thread.id) ?? 0) + 1);
        this.record(project, thread, speaker, res.text, false);
        for (const id of mentionsIn(res.text, thread.members)) {
          if (id !== speaker.id && !thread.queue.includes(id)) thread.queue.push(id);
        }
      }
    }
  }

  private newAttachments(thread: Thread, member: AgentInstance): Attachment[] {
    const at = member.sessionId
      ? thread.messages.findIndex((m) => m.id === member.seenMessageId)
      : -1;
    return thread.messages.slice(at + 1).flatMap((m) => m.attachments ?? []);
  }
}
