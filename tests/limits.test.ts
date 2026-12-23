import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guessWait, isQuotaError, limitKind, parseResetTime } from '../server/limits.js';

const now = new Date(2026, 11, 23, 10, 0, 0).getTime(); // Wed 10:00 local
const at = (message: string) => {
  const iso = parseResetTime(message, now);
  return iso && (Date.parse(iso) - now) / 60_000;
};

test('quota errors of the CLIs are recognised', () => {
  for (const m of [
    "You've hit your limit · resets 3pm (Asia/Shanghai)",
    "You've hit your session limit",
    'Claude AI usage limit reached|1766500000',
    "You've hit your usage limit. Try again in 2 days 3 hours",
    'Quota exceeded. Check your plan and billing details.',
    '429 You exceeded your current quota',
    'You have exhausted your daily quota on this model.',
    'RESOURCE_EXHAUSTED',
    'HTTP 402：Insufficient Balance',
    'API Error: Server is temporarily limiting requests (not your usage limit)',
    '账户余额不足',
  ]) {
    assert.ok(isQuotaError(m), m);
  }
  for (const m of [
    'simulated failure',
    'No conversation found with session ID',
    'context limit reached',
    'maximum context length is 128000 tokens',
    'Codex CLI 未安装',
  ]) {
    assert.ok(!isQuotaError(m), m);
  }
});

test('reset times are read from the message', () => {
  assert.equal(at('resets 3pm'), 300);
  assert.equal(at('resets 9:30am'), 23.5 * 60);
  assert.equal(at('resets at 15:20'), 320);
  assert.equal(at('try again at Dec 24th, 2026 3:45 PM'), 24 * 60 + 345);
  assert.equal(at('resets Fri 12am'), 38 * 60);
  assert.equal(at('Try again in 2 days 3 hours 5 minutes.'), (51 * 60) + 5);
  assert.equal(at('Your quota will reset after 1h30m0s.'), 90);
  assert.equal(at('Retrying in 3600s (attempt 1/7)'), 60);
  assert.equal(at(`usage limit reached|${now / 1000 + 600}`), 10);
  assert.equal(at(new Date(now + 5 * 60_000).toISOString()), 5);
  assert.equal(at('Quota exceeded. Check your plan.'), undefined);
  assert.equal(at('HTTP 429'), undefined);
  assert.equal(at('used 5h of 10h'), undefined);
});

test('without a stated time the wait grows, and never applies to billing', () => {
  assert.equal(limitKind('Too many requests'), 'burst');
  assert.equal(guessWait('Too many requests', 0), 60_000);
  assert.equal(guessWait('usage limit reached', 0), 15 * 60_000);
  assert.equal(guessWait('usage limit reached', 9), 60 * 60_000);
  assert.equal(guessWait('Insufficient Balance', 0), undefined);
});
