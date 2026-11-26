import type { Task } from "./task-client.ts";
import { addDays, formatLocalDate, isTaskOverdue } from "./task-utils.ts";

interface OverviewProps {
  tasks: Task[];
  disabled: boolean;
  onSelect: (prompt: string) => void;
}

export function Overview({ tasks, disabled, onSelect }: OverviewProps) {
  const now = new Date();
  const today = formatLocalDate(now);
  const tomorrow = formatLocalDate(addDays(now, 1));
  const currentTime = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  // 只统计顶层任务，子任务跟随父任务，避免重复计数。
  const pending = tasks.filter((task) => !task.done && !task.parentId);

  const groups = [
    {
      key: "overdue",
      label: "逾期",
      items: pending.filter((task) => isTaskOverdue(task, today, currentTime)),
      prompt: "有哪些任务逾期了",
    },
    {
      key: "today",
      label: "今天",
      items: pending.filter(
        (task) => task.dueDate === today && !isTaskOverdue(task, today, currentTime),
      ),
      prompt: "今天有哪些任务到期",
    },
    {
      key: "tomorrow",
      label: "明天",
      items: pending.filter((task) => task.dueDate === tomorrow),
      prompt: "明天有哪些任务到期",
    },
    {
      key: "high",
      label: "高优先级",
      items: pending.filter((task) => task.priority === "high"),
      prompt: "高优先级任务",
    },
  ].filter((group) => group.items.length > 0);

  if (!groups.length) {
    return (
      <div className="overview" role="status">
        <span className="overview-empty">今天没有到期的待办</span>
      </div>
    );
  }

  return (
    <div className="overview" role="status">
      {groups.map((group) => (
        <button
          key={group.key}
          type="button"
          className={`overview-chip ${group.key}`}
          disabled={disabled}
          onClick={() => onSelect(group.prompt)}
        >
          <strong>
            {group.label} {group.items.length}
          </strong>
          <span>
            {group.items
              .slice(0, 3)
              .map((task) => task.title)
              .join("、")}
          </span>
        </button>
      ))}
    </div>
  );
}
