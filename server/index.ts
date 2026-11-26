import { join } from "node:path";
import { createAgent } from "./agent.ts";
import { createLlmBreakdown, createLlmUnderstand } from "./agent-llm.ts";
import { createApp } from "./app.ts";
import { model, modelRetryCount, modelTimeoutMs } from "./model.ts";
import { createJsonTaskStore } from "./task-store.ts";

const tasks = createJsonTaskStore(join("data", "tasks.json"));
const hasModel = Boolean(process.env.DEEPSEEK_API_KEY);
const understand = hasModel ? createLlmUnderstand() : undefined;
const breakdown = hasModel ? createLlmBreakdown() : undefined;

if (hasModel) {
  console.log(`模型兜底已启用：${model}（超时 ${modelTimeoutMs}ms，重试 ${modelRetryCount} 次）`);
} else {
  console.log("模型兜底未启用：未配置 DEEPSEEK_API_KEY");
}

const agent = createAgent({ tasks, understand, breakdown });
const app = createApp({
  reply: agent,
  replyDetailed: agent.detailed,
  tasks,
  breakdown,
});
const port = Number(process.env.PORT || 3000);
app.listen(port, "127.0.0.1", () => console.log(`小明智能体已启动：http://127.0.0.1:${port}`));
