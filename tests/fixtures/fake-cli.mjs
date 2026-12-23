#!/usr/bin/env node
/**
 * Stand-in for the agy / codex / claude / dsh CLIs, used by the tests. It is
 * invoked through a symlink or wrapper, and decides which
 * CLI to imitate from FAKE_CLI or the name it was started under.
 */
import fs from 'node:fs';
import path from 'node:path';

const kind = process.env.FAKE_CLI || path.basename(process.argv[1]).replace(/\..*$/, '');
const args = process.argv.slice(2);
const speed = Number(process.env.FAKE_CLI_DELAY ?? 25);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');

if (args[0] === '--version') {
  console.log(`${kind} 9.9.9`);
  process.exit(0);
}
if (kind === 'agy' && args[0] === 'models') {
  console.log('gemini-orchestrator\tGemini Orchestrator');
  console.log('gemini-flash\tGemini Flash');
  console.log('claude-sonnet\tClaude Sonnet');
  process.exit(0);
}
if (kind === 'agy' && args[0] === 'usage') {
  await sleep(Number(process.env.FAKE_USAGE_DELAY ?? 50));
  const reset = new Date(Date.now() + 2.4 * 3600e3).toISOString();
  const week = new Date(Date.now() + 77 * 3600e3).toISOString();
  console.log(`Gemini Models\tFive Hour Limit\t82%\t${reset}`);
  console.log(`Gemini Models\tWeekly Limit\t64%\t${week}`);
  console.log(`Claude Models\tFive Hour Limit\t31%\t${reset}`);
  console.log(`Claude Models\tWeekly Limit\t12%\t${week}`);
  process.exit(0);
}
if (args.includes('--dump-config')) {
  console.log('model: deepseek-chat');
  process.exit(0);
}

async function readStdin() {
  let s = '';
  process.stdin.setEncoding('utf8');
  for await (const c of process.stdin) s += c;
  return s;
}

const pIdx = args.indexOf('-p');
const inlinePrompt = pIdx !== -1 && args[pIdx + 1] && !args[pIdx + 1].startsWith('--') ? args[pIdx + 1] : '';
const prompt = inlinePrompt || (await readStdin());

if (process.env.FAKE_CLI_LOG) {
  fs.appendFileSync(
    process.env.FAKE_CLI_LOG,
    JSON.stringify({ kind, args, prompt, at: Date.now(), pid: process.pid }) + '\n'
  );
}

