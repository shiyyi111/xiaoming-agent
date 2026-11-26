import { formatDraftReply } from "../shared/draft.ts";
import { addDays, daysLate, formatDate, isDueMomentPast, startOfWeek } from "./agent-dates.ts";
import { duePeriodLabel, duePeriodRank } from "../shared/due.ts";
import type { MatchableTask, Priority, PriorityFilter } from "./agent-types.ts";
import { PROMPTS } from "./agent-prompts.ts";

export type ReplyResult =
  | {
      kind: "created";
      task: MatchableTask;
      total: number;
      duplicate: boolean;
      parentTitle?: string;
    }
  | {
      kind: "createdWithSubtasks";
      task: MatchableTask;
      subtasks: MatchableTask[];
      total: number;
      duplicate: boolean;
    }
  | {
      kind: "createdMany";
      tasks: MatchableTask[];
      total: number;
      duplicates: string[];
    }
  | {
      kind: "breakdownDraft";
      task: MatchableTask;
      total: number;
      duplicate: boolean;
      steps: string[];
      created?: boolean;
    }
  | {
      kind: "addedSubtasks";
      parent: MatchableTask;
      subtasks: MatchableTask[];
      total: number;
    }
  | {
      kind: "listed";
      tasks: MatchableTask[];
      // 过滤后的任务只用于统计和顶层展示；子任务从完整清单补全，作为父任务的上下文。
      allTasks?: MatchableTask[];
      dueOn?: string;
      dueFrom?: string;
      dueTo?: string;
      overdue?: boolean;
      priority?: PriorityFilter;
      parentQuery?: string;
    }
  | { kind: "completed"; task: MatchableTask; already: boolean; cascaded?: number }
  | { kind: "deleted"; task: MatchableTask; subtasks?: number }
  | { kind: "confirmCascade"; task: MatchableTask; subtasks: MatchableTask[] }
  | { kind: "missing"; query: string; tasks: MatchableTask[] }
  | { kind: "missingParent"; query: string }
  | { kind: "missing-target"; action: "complete" | "delete"; tasks: MatchableTask[] }
  | {
      kind: "choose";
      action: "complete" | "delete";
      candidates: MatchableTask[];
      parentTitles?: Record<string, string>;
    }
  | { kind: "clarify"; question: string }
  | { kind: "cancelled" }
  | { kind: "unknown"; degraded?: boolean }
  | { kind: "breakdownUnavailable" }
  | { kind: "plan"; results: ReplyResult[] }
  | { kind: "planFailed"; step: number; total: number; result: ReplyResult }
  | { kind: "error"; message: string };

const MAX_LIST = 20;
const MAX_PREVIEW = 5;

const PRIORITY_RANK: Record<Priority, number> = { high: 0, normal: 1, low: 2 };

export function render(result: ReplyResult, now: Date = new Date()): string {
  switch (result.kind) {
    case "created": {
      const base = result.parentTitle
        ? PROMPTS.createdSubtask(result.task.title, result.parentTitle, result.total)
        : PROMPTS.created(result.task.title, result.total);
      return result.duplicate ? `${base}${PROMPTS.duplicate}` : base;
    }
    case "createdWithSubtasks": {
      const base = PROMPTS.createdWithSubtasks(
        result.task.title,
        result.subtasks.map((subtask) => subtask.title),
        result.total,
      );
      return result.duplicate ? `${base}${PROMPTS.duplicate}` : base;
    }
    case "createdMany": {
      const lines = result.tasks.map((task, index) => `${index + 1}. ${formatTask(task, now)}`);
      const base = `已添加 ${result.tasks.length} 条待办：\n${lines.join(
        "\n",
      )}\n现在共有 ${result.total} 条待办。`;
      return result.duplicates.length
        ? `${base}\n${PROMPTS.duplicateMany(result.duplicates.length)}`
        : base;
    }
    case "breakdownDraft": {
      const draft = formatDraftReply(result.task.title, result.steps);
      // 任务已经存在时只展示草案，不再重复说「已添加」。
      if (result.created === false) return draft;
      const base = PROMPTS.created(result.task.title, result.total);
      const created = result.duplicate ? `${base}${PROMPTS.duplicate}` : base;
      return `${created}\n${draft}`;
    }
    case "addedSubtasks":
      return PROMPTS.addedSubtasks(
        result.parent.title,
        result.subtasks.map((subtask) => subtask.title),
        result.total,
      );
    case "listed":
      return renderList(result, now);
    case "completed": {
      if (result.cascaded) {
        return PROMPTS.completedWithSubtasks(result.task.title, result.cascaded);
      }
      return result.already
        ? PROMPTS.alreadyDone(result.task.title)
        : PROMPTS.completed(result.task.title);
    }
    case "deleted":
      return PROMPTS.deleted(result.task.title, result.subtasks);
    case "confirmCascade":
      return renderCascade(result.task, result.subtasks, now);
    case "missing":
      return `${PROMPTS.missing(result.query)}${renderPreview(result.tasks, now)}`;
    case "missingParent":
      return PROMPTS.missingParent(result.query);
    case "missing-target":
      return `${PROMPTS.missingTarget(result.action)}${renderPreview(result.tasks, now)}`;
    case "choose":
      return renderChoices(result.action, result.candidates, result.parentTitles, now);
    case "clarify":
      return result.question;
    case "cancelled":
      return PROMPTS.cancelled;
    case "unknown":
      return result.degraded ? PROMPTS.unknownDegraded : PROMPTS.unknown;
    case "breakdownUnavailable":
      return PROMPTS.breakdownUnavailable;
    case "plan":
      return result.results.map((item) => render(item, now)).join("\n");
    case "planFailed":
      return `第 ${result.step}/${result.total} 步没有执行成功，未写入任何改动。\n${render(
        result.result,
        now,
      )}`;
    case "error":
      return result.message;
  }
}

