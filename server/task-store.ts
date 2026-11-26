import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

const storedTask = z.looseObject({
  id: z.string(),
  title: z.string(),
  done: z.boolean(),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/u)
    .optional(),
  duePeriod: z.enum(["morning", "noon", "afternoon", "evening"]).optional(),
  dueTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/u)
    .optional(),
  parentId: z.string().optional(),
  order: z.number().int().nonnegative().optional(),
});
const taskList = z.array(storedTask);
type Task = z.infer<typeof storedTask>;
type TaskChanges = Partial<Pick<Task, "title" | "done">>;

export interface TaskExtra {
  dueDate?: string;
  duePeriod?: "morning" | "noon" | "afternoon" | "evening";
  dueTime?: string;
  priority?: "high" | "normal" | "low";
  parentId?: string;
  order?: number;
}

export interface TaskStore {
  list(): Task[];
  create(title: string, extra?: TaskExtra): Task;
  update(id: string, changes: TaskChanges): Task | undefined;
  remove(id: string): boolean;
  // 在内存快照上执行，全部成功才一次写回；抛错则丢弃。
  transaction<T>(fn: (tx: TaskStore) => T): T;
}

export function createJsonTaskStore(filename: string): TaskStore {
  function list(): Task[] {
    if (!existsSync(filename)) return [];
    return taskList.parse(JSON.parse(readFileSync(filename, "utf8")));
  }

  // 同一服务进程内同步完成读写；替换文件前，原清单始终完整可读。
  function save(tasks: Task[]) {
    mkdirSync(dirname(filename), { recursive: true });
    const temporary = filename + ".tmp";
    writeFileSync(temporary, JSON.stringify(tasks, null, 2) + "\n");
    renameSync(temporary, filename);
  }

  return {
    list,

    create(title, extra) {
      const task: Task = { id: randomUUID(), title, done: false, ...extra };
      save([...list(), task]);
      return task;
    },

    update(id, changes) {
      const tasks = list();
      const task = tasks.find((item) => item.id === id);
      if (!task) return undefined;

      Object.assign(task, changes);
      save(tasks);
      return task;
    },

    // 子任务只有一层，删除父任务时一并删除它的子任务。
    remove(id) {
      const tasks = list();
      if (!tasks.some((task) => task.id === id)) return false;

      const remaining = tasks.filter((task) => task.id !== id && task.parentId !== id);
      save(remaining);
      return true;
    },

    transaction(fn) {
      const tx = createMemoryTaskStore(list());
      const result = fn(tx);
      save(tx.list());
      return result;
    },
  };
}

// 事务内的临时 store：只改内存，不碰文件；由外层决定是否提交。
function createMemoryTaskStore(initial: Task[]): TaskStore {
  let tasks = initial.map((task) => ({ ...task }));

  const store: TaskStore = {
    list: () => tasks,

    create(title, extra) {
      const task: Task = { id: randomUUID(), title, done: false, ...extra };
      tasks = [...tasks, task];
      return task;
    },

    update(id, changes) {
      const task = tasks.find((item) => item.id === id);
      if (!task) return undefined;
      Object.assign(task, changes);
      return task;
    },

    remove(id) {
      if (!tasks.some((task) => task.id === id)) return false;
      tasks = tasks.filter((task) => task.id !== id && task.parentId !== id);
      return true;
    },

    transaction(fn) {
      return fn(store);
    },
  };

  return store;
}
