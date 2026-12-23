import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import type { ConformistsEngine } from '../server/orchestrator/engine.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conformists-threads-'));
const bin = path.join(tmp, 'bin');
const log = path.join(tmp, 'calls.jsonl');
const limit = path.join(tmp, 'limit.txt');
Object.assign(process.env, {
  HOME: path.join(tmp, 'home'),
  CONFORMISTS_HOME: path.join(tmp, 'config'),
  FAKE_CLI_LOG: log,
  FAKE_LIMIT: limit,
  FAKE_CLI_DELAY: '1',
});
for (const d of ['bin', 'home', 'config', 'ws']) fs.mkdirSync(path.join(tmp, d));
for (const name of ['agy', 'codex', 'claude']) {
  fs.symlinkSync(path.resolve(import.meta.dirname, 'fixtures/fake-cli.mjs'), path.join(bin, name));
}
fs.writeFileSync(
  path.join(tmp, 'config/config.json'),
  JSON.stringify({
    workspaceDir: path.join(tmp, 'ws'),
    customPaths: {
      agy: path.join(bin, 'agy'),
      codex: path.join(bin, 'codex'),
      claude: path.join(bin, 'claude'),
    },
  })
);

const calls = (): Array<{ kind: string; args: string[]; prompt: string }> =>
  fs.existsSync(log)
    ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    : [];

let engine: ConformistsEngine;
let mentionsIn: typeof import('../server/orchestrator/threads.js').mentionsIn;
let keys: string[];

