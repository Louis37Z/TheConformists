/** Reading "you are out of quota" out of the messages the CLIs print. */

const QUOTA =
  /usage limit|rate.?limit|too many requests|\b429\b|quota|RESOURCE_EXHAUSTED|(hit|reached|exceeded) (your|the)( [\w-]+)? (limit|usage)|(session|weekly|daily|monthly|hour) limit|out of (usage )?credits|credit balance|insufficient (balance|credits|funds)|exhausted your|temporarily limiting requests|余额不足|额度(已)?(用尽|不足|耗尽)|(频率|速率|并发)(限制|超限)|请求过于频繁/i;

/** Only topping up helps; waiting does not. */
const BILLING =
  /credit balance|insufficient (balance|credits|funds)|out of (usage )?credits|\b402\b|余额不足|欠费/i;

/** Too many calls in a short while, rather than a used-up allowance. */
const BURST =
  /too many requests|rate.?limit|temporarily limiting|\b429\b|(频率|速率|并发)(限制|超限)|请求过于频繁/i;

export function isQuotaError(message: string): boolean {
  return QUOTA.test(message);
}

export function limitKind(message: string): 'billing' | 'burst' | 'quota' {
  if (BILLING.test(message)) return 'billing';
  return BURST.test(message) && !/usage limit|quota|credits/i.test(message)
    ? 'burst'
    : 'quota';
}

const UNIT_MS: Record<string, number> = { d: 864e5, h: 36e5, m: 6e4, s: 1e3 };
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * When a message says the quota returns: "resets 3pm", "try again in 2h 5m",
 * "try again at Dec 24th, 2026 3:45 PM", "limit reached|1766500000", an ISO date.
 * Clock times are in the local time zone, as the CLIs print them.
 */
export function parseResetTime(message: string, now = Date.now()): string | undefined {
  const iso = (ms: number) =>
    ms > now && ms < now + 40 * 864e5 ? new Date(ms).toISOString() : undefined;

  const stamp = message.match(/\b\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:?\d\d)?/)?.[0];
  if (stamp) return iso(Date.parse(stamp));
  const epoch = message.match(/(?:^|\D)(1[789]\d{8})(\d{3})?(?!\d)/);
  if (epoch) return iso(Number(epoch[1]) * 1000);

  const span = message.match(
    /(?:\bin|\bafter|后|需等待)?\s*((?:\d+(?:\.\d+)?\s*(?:days?|hours?|hrs?|minutes?|mins?|seconds?|secs?|天|小时|分钟|秒|[dhms])(?![a-z])[\s,]*(?:and\s+)?)+)/i
  );
  if (span && /\b(in|after|wait)\b\s*\d|后|等待/i.test(message)) {
    let total = 0;
    for (const [, n, unit] of span[1].matchAll(/(\d+(?:\.\d+)?)\s*(天|小时|分钟|秒|[a-z])/gi)) {
      const key = { 天: 'd', 小时: 'h', 分钟: 'm', 秒: 's' }[unit] ?? unit.toLowerCase();
      total += Number(n) * (UNIT_MS[key] ?? 0);
    }
    if (total > 0) return iso(now + total);
  }

  const clock = message.match(
    /(?:resets?|again|until|available)\b[^\n\d]{0,24}?(?:(sun|mon|tue|wed|thu|fri|sat)[a-z]*,?\s*)?(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(?:(\d{4}),?\s*)?)?(?:at\s+)?(\d{1,2})(?::(\d\d))?\s*(am|pm)?\b/i
  );
  if (clock && (clock[6] || clock[7])) {
    const [, day, month, date, year, h, min, half] = clock;
    let hour = Number(h) % (half ? 12 : 24);
    if (half?.toLowerCase() === 'pm') hour += 12;
    const at = new Date(now);
    at.setHours(hour, Number(min ?? 0), 0, 0);
    if (month) {
      at.setMonth(MONTHS.indexOf(month.toLowerCase()), Number(date));
      if (year) at.setFullYear(Number(year));
      else if (at.getTime() < now) at.setFullYear(at.getFullYear() + 1);
    } else if (day) {
      at.setDate(at.getDate() + ((DAYS.indexOf(day.toLowerCase()) - at.getDay() + 7) % 7));
      if (at.getTime() <= now) at.setDate(at.getDate() + 7);
    } else if (at.getTime() <= now) {
      at.setDate(at.getDate() + 1);
    }
    return iso(at.getTime());
  }
  return undefined;
}

/** How long to wait before trying again when no one says when. */
export function guessWait(message: string, attempt: number): number | undefined {
  const kind = limitKind(message);
  if (kind === 'billing') return undefined;
  const first = kind === 'burst' ? 60_000 : 15 * 60_000;
  return Math.min(first * 2 ** attempt, 60 * 60_000);
}
