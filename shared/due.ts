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
export function duePeriodEnd(period: DuePeriod): string {
  if (period === "morning") return "12:00";
  if (period === "noon") return "14:00";
  if (period === "afternoon") return "18:00";
  return "24:00";
}

// 验收用：查询该时间段之后剩余的时间段（含自身）
export function remainingPeriods(period: DuePeriod): DuePeriod[] {
  const rank = duePeriodRank(period);
  if (rank <= 0) return [];
  return DUE_PERIOD_ORDER.slice(rank - 1);
}

export function isDuePeriodLoose(value: unknown): boolean {
  return isDuePeriod(value);
}