function renderList(result: Extract<ReplyResult, { kind: "listed" }>, now: Date): string {
  if (!result.tasks.length) {
    if (result.parentQuery) return PROMPTS.noSubtasks(result.parentQuery);
    if (result.overdue) return PROMPTS.noOverdue;
    if (result.dueOn) return PROMPTS.noDue(dueLabel(result.dueOn, now));
    if (result.dueFrom && result.dueTo) return PROMPTS.noDue(rangeLabel(result, now));
    if (result.priority) return PROMPTS.noPriority(result.priority);
    return PROMPTS.emptyList;
  }

  const lines = layout(result.tasks, now, result.allTasks);
  const shown = lines.slice(0, MAX_LIST);
  const text = `${header(result, result.tasks.length, now)}\n${shown.join("\n")}`;
  const hidden = lines.length - shown.length;
  return hidden > 0 ? `${text}\n${PROMPTS.more(hidden)}` : text;
}

// 顶层任务编号，子任务缩进且不占编号，避免「第 2 条」指代混乱。
function layout(tasks: MatchableTask[], now: Date, allTasks: MatchableTask[] = tasks): string[] {
  const tops = tasks.filter((task) => !task.parentId).sort(compareTasks);
  const children = new Map<string, MatchableTask[]>();
  for (const task of allTasks) {
    if (!task.parentId) continue;
    const bucket = children.get(task.parentId) ?? [];
    bucket.push(task);
    children.set(task.parentId, bucket);
  }

  const lines: string[] = [];
  let index = 0;
  for (const top of tops) {
    index += 1;
    lines.push(`${index}. ${formatTask(top, now)}`);
    const subtasks = (children.get(top.id) ?? []).sort(compareSubtasks);
    for (const subtask of subtasks) {
      lines.push(`   - ${formatTask(subtask, now)}`);
    }
  }

  // 按条件过滤后父任务可能不在结果里，孤立子任务兜底显示，避免丢数据。
  const topIds = new Set(tops.map((task) => task.id));
  const orphans = tasks
    .filter((task) => task.parentId && !topIds.has(task.parentId))
    .sort(compareTasks);
  for (const orphan of orphans) {
    index += 1;
    lines.push(`${index}. ${formatTask(orphan, now)}（子任务）`);
  }

  return lines;
}

function compareTasks(a: MatchableTask, b: MatchableTask): number {
  if (a.done !== b.done) return a.done ? 1 : -1;

  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  }

  const periodDiff = duePeriodRank(a.duePeriod) - duePeriodRank(b.duePeriod);
  if (periodDiff !== 0) return periodDiff;

  if (a.dueTime !== b.dueTime) {
    if (!a.dueTime) return 1;
    if (!b.dueTime) return -1;
    return a.dueTime < b.dueTime ? -1 : 1;
  }

  return PRIORITY_RANK[a.priority ?? "normal"] - PRIORITY_RANK[b.priority ?? "normal"];
}

// 子任务按拆解顺序展示，完成状态不改变步骤位置。
function compareSubtasks(a: MatchableTask, b: MatchableTask): number {
  if (a.order !== undefined || b.order !== undefined) {
    return (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER);
  }
  return compareTasks(a, b);
}

