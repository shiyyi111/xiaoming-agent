import type { ChatMessage } from "../shared/chat.ts";
import {
  addDays,
  findDateExpression,
  formatDate,
  isDueMomentPast,
  matchDatePrefix,
  matchTimePrefix,
  parseWeekRange,
} from "./agent-dates.ts";
import { DUE_PERIOD_LABELS, type DuePeriod } from "../shared/due.ts";
import type { Action, Candidate, ChatContext, Priority, PriorityFilter } from "./agent-types.ts";
import { PROMPTS } from "./agent-prompts.ts";

const QUOTES = /[「」『』“”"'‘’《》]/gu;

// 只处理礼貌前缀和不改变意图的副词；不在这里猜测「我要 / 我想」这类陈述句。
const LEAD_INS = ["能不能", "可以", "麻烦", "给我", "帮我", "请", "再", "还"];

// 显式创建命令。规则层只认这些动词，未命中的自然语言交给模型。
const CREATE_PREFIXES = [
  "提醒我",
  "提醒",
  "记录一下",
  "记一下",
  "记一条",
  "记一笔",
  "记下",
  "新增一项",
  "新增一条",
  "新增一个",
  "添加一项",
  "添加一条",
  "加一项",
  "加一条",
  "新增",
  "加一个",
  "加个",
  "添加",
  "新建",
  "创建",
  "别忘了",
  "记得",
].sort((a, b) => b.length - a.length);

// 「提醒我 / 记一下」是明确的记录指令，即使上一轮在聊父任务，也按用户原话新建。
const RECORD_PREFIXES = new Set([
  "提醒我",
  "提醒",
  "记录一下",
  "记一下",
  "记一条",
  "记一笔",
  "记下",
  "别忘了",
  "记得",
]);
// 「新建 / 创建」明确表示新任务，不继承父任务。
const NEW_TASK_PREFIXES = new Set(["新建", "创建"]);

// 用户明确报数量或说「分别」时的多任务句式。
const MULTI_CREATE_PATTERN =
  /^([一二两三四五六七八九十]|\d+)\s*(?:条|个|项)\s*(?:任务|待办)\s*(?:分别)?(?:是)?\s*[：:，,]?\s*(.+)$/u;
const MULTI_CREATE_SIGNAL = /以及|分别/u;
// 「先…再…」「然后…」这类句子可能是多动作计划，规则层不猜，交给模型。
const MULTI_ACTION_SIGNAL =
  /(?:先|首先).+(?:然后|再|接着)|(?:然后|接着).+(?:列|查看|看看|完成|删除|删掉|添加|加|记|新建|创建|提醒)/u;
const TIME_OF_DAY = /^(?:上午|下午|中午|晚上|早上|今晚|明早|明晚)/u;

const NEGATION =
  /^(?:不用|不要|别|无需|取消)(?:再)?(?:删除|删掉|删|添加|加|创建|新建|完成|标记|记)/u;

const CANCEL_WORDS = /^(?:算了|不用了|不建了|不要了|取消)$/u;

// 删除命令只认强动词；「移除 / 去掉 / 清理」歧义太大，交给模型判断。
const DELETE_VERBS = "删除|删掉|删了";

const COMPLETE_SUFFIXES = "完成了|做完了|搞定了|已完成|已经完成";

// 「掉了 / 成了 / 发了」歧义太大，不再识别。
const COMPLETE_PARTICLES = "完了|好了|交了";

const TONE = "(?:吧|呀|哦|啊|呢|嘛)?";

const TRAILING_VERBS =
  /(?:买|吃|喝|写|看|做|弄|搞|交|发|洗|修|装|办|练|学|读|背|跑|寄|取|送|打扫|整理|准备)$/u;

const SUBTASK_LIST = /^(.+?)(?:有|的)(?:哪些|什么|几个)子任务/u;

const LIST_ACTIONS =
  /(?:看看|看一下|查看|查一下|显示|列出|列一下|报一下|有哪些|有什么|要做什么|干什么|做什么|忙什么)/u;
const LOOK_LIST = /^看(?:一下)?(?:我的)?(?:待办|任务|清单|事项|日程)(?:列表)?$/u;
const LIST_OBJECTS = /(?:待办|任务|清单|事项|日程|子任务)/u;
const BARE_LIST = /^(?:待办|任务清单|任务列表|清单)$/u;
const GENERIC_LIST = /(?:要做什么|干什么|做什么|忙什么)(?:呢)?$/u;
const PRIORITY_LIST = /^(?:高优先级|低优先级|重要|紧急|不急)(?:的)?(?:任务|待办)$/u;
const OVERDUE_LIST = /^(?:逾期|过期|超期)(?:的)?(?:任务|待办)$/u;

const GENERIC_TARGET = /^(?:(?:这|那)(?:些|条|个|项)|所有|全部)?(?:任务|待办|事项|子任务)$/u;

const CN_NUMBERS: Record<string, number> = {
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

export interface CommandResult {
  action: Action;
  confidence: number;
}

const RULE_CONFIDENCE = 0.95;

function command(action: Action): CommandResult {
  return { action, confidence: RULE_CONFIDENCE };
}

// 只识别显式命令和对话状态；返回 undefined 表示「规则层没有把握」，交给模型。
export function parseCommand(
  input: string,
  context: ChatContext,
  now: Date = new Date(),
): CommandResult | undefined {
  const text = normalize(input);
  if (!text) return undefined;

  // 上一轮在问「要一起完成吗？」，这一轮先按肯定/否定回答处理。
  if (context.confirmCascade) {
    const cascade = parseCascadeAnswer(text);
    if (cascade !== undefined) {
      return command({ type: "complete", query: context.confirmCascade.title, cascade });
    }
  }

  if (CANCEL_WORDS.test(text) || NEGATION.test(text)) return command({ type: "cancel" });

  if (context.awaitingTime) {
    const dayOffset = parseDayChoice(text);
    if (dayOffset !== undefined) {
      return command({
        type: "create",
        title: context.awaitingTime.title,
        dueDate: formatDate(addDays(now, dayOffset)),
        duePeriod: context.awaitingTime.period,
        ...(context.awaitingTime.dueTime ? { dueTime: context.awaitingTime.dueTime } : {}),
      });
    }
  }

  // 「先…再…」可能是多动作计划，规则层不要把它当成一条长标题。
  if (MULTI_ACTION_SIGNAL.test(text)) return undefined;

  const { text: body } = stripLeadIns(text);
  const create = matchCreatePrefix(body);
  const createBody = create?.body;

  // 「在 X 下加子任务 Y」和「给 X 加子任务 Y」是明确的手动加子任务，不调模型。
  const subtask =
    parseSubtaskCreate(body) ??
    (createBody !== undefined ? parseSubtaskCreate(createBody) : undefined);
  if (subtask) {
    const titles = splitSubtaskTitles(subtask.title);
    if (!titles.length) return command({ type: "clarify", question: PROMPTS.askTitle });
    return command({ type: "add_subtasks", parentQuery: subtask.parent, titles });
  }

  if (create) {
    // 泛化新增 + 活跃父任务：交给模型结合最近对话判断是续加还是新建。
    if (context.lastParent && isContextDependentAdd(create.prefix)) return undefined;

    const multi = parseMultiCreate(create.body, now);
    if (multi) return command(multi);

    if (isMultiCreateCandidate(create.body, now)) return undefined;

    const cleaned = cleanTitle(create.body);
    if (!cleaned) return command({ type: "clarify", question: PROMPTS.askTitle });

    const attributes = extractAttributes(cleaned, now);
    if (!attributes.title) return command({ type: "clarify", question: PROMPTS.askTitle });

    return command({
      type: "create",
      title: attributes.title,
      ...(attributes.dueDate ? { dueDate: attributes.dueDate } : {}),
      ...(attributes.duePeriod ? { duePeriod: attributes.duePeriod } : {}),
      ...(attributes.dueTime ? { dueTime: attributes.dueTime } : {}),
      ...(attributes.priority ? { priority: attributes.priority } : {}),
      ...(attributes.periodEnded
        ? {
            timeChoice: {
              period: attributes.duePeriod!,
              ...(attributes.dueTime ? { dueTime: attributes.dueTime } : {}),
            },
          }
        : {}),
    });
  }

  const deletion = parseDelete(body, context);
  if (deletion) return command(deletion);

  const completion = parseComplete(body, context);
  if (completion) return command(completion);

  const breakdown = parseBreakdown(body, context);
  if (breakdown) return command(breakdown);

  if (context.pendingAction) {
    const index = resolveIndex(body, context);
    if (index !== undefined) {
      return command(
        context.pendingAction === "complete"
          ? { type: "complete", index }
          : { type: "delete", index },
      );
    }
  }

  // 列表命令先于「追问拆解 / 追问标题」判断，用户可以用「看看待办」跳出追问。
  if (isListCommand(body)) return command(parseListAction(body, now));

  // 上一轮问「要拆解哪一条任务？」，这一轮可以直接回任务名或序号。
  if (context.awaitingBreakdown) {
    const index = resolveIndex(body, context);
    if (index !== undefined) return command({ type: "breakdown", index, mode: "explicit" });
    const query = cleanQuery(body);
    if (query && !GENERIC_TARGET.test(query)) {
      return command({ type: "breakdown", query, mode: "explicit" });
    }
  }

  if (context.awaitingTitle) {
    const cleaned = cleanTitle(body);
    if (!cleaned) return command({ type: "clarify", question: PROMPTS.askTitle });

    const attributes = extractAttributes(cleaned, now);
    if (!attributes.title) return command({ type: "clarify", question: PROMPTS.askTitle });

    return command({
      type: "create",
      title: attributes.title,
      ...(attributes.dueDate ? { dueDate: attributes.dueDate } : {}),
      ...(attributes.duePeriod ? { duePeriod: attributes.duePeriod } : {}),
      ...(attributes.dueTime ? { dueTime: attributes.dueTime } : {}),
      ...(attributes.priority ? { priority: attributes.priority } : {}),
      ...(attributes.periodEnded
        ? {
            timeChoice: {
              period: attributes.duePeriod!,
              ...(attributes.dueTime ? { dueTime: attributes.dueTime } : {}),
            },
          }
        : {}),
    });
  }

  return undefined;
}

export function normalize(input: string): string {
  return input
    .trim()
    .replace(/\s+/gu, " ")
    .replace(/[。！？!?，,；;：:]+$/u, "");
}

export function parseContext(messages: ChatMessage[]): ChatContext {
  const context: ChatContext = { awaitingTitle: false };
  const lastAssistant = [...messages].reverse().find((message) => message.role === "assistant");
  if (!lastAssistant) return context;

  const text = lastAssistant.content;

  if (text.trimEnd().endsWith(PROMPTS.askTitle)) {
    context.awaitingTitle = true;
    return context;
  }

  if (text.trimEnd().endsWith(PROMPTS.askBreakdown)) {
    context.awaitingBreakdown = true;
    return context;
  }

  if (text.trimEnd().endsWith(PROMPTS.askCascade)) {
    const titles = text.match(/「(.+?)」还有/u);
    if (titles?.[1]) context.confirmCascade = { title: titles[1] };
    return context;
  }

  const timeChoice = text.match(
    /已经过了(?:上午|中午|下午|晚上)，「(.+?)」的(?:上午|中午|下午|晚上)(?:\s+(\d{2}:\d{2}))?是指今天还是明天/u,
  );
  if (timeChoice?.[1]) {
    const periodMatch = text.match(/「.+?」的(上午|中午|下午|晚上)/u);
    const period = periodFromLabel(periodMatch?.[1]);
    if (period) {
      context.awaitingTime = {
        title: timeChoice[1].trim(),
        period,
        ...(timeChoice[2] ? { dueTime: timeChoice[2] } : {}),
      };
      return context;
    }
  }

  // 拆解草案里的编号是步骤，不是任务列表；只记录草案对应的父任务。
  const draft = text.match(/「(.+?)」可以拆成这几步/u);
  if (draft?.[1]) {
    context.lastParent = draft[1].trim();
    return context;
  }

  context.lastParent = parseLastParent(text);

  const choice = text.match(/你要(完成|删除)哪一条/u);
  const listed = parseNumberedList(text);
  if (choice?.[1]) {
    context.pendingAction = choice[1] === "完成" ? "complete" : "delete";
    if (listed.length) context.candidates = listed;
    return context;
  }

  if (listed.length) context.lastListed = listed;
  return context;
}

function parseLastParent(text: string): string | undefined {
  const normalized = text.trim();

  let match = normalized.match(/^已添加：(.+?)。\n子任务：/u);
  if (match?.[1]) return match[1].trim();

  match = normalized.match(/已添加子任务：.+?（属于「(.+?)」）/u);
  if (match?.[1]) return match[1].trim();

  match = normalized.match(/^「(.+?)」有 \d+ 个子任务：/u);
  if (match?.[1]) return match[1].trim();

  return undefined;
}

function parseCascadeAnswer(text: string): boolean | undefined {
  if (/^(?:不用|不要|不了|只完成|仅完成|只做|不)/u.test(text)) return false;
  if (/(?:一起|都|全部|顺带|连带|一并)/u.test(text)) return true;
  if (/^(?:要|好|可以|行|嗯|确认|是|对)/u.test(text)) return true;
  return undefined;
}

function parseDayChoice(text: string): number | undefined {
  if (/^(?:就)?(?:今天|今日)(?:上午|中午|下午|晚上)?(?:吧)?$/u.test(text)) return 0;
  if (/^(?:就)?(?:明天|明日|明儿)(?:上午|中午|下午|晚上)?(?:吧)?$/u.test(text)) return 1;
  return undefined;
}

function periodFromLabel(label: string | undefined): DuePeriod | undefined {
  if (!label) return undefined;
  return (Object.entries(DUE_PERIOD_LABELS) as [DuePeriod, string][]).find(
    ([, value]) => value === label,
  )?.[0];
}

function stripLeadIns(input: string): { text: string; changed: boolean } {
  let text = input;
  let changed = false;

  for (let round = 0; round < 5; round += 1) {
    let matched = false;
    for (const lead of LEAD_INS) {
      if (text.startsWith(lead)) {
        text = text.slice(lead.length).trimStart();
        changed = true;
        matched = true;
      }
    }
    if (!matched) break;
  }

  return { text, changed };
}

function matchCreatePrefix(text: string): { prefix: string; body: string } | undefined {
  for (const prefix of CREATE_PREFIXES) {
    if (text.startsWith(prefix)) {
      return { prefix, body: text.slice(prefix.length).trim() };
    }
  }
  return undefined;
}

function isContextDependentAdd(prefix: string): boolean {
  return !RECORD_PREFIXES.has(prefix) && !NEW_TASK_PREFIXES.has(prefix);
}

// 有数量词或「分别」时确定拆；数量不够再用「和」补拆，避免拆坏并列宾语。
function parseMultiCreate(body: string, now: Date): Action | undefined {
  const match = body.match(MULTI_CREATE_PATTERN);
  if (!match?.[1] || !match[2]) return undefined;

  const count = /^\d+$/u.test(match[1]) ? Number(match[1]) : CN_NUMBERS[match[1]];
  if (!count || count < 2) return undefined;

  let parts = splitList(match[2], /以及|、|；|;/u);
  if (parts.length < count) {
    parts = parts.flatMap((part) => part.split(/和/u));
  }
  parts = parts.map((part) => part.trim()).filter(Boolean);
  if (parts.length !== count) return undefined;

  // 「明天下午面试以及晚上打游戏」里的“明天”对整个句子生效。
  const sentenceDue = matchDatePrefix(match[2], now)?.date;
  const tasks: {
    title: string;
    dueDate?: string;
    duePeriod?: DuePeriod;
    dueTime?: string;
    priority?: Priority;
  }[] = [];

  for (const part of parts) {
    const attributes = extractAttributes(cleanTitle(part), now);
    if (!attributes.title) return undefined;

    const dueDate =
      (attributes.implicitPeriodDate && sentenceDue ? sentenceDue : attributes.dueDate) ??
      (sentenceDue && TIME_OF_DAY.test(attributes.title) ? sentenceDue : undefined);

    tasks.push({
      title: attributes.title,
      ...(dueDate ? { dueDate } : {}),
      ...(attributes.duePeriod ? { duePeriod: attributes.duePeriod } : {}),
      ...(attributes.dueTime ? { dueTime: attributes.dueTime } : {}),
      ...(attributes.priority ? { priority: attributes.priority } : {}),
    });
  }

  return { type: "create_many", tasks };
}

// 没有数量词时，只把「以及」或“两侧都有时间/日期”的「和」当作多任务候选，交给模型判断。
function isMultiCreateCandidate(body: string, now: Date): boolean {
  if (MULTI_CREATE_SIGNAL.test(body)) return true;
  if (!body.includes("和")) return false;

  const parts = splitList(body, /和/u);
  if (parts.length < 2) return false;

  const withTime = parts.filter(
    (part) => TIME_OF_DAY.test(part) || Boolean(findDateExpression(part, now)),
  ).length;
  return withTime >= 2;
}

function splitList(text: string, separator: RegExp): string[] {
  return text
    .split(separator)
    .map((part) => part.trim())
    .filter(Boolean);
}

function parseSubtaskCreate(text: string): { parent: string; title: string } | undefined {
  let match = text.match(
    /^在(.+?)下(?:面)?(?:加|添加|新建|记|写)(?:一个|一条|一项)?(?:子任务|待办|任务)?[：:]?(.+)$/u,
  );
  if (match?.[1] && match[2]) return { parent: cleanQuery(match[1]), title: match[2] };

  match = text.match(/^给(.+?)(?:加|添加|新建)(?:一个|一条|一项)?子任务[：:]?(.+)$/u);
  if (match?.[1] && match[2]) return { parent: cleanQuery(match[1]), title: match[2] };

  return undefined;
}

function cleanTitle(raw: string): string {
  let title = raw.replace(QUOTES, "").trim();
  title = title.replace(/^(?:(?:一个|一条|一件|一项|个)\s*|(?:任务|待办|事项)\s*[:：]\s*)+/u, "");
  title = title.replace(/[。！？!?，,；;：:]+$/u, "");
  title = title.replace(/(?:吧|呀|哦|啊|呢|嘛|谢谢|多谢)$/u, "");
  return title.trim();
}

// 「、」是明确的列表分隔符；「和」歧义太大，不自动拆。
function splitSubtaskTitles(raw: string): string[] {
  const titles: string[] = [];
  for (const part of raw.split(/、/u)) {
    const title = cleanTitle(part);
    if (title) titles.push(title);
  }
  return titles;
}

function cleanQuery(raw: string): string {
  let query = raw.replace(QUOTES, "").trim();
  query = query.replace(/^(?:这条|那条|这个|那个|任务|待办)\s*/u, "");
  query = query.replace(/\s*(?:这条|那条|这个|那个|任务|待办)$/u, "");
  query = query.replace(/[。！？!?，,；;：:]+$/u, "").trim();
  if (/^(?:我|你|您|他|她|它|我们|你们|他们|她们|它们|这个|那个|这条|那条)$/u.test(query)) {
    return "";
  }
  return query;
}

function stripTrailingVerb(text: string): string {
  return text.replace(TRAILING_VERBS, "").trim();
}

function parseDelete(text: string, context: ChatContext): Action | undefined {
  if (new RegExp(`^(?:${DELETE_VERBS})${TONE}$`, "u").test(text)) {
    return { type: "delete" };
  }

  let match = text.match(new RegExp(`^把(.+?)(?:${DELETE_VERBS})(?:掉|了)?${TONE}$`, "u"));
  if (match?.[1]) return targetAction("delete", match[1], context);

  match = text.match(new RegExp(`^(.+?)(?:这|那)(?:条|个|项)?(?:${DELETE_VERBS})${TONE}$`, "u"));
  if (match?.[1]) return targetAction("delete", match[1], context);

  match = text.match(new RegExp(`^(?:${DELETE_VERBS})(?:一下)?(.+?)${TONE}$`, "u"));
  if (match?.[1]) return targetAction("delete", match[1], context);

  return undefined;
}

function parseComplete(text: string, context: ChatContext): Action | undefined {
  if (new RegExp(`^(?:完成|完成了|做完了|搞定了|好了|完了|成了)${TONE}$`, "u").test(text)) {
    return { type: "complete" };
  }

  let match = text.match(
    new RegExp(`^把(.+?)(?:标记为|设为|改成)?(?:完成|做完|搞定)${TONE}$`, "u"),
  );
  if (match?.[1]) return targetAction("complete", match[1], context);

  match = text.match(new RegExp(`^(.+?)(?:${COMPLETE_SUFFIXES})${TONE}$`, "u"));
  if (match?.[1]) return targetAction("complete", match[1], context);

  match = text.match(new RegExp(`^(.+?)(?:${COMPLETE_PARTICLES})${TONE}$`, "u"));
  if (match?.[1]) return targetAction("complete", stripTrailingVerb(match[1]), context);

  match = text.match(new RegExp(`^(?:完成|做完|搞定)(?:一下)?(.+?)${TONE}$`, "u"));
  if (match?.[1]) return targetAction("complete", match[1], context);

  return undefined;
}

function parseBreakdown(text: string, context: ChatContext): Action | undefined {
  if (new RegExp(`^(?:拆解|拆分|分派)(?:一下)?${TONE}$`, "u").test(text)) {
    return { type: "clarify", question: PROMPTS.askBreakdown };
  }

  const match = text.match(new RegExp(`^(?:拆解|拆分|分派)(?:一下)?(.+?)${TONE}$`, "u"));
  if (match?.[1]) {
    const raw = match[1];
    const index = parseIndex(raw);
    if (index !== undefined) {
      const resolved = resolveIndex(raw, context);
      if (resolved !== undefined) {
        return { type: "breakdown", index: resolved, mode: "explicit" };
      }
      return { type: "clarify", question: PROMPTS.askTarget };
    }

    const query = cleanQuery(raw);
    if (query) return { type: "breakdown", query, mode: "explicit" };
  }

  return undefined;
}

function targetAction(
  type: "complete" | "delete",
  raw: string,
  context: ChatContext,
): Action | undefined {
  const index = parseIndex(raw);
  if (index !== undefined) {
    const resolved = resolveIndex(raw, context);
    if (resolved !== undefined) {
      return type === "complete"
        ? { type: "complete", index: resolved }
        : { type: "delete", index: resolved };
    }
    return { type: "clarify", question: PROMPTS.askTarget };
  }

  // 「完成任务 / 删除待办」没有具体对象，规则层不猜，交给模型或澄清。
  const rawText = raw.replace(QUOTES, "").trim();
  if (GENERIC_TARGET.test(rawText)) return undefined;

  const query = cleanQuery(raw);
  if (!query) return type === "complete" ? { type: "complete" } : { type: "delete" };

  return type === "complete" ? { type: "complete", query } : { type: "delete", query };
}

function parseIndex(input: string): number | undefined {
  const text = input.trim().replace(/\s+/gu, "");
  if (/^最后(?:一个|一条|一项)?$/u.test(text)) return -1;
  if (/^倒数第二(?:个|条|项)?$/u.test(text)) return -2;

  const match = text.match(
    new RegExp(`^(?:第)?([一二两三四五六七八九十]|\\d+)(?:个|条|项)?${TONE}$`, "u"),
  );
  const raw = match?.[1];
  if (!raw) return undefined;
  return /^\d+$/u.test(raw) ? Number(raw) : CN_NUMBERS[raw];
}

function resolveIndex(input: string, context: ChatContext): number | undefined {
  const raw = parseIndex(input);
  if (raw === undefined) return undefined;

  const list = context.candidates?.length ? context.candidates : context.lastListed;
  if (!list?.length) return undefined;

  if (raw === -1) return list.length;
  if (raw === -2) return Math.max(1, list.length - 1);
  return raw >= 1 && raw <= list.length ? raw : undefined;
}

function isListCommand(text: string): boolean {
  if (BARE_LIST.test(text)) return true;
  if (LOOK_LIST.test(text)) return true;
  if (GENERIC_LIST.test(text)) return true;
  if (PRIORITY_LIST.test(text)) return true;
  if (OVERDUE_LIST.test(text)) return true;
  if (SUBTASK_LIST.test(text)) return true;
  return LIST_ACTIONS.test(text) && LIST_OBJECTS.test(text);
}

function parseListAction(text: string, now: Date): Action {
  const subtask = text.match(SUBTASK_LIST);
  if (subtask?.[1]) {
    const parent = cleanQuery(subtask[1]);
    if (parent && !/^(?:我|所有|全部|当前)$/u.test(parent)) {
      return { type: "list", parentQuery: parent };
    }
  }

  if (/逾期|过期|超期/u.test(text)) return { type: "list", overdue: true };

  const date = findDateExpression(text, now);
  if (date) return { type: "list", dueOn: date.date };

  const range = parseWeekRange(text, now);
  if (range) return { type: "list", dueFrom: range.from, dueTo: range.to };

  const priority = parsePriorityQuery(text);
  if (priority) return { type: "list", priority };

  return { type: "list" };
}

function parsePriorityQuery(text: string): PriorityFilter | undefined {
  if (/高优先级|重要|紧急/u.test(text)) return "high";
  if (/低优先级|不急/u.test(text)) return "low";
  return undefined;
}

export function extractAttributes(
  raw: string,
  now: Date,
): {
  title: string;
  dueDate?: string;
  duePeriod?: DuePeriod;
  dueTime?: string;
  priority?: Priority;
  periodEnded?: boolean;
  implicitPeriodDate?: boolean;
} {
  let title = raw;
  let dueDate: string | undefined;
  let duePeriod: DuePeriod | undefined;
  let dueTime: string | undefined;
  let priority: Priority | undefined;
  let implicitPeriodDate = false;

  // 尾部的自然表达：「交报告，很重要」。
  const trailingHigh = /[，,]\s*(?:很重要|很急|急事|优先做|先做)$/u;
  const trailingLow = /[，,]\s*(?:不急|不着急|有空再说)$/u;
  if (trailingHigh.test(title)) {
    title = title.replace(trailingHigh, "");
    priority = "high";
  } else if (trailingLow.test(title)) {
    title = title.replace(trailingLow, "");
    priority = "low";
  }

  // 日期和优先级的前后顺序不固定，循环剥离直到没有新信息。
  for (let round = 0; round < 6; round += 1) {
    let matched = false;

    if (!dueDate) {
      const due = matchDatePrefix(title, now);
      if (due) {
        dueDate = due.date;
        title = title.slice(due.length).trim();
        matched = true;
      }
    }

    if (!duePeriod) {
      const time = matchTimePrefix(title, now);
      if (time) {
        duePeriod = time.period;
        dueTime = time.time;
        if (time.date) {
          dueDate ??= time.date;
        } else if (!dueDate) {
          dueDate = formatDate(now);
          implicitPeriodDate = true;
        }
        title = title.slice(time.length).trim();
        matched = true;
      }
    }

    if (!priority) {
      const parsed = extractPriorityPrefix(title);
      if (parsed) {
        priority = parsed.priority;
        title = parsed.title;
        matched = true;
      }
    }

    if (!matched) break;
  }

  const periodEnded =
    implicitPeriodDate && dueDate && duePeriod
      ? isDueMomentPast(dueDate, duePeriod, dueTime, now)
      : false;

  return {
    title: title.trim(),
    ...(dueDate ? { dueDate } : {}),
    ...(duePeriod ? { duePeriod } : {}),
    ...(dueTime ? { dueTime } : {}),
    ...(priority ? { priority } : {}),
    ...(periodEnded ? { periodEnded: true } : {}),
    ...(implicitPeriodDate ? { implicitPeriodDate: true } : {}),
  };
}

function extractPriorityPrefix(title: string): { title: string; priority: Priority } | undefined {
  const high = /^(?:高优先级|紧急|重要)/u;
  const low = /^(?:低优先级|不急|不着急)/u;

  if (high.test(title)) {
    const rest = title.replace(high, "").trim();
    if (rest) return { title: rest, priority: "high" };
  }
  if (low.test(title)) {
    const rest = title.replace(low, "").trim();
    if (rest) return { title: rest, priority: "low" };
  }
  return undefined;
}

function parseNumberedList(text: string): Candidate[] {
  const candidates: Candidate[] = [];
  for (const line of text.split("\n")) {
    const match = line.trim().match(/^(\d+)\.\s+(.+)$/u);
    const index = match?.[1];
    const rawTitle = match?.[2];
    if (!index || !rawTitle) continue;

    let title = rawTitle.trim();
    let done = false;
    for (;;) {
      const meta = title.match(/（([^（）]*)）$/u);
      if (!meta?.[1] || !/已完成|到期|优先级|逾期|子任务/u.test(meta[1])) break;
      if (meta[1].includes("已完成")) done = true;
      title = title.slice(0, -meta[0].length).trim();
    }
    candidates.push({ index: Number(index), title, done });
  }
  return candidates;
}
