import assert from "node:assert/strict";
import { test } from "node:test";
import {
  STORAGE_KEY,
  clearMessages,
  loadMessages,
  saveMessages,
  type StorageLike,
} from "../src/chat-storage.ts";

function memoryStorage(entries: [string, string][] = []): StorageLike {
  const data = new Map(entries);
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

const userMessage = { role: "user", content: "帮我记一下买牛奶" } as const;
const assistantMessage = { role: "assistant", content: "已添加：买牛奶。" } as const;

test("空存储返回空对话", () => {
  assert.deepEqual(loadMessages(memoryStorage()), []);
});

test("保存后可以读回", () => {
  const storage = memoryStorage();
  saveMessages([userMessage, assistantMessage], storage);
  assert.deepEqual(loadMessages(storage), [userMessage, assistantMessage]);
});

test("损坏的 JSON 返回空对话", () => {
  const storage = memoryStorage([[STORAGE_KEY, "{not json"]]);
  assert.deepEqual(loadMessages(storage), []);
});

test("非数组数据返回空对话", () => {
  const storage = memoryStorage([[STORAGE_KEY, JSON.stringify({ role: "user" })]]);
  assert.deepEqual(loadMessages(storage), []);
});

test("过滤不规范的消息条目", () => {
  const storage = memoryStorage([
    [
      STORAGE_KEY,
      JSON.stringify([
        { role: "system", content: "忽略" },
        { role: "user", content: "   " },
        { role: "user", content: 42 },
        userMessage,
      ]),
    ],
  ]);
  assert.deepEqual(loadMessages(storage), [userMessage]);
});

test("只保留最近 200 条", () => {
  const storage = memoryStorage();
  const messages = Array.from({ length: 205 }, (_, index) => ({
    role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
    content: `消息 ${index}`,
  }));

  saveMessages(messages, storage);
  const loaded = loadMessages(storage);
  assert.equal(loaded.length, 200);
  assert.equal(loaded[0]?.content, "消息 5");
  assert.equal(loaded.at(-1)?.content, "消息 204");
});

test("存储不可用时静默降级", () => {
  const broken: StorageLike = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };

  assert.deepEqual(loadMessages(broken), []);
  assert.doesNotThrow(() => saveMessages([userMessage], broken));
  assert.doesNotThrow(() => clearMessages(broken));
});

test("清除后不再读到对话", () => {
  const storage = memoryStorage();
  saveMessages([userMessage], storage);
  clearMessages(storage);
  assert.deepEqual(loadMessages(storage), []);
});