function header(
  result: Extract<ReplyResult, { kind: "listed" }>,
  count: number,
  now: Date,
): string {
  if (result.parentQuery) return PROMPTS.subtaskHeader(count, result.parentQuery);
  if (result.overdue) return PROMPTS.overdueHeader(count);
  if (result.dueOn) return PROMPTS.dueHeader(count, dueLabel(result.dueOn, now));
  if (result.dueFrom && result.dueTo) {
    return PROMPTS.dueHeader(count, rangeLabel(result, now));
  }
  if (result.priority) return PROMPTS.priorityHeader(count, result.priority);
  return PROMPTS.listHeader(count);
}

function rangeLabel(result: { dueFrom?: string; dueTo?: string }, now: Date): string {
  const thisWeek = startOfWeek(now);
  if (
    result.dueFrom === formatDate(thisWeek) &&
    result.dueTo === formatDate(addDays(thisWeek, 6))
  ) {
    return "本周";
  }
  const nextWeek = addDays(thisWeek, 7);
  if (
    result.dueFrom === formatDate(nextWeek) &&
    result.dueTo === formatDate(addDays(nextWeek, 6))
  ) {
    return "下周";
  }
  return result.dueFrom && result.dueTo
    ? `${dateLabel(result.dueFrom)}至${dateLabel(result.dueTo)}`
    : "这个时间段";
}

function renderChoices(
  action: "complete" | "delete",
  candidates: MatchableTask[],
  parentTitles: Record<string, string> | undefined,
  now: Date,
): string {
  const lines = candidates.map((task, index) => {
    const parent = task.parentId ? parentTitles?.[task.parentId] : undefined;
    return `${index + 1}. ${formatTask(task, now, parent)}`;
  });
  return [PROMPTS.candidateHeader(candidates.length), ...lines, PROMPTS.askWhich(action)].join(
    "\n",
  );
}

function renderCascade(task: MatchableTask, subtasks: MatchableTask[], now: Date): string {
  const lines = subtasks.map((subtask, index) => `${index + 1}. ${formatTask(subtask, now)}`);
  return [
    `「${task.title}」还有 ${subtasks.length} 个子任务没完成：`,
    ...lines,
    PROMPTS.askCascade,
  ].join("\n");
}

function renderPreview(tasks: MatchableTask[], now: Date): string {
  if (!tasks.length) return "\n你还没有待办。";

  const tops = tasks.filter((task) => !task.parentId);
  const shown = tops.slice(0, MAX_PREVIEW);
  const lines = shown.map((task, index) => `${index + 1}. ${formatTask(task, now)}`);
  return `\n当前有 ${tops.length} 条待办：\n${lines.join("\n")}`;
}

function formatTask(task: MatchableTask, now: Date, parentTitle?: string): string {
  const meta: string[] = [];
  if (parentTitle) meta.push(`属于「${parentTitle}」`);
  if (task.done) meta.push("已完成");
  if (task.dueDate) {
    if (!task.done && isDueMomentPast(task.dueDate, task.duePeriod, task.dueTime, now)) {
      meta.push(
        task.dueDate < formatDate(now)
          ? `已逾期 ${daysLate(task.dueDate, now)} 天`
          : task.dueTime
            ? `已过 ${task.dueTime}`
            : "已过时间",
      );
    } else {
      meta.push(`${dueMomentLabel(task.dueDate, task.duePeriod, task.dueTime, now)}到期`);
    }
  }
  if (task.priority === "high") meta.push("高优先级");
  if (task.priority === "low") meta.push("低优先级");

  return meta.length ? `${task.title}（${meta.join("；")}）` : task.title;
}

function dueMomentLabel(
  date: string,
  period: MatchableTask["duePeriod"],
  time: string | undefined,
  now: Date,
): string {
  const dateText = dueLabel(date, now);
  if (time) return `${dateText} ${time}`;
  return `${dateText}${duePeriodLabel(period)}`;
}

function dueLabel(date: string, now: Date): string {
  if (date === formatDate(now)) return "今天";
  if (date === formatDate(addDays(now, 1))) return "明天";
  if (date === formatDate(addDays(now, 2))) return "后天";

  const [, month, day] = date.split("-");
  return month && day ? `${Number(month)}月${Number(day)}日` : date;
}

function dateLabel(date: string): string {
  const [, month, day] = date.split("-");
  return month && day ? `${Number(month)}月${Number(day)}日` : date;
}
