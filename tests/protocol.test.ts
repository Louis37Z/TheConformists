import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  extractNaturalSummary,
  latestStatus,
  parseDirectives,
  visibleText,
} from '../server/orchestrator/protocol.js';
import { isTrustedRequest } from '../server/requestGuard.js';

test('code containing ]] does not cut a task short', () => {
  const p = parseDirectives(
    '前文\n[[DISPATCH to=exec-1 | title=改数组: 读取 a[b[0]]，再写回 m[[1]]。]]\n后文'
  );
  assert.equal(p.dispatches[0].instruction, '读取 a[b[0]]，再写回 m[[1]]。');
  assert.equal(p.cleanText, '前文\n\n后文');
});

test('an unbalanced bracket does not swallow the next directive', () => {
  const p = parseDirectives(
    '[[DISPATCH to=exec-1 | title=甲: 匹配字符 [ 即可]]\n[[DISPATCH to=exec-2 | title=乙: 完成]]'
  );
  assert.deepEqual(
    p.dispatches.map((d) => [d.toId, d.instruction]),
    [
      ['exec-1', '匹配字符 [ 即可'],
      ['exec-2', '完成'],
    ]
  );
});

test('full-width punctuation is accepted', () => {
  const p = parseDirectives(
    '[[STATUS：分析中｜40％]][[DISPATCH to=exec-1｜title=接口：完成登录]][[SEND to=all：字段已定]][[DONE：好了]]'
  );
  assert.deepEqual(p.statuses, [{ text: '分析中', percent: 40 }]);
  assert.deepEqual(p.dispatches, [
    { toId: 'exec-1', title: '接口', instruction: '完成登录' },
  ]);
  assert.deepEqual(p.sends, [{ toId: 'all', message: '字段已定' }]);
  assert.equal(p.doneSummary, '好了');
});

test('a dispatch without a title, and a colon inside the instruction', () => {
  const [d] = parseDirectives(
    '[[DISPATCH to=exec-1: 访问 http://localhost:3000]]'
  ).dispatches;
  assert.deepEqual(d, {
    toId: 'exec-1',
    title: '执行任务',
    instruction: '访问 http://localhost:3000',
  });
});

test('streaming text never shows a half-received directive', () => {
  const full = '方案如下。[[STATUS: 拆解 | 60]]继续';
  for (let i = 1; i <= full.length; i++) {
    assert.doesNotMatch(visibleText(full.slice(0, i)), /\[|STATUS/);
  }
  assert.equal(visibleText(full), '方案如下。继续');
  assert.equal(visibleText('数组 a[0] 和 [链接](x)'), '数组 a[0] 和 [链接](x)');
});

test('status and summary helpers', () => {
  assert.deepEqual(latestStatus('[[STATUS: a | 10]] x [[STATUS: b | 120]]'), {
    text: 'b',
    percent: 100,
  });
  assert.equal(latestStatus('没有'), undefined);
  assert.equal(extractNaturalSummary('[[DONE: x]]'), '');
  assert.equal(extractNaturalSummary('建议分三步做：\n\n1. **接口**'), '建议分三步做');
  assert.equal(extractNaturalSummary('```ts\nx\n```\n- 修改 `a.ts` 完成'), '修改 a.ts 完成');
});

test('only loopback pages may call the API', () => {
  const host = '127.0.0.1:4310';
  assert.ok(isTrustedRequest({ host }));
  assert.ok(isTrustedRequest({ host, origin: 'http://localhost:5173' }));
  assert.ok(isTrustedRequest({ host: '[::1]:4310' }));
  assert.ok(!isTrustedRequest({ host, origin: 'https://evil.example' }));
  assert.ok(!isTrustedRequest({ host, origin: 'null' }));
  assert.ok(!isTrustedRequest({ host, origin: 'http://localhost.evil.example' }));
  assert.ok(!isTrustedRequest({ host: 'evil.example:4310' }));
  assert.ok(!isTrustedRequest({}));
});
