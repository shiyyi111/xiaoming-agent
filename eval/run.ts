import { writeFile } from "node:fs/promises";
import { createLlmBreakdown, createLlmUnderstand } from "../server/agent-llm.ts";
import type { Action, AgentTrace, IntentResult, UnderstandInput } from "../server/agent-types.ts";
import { createAgentHarness } from "../server/testing/agent-harness.ts";
import type { TaskStore } from "../server/task-store.ts";
import { cases } from "./cases.ts";
import { modelCases } from "./model-cases.ts";
import type { EvalCase, EvalExpected, EvalResult, SeedTask } from "./types.ts";

const useModel = process.argv.includes("--model");
const baseline = process.argv.includes("--baseline");
const filterArg = process.argv.find((arg) => arg.startsWith("--filter="));
const filter = filterArg?.slice("--filter=".length);

async function main(): Promise<void> {
  const source = useModel ? modelCases : cases;
  const selected = filter
    ? source.filter((item) => `${item.id} ${item.category}`.includes(filter))
    : source;

  if (!selected.length) {
    console.error(`没有匹配的用例：${filter ?? ""}`);
    process.exitCode = 1;
    return;
  }

  const realUnderstand = useModel ? createRealUnderstand() : undefined;
  const realBreakdown = useModel ? createRealBreakdown() : undefined;

  const results: EvalResult[] = [];
  for (const item of selected) {
    results.push(await runCase(item, realUnderstand, realBreakdown));
  }

  printReport(results);
  await writeReport(results, selected.length);

  if (!baseline && results.some((item) => !item.passed)) {
    process.exitCode = 1;
  }
}

function createRealUnderstand() {
  if (!process.env.DEEPSEEK_API_KEY) {
    console.error("--model 需要 DEEPSEEK_API_KEY；未配置时只跑确定性用例。");
    process.exit(1);
  }
  return createLlmUnderstand();
}

function createRealBreakdown() {
  if (!process.env.DEEPSEEK_API_KEY) {
    return undefined;
  }
  return createLlmBreakdown();
}

async function runCase(
  item: EvalCase,
  realUnderstand: ((input: UnderstandInput) => Promise<IntentResult | undefined>) | undefined,
  realBreakdown:
    | ((input: {
        title: string;
        tasks: { title: string; done: boolean }[];
      }) => Promise<string[] | undefined>)
    | undefined,
): Promise<EvalResult> {
  let trace: AgentTrace | undefined;
  const harness = await createAgentHarness({
    now: () => new Date(`${item.now}T00:00:00`),
    onTrace: (value) => {
      trace = value;
    },
    understand: buildUnderstand(item, realUnderstand),
    breakdown: buildBreakdown(item, realBreakdown),
  });

  try {
    seedTasks(harness.store, item.tasks ?? []);
    const reply = await harness.reply(item.messages);
    const failures = check(item, trace, reply, harness.store);
    return {
      id: item.id,
      category: item.category,
      passed: failures.length === 0,
      failures,
      reply,
      ...(trace?.actionType ? { actionType: trace.actionType } : {}),
      ...(trace?.source ? { source: trace.source } : {}),
      ...(trace?.decision ? { decision: trace.decision } : {}),
      ...(trace?.promptChars !== undefined ? { promptChars: trace.promptChars } : {}),
      ...(trace?.latencyMs !== undefined ? { latencyMs: trace.latencyMs } : {}),
    };
  } finally {
    await harness.cleanup();
  }
}

function buildUnderstand(
  item: EvalCase,
  realUnderstand: ((input: UnderstandInput) => Promise<IntentResult | undefined>) | undefined,
) {
  if (item.realModel && realUnderstand) {
    return realUnderstand;
  }
  if (item.fakeUnderstand) {
    const fake = item.fakeUnderstand;
    return async (input: UnderstandInput): Promise<IntentResult | undefined> => fake(input);
  }
  if (item.modelFailure) {
    return async (): Promise<IntentResult | undefined> => {
      throw new Error("eval: model failure");
    };
  }
  return undefined;
}

function buildBreakdown(
  item: EvalCase,
  realBreakdown:
    | ((input: {
        title: string;
        tasks: { title: string; done: boolean }[];
      }) => Promise<string[] | undefined>)
    | undefined,
) {
  if (item.realModel && realBreakdown) return realBreakdown;
  if (item.fakeBreakdown) {
    return async (): Promise<string[] | undefined> => item.fakeBreakdown;
  }
  return undefined;
}