before(async () => {
  const { ConformistsEngine: Engine } = await import('../server/orchestrator/engine.js');
  ({ mentionsIn } = await import('../server/orchestrator/threads.js'));
  engine = new Engine();
  engine.init();
  await engine.refreshDiscovery();
  const { models } = engine.getSnapshot();
  keys = ['agy', 'codex', 'claude-cli'].map((b) => models.find((m) => m.backend === b)!.key);
});
beforeEach(() => {
  process.env.FAKE_CLI_DELAY = '1';
  fs.rmSync(log, { force: true });
  fs.rmSync(limit, { force: true });
});
after(() => {
  engine.shutdown();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const view = (id: string) => engine.getSnapshot().threads.find((t) => t.id === id)!;
const said = (id: string) => view(id).messages.filter((m) => m.senderId !== 'system');
const names = (id: string) => said(id).map((m) => m.senderName);
const room = (maxTurns = 5) =>
  engine.threads.create({
    kind: 'room',
    maxTurns,
    members: ['甲', '乙', '丙'].map((name, i) => ({ name, modelKey: keys[i] })),
  });

test('mentions prefer the longest name', () => {
  const members = [
    { id: '1', name: 'GPT' },
    { id: '2', name: 'GPT-6' },
    { id: '3', name: '小明' },
  ];
  assert.deepEqual(mentionsIn('@gpt-6你觉得呢？还有@小明', members), ['2', '3']);
  assert.deepEqual(mentionsIn('a@b.com', members), []);
  assert.deepEqual(mentionsIn('@所有人', members), ['1', '2', '3']);
});

test('a direct chat keeps its context when the model is switched', async () => {
  const t = engine.threads.create({ kind: 'direct', members: [{ modelKey: keys[0] }] });
  await engine.threads.send(t.id, '暗号是蓝鲸');
  await engine.threads.send(t.id, '第二句');
  assert.ok(calls()[1].args.includes('--conversation'), 'the session is resumed');
  assert.doesNotMatch(calls()[1].prompt, /蓝鲸/);

  const [member] = view(t.id).members;
  engine.threads.updateMember(t.id, member.id, { modelKey: keys[2] });
  await engine.threads.send(t.id, '第三句');
  assert.equal(calls()[2].kind, 'claude');
  assert.match(calls()[2].prompt, /此前的对话[\s\S]*蓝鲸[\s\S]*第三句/);
  assert.equal(new Set(said(t.id).map((m) => m.modelName)).size, 3); // two models and the user
  assert.equal(view(t.id).title, '暗号是蓝鲸');
});

test('members of a room take turns and are told only what is new', async () => {
  const t = room();
  await engine.threads.send(t.id, '单体还是微服务？');
  assert.deepEqual(names(t.id), ['你', '甲', '乙', '丙', '甲', '乙']);
  assert.match(view(t.id).messages.at(-1)!.content, /已连续聊了 5 条/);
  assert.equal(view(t.id).isRunning, false);

  const [first, , , fourth] = calls();
  assert.match(first.prompt, /聊天规则[\s\S]*单体还是微服务/);
  // The second time round, one's own words and older ones are not repeated.
  assert.doesNotMatch(fourth.prompt, /聊天规则|单体还是微服务/);
  assert.match(fourth.prompt, /乙：[\s\S]*丙：/);
  assert.doesNotMatch(fourth.prompt, /甲：/);
  // Talking is all they may do.
  const claude = calls().find((c) => c.kind === 'claude')!;
  assert.ok(!claude.args.includes('--dangerously-skip-permissions'));
  assert.ok(calls().find((c) => c.kind === 'codex')!.args.includes('sandbox_mode="read-only"'));

  await engine.threads.start(t.id);
  assert.deepEqual(names(t.id).slice(6), ['丙', '甲', '乙', '丙', '甲']);
});

test('the user can speak at any time, and picks who answers with @', async () => {
  process.env.FAKE_CLI_DELAY = '15';
  const t = room(3);
  const run = engine.threads.send(t.id, '开始吧');
  while (said(t.id).length < 2) await new Promise((r) => setTimeout(r, 5));
  await engine.threads.send(t.id, '等等，@丙 先说');
  await run;
  const order = names(t.id);
  const mine = order.lastIndexOf('你');
  assert.ok(mine > 1);
  // Whoever was speaking finishes; the next one is the person asked.
  assert.ok(order.slice(mine + 1, mine + 3).includes('丙'), order.join());
  assert.match(calls().filter((c) => /（丙）发言/.test(c.prompt)).at(-1)!.prompt, /@丙 先说/);
});

test('a member naming another hands over to them, without its own name in front', async () => {
  const t = room(2);
  await engine.threads.send(t.id, 'ROOM_NAME');
  assert.deepEqual(names(t.id), ['你', '甲', '丙']);
  assert.equal(said(t.id)[1].content, '我想听 @丙 怎么说');
});

test('a room ends when nobody has anything to add, or one fails', async () => {
  const quiet = room();
  await engine.threads.send(quiet.id, 'ROOM_PASS');
  assert.deepEqual(names(quiet.id), ['你']);
  assert.equal(calls().length, 3);

  const broken = room(4);
  await engine.threads.send(broken.id, 'ROOM_FAIL');
  assert.deepEqual(names(broken.id), ['你', '甲', '丙', '甲', '丙']);
  assert.equal(view(broken.id).messages.filter((m) => m.level === 'error').length, 1);
});

test('stopping a room keeps what was said and starts nothing else', async () => {
  process.env.FAKE_CLI_DELAY = '40';
  const t = room();
  const run = engine.threads.send(t.id, '开始吧');
  while (!view(t.id).members[0].liveText) await new Promise((r) => setTimeout(r, 5));
  engine.threads.stop(t.id);
  assert.equal(view(t.id).isRunning, false);
  await run;
  assert.equal(said(t.id).at(-1)!.interrupted, true);
  const count = calls().length;
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(calls().length, count);
});

test('out of quota, a member sits out; with too few left the room waits', async () => {
  const t = room(4);
  fs.writeFileSync(limit, '（乙）发言\tQuota exceeded\n');
  await engine.threads.send(t.id, '开始');
  assert.deepEqual(names(t.id), ['你', '甲', '丙', '甲', '丙']);
  assert.equal(engine.getSnapshot().breakpoints.length, 1);

  fs.writeFileSync(limit, '（乙）发言\tQuota exceeded\n（丙）发言\tQuota exceeded\n');
  await engine.threads.start(t.id);
  assert.equal(view(t.id).stalled, true);
  const [first] = engine.getSnapshot().breakpoints;
  fs.rmSync(limit);
  await engine.resumeBreakpoint(first.id);
  assert.equal(view(t.id).stalled, false);
  assert.equal(names(t.id).slice(5).filter((n) => n === '乙').length, 2);
  engine.threads.stop(t.id);
  assert.equal(engine.getSnapshot().breakpoints.length, 0);
});

test('a chat runs beside the team and is stopped on its own', async () => {
  process.env.FAKE_CLI_DELAY = '20';
  const t = engine.threads.create({ kind: 'direct', members: [{ modelKey: keys[2] }] });
  const both = [engine.threads.send(t.id, '你好'), engine.sendUserChat('你好')];
  let s = engine.getSnapshot();
  assert.ok(s.teamRunning && view(t.id).isRunning);
  engine.resetSession();
  s = engine.getSnapshot();
  assert.ok(!s.teamRunning && view(t.id).isRunning);
  await Promise.all(both);
  assert.equal(said(t.id).length, 2);
  engine.threads.remove(t.id);
  assert.ok(!engine.getSnapshot().threads.some((x) => x.id === t.id));
  assert.notEqual(engine.getSnapshot().activeThreads.direct, t.id);
});

test('without agy the default team still has someone to do the work', async () => {
  const { settings } = engine.getSnapshot();
  engine.updateSettings({ customPaths: { ...settings.customPaths, agy: '' } });
  await engine.refreshDiscovery();
  const p = engine.createProject({
    name: 'x',
    executionMode: 'local',
    workspaceDir: path.join(tmp, 'ws'),
  });
  const s = engine.getSnapshot();
  assert.equal(s.activeProjectId, p.id);
  assert.equal(s.orchestrator?.backend, 'codex');
  assert.deepEqual(s.executors.map((e) => e.backend), ['claude-cli']);
});
