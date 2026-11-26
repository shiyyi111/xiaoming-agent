import assert from "node:assert/strict";
import { test } from "node:test";
import type { Task } from "../src/task-client.ts";
import {
  dueLabel,
  formatDueMoment,
  groupTasks,
  isTaskOverdue,
} from "../src/task-utils.ts";

function task(id: string, title: string, extra: Partial<Task> = {}): Task {
  return { id, title, done: false, ...extra };
}

test("dueLabel 可以显示后天", () => {
  assert.equal(dueLabel("2026-11-27", "2026-11-25", "2026-11-26", "2026-11-27"), "后天");
  assert.equal(dueLabel("2026-11-29", "2026-11-25", "2026-11-26", "2026-11-27"), "11月29日");
});

test("右侧任务按实际日期分组，而不是全部塞进以后", () => {
  const tasks: Task[] = [
    task("overdue", "逾期任务", { dueDate: "2026-11-20" }),
    task("today", "今天任务", { dueDate: "2026-11-25" }),
    task("tomorrow", "明天任务", { dueDate: "2026-11-26" }),
    task("dayAfter", "后天任务", { dueDate: "2026-11-27" }),
    task("later1", "周日任务", { dueDate: "2026-11-29" }),
    task("later2", "周日任务二", { dueDate: "2026-11-29" }),
    task("december", "下月任务", { dueDate: "2026-12-02" }),
    task("undated", "未定任务"),
    task("done", "已完成任务", { done: true }),
    task("child", "子任务", { parentId: "later1" }),
  ];

  const groups = groupTasks(tasks, new Date(2026, 10, 25));
  assert.deepEqual(
    groups.map((group) => [group.title, group.items.map((item) => item.id)]),
    [
      ["逾期", ["overdue"]],
      ["今天", ["today"]],
      ["明天", ["tomorrow"]],
      ["后天", ["dayAfter"]],
      ["11月29日 周日", ["later1", "later2"]],
      ["12月2日 周三", ["december"]],
      ["未定", ["undated"]],
      ["已完成", ["done"]],
    ],
  );
});

test("时间段显示、排序和逾期判断", () => {
  const today = "2026-11-25";
  const tomorrow = "2026-11-26";
  const now = new Date(2026, 10, 25, 15, 30);

  assert.equal(formatDueMoment({ dueDate: today, duePeriod: "afternoon" }, today, tomorrow), "今天下午");
  assert.equal(
    formatDueMoment({ dueDate: today, duePeriod: "afternoon", dueTime: "15:00" }, today, tomorrow),
    "今天 15:00",
  );
  assert.equal(isTaskOverdue({ done: false, dueDate: today, duePeriod: "morning" }, today, "15:30"), true);
  assert.equal(
    isTaskOverdue(
      { done: false, dueDate: today, duePeriod: "afternoon", dueTime: "15:00" },
      today,
      "15:30",
    ),
    true,
  );
  assert.equal(
    isTaskOverdue({ done: false, dueDate: today, duePeriod: "afternoon" }, today, "15:30"),
    false,
  );

  const groups = groupTasks(
    [
      task("evening", "晚上任务", { dueDate: today, duePeriod: "evening" }),
      task("afternoon", "下午任务", { dueDate: today, duePeriod: "afternoon" }),
      task("morning", "上午任务", { dueDate: today, duePeriod: "morning" }),
    ],
    now,
  );
  assert.deepEqual(
    groups.map((group) => [group.title, group.items.map((item) => item.id)]),
    [
      ["逾期", ["morning"]],
      ["今天", ["afternoon", "evening"]],
    ],
  );
});
