import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createJsonTaskStore } from "./task-store.ts";

async function createStore(t: { after: (fn: () => Promise<void>) => void }) {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-store-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return createJsonTaskStore(join(directory, "tasks.json"));
}

test("transaction 全部成功后一次提交", async (t) => {
  const store = await createStore(t);

  store.transaction((tx) => {
    tx.create("买牛奶");
    tx.create("取快递");
  });

  assert.deepEqual(
    store.list().map((task) => task.title),
    ["买牛奶", "取快递"],
  );
});

test("transaction 抛错时整体回滚", async (t) => {
  const store = await createStore(t);
  store.create("原有任务");

  assert.throws(() =>
    store.transaction((tx) => {
      tx.create("买牛奶");
      tx.update(store.list()[0]?.id ?? "", { done: true });
      throw new Error("boom");
    }),
  );

  assert.deepEqual(
    store.list().map((task) => task.title),
    ["原有任务"],
  );
  assert.equal(store.list()[0]?.done, false);
});
