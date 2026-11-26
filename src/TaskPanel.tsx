import { useRef, useState } from "react";
import { DraftPanel } from "./DraftPanel.tsx";
import type { DraftPlan } from "./draft-storage.ts";
import type { Task } from "./task-client.ts";
import {
  addDays,
  formatDueMoment,
  formatLocalDate,
  groupTasks,
  isTaskOverdue,
} from "./task-utils.ts";

interface TaskPanelProps {
  tasks: Task[];
  draft: DraftPlan | null;
  disabled: boolean;
  onToggle: (task: Task) => void;
  onRename: (task: Task, title: string) => void;
  onDelete: (task: Task) => void;
  onBreakdown: (task: Task) => void;
  onDraftChange: (steps: string[]) => void;
  onDraftConfirm: () => void;
  onDraftCancel: () => void;
}

export function TaskPanel({
  tasks,
  draft,
  disabled,
  onToggle,
  onRename,
  onDelete,
  onBreakdown,
  onDraftChange,
  onDraftConfirm,
  onDraftCancel,
}: TaskPanelProps) {
  const now = new Date();
  const today = formatLocalDate(now);
  const tomorrow = formatLocalDate(addDays(now, 1));
  const dayAfterTomorrow = formatLocalDate(addDays(now, 2));
  const currentTime = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  const childrenOf = (id: string) =>
    tasks.filter((task) => task.parentId === id).sort(compareSubtasks);

  const groups = groupTasks(tasks, now);
  const remaining = tasks.filter((task) => !task.parentId && !task.done).length;

  return (
    <aside className="tasks" aria-label="任务清单">
      {draft && (
        <DraftPanel
          draft={draft}
          disabled={disabled}
          onChange={onDraftChange}
          onConfirm={onDraftConfirm}
          onCancel={onDraftCancel}
        />
      )}

      <div className="panel-head">
        <strong>我的待办</strong>
        <span>{remaining} 项待处理</span>
      </div>

      {groups.length === 0 && <p className="tasks-empty">还没有任务</p>}

      {groups.map((group) => (
        <section key={group.key} className={`task-group${group.key === "done" ? " done" : ""}`}>
          <h2>{group.title}</h2>
          <ul>
            {group.items.map((task) => (
              <li key={task.id}>
                <TaskRow
                  task={task}
                  today={today}
                  tomorrow={tomorrow}
                  dayAfterTomorrow={dayAfterTomorrow}
                  currentTime={currentTime}
                  disabled={disabled}
                  onToggle={onToggle}
                  onRename={onRename}
                  onDelete={onDelete}
                  onBreakdown={task.done ? undefined : () => onBreakdown(task)}
                />
                {childrenOf(task.id).length > 0 && (
                  <ul className="subtasks">
                    {childrenOf(task.id).map((subtask) => (
                      <li key={subtask.id}>
                        <TaskRow
                          task={subtask}
                          today={today}
                          tomorrow={tomorrow}
                          dayAfterTomorrow={dayAfterTomorrow}
                          currentTime={currentTime}
                          disabled={disabled}
                          onToggle={onToggle}
                          onRename={onRename}
                          onDelete={onDelete}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </aside>
  );
}

function compareSubtasks(a: Task, b: Task): number {
  if (a.order !== undefined || b.order !== undefined) {
    return (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER);
  }
  return Number(a.done) - Number(b.done);
}

interface TaskRowProps {
  task: Task;
  today: string;
  tomorrow: string;
  dayAfterTomorrow: string;
  currentTime: string;
  disabled: boolean;
  onToggle: (task: Task) => void;
  onRename: (task: Task, title: string) => void;
  onDelete: (task: Task) => void;
  onBreakdown?: () => void;
}

function TaskRow({
  task,
  today,
  tomorrow,
  dayAfterTomorrow,
  currentTime,
  disabled,
  onToggle,
  onRename,
  onDelete,
  onBreakdown,
}: TaskRowProps) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(task.title);
  const finished = useRef(false);
  const overdue = isTaskOverdue(task, today, currentTime);

  function startEdit() {
    setValue(task.title);
    finished.current = false;
    setEditing(true);
  }

  function finishEdit(save: boolean) {
    if (finished.current) return;
    finished.current = true;
    setEditing(false);

    if (!save) {
      setValue(task.title);
      return;
    }

    const title = value.trim();
    if (title && title !== task.title) {
      onRename(task, title);
    } else {
      setValue(task.title);
    }
  }

  return (
    <div className={`task-row${task.done ? " done" : ""}${overdue ? " overdue" : ""}`}>
      <input
        type="checkbox"
        checked={task.done}
        disabled={disabled || editing}
        onChange={() => onToggle(task)}
        aria-label={`切换完成状态：${task.title}`}
      />

      {editing ? (
        <input
          className="task-title-input"
          aria-label="任务标题"
          autoFocus
          value={value}
          disabled={disabled}
          onChange={(event) => setValue(event.target.value)}
          onBlur={() => finishEdit(true)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              finishEdit(true);
            }
            if (event.key === "Escape") {
              event.preventDefault();
              finishEdit(false);
            }
          }}
        />
      ) : (
        <span className="title" title="双击编辑" onDoubleClick={startEdit}>
          {task.title}
        </span>
      )}

      {task.dueDate && (
        <span className="due">
          {overdue ? "已逾期" : formatDueMoment(task, today, tomorrow, dayAfterTomorrow)}
        </span>
      )}
      {task.priority === "high" && <span className="priority">高</span>}

      {!editing && (
        <span className="actions">
          {onBreakdown && (
            <button
              type="button"
              disabled={disabled}
              onClick={onBreakdown}
              aria-label="拆解任务"
              title="拆解任务"
            >
              拆解
            </button>
          )}
          <button type="button" disabled={disabled} onClick={startEdit} aria-label="编辑标题">
            ✎
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onDelete(task)}
            aria-label="删除任务"
          >
            ×
          </button>
        </span>
      )}
    </div>
  );
}
