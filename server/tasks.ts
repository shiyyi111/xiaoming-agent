import { Router } from "express";
import { z } from "zod";
import type { Breakdown } from "./agent.ts";
import type { TaskStore } from "./task-store.ts";

const createTaskSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  parentId: z.string().min(1).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).optional(),
  duePeriod: z.enum(["morning", "noon", "afternoon", "evening"]).optional(),
  dueTime: z.string().regex(/^\d{2}:\d{2}$/u).optional(),
  priority: z.enum(["high", "normal", "low"]).optional(),
});
const updateTaskSchema = createTaskSchema
  .omit({ parentId: true })
  .partial()
  .extend({ done: z.boolean().optional() })
  .refine((changes) => Object.keys(changes).length > 0);
const batchCreateSchema = z.strictObject({
  parentId: z.string().min(1),
  titles: z.array(z.string().trim().min(1).max(200)).min(1).max(20),
});

const taskNotFound = { error: "找不到这条任务。" };

export function taskRouter(tasks: TaskStore, breakdown?: Breakdown) {
  const router = Router();

  router.get("/", (_req, res) => {
    res.json(tasks.list());
  });

  // 右侧面板确认草案时一次性创建多条子任务，重复标题直接跳过。
  router.post("/batch", (req, res) => {
    const input = batchCreateSchema.safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({ error: "请提供父任务和 1 至 20 个子任务标题。" });
    }

    const all = tasks.list();
    const parent = all.find((task) => task.id === input.data.parentId);
    if (!parent) return res.status(404).json({ error: "找不到父任务。" });
    if (parent.parentId) {
      return res.status(400).json({ error: "子任务不能再包含子任务。" });
    }

    const existing = new Set(
      all.filter((task) => task.parentId === parent.id).map((task) => task.title),
    );
    let order = all.reduce(
      (next, task) => (task.parentId === parent.id ? Math.max(next, (task.order ?? -1) + 1) : next),
      0,
    );

    const created = [];
    for (const raw of input.data.titles) {
      const title = raw.trim();
      if (!title || existing.has(title)) continue;
      existing.add(title);
      created.push(tasks.create(title, { parentId: parent.id, order }));
      order += 1;
    }

    res.status(201).json({ tasks: created });
  });

  // 只生成草案，不直接写子任务；确认仍走 /batch。
  router.post("/:id/breakdown", async (req, res) => {
    if (!breakdown) {
      return res.status(503).json({ error: "暂不支持拆解，可以手动添加子任务。" });
    }

    const all = tasks.list();
    const parent = all.find((task) => task.id === req.params.id);
    if (!parent) return res.status(404).json(taskNotFound);
    if (parent.parentId) return res.status(400).json({ error: "子任务不能再拆解。" });
    if (parent.done) return res.status(400).json({ error: "已完成任务不需要拆解。" });

    try {
      const raw = await breakdown({
        title: parent.title,
        tasks: all.map((task) => ({ title: task.title, done: task.done })),
      });
      const steps = normalizeBreakdownSteps(raw, parent.title);
      if (!steps.length) {
        return res.status(502).json({ error: "这次没能生成拆解建议，可以手动添加子任务。" });
      }
      return res.json({ steps });
    } catch (error) {
      console.error(error);
      return res.status(502).json({ error: "这次没能生成拆解建议，可以手动添加子任务。" });
    }
  });

  router.post("/", (req, res) => {
    const input = createTaskSchema.safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({ error: "请提供 1 至 200 个字符的任务标题。" });
    }

    if (input.data.parentId) {
      const parent = tasks.list().find((task) => task.id === input.data.parentId);
      if (!parent) return res.status(400).json({ error: "找不到父任务。" });
      if (parent.parentId) {
        return res.status(400).json({ error: "子任务不能再包含子任务。" });
      }
    }

    res.status(201).json(tasks.create(input.data.title, input.data));
  });

  router.patch("/:id", (req, res) => {
    const input = updateTaskSchema.safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({ error: "请提供有效的 title 或 done 字段。" });
    }

    const updated = tasks.update(req.params.id, input.data);
    if (!updated) return res.status(404).json(taskNotFound);
    res.json(updated);
  });

  router.delete("/:id", (req, res) => {
    if (!tasks.remove(req.params.id)) return res.status(404).json(taskNotFound);
    res.sendStatus(204);
  });

  return router;
}

function normalizeBreakdownSteps(raw: string[] | undefined, parentTitle: string): string[] {
  if (!raw?.length) return [];

  const seen = new Set<string>();
  const steps: string[] = [];
  for (const item of raw) {
    const title = item.replace(/[。！？!?，,；;：:]+$/u, "").trim();
    if (!title || title === parentTitle || seen.has(title)) continue;
    seen.add(title);
    steps.push(title);
    if (steps.length >= 12) break;
  }
  return steps;
}
