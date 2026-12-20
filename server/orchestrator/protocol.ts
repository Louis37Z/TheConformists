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

/**
 * Parses lightweight structured directives emitted by agents:
 *   [[STATUS: 正在分析路由结构 | 40]]
 *   [[DISPATCH to=exec-1 | title=实现后端接口: 请完成...]]
 *   [[SEND to=exec-2: 接口字段已确定为 {ok, data}]]
 *   [[DONE: 已完成接口实现并通过类型检查]]
 */
export function parseDirectives(raw: string): ParsedDirectives {
  const statuses: ParsedDirectives['statuses'] = [];
  const dispatches: ParsedDirectives['dispatches'] = [];
  const sends: ParsedDirectives['sends'] = [];
  let doneSummary: string | undefined;

  const statusRe = /\[\[STATUS:\s*([^\]]+?)\]\]/gi;
  let m: RegExpExecArray | null;
  while ((m = statusRe.exec(raw)) !== null) {
    const inner = m[1].trim();
    const pipeIdx = inner.lastIndexOf('|');
    if (pipeIdx !== -1) {
      const text = inner.slice(0, pipeIdx).trim();
      const pct = Number(inner.slice(pipeIdx + 1).replace('%', '').trim());
      statuses.push({
        text,
        percent: Number.isFinite(pct)
          ? Math.max(0, Math.min(100, Math.round(pct)))
          : undefined,
      });
    } else {
      statuses.push({ text: inner });
    }
  }

  const dispatchRe =
    /\[\[DISPATCH\s+to=([^\s|\]:]+)(?:\s*\|\s*title=([^\]:]+))?:\s*([\s\S]*?)\]\]/gi;
  while ((m = dispatchRe.exec(raw)) !== null) {
    const toId = m[1].trim();
    const title = (m[2] || '执行任务').trim();
    const instruction = m[3].trim();
    if (toId && instruction) {
      dispatches.push({ toId, title, instruction });
    }
  }

  const sendRe = /\[\[SEND\s+to=([^\s\]:]+):\s*([\s\S]*?)\]\]/gi;
  while ((m = sendRe.exec(raw)) !== null) {
    const toId = m[1].trim();
    const message = m[2].trim();
    if (toId && message) {
      sends.push({ toId, message });
    }
  }

  const doneRe = /\[\[DONE:\s*([\s\S]*?)\]\]/gi;
  while ((m = doneRe.exec(raw)) !== null) {
    const summary = m[1].trim();
    if (summary) doneSummary = summary;
  }

  const cleanText = raw
    .replace(statusRe, '')
    .replace(dispatchRe, '')
    .replace(sendRe, '')
    .replace(doneRe, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { statuses, dispatches, sends, doneSummary, cleanText };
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

export function extractNaturalSummary(text: string): string {
  const cleaned = text
    .replace(/\[\[(STATUS|DISPATCH|SEND|DONE)[\s\S]*?\]\]/gi, '')
    .replace(/```[\s\S]*?```/g, '[代码]')
    .replace(/[#>*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';
  if (cleaned.length <= 72) return cleaned;
  const firstSentence = cleaned.split(/[。！？.!?\n]/)[0]?.trim();
  if (firstSentence && firstSentence.length >= 8 && firstSentence.length <= 80) {
    return firstSentence;
  }
  return cleaned.slice(0, 72) + '…';
}
