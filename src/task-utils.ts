import type { Task } from "./task-client.ts";
import { duePeriodEnd, duePeriodLabel, duePeriodRank } from "../shared/due.ts";

export function formatLocalDate(date: Date): string {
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

export function dueLabel(
  date: string,
  today: string,
  tomorrow: string,
  dayAfterTomorrow?: string,
): string {
  if (date === today) return "今天";
  if (date === tomorrow) return "明天";
  if (dayAfterTomorrow && date === dayAfterTomorrow) return "后天";
  const [, month, day] = date.split("-");
  return month && day ? `${Number(month)}月${Number(day)}日` : date;
}

export function formatDueMoment(
  task: Pick<Task, "dueDate" | "duePeriod" | "dueTime">,
  today: string,
  tomorrow: string,
  dayAfterTomorrow?: string,
): string {
  if (!task.dueDate) return "";
  const date = dueLabel(task.dueDate, today, tomorrow, dayAfterTomorrow);
  if (task.dueTime) return `${date} ${task.dueTime}`;
  return `${date}${duePeriodLabel(task.duePeriod)}`;
}

export function isTaskOverdue(
  task: Pick<Task, "done" | "dueDate" | "duePeriod" | "dueTime">,
  today: string,
  currentTime: string,
): boolean {
  if (task.done || !task.dueDate) return false;
  if (task.dueDate < today) return true;
  if (task.dueDate > today) return false;
  if (task.dueTime) return currentTime > task.dueTime;
  return task.duePeriod ? currentTime >= duePeriodEnd(task.duePeriod) : false;
}

export interface TaskGroup {
  key: string;
  title: string;
  items: Task[];
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

// 顶层任务按实际日期分组，避免所有未来任务都塞进一个「以后」。
export function groupTasks(tasks: Task[], now: Date = new Date()): TaskGroup[] {
  const today = formatLocalDate(now);
  const tomorrow = formatLocalDate(addDays(now, 1));
  const dayAfterTomorrow = formatLocalDate(addDays(now, 2));
  const currentTime = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  const pending = tasks.filter((task) => !task.parentId && !task.done);
  const overdue = pending.filter((task) => isTaskOverdue(task, today, currentTime));
  const active = pending.filter((task) => !isTaskOverdue(task, today, currentTime));
  const futureByDate = new Map<string, Task[]>();
  for (const task of active) {
    if (task.dueDate && task.dueDate > dayAfterTomorrow) {
      const bucket = futureByDate.get(task.dueDate) ?? [];
      bucket.push(task);
      futureByDate.set(task.dueDate, bucket);
    }
  }

  const futureGroups = [...futureByDate.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, items]) => ({
      key: `date-${date}`,
      title: futureDateLabel(date, today),
      items: items.sort(compareTasks),
    }));

  const undated = active.filter((task) => !task.dueDate);

  return [
    {
      key: "overdue",
      title: "逾期",
      items: overdue.sort(compareTasks),
    },
    {
      key: "today",
      title: "今天",
      items: active.filter((task) => task.dueDate === today).sort(compareTasks),
    },
    {
      key: "tomorrow",
      title: "明天",
      items: active.filter((task) => task.dueDate === tomorrow).sort(compareTasks),
    },
    {
      key: "dayAfterTomorrow",
      title: "后天",
      items: active.filter((task) => task.dueDate === dayAfterTomorrow).sort(compareTasks),
    },
    ...futureGroups,
    ...(undated.length ? [{ key: "undated", title: "未定", items: undated }] : []),
    {
      key: "done",
      title: "已完成",
      items: tasks.filter((task) => !task.parentId && task.done),
    },
  ].filter((group) => group.items.length > 0);
}

const PRIORITY_RANK: Record<string, number> = { high: 0, normal: 1, low: 2 };

function compareTasks(a: Task, b: Task): number {
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate.localeCompare(b.dueDate);
  }

  const periodDiff = duePeriodRank(a.duePeriod) - duePeriodRank(b.duePeriod);
  if (periodDiff !== 0) return periodDiff;

  if (a.dueTime !== b.dueTime) {
    if (!a.dueTime) return 1;
    if (!b.dueTime) return -1;
    return a.dueTime.localeCompare(b.dueTime);
  }

  return (PRIORITY_RANK[a.priority ?? "normal"] ?? 1) - (PRIORITY_RANK[b.priority ?? "normal"] ?? 1);
}

function futureDateLabel(date: string, today: string): string {
  const [year, month, day] = date.split("-").map(Number);
  if (!year || !month || !day) return date;

  const weekday = WEEKDAYS[new Date(year, month - 1, day).getDay()] ?? "";
  const yearPrefix = String(year) === today.slice(0, 4) ? "" : `${year}年`;
  return `${yearPrefix}${month}月${day}日 ${weekday}`.trim();
}