/** Pick the scripted reply for this prompt. */
function reply() {
  // FAKE_LIMIT is a file of "<text in the prompt>\t<error>" lines; while it has
  // one that matches, the quota of this CLI is used up.
  if (process.env.FAKE_LIMIT && fs.existsSync(process.env.FAKE_LIMIT)) {
    for (const line of fs.readFileSync(process.env.FAKE_LIMIT, 'utf8').split('\n')) {
      const [match, error] = line.split('\t');
      if (error && prompt.includes(match)) return { error };
    }
  }
  const me = prompt.match(/轮到你（(.+?)）发言/)?.[1];
  if (me) {
    if (/ROOM_FAIL/.test(prompt) && me === '乙') return { error: 'model crashed' };
    if (/ROOM_PASS/.test(prompt)) return { text: '[[PASS]]' };
    if (/ROOM_NAME/.test(prompt) && me === '甲') return { text: `${me}：我想听 @丙 怎么说` };
    const count = Number(fs.existsSync(process.env.FAKE_COUNT ?? '') ? fs.readFileSync(process.env.FAKE_COUNT, 'utf8') : 0) + 1;
    if (process.env.FAKE_COUNT) fs.writeFileSync(process.env.FAKE_COUNT, String(count));
    const lines = [
      '我先抛个观点：小团队一开始就该用单体，拆分的成本比想象中高得多。',
      '同意一半。单体没问题，但模块边界要从第一天就划清楚，不然后面想拆都拆不动。',
      '你们都在说架构，我更关心部署。单体回滚简单，这点对三个人的团队比什么都重要。',
      '回滚确实是关键。那数据库呢？如果共用一个库，边界划得再清楚也是假的。',
      '可以按模块分 schema，跨模块只走接口。先不分库，但假装已经分了。',
    ];
    return { text: lines[(count - 1) % lines.length] };
  }
  const ids = [...prompt.matchAll(/id="(exec-[^"]+)"/g)].map((m) => m[1]);
  const body = prompt.split('\n---\n').slice(1).join('\n---\n');
  if (body.includes('ECHO_FAIL')) return { error: 'simulated failure' };
  if (/轮执行回报/.test(body)) {
    return {
      text:
        '[[STATUS: 汇总各执行者结果 | 90]]\n## 结果\n\n三项任务都已完成，接口字段两端一致。\n\n- 接口通过 12 条用例\n- 页面在窄屏下可用\n\n[[DONE: 登录功能已完成，测试全部通过]]',
    };
  }
  if (/立即将方案拆解/.test(prompt)) {
    const titles = ['实现登录接口', '制作登录页面', '补充端到端测试'];
    const target = body.includes('SAME_AGENT') ? ids.slice(0, 1).concat(ids.slice(0, 1)) : ids;
    return {
      text:
        '[[STATUS: 拆解任务 | 60]]\n按方案分成三路并行，字段以接口方为准。\n' +
        target.map((id, i) => `[[DISPATCH to=${id} | title=${titles[i % 3]}: 完成${titles[i % 3]}，约定返回 { ok, token }，数组写作 a[b[0]]。]]`).join('\n'),
    };
  }
  if (/的任务【/.test(body)) {
    const self = prompt.match(/执行者 \(.*?, id=(exec-[^)]+)\)/)?.[1];
    const peer = ids.find((i) => i !== self);
    const send = peer && self === 'exec-1' ? `[[SEND to=${peer}: 登录接口返回 { ok, token, expiresIn }，错误码走 401]]\n` : '';
    return {
      tool: true,
      text: `[[STATUS: 阅读现有路由结构 | 25]]\n先看一下现有代码。\n${send}[[STATUS: 编写实现与用例 | 70]]\n实现完成，正在自检。\n[[DONE: 已完成并通过类型检查]]`,
    };
  }
  if (/来自伙伴/.test(body)) return { text: '收到，按这个字段接入。' };
  return {
    text:
      '[[STATUS: 整理方案 | 50]]\n建议分三步做：\n\n1. **接口**：`POST /api/login`，返回 `{ ok, token }`\n2. **页面**：表单校验与错误提示\n3. **测试**：覆盖成功、密码错误、网络失败\n\n```ts\ntype LoginResult = { ok: boolean; token?: string };\n```\n\n确认后点「派发执行」即可开始。',
  };
}

const r = reply();
const sid = `sess-${process.pid}`;
const usage = { input_tokens: 1200, output_tokens: 340, total_tokens: 1540 };
const chunks = (r.text || '').match(/[\s\S]{1,12}/g) || [];

if (kind === 'agy') {
  out({ event: 'init', init: { conversation_id: sid } });
  if (r.tool) out({ event: 'step_update', step_update: { step_type: 'read_file', state: 'ACTIVE' } });
  for (const c of chunks) {
    out({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: c } });
    await sleep(speed);
  }
  out({ event: 'result', result: { conversation_id: sid, status: r.error ? 'ERROR' : 'SUCCESS', error: r.error, response: r.text, usage } });
} else if (kind === 'codex') {
  out({ type: 'thread.started', thread_id: sid });
  if (r.tool) out({ type: 'item.started', item: { type: 'command_execution', command: 'npm test -- --run' } });
  await sleep(speed * chunks.length);
  if (r.error) out({ type: 'turn.failed', error: { message: r.error } });
  else out({ type: 'item.completed', item: { type: 'agent_message', text: r.text } });
  out({ type: 'turn.completed', usage });
} else if (kind === 'claude') {
  out({ type: 'system', session_id: sid });
  if (r.tool) out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit' }] } });
  await sleep(speed * chunks.length);
  out({ type: 'assistant', message: { content: [{ type: 'text', text: r.text || '' }] } });
  out({ type: 'result', result: r.error || r.text, is_error: Boolean(r.error), usage });
} else {
  out({ type: 'session', sessionId: sid });
  for (const c of chunks) {
    out({ type: 'delta', text: c });
    await sleep(speed);
  }
  out({ type: 'final', text: r.text, usage, reason: r.error ? { kind: 'error', error: { message: r.error } } : undefined });
}
