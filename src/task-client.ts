import type { DuePeriod } from "../shared/due.ts";

export type TaskPriority = "high" | "normal" | "low";

export interface Task {
  id: string;
  title: string;
  done: boolean;
  dueDate?: string;
  duePeriod?: DuePeriod;
  dueTime?: string;
  priority?: TaskPriority;
  parentId?: string;
  order?: number;
}

function isTask(value: unknown): value is Task {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.title === "string" &&
    typeof record.done === "boolean" &&
    (record.duePeriod === undefined || typeof record.duePeriod === "string") &&
    (record.dueTime === undefined || typeof record.dueTime === "string") &&
    (record.parentId === undefined || typeof record.parentId === "string") &&
    (record.order === undefined || typeof record.order === "number")
  );
}

export async function fetchTasks(): Promise<Task[]> {
  const response = await fetch("/api/tasks");
  if (!response.ok) throw new Error("任务清单加载失败。");
  const body: unknown = await response.json();
  return Array.isArray(body) ? body.filter(isTask) : [];
}

export async function setTaskDone(id: string, done: boolean): Promise<void> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ done }),
  });
  if (!response.ok) throw new Error("任务更新失败。");
}

export async function updateTaskTitle(id: string, title: string): Promise<void> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  if (!response.ok) throw new Error("任务更新失败。");
}

export async function deleteTask(id: string): Promise<void> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!response.ok) throw new Error("任务删除失败。");
}

export async function createSubtasks(parentId: string, titles: string[]): Promise<void> {
  const response = await fetch("/api/tasks/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parentId, titles }),
  });
  if (!response.ok) throw new Error("子任务创建失败。");
}

export async function requestBreakdown(id: string): Promise<string[]> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(id)}/breakdown`, {
    method: "POST",
  });
  const body: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const message =
      typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
    throw new Error(
      typeof message === "string" ? message : "这次没能生成拆解建议，可以手动添加子任务。",
    );
  }

  const steps =
    typeof body === "object" && body !== null ? (body as { steps?: unknown }).steps : undefined;
  if (!Array.isArray(steps)) {
    throw new Error("拆解结果格式不正确，请重试。");
  }
  return steps.filter((step): step is string => typeof step === "string");
}
