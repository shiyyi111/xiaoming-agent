import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ChatMessage } from "../shared/chat.ts";
import type { Breakdown } from "./agent.ts";
import { createApp } from "./app.ts";
import { createJsonTaskStore } from "./task-store.ts";

async function startTestApp(t: TestContext, breakdown?: Breakdown) {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = join(directory, "tasks.json");
  const conversations: ChatMessage[][] = [];
  const app = createApp({
    tasks: createJsonTaskStore(filename),
    breakdown,
    async reply(messages) {
      conversations.push(messages);
      return "收到";
    },
  });

  const server = app.listen(0, "127.0.0.1");
  t.after(() => server[Symbol.asyncDispose]());
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;

  async function request(method: string, path: string, body?: unknown) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      body: response.status === 204 ? null : await response.json(),
    };
  }

  return { request, conversations, filename };
}

test("任务 API 可以创建、列出、修改和删除任务", async (t) => {
  const { request } = await startTestApp(t);
  const collection = "/api/tasks";
  assert.deepEqual(await request("GET", collection), { status: 200, body: [] });

  const created = await request("POST", collection, { title: " 买牛奶 " });
  assert.equal(created.status, 201);
  const task = created.body;
  assert.equal(typeof task.id, "string");
  assert.deepEqual(task, { id: task.id, title: "买牛奶", done: false });

  const item = collection + "/" + task.id;
  const completed = await request("PATCH", item, { done: true });
  assert.deepEqual(completed, { status: 200, body: { ...task, done: true } });
  const renamed = await request("PATCH", item, { title: "买面包" });
  assert.deepEqual(renamed, { status: 200, body: { ...task, title: "买面包", done: true } });
  assert.deepEqual((await request("GET", collection)).body, [renamed.body]);

  assert.deepEqual(await request("DELETE", item), { status: 204, body: null });
  assert.deepEqual((await request("GET", collection)).body, []);
});

test("任务 API 支持创建带时间段和具体时刻的任务", async (t) => {
  const { request } = await startTestApp(t);
  const collection = "/api/tasks";

  const created = await request("POST", collection, {
    title: "开会",
    dueDate: "2026-11-26",
    duePeriod: "afternoon",
    dueTime: "15:00",
  });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body, {
    id: created.body.id,
    title: "开会",
    done: false,
    dueDate: "2026-11-26",
    duePeriod: "afternoon",
    dueTime: "15:00",
  });
});

test("任务 API 拒绝无效输入并区分不存在的任务", async (t) => {
  const { request } = await startTestApp(t);
  assert.equal((await request("POST", "/api/tasks", { title: " " })).status, 400);
  assert.equal((await request("PATCH", "/api/tasks/missing", {})).status, 400);
  assert.equal((await request("PATCH", "/api/tasks/missing", { done: true })).status, 404);
  assert.equal((await request("DELETE", "/api/tasks/missing")).status, 404);
});

test("任务 API 支持创建子任务并校验父任务", async (t) => {
  const { request } = await startTestApp(t);
  const collection = "/api/tasks";

  const parent = (await request("POST", collection, { title: "准备面试" })).body;
  const child = await request("POST", collection, { title: "改简历", parentId: parent.id });
  assert.equal(child.status, 201);
  assert.equal(child.body.parentId, parent.id);

  const grandchild = await request("POST", collection, {
    title: "改第一版",
    parentId: child.body.id,
  });
  assert.equal(grandchild.status, 400);

  const missing = await request("POST", collection, { title: "孤立任务", parentId: "missing" });
  assert.equal(missing.status, 400);

  assert.equal((await request("DELETE", collection + "/" + parent.id)).status, 204);
  assert.deepEqual((await request("GET", collection)).body, []);
});

test("批量创建子任务时按顺序编号并跳过重复", async (t) => {
  const { request } = await startTestApp(t);
  const collection = "/api/tasks";
  const parent = (await request("POST", collection, { title: "准备面试" })).body;

  const batch = await request("POST", collection + "/batch", {
    parentId: parent.id,
    titles: ["写简历", "准备自我介绍", "写简历"],
  });
  assert.equal(batch.status, 201);
  assert.deepEqual(
    batch.body.tasks.map((task: { title: string; order: number }) => [task.title, task.order]),
    [
      ["写简历", 0],
      ["准备自我介绍", 1],
    ],
  );

  const second = await request("POST", collection + "/batch", {
    parentId: parent.id,
    titles: ["复习算法"],
  });
  assert.deepEqual(
    second.body.tasks.map((task: { title: string; order: number }) => [task.title, task.order]),
    [["复习算法", 2]],
  );

  assert.equal(
    (await request("POST", collection + "/batch", { parentId: "missing", titles: ["x"] })).status,
    404,
  );
});

test("更新已有 JSON 清单时保留其他任务和扩展字段", async (t) => {
  const { request, filename } = await startTestApp(t);
  const first = { id: "a", title: "买牛奶", done: false, priority: 1 };
  const second = { id: "b", title: "取快递", done: false };
  await writeFile(filename, JSON.stringify([first, second]));

  assert.equal((await request("PATCH", "/api/tasks/a", { done: true })).status, 200);
  assert.deepEqual(createJsonTaskStore(filename).list(), [{ ...first, done: true }, second]);
});

test("拆解接口只返回草案，不直接创建子任务", async (t) => {
  let called = 0;
  const { request } = await startTestApp(t, async (input) => {
    called += 1;
    assert.equal(input.title, "准备面试");
    return ["写简历", "准备自我介绍"];
  });

  const parent = (await request("POST", "/api/tasks", { title: "准备面试" })).body;
  const draft = await request("POST", `/api/tasks/${parent.id}/breakdown`);

  assert.deepEqual(draft, {
    status: 200,
    body: { steps: ["写简历", "准备自我介绍"] },
  });
  assert.equal(called, 1);
  assert.deepEqual((await request("GET", "/api/tasks")).body, [parent]);
});

test("拆解接口未配置模型时给出降级提示", async (t) => {
  const { request } = await startTestApp(t);
  const parent = (await request("POST", "/api/tasks", { title: "准备面试" })).body;
  const result = await request("POST", `/api/tasks/${parent.id}/breakdown`);

  assert.equal(result.status, 503);
  assert.match(result.body.error, /暂不支持拆解/);
});

test("聊天 API 只将有效的完整对话传给智能体，并返回其回复", async (t) => {
  const { request, conversations } = await startTestApp(t);
  const messages = [
    { role: "user", content: "你好" },
    { role: "assistant", content: "你好！" },
    { role: "user", content: "今天有哪些待办？" },
  ];
  const valid = await request("POST", "/api/chat", { messages });
  assert.deepEqual(valid, { status: 200, body: { reply: "收到" } });

  const invalid = await request("POST", "/api/chat", { messages: messages.slice(0, 2) });
  assert.equal(invalid.status, 400);
  assert.deepEqual(conversations, [messages]);
});
