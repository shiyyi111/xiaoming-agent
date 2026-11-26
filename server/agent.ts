import type { ChatMessage } from "../shared/chat.ts";
import { formatDate, isDueMomentPast, matchDatePrefix } from "./agent-dates.ts";
import type {
  Action,
  AgentTrace,
  ChatContext,
  IntentResult,
  IntentTask,
  MatchableTask,
  UnderstandInput,
} from "./agent-types.ts";
import { extractAttributes, normalize, parseCommand, parseContext } from "./agent-parser.ts";
import { matchTask } from "./agent-matcher.ts";
import { PROMPTS } from "./agent-prompts.ts";
import { render, type ReplyResult } from "./agent-reply.ts";
import type { TaskStore } from "./task-store.ts";

export type Understand = (input: UnderstandInput) => Promise<IntentResult | undefined>;

export type Breakdown = (input: {
  title: string;
  tasks: { title: string; done: boolean }[];
}) => Promise<string[] | undefined>;

export interface AgentOptions {
  tasks: TaskStore;
  understand?: Understand;
  breakdown?: Breakdown;
  now?: () => Date;
  onTrace?: (trace: AgentTrace) => void;
}

const QUOTES = /[「」『』“”"'‘’《》]/gu;
const TIME_OF_DAY = /^(?:上午|下午|中午|晚上|早上|今晚|明早|明晚)/u;
const RULE_CONFIDENCE = 0.8;
const MODEL_CONFIDENCE = 0.5;
const MAX_CONTEXT_TASKS = 200;
const MAX_RECENT_DONE = 20;

export interface AgentReply {
  (messages: ChatMessage[]): Promise<string>;
  detailed: (messages: ChatMessage[]) => Promise<{ reply: string; trace: AgentTrace }>;
}

export function createAgent({
  tasks,
  understand,
  breakdown,
  now = () => new Date(),
  onTrace,
}: AgentOptions): AgentReply {
  function finish(answer: string, trace: AgentTrace): { reply: string; trace: AgentTrace } {
    emitTrace(onTrace, trace);
    return { reply: answer, trace };
  }

  async function detailed(messages: ChatMessage[]): Promise<{ reply: string; trace: AgentTrace }> {
    const startedAt = Date.now();
    const text = messages.at(-1)?.content ?? "";
    const context = parseContext(messages);
    const current = now();

    // 第一层：显式命令。命中即本地执行，不调模型，保证基本 CRUD 离线可用。
    const command = parseCommand(text, context, current);
    let action: Action | undefined;
    let modelAnswered = false;
    let source: AgentTrace["source"] = "fallback";
    let confidence: number | undefined;
    let promptChars: number | undefined;

    if (command && command.confidence >= RULE_CONFIDENCE) {
      action = command.action;
      source = "rule";
      confidence = command.confidence;
    } else if (understand) {
      // 第二层：规则没把握，交给模型理解完整意图和槽位。
      try {
        const recentMessages = messages
          .slice(0, -1)
          .slice(-6)
          .map((message) => ({
            role: message.role,
            content:
              message.content.length > 800 ? `${message.content.slice(0, 800)}…` : message.content,
          }));

        const input = {
          text,
          tasks: describeTasks(tasks, text, context),
          today: formatDate(current),
          ...(context.lastListed?.length
            ? { lastListed: context.lastListed.map(({ title, done }) => ({ title, done })) }
            : {}),
          ...(recentMessages.length ? { recentMessages } : {}),
        };
        promptChars = JSON.stringify(input).length;

        const intent = await understand(input);
        if (intent) {
          modelAnswered = true;
          source = "model";
          confidence = intent.confidence;
          if (intent.confidence >= MODEL_CONFIDENCE && intent.action.type !== "unknown") {
            if (intent.action.type === "create") {
              action = enrichCreate(intent.action, text, current);
            } else if (intent.action.type === "create_many") {
              action = enrichCreateMany(intent.action, text, current);
            } else if (intent.action.type === "plan") {
              action = enrichPlan(intent.action, text, current);
            } else {
              action = intent.action;
            }
          }
        }
      } catch {
        // 模型失败只影响规则没命中的句子，不影响已经直接执行的基本 CRUD。
      }
    }

    const traceBase = {
      source,
      ...(confidence !== undefined ? { confidence } : {}),
      ...(promptChars !== undefined ? { promptChars } : {}),
    };

    if (!action) {
      // 模型给出了低置信度或 unknown 时不算故障；模型没响应才算降级。
      const degraded = !modelAnswered;
      const answer = render({ kind: "unknown", degraded }, current);
      return finish(answer, {
        ...traceBase,
        actionType: "unknown",
        source: modelAnswered ? "model" : "fallback",
        decision: degraded ? "degraded" : "unknown",
        latencyMs: Date.now() - startedAt,
        degraded,
      });
    }

    if (action.type === "breakdown") {
      const answer = await handleBreakdown(action, { tasks, breakdown, context, current });
      return finish(answer, {
        ...traceBase,
        actionType: action.type,
        action,
        decision: "draft",
        latencyMs: Date.now() - startedAt,
        degraded: false,
      });
    }

    const result = execute(action, tasks, context, current);
    const answer = render(result, current);
    const candidateCount = candidateCountFor(result);
    return finish(answer, {
      ...traceBase,
      actionType: action.type,
      action,
      decision: decisionFor(result),
      latencyMs: Date.now() - startedAt,
      degraded: false,
      ...(candidateCount !== undefined ? { candidateCount } : {}),
    });
  }

  return Object.assign(
    (messages: ChatMessage[]) => detailed(messages).then((result) => result.reply),
    { detailed },
  );
}

function emitTrace(onTrace: AgentOptions["onTrace"], trace: AgentTrace): void {
  try {
    onTrace?.(trace);
  } catch {
    // 观测回调不能影响主流程。
  }
}

function decisionFor(result: ReplyResult): AgentTrace["decision"] {
  switch (result.kind) {
    case "created":
    case "createdWithSubtasks":
    case "createdMany":
    case "addedSubtasks":
    case "listed":
    case "completed":
    case "deleted":
      return "executed";
    case "confirmCascade":
    case "missing":
    case "missingParent":
    case "missing-target":
    case "choose":
    case "clarify":
      return "clarify";
    case "breakdownDraft":
      return "draft";
    case "cancelled":
      return "cancelled";
    case "unknown":
      return result.degraded ? "degraded" : "unknown";
    case "plan":
      return "executed";
    case "planFailed":
      return "clarify";
    case "breakdownUnavailable":
    case "error":
      return "degraded";
  }
}

function candidateCountFor(result: ReplyResult): number | undefined {
  if (result.kind === "choose") return result.candidates.length;
  if (result.kind === "missing") return result.tasks.length;
  if (result.kind === "missing-target") return result.tasks.length;
  return undefined;
}

function describeTasks(tasks: TaskStore, text: string, context: ChatContext): IntentTask[] {
  const all = tasks.list();
  const byId = new Map(all.map((task) => [task.id, task]));
  const selected: typeof all = [];
  const seen = new Set<string>();

  // 父任务先入列，保证裁剪时不会只留下子任务。
  const add = (task: (typeof all)[number] | undefined) => {
    if (!task || seen.has(task.id)) return;
    if (task.parentId) add(byId.get(task.parentId));
    seen.add(task.id);
    selected.push(task);
  };

  // 1. 当前句相关的候选优先，避免大量任务把真正要操作的目标挤出上下文。
  for (const candidate of matchTask(text, all).candidates) add(byId.get(candidate.id));

  // 2. 上一轮列表、候选和活跃父任务。
  const pinnedTitles = new Set([
    ...(context.lastListed ?? []).map((item) => item.title),
    ...(context.candidates ?? []).map((item) => item.title),
    ...(context.lastParent ? [context.lastParent] : []),
  ]);
  for (const task of all) {
    if (pinnedTitles.has(task.title)) add(task);
  }

  // 3. 未完成优先，4. 最近完成的少量保留。
  for (const task of all) {
    if (!task.done) add(task);
  }
  for (const task of all.filter((task) => task.done).slice(-MAX_RECENT_DONE)) {
    add(task);
  }

  // 5. 选中的父任务带出子任务，保留层级语境。
  const selectedIds = new Set(selected.map((task) => task.id));
  for (const task of all) {
    if (task.parentId && selectedIds.has(task.parentId)) add(task);
  }

  const titleById = new Map(all.map((task) => [task.id, task.title]));
  return selected.slice(0, MAX_CONTEXT_TASKS).map((task) => {
    const parent = task.parentId ? titleById.get(task.parentId) : undefined;
    const dueDate = task.dueDate;
    return {
      title: task.title,
      done: task.done,
      ...(parent ? { parent } : {}),
      ...(typeof dueDate === "string" ? { dueDate } : {}),
      ...(task.duePeriod ? { duePeriod: task.duePeriod } : {}),
      ...(task.dueTime ? { dueTime: task.dueTime } : {}),
    };
  });
}

// 模型只负责意图和标题；日期、优先级仍从原句和标题里兜底提取，避免模型漏字段。
function enrichCreate(action: Extract<Action, { type: "create" }>, text: string, now: Date) {
  const fromTitle = extractAttributes(action.title, now);
  const fromText = extractAttributes(normalize(text), now);
  const title = (fromTitle.title || action.title).replace(QUOTES, "").trim() || action.title;
  // 原句里的明确日期优先于模型返回值，避免「下个月23号」被模型漏掉或算错。
  const dueDate = fromText.dueDate ?? action.dueDate ?? fromTitle.dueDate;
  const duePeriod = fromText.duePeriod ?? action.duePeriod ?? fromTitle.duePeriod;
  const dueTime = fromText.dueTime ?? action.dueTime ?? fromTitle.dueTime;
  const priority = action.priority ?? fromTitle.priority ?? fromText.priority;
  const timeChoice =
    fromText.periodEnded && !action.dueDate && dueDate === formatDate(now) && duePeriod
      ? { period: duePeriod, ...(dueTime ? { dueTime } : {}) }
      : undefined;

  return {
    ...action,
    title,
    ...(dueDate ? { dueDate } : {}),
    ...(duePeriod ? { duePeriod } : {}),
    ...(dueTime ? { dueTime } : {}),
    ...(priority ? { priority } : {}),
    ...(timeChoice ? { timeChoice } : {}),
  };
}

function enrichCreateMany(
  action: Extract<Action, { type: "create_many" }>,
  text: string,
  now: Date,
) {
  const sentenceDue = matchDatePrefix(normalize(text), now)?.date;

  return {
    ...action,
    tasks: action.tasks.map((task) => {
      const attributes = extractAttributes(task.title, now);
      const title = attributes.title || task.title;
      const dueDate =
        (attributes.implicitPeriodDate && sentenceDue ? sentenceDue : attributes.dueDate) ??
        task.dueDate ??
        (sentenceDue && TIME_OF_DAY.test(title) ? sentenceDue : undefined);
      const duePeriod = attributes.duePeriod ?? task.duePeriod;
      const dueTime = attributes.dueTime ?? task.dueTime;
      const priority = attributes.priority ?? task.priority;

      return {
        title,
        ...(dueDate ? { dueDate } : {}),
        ...(duePeriod ? { duePeriod } : {}),
        ...(dueTime ? { dueTime } : {}),
        ...(priority ? { priority } : {}),
      };
    }),
  };
}

type PlanAction = Extract<Action, { type: "plan" }>;

// 计划里的创建步骤也走同一套日期/标题兜底，避免模型漏字段。
function enrichPlan(action: PlanAction, text: string, now: Date): PlanAction {
  return {
    ...action,
    steps: action.steps.map((step) => {
      if (step.type === "create") return enrichCreate(step, text, now);
      if (step.type === "create_many") return enrichCreateMany(step, text, now);
      return step;
    }),
  };
}

type CompleteAction = Extract<Action, { type: "complete" }>;
type DeleteAction = Extract<Action, { type: "delete" }>;
type CreateAction = Extract<Action, { type: "create" }>;
type CreateManyAction = Extract<Action, { type: "create_many" }>;
type AddSubtasksAction = Extract<Action, { type: "add_subtasks" }>;
type ListAction = Extract<Action, { type: "list" }>;

type Resolved =
  | { kind: "one"; task: MatchableTask }
  | { kind: "many"; tasks: MatchableTask[] }
  | { kind: "query"; query: string }
  | { kind: "gone"; title: string }
  | { kind: "none" };

function execute(action: Action, tasks: TaskStore, context: ChatContext, now: Date): ReplyResult {
  switch (action.type) {
    case "create":
      return executeCreate(action, tasks);
    case "create_many":
      return executeCreateMany(action, tasks);
    case "add_subtasks":
      return executeAddSubtasks(action, tasks);
    case "list":
      return executeList(action, tasks, now);
    case "complete":
      return executeComplete(action, tasks, context);
    case "delete":
      return executeDelete(action, tasks, context);
    case "breakdown":
      return { kind: "clarify", question: PROMPTS.askBreakdown };
    case "plan":
      return executePlan(action, tasks, context, now);
    case "cancel":
      return { kind: "cancelled" };
    case "clarify":
      return { kind: "clarify", question: action.question };
    case "unknown":
      return { kind: "unknown" };
  }
}

const PLAN_STEP_TYPES = new Set<Action["type"]>(["create", "create_many", "add_subtasks", "list"]);
const MAX_PLAN_STEPS = 3;

class PlanStepFailure extends Error {
  readonly step: number;
  readonly result: ReplyResult;

  constructor(step: number, result: ReplyResult) {
    super("plan step failed");
    this.step = step;
    this.result = result;
  }
}

// 多动作只在事务里执行：任一步失败都不写库，避免半完成状态。
function executePlan(
  action: Extract<Action, { type: "plan" }>,
  tasks: TaskStore,
  context: ChatContext,
  now: Date,
): ReplyResult {
  const steps = action.steps;
  if (!steps.length) return { kind: "clarify", question: "这个计划还没有步骤。" };
  if (steps.length > MAX_PLAN_STEPS) {
    return { kind: "clarify", question: `一次最多执行 ${MAX_PLAN_STEPS} 个步骤。` };
  }
  if (steps.some((step) => !PLAN_STEP_TYPES.has(step.type))) {
    return { kind: "clarify", question: "这个组合暂时不支持，请拆开说。" };
  }

  try {
    const results = tasks.transaction((tx) =>
      steps.map((step, index) => {
        const result = execute(step, tx, context, now);
        if (!isPlanStepSuccess(result)) {
          throw new PlanStepFailure(index + 1, result);
        }
        return result;
      }),
    );
    return { kind: "plan", results };
  } catch (error) {
    if (error instanceof PlanStepFailure) {
      return { kind: "planFailed", step: error.step, total: steps.length, result: error.result };
    }
    return { kind: "error", message: "这个计划没有执行成功，未写入任何改动。" };
  }
}

function isPlanStepSuccess(result: ReplyResult): boolean {
  return (
    result.kind === "created" ||
    result.kind === "createdWithSubtasks" ||
    result.kind === "createdMany" ||
    result.kind === "addedSubtasks" ||
    result.kind === "listed"
  );
}

function executeCreate(action: CreateAction, tasks: TaskStore): ReplyResult {
  const trimmed = action.title.trim();
  if (!trimmed) return { kind: "clarify", question: PROMPTS.askTitle };
  if (trimmed.length > 200) return { kind: "error", message: PROMPTS.titleTooLong };
  if (action.timeChoice) {
    return {
      kind: "clarify",
      question: PROMPTS.askImplicitPeriod(
        trimmed,
        action.timeChoice.period,
        action.timeChoice.dueTime,
      ),
    };
  }

  const all = tasks.list();
  const duplicate = all.some((task) => task.title === trimmed);
  const task = tasks.create(trimmed, {
    ...(action.dueDate ? { dueDate: action.dueDate } : {}),
    ...(action.duePeriod ? { duePeriod: action.duePeriod } : {}),
    ...(action.dueTime ? { dueTime: action.dueTime } : {}),
    ...(action.priority ? { priority: action.priority } : {}),
  });

  // 只有用户明确说出的子任务才装配；模型推测的步骤一律不写库。
  const subtaskTitles =
    action.subtasksSource === "user" ? normalizeSubtaskTitles(action.subtasks ?? [], trimmed) : [];

  if (subtaskTitles.length) {
    const created: MatchableTask[] = [];
    let current = tasks.list();
    let order = nextOrder(current, task.id);

    for (const title of subtaskTitles) {
      if (current.some((item) => item.parentId === task.id && item.title === title)) continue;
      const subtask = tasks.create(title, { parentId: task.id, order });
      created.push(subtask);
      order += 1;
      current = tasks.list();
    }

    if (created.length) {
      return {
        kind: "createdWithSubtasks",
        task,
        subtasks: created,
        total: countTops(tasks),
        duplicate,
      };
    }
  }

  return {
    kind: "created",
    task,
    total: countTops(tasks),
    duplicate,
  };
}

function executeAddSubtasks(action: AddSubtasksAction, tasks: TaskStore): ReplyResult {
  const all = tasks.list();
  const matched = matchTask(
    action.parentQuery,
    all.filter((task) => !task.parentId),
  );
  if (matched.kind !== "single" || !matched.task) {
    return { kind: "missingParent", query: action.parentQuery };
  }

  const parent = matched.task;
  const titles = normalizeSubtaskTitles(action.titles, parent.title);
  let current = tasks.list();
  let order = nextOrder(current, parent.id);
  const created: MatchableTask[] = [];

  for (const title of titles) {
    if (current.some((task) => task.parentId === parent.id && task.title === title)) continue;
    const subtask = tasks.create(title, { parentId: parent.id, order });
    created.push(subtask);
    order += 1;
    current = tasks.list();
  }

  if (!created.length) return { kind: "error", message: PROMPTS.subtasksExist };

  return {
    kind: "addedSubtasks",
    parent,
    subtasks: created,
    total: countTops(tasks),
  };
}

function executeCreateMany(action: CreateManyAction, tasks: TaskStore): ReplyResult {
  const normalized = action.tasks
    .map((task) => ({ ...task, title: task.title.trim() }))
    .filter((task) => task.title);
  if (!normalized.length) return { kind: "clarify", question: PROMPTS.askTitle };
  if (normalized.some((task) => task.title.length > 200)) {
    return { kind: "error", message: PROMPTS.titleTooLong };
  }

  const seen = new Set<string>();
  const unique = normalized.filter((task) => {
    if (seen.has(task.title)) return false;
    seen.add(task.title);
    return true;
  });

  const all = tasks.list();
  const duplicates = unique
    .filter((task) => all.some((item) => item.title === task.title))
    .map((task) => task.title);

  const created = unique.map((task) =>
    tasks.create(task.title, {
      ...(task.dueDate ? { dueDate: task.dueDate } : {}),
      ...(task.duePeriod ? { duePeriod: task.duePeriod } : {}),
      ...(task.dueTime ? { dueTime: task.dueTime } : {}),
      ...(task.priority ? { priority: task.priority } : {}),
    }),
  );

  return { kind: "createdMany", tasks: created, total: countTops(tasks), duplicates };
}

function countTops(tasks: TaskStore): number {
  return tasks.list().filter((task) => !task.parentId).length;
}

// 候选列表是扁平的，给子任务补上父任务标题，避免「订机票」和「订机票和酒店」分不清。
function parentTitlesFor(
  tasks: TaskStore,
  candidates: MatchableTask[],
): Record<string, string> | undefined {
  const titleById = new Map(tasks.list().map((task) => [task.id, task.title]));
  const titles: Record<string, string> = {};

  for (const task of candidates) {
    if (!task.parentId) continue;
    const parent = titleById.get(task.parentId);
    if (parent) titles[task.parentId] = parent;
  }

  return Object.keys(titles).length ? titles : undefined;
}

function nextOrder(tasks: MatchableTask[], parentId: string): number {
  let next = 0;
  for (const task of tasks) {
    if (task.parentId === parentId) next = Math.max(next, (task.order ?? -1) + 1);
  }
  return next;
}

function executeList(action: ListAction, tasks: TaskStore, now: Date): ReplyResult {
  let filtered = tasks.list();

  if (action.parentQuery) {
    const parents = matchTask(
      action.parentQuery,
      tasks.list().filter((task) => !task.parentId),
    );
    if (parents.kind !== "single" || !parents.task) {
      return { kind: "missing", query: action.parentQuery, tasks: [] };
    }
    filtered = filtered.filter((task) => task.parentId === parents.task?.id);
  }

  if (action.dueOn) {
    filtered = filtered.filter((task) => task.dueDate === action.dueOn);
  } else if (action.dueFrom && action.dueTo) {
    filtered = filtered.filter(
      (task) => task.dueDate && task.dueDate >= action.dueFrom! && task.dueDate <= action.dueTo!,
    );
  } else if (action.overdue) {
    filtered = filtered.filter(
      (task) =>
        task.dueDate &&
        !task.done &&
        isDueMomentPast(task.dueDate, task.duePeriod, task.dueTime, now),
    );
  }

  if (action.priority) {
    filtered = filtered.filter((task) => task.priority === action.priority);
  }

  return {
    kind: "listed",
    tasks: filtered,
    allTasks: tasks.list(),
    ...(action.dueOn ? { dueOn: action.dueOn } : {}),
    ...(action.dueFrom && action.dueTo ? { dueFrom: action.dueFrom, dueTo: action.dueTo } : {}),
    ...(action.overdue ? { overdue: true } : {}),
    ...(action.priority ? { priority: action.priority } : {}),
    ...(action.parentQuery ? { parentQuery: action.parentQuery } : {}),
  };
}

function executeComplete(
  action: CompleteAction,
  tasks: TaskStore,
  context: ChatContext,
): ReplyResult {
  const resolved = resolveTarget(action, tasks, context);

  if (resolved.kind === "one") {
    const task = resolved.task;
    const subtasks = tasks.list().filter((item) => item.parentId === task.id);
    const undone = subtasks.filter((item) => !item.done);

    // 还有未完成子任务时先问一次，避免误伤。
    if (undone.length && action.cascade === undefined) {
      return { kind: "confirmCascade", task, subtasks: undone };
    }

    if (action.cascade === true) {
      for (const subtask of undone) tasks.update(subtask.id, { done: true });
    }

    if (task.done && action.cascade !== true) {
      return { kind: "completed", task, already: true };
    }

    const updated = tasks.update(task.id, { done: true }) ?? task;
    return {
      kind: "completed",
      task: updated,
      already: false,
      ...(action.cascade === true && undone.length ? { cascaded: undone.length } : {}),
    };
  }

  if (resolved.kind === "many") {
    return {
      kind: "choose",
      action: "complete",
      candidates: resolved.tasks,
      parentTitles: parentTitlesFor(tasks, resolved.tasks),
    };
  }

  if (resolved.kind === "query") {
    return { kind: "missing", query: resolved.query, tasks: tasks.list() };
  }

  if (resolved.kind === "gone") {
    return { kind: "missing", query: resolved.title, tasks: tasks.list() };
  }

  return { kind: "missing-target", action: "complete", tasks: tasks.list() };
}

function executeDelete(action: DeleteAction, tasks: TaskStore, context: ChatContext): ReplyResult {
  const resolved = resolveTarget(action, tasks, context);

  if (resolved.kind === "one") {
    const subtasks = tasks.list().filter((item) => item.parentId === resolved.task.id);
    const removed = tasks.remove(resolved.task.id);
    if (!removed) {
      return { kind: "missing-target", action: "delete", tasks: tasks.list() };
    }
    return {
      kind: "deleted",
      task: resolved.task,
      ...(subtasks.length ? { subtasks: subtasks.length } : {}),
    };
  }

  if (resolved.kind === "many") {
    return {
      kind: "choose",
      action: "delete",
      candidates: resolved.tasks,
      parentTitles: parentTitlesFor(tasks, resolved.tasks),
    };
  }

  if (resolved.kind === "query") {
    return { kind: "missing", query: resolved.query, tasks: tasks.list() };
  }

  if (resolved.kind === "gone") {
    return { kind: "missing", query: resolved.title, tasks: tasks.list() };
  }

  return { kind: "missing-target", action: "delete", tasks: tasks.list() };
}

function resolveTarget(
  action: { query?: string; index?: number },
  tasks: TaskStore,
  context: ChatContext,
): Resolved {
  const all = tasks.list();

  if (action.index !== undefined) {
    const list = context.candidates?.length ? context.candidates : context.lastListed;
    const candidate = list?.[action.index - 1];
    if (!candidate) return { kind: "none" };

    const task = all.find((item) => item.title === candidate.title);
    return task ? { kind: "one", task } : { kind: "gone", title: candidate.title };
  }

  if (action.query) {
    const inCandidates = matchTask(action.query, candidatesAsTasks(context, all));
    if (inCandidates.kind === "single" && inCandidates.task) {
      return { kind: "one", task: inCandidates.task };
    }
    if (inCandidates.kind === "multiple") {
      return { kind: "many", tasks: inCandidates.candidates };
    }

    const matched = matchTask(action.query, all);
    if (matched.kind === "single" && matched.task) {
      return { kind: "one", task: matched.task };
    }
    if (matched.kind === "multiple") {
      return { kind: "many", tasks: matched.candidates };
    }
    return { kind: "query", query: action.query };
  }

  if (context.candidates?.length === 1) {
    const candidate = context.candidates[0];
    const task = candidate ? all.find((item) => item.title === candidate.title) : undefined;
    if (task) return { kind: "one", task };
  }

  return { kind: "none" };
}

function candidatesAsTasks(context: ChatContext, all: MatchableTask[]): MatchableTask[] {
  if (!context.candidates?.length) return [];

  const result: MatchableTask[] = [];
  for (const candidate of context.candidates) {
    const task = all.find((item) => item.title === candidate.title);
    if (task) result.push(task);
  }
  return result;
}

interface BreakdownDeps {
  tasks: TaskStore;
  breakdown?: Breakdown;
  context: ChatContext;
  current: Date;
}

async function handleBreakdown(
  action: Extract<Action, { type: "breakdown" }>,
  { tasks, breakdown, context, current }: BreakdownDeps,
): Promise<string> {
  if (!breakdown) return render({ kind: "breakdownUnavailable" }, current);

  const resolved = resolveTarget({ query: action.query, index: action.index }, tasks, context);
  if (resolved.kind === "many") {
    return render({ kind: "clarify", question: PROMPTS.multipleForBreakdown }, current);
  }
  if (resolved.kind === "gone") {
    return render({ kind: "missing", query: resolved.title, tasks: tasks.list() }, current);
  }

  const explicit = action.mode === "explicit";
  let target = resolved.kind === "one" ? resolved.task : undefined;
  const existed = Boolean(target);

  // 明确说「拆解 X」时任务不存在可以先建父任务；模型建议的计划只对已有任务生效。
  if (!target && action.query) {
    if (!explicit) {
      return render(
        { kind: "clarify", question: PROMPTS.breakdownMissingTask(action.query) },
        current,
      );
    }

    const result = executeCreate({ type: "create", title: action.query }, tasks);
    if (result.kind !== "created") return render(result, current);
    target = result.task;
  }

  if (!target) {
    return render({ kind: "clarify", question: PROMPTS.askBreakdown }, current);
  }
  if (target.parentId) {
    return render({ kind: "error", message: "子任务不能再拆解。" }, current);
  }
  if (target.done) {
    return render({ kind: "error", message: "已完成任务不需要拆解。" }, current);
  }

  let raw: string[] | undefined;
  try {
    raw = await breakdown({
      title: target.title,
      tasks: tasks.list().map((task) => ({ title: task.title, done: task.done })),
    });
  } catch {
    raw = undefined;
  }

  const steps = normalizeBreakdownSteps(raw, target.title);
  if (!steps.length) {
    if (!existed) {
      return render(
        { kind: "created", task: target, total: countTops(tasks), duplicate: false },
        current,
      );
    }
    return render({ kind: "clarify", question: PROMPTS.noBreakdownSteps }, current);
  }

  return render(
    {
      kind: "breakdownDraft",
      task: target,
      total: countTops(tasks),
      duplicate: false,
      steps,
      created: !existed,
    },
    current,
  );
}

function normalizeBreakdownSteps(raw: string[] | undefined, parentTitle: string): string[] {
  if (!raw?.length) return [];

  const seen = new Set<string>();
  const steps: string[] = [];
  for (const item of raw) {
    const title = item
      .replace(QUOTES, "")
      .replace(/[。！？!?，,；;：:]+$/u, "")
      .trim();
    if (!title || title.length > 200 || title === parentTitle || seen.has(title)) continue;
    seen.add(title);
    steps.push(title);
    if (steps.length >= 6) break;
  }
  return steps;
}

function normalizeSubtaskTitles(raw: string[], parentTitle: string): string[] {
  const seen = new Set<string>();
  const titles: string[] = [];
  for (const item of raw) {
    const title = item
      .replace(QUOTES, "")
      .replace(/[。！？!?，,；;：:]+$/u, "")
      .trim();
    if (!title || title.length > 200 || title === parentTitle || seen.has(title)) continue;
    seen.add(title);
    titles.push(title);
    if (titles.length >= 12) break;
  }
  return titles;
}
