export type DuePeriod = "morning" | "noon" | "afternoon" | "evening";

export const DUE_PERIOD_LABELS: Record<DuePeriod, string> = {
  morning: "上午",
  noon: "中午",
  afternoon: "下午",
  evening: "晚上",
};

export const DUE_PERIOD_ORDER: DuePeriod[] = ["morning", "noon", "afternoon", "evening"];

export function isDuePeriod(value: unknown): value is DuePeriod {
  return typeof value === "string" && value in DUE_PERIOD_LABELS;
}

export function duePeriodLabel(period: DuePeriod | undefined): string {
  return period ? DUE_PERIOD_LABELS[period] : "";
}

export function duePeriodRank(period: DuePeriod | undefined): number {
  return period ? DUE_PERIOD_ORDER.indexOf(period) + 1 : 0;
}

// 只用于判断“这个时间段是否已经过去”；具体日期仍由 dueDate 负责。
// 展示顺序见 DUE_PERIOD_ORDER（上午→中午→下午→晚上）。
export function duePeriodEnd(period: DuePeriod): string {
  if (period === "morning") return "12:00";
  if (period === "noon") return "14:00";
  if (period === "afternoon") return "18:00";
  return "24:00";
}

/** 未设置到期时间段时使用的兜底文案。 */
export const DUE_PERIOD_FALLBACK_LABEL = "不限";

// 说明：DUE_PERIOD_FALLBACK_LABEL 仅用于展示，不参与排序与截止时间计算。

// 备注：到期时间段常量与 server/tasks.ts 的序列化保持一致。

// 备注：DUE_PERIOD_ORDER 与展示文案一一对应。

// 备注：到期时间段中文文案见 DUE_PERIOD_LABELS。
