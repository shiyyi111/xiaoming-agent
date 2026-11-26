import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDraftReply, parseDraftReply } from "../shared/draft.ts";

test("草案文本可以往返解析", () => {
  const text = `已添加：准备面试。现在共有 1 条待办。\n${formatDraftReply("准备面试", [
    "写简历",
    "准备自我介绍",
  ])}`;

  assert.deepEqual(parseDraftReply(text), {
    parentTitle: "准备面试",
    steps: ["写简历", "准备自我介绍"],
  });
});

test("普通回复不会被误判为草案", () => {
  assert.equal(parseDraftReply("已添加：买牛奶。现在共有 1 条待办。"), undefined);
  assert.equal(parseDraftReply("「准备面试」可以拆成这几步：\n\n要按这个创建吗？"), undefined);
});