function seedTasks(store: TaskStore, seeds: SeedTask[]): void {
  const ids = new Map<string, string>();
  const tops = seeds.filter((seed) => !seed.parentTitle);
  const children = seeds.filter((seed) => seed.parentTitle);

  for (const seed of tops) {
    const task = store.create(seed.title, extraOf(seed));
    ids.set(seed.title, task.id);
    if (seed.done) store.update(task.id, { done: true });
  }

  for (const [index, seed] of children.entries()) {
    const parentId = seed.parentTitle ? ids.get(seed.parentTitle) : undefined;
    if (!parentId) throw new Error(`种子任务找不到父任务：${seed.parentTitle}`);
    const task = store.create(seed.title, {
      ...extraOf(seed),
      parentId,
      order: seed.order ?? index,
    });
    if (seed.done) store.update(task.id, { done: true });
  }
}

function extraOf(seed: SeedTask) {
  return {
    ...(seed.dueDate ? { dueDate: seed.dueDate } : {}),
    ...(seed.duePeriod ? { duePeriod: seed.duePeriod } : {}),
    ...(seed.dueTime ? { dueTime: seed.dueTime } : {}),
    ...(seed.priority ? { priority: seed.priority } : {}),
  };
}

function check(
  item: EvalCase,
  trace: AgentTrace | undefined,
  reply: string,
  store: TaskStore,
): string[] {
  const expected = item.expect;
  const failures: string[] = [];
  const allowed = expected.oneOf ?? [expected.action];

  if (!trace?.actionType) {
    failures.push(`action: 没有拿到 trace.actionType，期望 ${allowed.join("|")}`);
  } else if (!allowed.includes(trace.actionType)) {
    failures.push(`action: 期望 ${allowed.join("|")}，实际 ${trace.actionType}`);
  }

  if (expected.source && trace?.source !== expected.source) {
    failures.push(`source: 期望 ${expected.source}，实际 ${trace?.source ?? "undefined"}`);
  }
  if (expected.decision && trace?.decision !== expected.decision) {
    failures.push(`decision: 期望 ${expected.decision}，实际 ${trace?.decision ?? "undefined"}`);
  }
  if (expected.candidateCount !== undefined && trace?.candidateCount !== expected.candidateCount) {
    failures.push(
      `candidateCount: 期望 ${expected.candidateCount}，实际 ${trace?.candidateCount ?? "undefined"}`,
    );
  }

  const action = trace?.action;
  if (expected.title && titleOf(action) !== expected.title) {
    failures.push(`title: 期望 ${expected.title}，实际 ${titleOf(action) ?? "undefined"}`);
  }
  if (expected.dueDate && dueDateOf(action) !== expected.dueDate) {
    failures.push(`dueDate: 期望 ${expected.dueDate}，实际 ${dueDateOf(action) ?? "undefined"}`);
  }

  checkListExpectations(action, expected, failures);
  checkStoreExpectations(store, expected, failures);

  for (const text of expected.replyContains ?? []) {
    if (!reply.includes(text)) failures.push(`reply: 缺少「${text}」`);
  }

  return failures;
}

function checkListExpectations(
  action: Action | undefined,
  expected: EvalExpected,
  failures: string[],
): void {
  if (action?.type !== "list") {
    if (
      expected.dueOn ||
      expected.dueFrom ||
      expected.dueTo ||
      expected.overdue ||
      expected.priority
    ) {
      failures.push(`list: 实际 action 不是 list`);
    }
    return;
  }

  if (expected.dueOn && action.dueOn !== expected.dueOn) {
    failures.push(`dueOn: 期望 ${expected.dueOn}，实际 ${action.dueOn ?? "undefined"}`);
  }
  if (expected.dueFrom && action.dueFrom !== expected.dueFrom) {
    failures.push(`dueFrom: 期望 ${expected.dueFrom}，实际 ${action.dueFrom ?? "undefined"}`);
  }
  if (expected.dueTo && action.dueTo !== expected.dueTo) {
    failures.push(`dueTo: 期望 ${expected.dueTo}，实际 ${action.dueTo ?? "undefined"}`);
  }
  if (expected.overdue !== undefined && action.overdue !== expected.overdue) {
    failures.push(`overdue: 期望 ${expected.overdue}，实际 ${action.overdue ?? "undefined"}`);
  }
  if (expected.priority && action.priority !== expected.priority) {
    failures.push(`priority: 期望 ${expected.priority}，实际 ${action.priority ?? "undefined"}`);
  }
}

