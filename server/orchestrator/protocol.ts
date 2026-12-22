import type { AgentInstance } from '../../shared/types.js';

export interface ParsedDirectives {
  statuses: Array<{ text: string; percent?: number }>;
  dispatches: Array<{
    toId: string;
    title: string;
    instruction: string;
  }>;
  sends: Array<{
    toId: string;
    message: string;
  }>;
  doneSummary?: string;
  cleanText: string;
}

const DIRECTIVE_START = /\[\[\s*(STATUS|DISPATCH|SEND|DONE)\b/gi;

interface RawDirective {
  kind: 'STATUS' | 'DISPATCH' | 'SEND' | 'DONE';
  body: string;
  start: number;
  end: number;
}

/**
 * Locate `[[KIND ...]]` blocks. Task instructions routinely contain code such as
 * `a[b[0]]`, so the closing `]]` is found by balancing brackets; when they never
 * balance (a stray `[` in prose) the first `]]` closes the block instead.
 */
function scanDirectives(raw: string): {
  found: RawDirective[];
  /** Index of a directive that has started but not finished streaming, or -1 */
  openAt: number;
} {
  const found: RawDirective[] = [];
  const re = new RegExp(DIRECTIVE_START.source, 'gi');
  let openAt = -1;
  let m: RegExpExecArray | null;

  while ((m = re.exec(raw)) !== null) {
    const bodyStart = re.lastIndex;
    const nextRe = new RegExp(DIRECTIVE_START.source, 'gi');
    nextRe.lastIndex = bodyStart;
    const limit = nextRe.exec(raw)?.index ?? raw.length;

    let depth = 2;
    let end = -1;
    for (let i = bodyStart; i < limit; i++) {
      if (raw[i] === '[') depth += 1;
      else if (raw[i] === ']' && --depth === 0) {
        // The block's own `]]` is adjacent; otherwise a stray `]` closed it.
        if (raw[i - 1] === ']') end = i + 1;
        break;
      }
    }
    if (end === -1) {
      const first = raw.indexOf(']]', bodyStart);
      if (first !== -1 && first < limit) end = first + 2;
    }
    if (end === -1) {
      if (limit === raw.length) openAt = m.index;
      continue;
    }

    found.push({
      kind: m[1].toUpperCase() as RawDirective['kind'],
      body: raw.slice(bodyStart, end - 2),
      start: m.index,
      end,
    });
    re.lastIndex = end;
  }
  return { found, openAt };
}

function stripDirectives(raw: string, hideUnfinished: boolean): string {
  const { found, openAt } = scanDirectives(raw);
  let out = '';
  let pos = 0;
  for (const d of found) {
    out += raw.slice(pos, d.start);
    pos = d.end;
  }
  out += raw.slice(pos, hideUnfinished && openAt >= pos ? openAt : undefined);
  if (hideUnfinished) out = out.replace(/\[\[?\s*[A-Z]*$/i, '');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

/** Reply text that is safe to show while it is still streaming in. */
export function visibleText(raw: string): string {
  return stripDirectives(raw, true);
}

/** Most recent finished STATUS directive, if any. */
export function latestStatus(
  raw: string
): ParsedDirectives['statuses'][number] | undefined {
  // Only the tail matters, and this runs on every streamed token.
  return parseDirectives(raw.slice(-2000)).statuses.at(-1);
}

/**
 * Parses lightweight structured directives emitted by agents:
 *   [[STATUS: 正在分析路由结构 | 40]]
 *   [[DISPATCH to=exec-1 | title=实现后端接口: 请完成...]]
 *   [[SEND to=exec-2: 接口字段已确定为 {ok, data}]]
 *   [[DONE: 已完成接口实现并通过类型检查]]
 * Full-width colons and bars are accepted, since models writing Chinese use them.
 */
export function parseDirectives(raw: string): ParsedDirectives {
  const statuses: ParsedDirectives['statuses'] = [];
  const dispatches: ParsedDirectives['dispatches'] = [];
  const sends: ParsedDirectives['sends'] = [];
  let doneSummary: string | undefined;

  for (const { kind, body } of scanDirectives(raw).found) {
    if (kind === 'STATUS') {
      const m = body.match(/^\s*[:：]\s*([\s\S]*?)(?:\s*[|｜]\s*(\d+(?:\.\d+)?)\s*[%％]?)?\s*$/);
      if (!m || !m[1].trim()) continue;
      statuses.push({
        text: m[1].trim(),
        percent:
          m[2] === undefined
            ? undefined
            : Math.max(0, Math.min(100, Math.round(Number(m[2])))),
      });
    } else if (kind === 'DISPATCH') {
      const m = body.match(
        /^\s*to\s*=\s*"?([^\s|｜:："]+)"?\s*(?:[|｜]\s*title\s*=\s*([^:：\n]+?)\s*)?[:：]\s*([\s\S]*)$/i
      );
      if (m && m[3].trim()) {
        dispatches.push({
          toId: m[1],
          title: m[2]?.trim() || '执行任务',
          instruction: m[3].trim(),
        });
      }
    } else if (kind === 'SEND') {
      const m = body.match(/^\s*to\s*=\s*"?([^\s:："]+)"?\s*[:：]\s*([\s\S]*)$/i);
      if (m && m[2].trim()) sends.push({ toId: m[1], message: m[2].trim() });
    } else {
      const summary = body.replace(/^\s*[:：]\s*/, '').trim();
      if (summary) doneSummary = summary;
    }
  }

  return {
    statuses,
    dispatches,
    sends,
    doneSummary,
    cleanText: stripDirectives(raw, false),
  };
}

export function buildOrchestratorPreamble(
  orchestrator: AgentInstance,
  executors: AgentInstance[],
  mode: 'chat' | 'dispatch' | 'coordinate'
): string {
  const rosterLines =
    executors.length > 0
      ? executors
          .map(
            (e) =>
              `- id="${e.id}" | 名称="${e.name}" | 模型="${e.modelName}" (${e.provider})${
                e.specialty ? ` | 专长="${e.specialty}"` : ''
              } | 状态=${e.status}`
          )
          .join('\n')
      : '- 暂无已配置的执行者';

  const modeRule =
    mode === 'dispatch'
      ? `用户已确认执行。请立即将方案拆解为清晰任务，使用 [[DISPATCH to=<id> | title=<短标题>: <具体执行指令>]] 派发给对应执行者，并用简洁语言向用户说明分工。`
      : mode === 'coordinate'
      ? `执行者已回报进展或沟通消息。请检查全局进度：如需补充/纠偏/继续派发，请使用 [[DISPATCH ...]] 或 [[SEND to=<id>: ...]]；若全部完成，请直接给出简洁汇总并用 [[DONE: 一句话总结]] 结束。`
      : `当前处于与用户对话、制定方案阶段。请简明扼要地沟通方案；仅当用户明确要求开始执行或派发任务时，才输出 [[DISPATCH ...]] 标签。`;

  return [
    `[系统协议 · TheConformists 统筹者 (${orchestrator.name})]`,
    `你是多 AI 协作系统的统筹者。当前可用的执行者列表：`,
    rosterLines,
    ``,
    `输出规范（极简、无废话）：`,
    `1. 进度简报：在关键阶段输出 [[STATUS: 一句话自然语言进度 | 百分比0-100]]`,
    `2. 派发任务：[[DISPATCH to=<执行者id> | title=<短标题>: <完整明确的指令>]]`,
    `3. 跨AI沟通：[[SEND to=<执行者id或all>: <简洁协作信息>]]`,
    `4. 全部完成：[[DONE: 一句话结果总结]]`,
    modeRule,
    `---`,
  ].join('\n');
}

export function buildExecutorPreamble(
  self: AgentInstance,
  orchestrator: AgentInstance | null,
  peers: AgentInstance[]
): string {
  const peerList = [
    ...(orchestrator
      ? [`- id="${orchestrator.id}" | 统筹者 ${orchestrator.name} (${orchestrator.modelName})`]
      : []),
    ...peers
      .filter((p) => p.id !== self.id)
      .map(
        (p) =>
          `- id="${p.id}" | 同伴 ${p.name} (${p.modelName})${
            p.specialty ? ` · ${p.specialty}` : ''
          }`
      ),
  ].join('\n');

  return [
    `[系统协议 · TheConformists 执行者 (${self.name}, id=${self.id})]`,
    `你是多 AI 协作团队的执行者。协作伙伴：`,
    peerList || '- 无其他伙伴',
    ``,
    `输出规范：`,
    `1. 开始和推进时用自然语言简述进度：[[STATUS: 一句话当前进度 | 百分比0-100]]`,
    `2. 需要与其他AI沟通/同步接口/请求协调时：[[SEND to=<目标id>: <简明消息>]]`,
    `3. 完成任务时必须输出：[[DONE: 一句话自然语言完成总结]]`,
    `请直接高效执行任务，避免冗余客套。`,
    `---`,
  ].join('\n');
}

/** One line that stands for a whole reply: its first line of prose. */
export function extractNaturalSummary(text: string): string {
  const line = visibleText(text)
    .replace(/```[\s\S]*?(```|$)/g, '')
    .split('\n')
    .map((l) =>
      l
        .replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/, '')
        .replace(/\*\*|`/g, '')
        .trim()
    )
    .find((l) => /[\p{L}\p{N}]/u.test(l));
  if (!line) return '';

  const plain = line.replace(/[:：]$/, '');
  if (plain.length <= 72) return plain;
  const sentence = plain.match(/^.{8,80}?[。！？]/)?.[0];
  return sentence ?? plain.slice(0, 72) + '…';
}
