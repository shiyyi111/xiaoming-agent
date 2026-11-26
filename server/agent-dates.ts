import { duePeriodEnd, type DuePeriod } from "../shared/due.ts";

export function formatDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

// 周一作为一周的第一天。
export function startOfWeek(date: Date): Date {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  const offset = (result.getDay() + 6) % 7;
  result.setDate(result.getDate() - offset);
  return result;
}

// 从周一开始计数：周一 = 0，周日 = 6。
const WEEKDAY: Record<string, number> = {
  一: 0,
  二: 1,
  三: 2,
  四: 3,
  五: 4,
  六: 5,
  日: 6,
  天: 6,
};

export interface DateExpression {
  date: string;
  length: number;
}

export interface TimeExpression {
  date?: string;
  period: DuePeriod;
  time?: string;
  length: number;
}

// 只匹配开头的日期表达，返回匹配长度，调用方据此截掉日期部分。
export function matchDatePrefix(input: string, now: Date): DateExpression | undefined {
  const text = input.trimStart();

  const relative: [RegExp, number][] = [
    [/^(大后天)/u, 3],
    [/^(后天)/u, 2],
    [/^(明天|明日|明儿)/u, 1],
    [/^(今天|今日)/u, 0],
  ];
  for (const [pattern, days] of relative) {
    const match = text.match(pattern);
    if (match?.[0]) {
      return { date: formatDate(addDays(now, days)), length: match[0].length };
    }
  }

  // 「下个月23号」「下月23日」这类表达按自然月计算，跨年时自动进位。
  const afterNextMonthDay = text.match(/^下下个?月\s*(\d{1,2})\s*[日号]/u);
  if (afterNextMonthDay?.[1]) {
    const date = monthDate(now, 2, Number(afterNextMonthDay[1]));
    if (date) return { date, length: afterNextMonthDay[0].length };
  }

  const nextMonthDay = text.match(/^下个?月\s*(\d{1,2})\s*[日号]/u);
  if (nextMonthDay?.[1]) {
    const date = monthDate(now, 1, Number(nextMonthDay[1]));
    if (date) return { date, length: nextMonthDay[0].length };
  }

  const thisMonthDay = text.match(/^(?:这个月|本月)\s*(\d{1,2})\s*[日号]/u);
  if (thisMonthDay?.[1]) {
    const date = monthDate(now, 0, Number(thisMonthDay[1]));
    if (date) return { date, length: thisMonthDay[0].length };
  }

  const thisWeek = text.match(/^(本周|这周|这个星期|本星期)([一二三四五六日天])/u);
  if (thisWeek?.[1] && thisWeek[2]) {
    const weekday = WEEKDAY[thisWeek[2]] ?? 0;
    return { date: formatDate(addDays(startOfWeek(now), weekday)), length: thisWeek[0].length };
  }

  const nextWeek = text.match(/^(下周|下个星期|下星期)([一二三四五六日天])/u);
  if (nextWeek?.[1] && nextWeek[2]) {
    const weekday = WEEKDAY[nextWeek[2]] ?? 0;
    return {
      date: formatDate(addDays(startOfWeek(now), 7 + weekday)),
      length: nextWeek[0].length,
    };
  }

  // 单独的「周五」：本周已过就顺延到下周，避免刚说完就变成逾期。
  const bare = text.match(/^(周|星期)([一二三四五六日天])/u);
  if (bare?.[1] && bare[2]) {
    const weekday = WEEKDAY[bare[2]] ?? 0;
    const start = startOfWeek(now);
    let target = addDays(start, weekday);
    if (formatDate(target) < formatDate(now)) target = addDays(start, 7 + weekday);
    return { date: formatDate(target), length: bare[0].length };
  }

  const monthDay = text.match(/^(\d{1,2})月(\d{1,2})[日号]/u);
  if (monthDay?.[1] && monthDay[2]) {
    const month = Number(monthDay[1]);
    const day = Number(monthDay[2]);
    const date = new Date(now.getFullYear(), month - 1, day);
    if (date.getMonth() === month - 1 && date.getDate() === day) {
      return { date: formatDate(date), length: monthDay[0].length };
    }
  }

  return undefined;
}

// 以「当前月的第 1 天」为锚点偏移，避免 12 月 + 1 直接按 0-based 月份计算出错。
function monthDate(now: Date, offset: number, day: number): string | undefined {
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const date = new Date(first.getFullYear(), first.getMonth(), day);
  if (
    date.getFullYear() !== first.getFullYear() ||
    date.getMonth() !== first.getMonth() ||
    date.getDate() !== day
  ) {
    return undefined;
  }
  return formatDate(date);
}

// 在整句话里查找日期表达，用于「有哪些任务明天到期」这种日期不在开头的句子。
export function findDateExpression(input: string, now: Date): DateExpression | undefined {
  for (let index = 0; index < input.length; index += 1) {
    const expression = matchDatePrefix(input.slice(index), now);
    if (expression) return { date: expression.date, length: index + expression.length };
  }
  return undefined;
}

const PERIOD_WORDS: Record<string, DuePeriod> = {
  早上: "morning",
  早晨: "morning",
  上午: "morning",
  中午: "noon",
  正午: "noon",
  下午: "afternoon",
  傍晚: "evening",
  晚上: "evening",
};

const CN_DIGITS: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

