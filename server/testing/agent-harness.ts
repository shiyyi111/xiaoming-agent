import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { ChatMessage } from "../../shared/chat.ts";
import { createAgent, type Breakdown, type Understand } from "../agent.ts";
import type { AgentTrace } from "../agent-types.ts";
import { createJsonTaskStore, type TaskStore } from "../task-store.ts";

export interface AgentHarness {
  store: TaskStore;
  reply: (messages: ChatMessage[]) => Promise<string>;
  cleanup: () => Promise<void>;
}

export interface AgentHarnessOptions {
  understand?: Understand;
  breakdown?: Breakdown;
  now?: () => Date;
  onTrace?: (trace: AgentTrace) => void;
}

// 评测和单测共用同一套临时任务库；调用方负责 cleanup。
export async function createAgentHarness(options: AgentHarnessOptions = {}): Promise<AgentHarness> {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-test-"));
  const store = createJsonTaskStore(join(directory, "tasks.json"));
  const reply = createAgent({
    tasks: store,
    understand: options.understand,
    breakdown: options.breakdown,
    now: options.now,
    onTrace: options.onTrace,
  });

  return {
    store,
    reply,
    cleanup: () => rm(directory, { recursive: true, force: true }),
  };
}

export async function createTestAgent(
  t: TestContext,
  understand?: Understand,
  now?: () => Date,
  breakdown?: Breakdown,
) {
  const harness = await createAgentHarness({ understand, now, breakdown });
  t.after(harness.cleanup);
  return { store: harness.store, reply: harness.reply };
}