function checkStoreExpectations(
  store: TaskStore,
  expected: EvalExpected,
  failures: string[],
): void {
  const tasks = store.list();
  const titles = tasks.map((task) => task.title);
  const topLevel = tasks.filter((task) => !task.parentId).map((task) => task.title);
  const done = tasks.filter((task) => task.done).map((task) => task.title);

  for (const title of expected.storeIncludes ?? []) {
    if (!titles.includes(title)) failures.push(`store: 缺少「${title}」`);
  }
  for (const title of expected.storeExcludes ?? []) {
    if (titles.includes(title)) failures.push(`store: 不应存在「${title}」`);
  }
  for (const title of expected.topLevelIncludes ?? []) {
    if (!topLevel.includes(title)) failures.push(`store: 「${title}」不是顶层任务`);
  }
  for (const title of expected.doneIncludes ?? []) {
    if (!done.includes(title)) failures.push(`store: 「${title}」未完成`);
  }
  for (const title of expected.doneExcludes ?? []) {
    if (done.includes(title)) failures.push(`store: 「${title}」不应完成`);
  }
}

function titleOf(action: Action | undefined): string | undefined {
  if (action?.type === "create") return action.title;
  if (action?.type === "add_subtasks") return action.parentQuery;
  return undefined;
}

function dueDateOf(action: Action | undefined): string | undefined {
  if (action?.type === "create") return action.dueDate;
  if (action?.type === "create_many") {
    return action.tasks.find((task) => task.dueDate)?.dueDate;
  }
  return undefined;
}

function printReport(results: EvalResult[]): void {
  const passed = results.filter((item) => item.passed).length;
  const failed = results.length - passed;
  console.log(`\n评测用例：${results.length}，通过 ${passed}，失败 ${failed}`);
  if (!useModel) {
    console.log(
      "说明：确定性用例验证规则/编排/执行器，模型路径使用 fixture，不代表模型 NLU 准确率。",
    );
  }
  if (baseline) console.log("baseline 模式：失败项只记录，不作为门禁。\n");

  for (const item of results) {
    if (!item.passed) {
      console.log(`✗ ${item.id} [${item.category}]`);
      for (const failure of item.failures) console.log(`    - ${failure}`);
      console.log(`    reply: ${item.reply.replace(/\n/gu, " / ")}`);
    }
  }

  const categories = [...new Set(results.map((item) => item.category))];
  console.log("\n分类：");
  for (const category of categories) {
    const items = results.filter((item) => item.category === category);
    const categoryPassed = items.filter((item) => item.passed).length;
    console.log(`  ${category}: ${categoryPassed}/${items.length}`);
  }
}

async function writeReport(results: EvalResult[], total: number): Promise<void> {
  const passed = results.filter((item) => item.passed).length;
  const failed = results.filter((item) => !item.passed);
  const lines = [
    "# 评测报告",
    "",
    `- 生成时间：${new Date().toISOString()}`,
    `- 模式：${useModel ? "真实模型冒烟（只报通过/失败，不报准确率）" : "确定性（规则/编排/执行器；模型用 fixture）"}`,
    `- 用例：${total}`,
    `- 通过：${passed}`,
    `- 失败：${failed.length}`,
    `- 说明：${
      baseline
        ? failed.length
          ? "baseline，失败项是已知缺陷，不作为门禁"
          : "baseline 运行；本次无失败项"
        : "回归门禁"
    }`,
    "",
    "## 失败清单",
    "",
  ];

  if (!failed.length) {
    lines.push("无。", "");
  } else {
    lines.push("| id | category | 失败原因 |", "| --- | --- | --- |");
    for (const item of failed) {
      lines.push(
        `| ${item.id} | ${item.category} | ${item.failures.join("<br>").replace(/\|/gu, "\\|")} |`,
      );
    }
    lines.push("");
  }

  lines.push("## 分类统计", "", "| category | 通过/总数 |", "| --- | --- |");
  for (const category of new Set(results.map((item) => item.category))) {
    const items = results.filter((item) => item.category === category);
    lines.push(`| ${category} | ${items.filter((item) => item.passed).length}/${items.length} |`);
  }
  lines.push("");

  await writeFile("eval/report.md", lines.join("\n"), "utf8");
}

await main();