// 解析句首的时间段和可选的具体时刻，例如「下午」「明天下午3点」「今晚8点」。
// 没写日期时只返回时间段，由调用方决定补今天还是追问。
export function matchTimePrefix(input: string, now: Date): TimeExpression | undefined {
  const text = input.trimStart();

  const prefixed = text.match(/^(今晚|明早|明晚|早上|早晨|上午|中午|正午|下午|傍晚|晚上)(?:\s*的)?\s*/u);
  if (prefixed?.[1]) {
    const word = prefixed[1];
    const period: DuePeriod =
      word === "今晚" || word === "明晚" ? "evening" : word === "明早" ? "morning" : PERIOD_WORDS[word]!;
    const date =
      word === "今晚"
        ? formatDate(now)
        : word === "明早" || word === "明晚"
          ? formatDate(addDays(now, 1))
          : undefined;

    const rest = text.slice(prefixed[0].length);
    const clock = matchClock(rest, period);
    return {
      ...(date ? { date } : {}),
      period,
      ...(clock ? { time: clock.time } : {}),
      length: prefixed[0].length + (clock?.length ?? 0),
    };
  }

  const clock = matchClock(text, undefined);
  if (!clock) return undefined;
  return {
    period: clock.period,
    time: clock.time,
    length: clock.length,
  };
}

function matchClock(
  input: string,
  explicitPeriod: DuePeriod | undefined,
): { period: DuePeriod; time: string; length: number } | undefined {
  const text = input.trimStart();

  const colon = text.match(/^(\d{1,2})\s*[:：]\s*(\d{2})/u);
  if (colon?.[1] && colon[2]) {
    const hour = Number(colon[1]);
    const minute = Number(colon[2]);
    const time = normalizeClock(explicitPeriod ?? periodFromHour(hour), hour, minute);
    if (time) {
      return {
        period: explicitPeriod ?? periodFromHour(hour),
        time,
        length: colon[0].length,
      };
    }
  }

  const pointed = text.match(
    /^(\d{1,2}|[零一二两三四五六七八九十]{1,3})\s*点(?:\s*(半|(\d{1,2})\s*分?))?/u,
  );
  if (!pointed?.[1]) return undefined;

  const hour = /^\d+$/u.test(pointed[1]) ? Number(pointed[1]) : chineseNumber(pointed[1]);
  if (hour === undefined) return undefined;
  const minute = pointed[2] === "半" ? 30 : pointed[3] ? Number(pointed[3]) : 0;
  const period = explicitPeriod ?? periodFromHour(hour);
  const time = normalizeClock(period, hour, minute);
  if (!time) return undefined;

  return { period, time, length: pointed[0].length };
}

function chineseNumber(raw: string): number | undefined {
  if (!raw) return undefined;
  if (/^[零一二两三四五六七八九]$/u.test(raw)) return CN_DIGITS[raw];
  if (raw === "十") return 10;
  if (raw.startsWith("十")) return 10 + (CN_DIGITS[raw.slice(1)] ?? 0);
  if (raw.endsWith("十")) return (CN_DIGITS[raw[0] ?? ""] ?? 0) * 10;
  if (raw.includes("十")) {
    const [tens, ones] = raw.split("十");
    return (CN_DIGITS[tens ?? ""] ?? 0) * 10 + (CN_DIGITS[ones ?? ""] ?? 0);
  }
  return undefined;
}

function periodFromHour(hour: number): DuePeriod {
  if (hour < 12) return "morning";
  if (hour < 14) return "noon";
  if (hour < 18) return "afternoon";
  return "evening";
}

function normalizeClock(period: DuePeriod, rawHour: number, minute: number): string | undefined {
  if (!Number.isInteger(rawHour) || minute < 0 || minute > 59) return undefined;

  let hour = rawHour;
  if ((period === "noon" || period === "afternoon" || period === "evening") && hour >= 1 && hour < 12) {
    hour += 12;
  }

  if (period === "morning" && (hour < 5 || hour > 12)) return undefined;
  if (period === "noon" && (hour < 11 || hour > 14)) return undefined;
  if (period === "afternoon" && (hour < 12 || hour > 18)) return undefined;
  if (period === "evening" && (hour < 17 || hour > 23)) return undefined;

  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function isDueMomentPast(
  date: string,
  period: DuePeriod | undefined,
  time: string | undefined,
  now: Date,
): boolean {
  const today = formatDate(now);
  if (date < today) return true;
  if (date > today) return false;
  if (time) return currentClock(now) > time;
  return period ? currentClock(now) >= duePeriodEnd(period) : false;
}

function currentClock(now: Date): string {
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

export function parseWeekRange(
  text: string,
  now: Date,
): { from: string; to: string; label: "本周" | "下周" } | undefined {
  if (/本周|这周|这个星期|本星期/u.test(text)) {
    const from = startOfWeek(now);
    return { from: formatDate(from), to: formatDate(addDays(from, 6)), label: "本周" };
  }
  if (/下周|下个星期|下星期/u.test(text)) {
    const from = addDays(startOfWeek(now), 7);
    return { from: formatDate(from), to: formatDate(addDays(from, 6)), label: "下周" };
  }
  return undefined;
}

export function isOverdue(dueDate: string | undefined, now: Date): boolean {
  return Boolean(dueDate && dueDate < formatDate(now));
}

export function daysLate(dueDate: string, now: Date): number {
  const day = 86_400_000;
  const diff = Date.parse(formatDate(now)) - Date.parse(dueDate);
  return Math.max(1, Math.floor(diff / day));
}
