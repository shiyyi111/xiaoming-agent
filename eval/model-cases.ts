import type { ChatMessage } from "../shared/chat.ts";
import type { EvalCase, EvalCategory, EvalExpected } from "./types.ts";

const NOW = "2026-11-26";

const user = (content: string): ChatMessage => ({ role: "user", content });
const assistant = (content: string): ChatMessage => ({ role: "assistant", content });

function real(
  id: string,
  category: EvalCategory,
  text: string,
  expect: EvalExpected,
  options: Partial<EvalCase> = {},
): EvalCase {
  return {
    id,
    category,
    messages: [user(text)],
    now: NOW,
    tasks: [],
    expect: { ...expect, source: "model" },
    realModel: true,
    ...options,
  };
}

// 真实模型冒烟：只诊断通过/失败，不用来报准确率。
export const modelCases: EvalCase[] = [
  real("real-create-rent", "model-create", "明天交房租", { action: "create", title: "交房租" }),
  real("real-create-travel", "model-create", "周五去旅游", { action: "create" }),
  real("real-create-election", "model-create", "下个月23号竞选学生会主席", {
    action: "create",
    dueDate: "2026-12-23",
  }),
  real("real-parent-trip", "model-create", "出差需要订机票和酒店", {
    action: "create",
    storeIncludes: ["出差"],
  }),
  real("real-parent-interview", "model-create", "面试需要改简历", {
    action: "create",
    storeIncludes: ["面试"],
  }),
  real("real-steps-interview", "model-create", "准备面试，先写简历，然后准备自我介绍", {
    action: "create",
    storeIncludes: ["准备面试"],
  }),
  real("real-parallel-object", "model-create", "买牛奶和面包", { action: "create" }),
  real("real-parallel-object2", "model-create", "订机票和酒店", { action: "create" }),
  real("real-copy", "model-create", "带身份证以及复印件", { action: "create" }),
  real("real-multi", "model-create", "明天下午面试以及晚上陪对象打游戏", {
    action: "create_many",
    storeIncludes: ["面试"],
  }),
  real("real-bare", "model-create", "竞选学生会主席", { action: "create" }),
  real("real-time-period", "model-create", "晚上跑步", { action: "create" }),
  real("real-time-exact", "model-create", "明天下午三点开会", { action: "create" }),
  real("real-month", "model-create", "下下个月23号开会", {
    action: "create",
    dueDate: "2027-01-23",
  }),
  real(
    "real-plan-election",
    "breakdown",
    "对于竞选的话你有啥推荐计划吗",
    {
      action: "breakdown",
    },
    { tasks: [{ title: "竞选" }] },
  ),
  real(
    "real-plan-travel",
    "breakdown",
    "旅行该怎么准备",
    { action: "breakdown" },
    {
      tasks: [{ title: "旅行" }],
    },
  ),
  real("real-plan-missing", "breakdown", "给我一个学习计划", {
    action: "breakdown",
    oneOf: ["breakdown", "clarify"],
  }),
  real(
    "real-add-context",
    "context",
    "再加一条订酒店",
    { action: "add_subtasks" },
    {
      messages: [
        user("12月2号出差需要订机票"),
        assistant("已添加：出差。\n子任务：\n1. 订机票\n现在共有 1 条待办。"),
        user("再加一条订酒店"),
      ],
      tasks: [{ title: "出差", dueDate: "2026-12-02" }],
    },
  ),
  real(
    "real-independent-context",
    "context",
    "再加一条买牛奶",
    { action: "create" },
    {
      messages: [
        user("12月2号出差需要订机票"),
        assistant("已添加：出差。\n子任务：\n1. 订机票\n现在共有 1 条待办。"),
        user("再加一条买牛奶"),
      ],
      tasks: [{ title: "出差", dueDate: "2026-12-02" }],
    },
  ),
  real("real-plan-multi", "model-create", "安排一下：明天交周报，今天的事也过一遍", {
    action: "plan",
  }),
  real("real-create-report", "model-create", "写周报", { action: "create" }),
  real("real-create-call", "model-create", "给客户打电话", { action: "create" }),
  real("real-create-fix", "model-create", "修一下自行车", { action: "create" }),
  real("real-create-book", "model-create", "预约牙医", { action: "create" }),
  real("real-create-meeting", "model-create", "组织一次团队会议", { action: "create" }),
  real("real-create-course", "model-create", "报名一个线上课程", { action: "create" }),
  real("real-create-gift", "model-create", "给妈妈买生日礼物", { action: "create" }),
  real("real-create-bank", "model-create", "去银行办卡", { action: "create" }),
  real("real-create-move", "model-create", "周末搬家", { action: "create" }),
  real("real-create-checkup", "model-create", "预约体检", { action: "create" }),
];
