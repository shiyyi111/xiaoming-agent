import { duePeriodLabel, type DuePeriod } from "../shared/due.ts";
import { ASK_CASCADE, ASK_TITLE } from "../shared/prompts.ts";

export const PROMPTS = {
  askTitle: ASK_TITLE,
  askWhich: (action: "complete" | "delete") =>
    `你要${action === "complete" ? "完成" : "删除"}哪一条？`,
  askTarget: "请告诉我具体是哪一条待办。",
  askCascade: ASK_CASCADE,
  askImplicitPeriod: (title: string, period: DuePeriod, dueTime?: string) =>
    `现在这个时间已经过了${duePeriodLabel(period)}，「${title}」的${duePeriodLabel(period)}${
      dueTime ? ` ${dueTime}` : ""
    }是指今天还是明天？`,
  askBreakdown: "要拆解哪一条任务？",
  multipleForBreakdown: "找到多条相关任务，请说得更具体一些。",
  listHeader: (count: number) => `你有 ${count} 条待办：`,
  dueHeader: (count: number, label: string) => `${label}有 ${count} 条待办到期：`,
  overdueHeader: (count: number) => `有 ${count} 条待办已逾期：`,
  priorityHeader: (count: number, priority: "high" | "low") =>
    `有 ${count} 条${priority === "high" ? "高" : "低"}优先级待办：`,
  noDue: (label: string) => `${label}没有到期的待办。`,
  noOverdue: "没有逾期的待办。",
  noPriority: (priority: "high" | "low") =>
    `没有${priority === "high" ? "高" : "低"}优先级的待办。`,
  candidateHeader: (count: number) => `找到 ${count} 条相关的待办：`,
  missing: (query: string) => `没有找到和「${query}」相关的待办。`,
  missingParent: (query: string) => `没有找到「${query}」这个父任务。`,
  missingTarget: (action: "complete" | "delete") =>
    `你要${action === "complete" ? "完成" : "删除"}哪一条待办？`,
  emptyList: "你还没有待办。试试说「提醒我买牛奶」。",
  cancelled: "好的，没有执行。",
  unknown:
    "我可以帮你创建、查看、完成或删除待办。比如：「提醒我买牛奶」。\n复杂任务可以手动拆子任务，比如：「在面试下面加一条改简历」。",
  unknownDegraded:
    "这次没能自动理解。可以换成「提醒我周五去旅游」这种说法再试一次，或手动创建任务和子任务。",
  titleTooLong: "标题太长，请控制在 200 字以内。",
  duplicate: "注意，已经有一条同名待办了。",
  duplicateMany: (count: number) => `注意，有 ${count} 条同名待办已经存在。`,
  alreadyDone: (title: string) => `「${title}」已经是完成状态了。`,
  created: (title: string, total: number) => `已添加：${title}。现在共有 ${total} 条待办。`,
  createdWithSubtasks: (title: string, subtasks: string[], total: number) =>
    `已添加：${title}。\n子任务：\n${subtasks
      .map((subtask, index) => `${index + 1}. ${subtask}`)
      .join("\n")}\n现在共有 ${total} 条待办。`,
  createdSubtask: (title: string, parent: string, total: number) =>
    `已添加子任务：${title}（属于「${parent}」）。现在共有 ${total} 条待办。`,
  addedSubtasks: (parent: string, titles: string[], total: number) =>
    `已添加子任务：${titles.join("、")}（属于「${parent}」）。现在共有 ${total} 条待办。`,
  subtasksExist: "这些子任务已经存在，没有重复添加。",
  subtaskHeader: (count: number, parent: string) => `「${parent}」有 ${count} 个子任务：`,
  noSubtasks: (parent: string) => `「${parent}」还没有子任务。`,
  breakdownUnavailable: "暂不支持自动拆解，可以先创建任务，再在右侧手动添加子任务。",
  noBreakdownSteps: "这条任务暂时没有可拆解的步骤。",
  breakdownMissingTask: (query: string) => `没有找到「${query}」这条任务，可以先创建任务再拆解。`,
  completed: (title: string) => `已完成：${title}。`,
  completedWithSubtasks: (title: string, count: number) =>
    `已完成：${title}。同时完成了 ${count} 个子任务。`,
  deleted: (title: string, subtasks?: number) =>
    `已删除：${title}${subtasks ? `（含 ${subtasks} 个子任务）` : ""}。`,
  more: (count: number) => `还有 ${count} 条未显示。`,
};
