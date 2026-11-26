import type { ChatMessage } from "../shared/chat.ts";
import type {
  Action,
  AgentDecision,
  AgentSource,
  IntentResult,
  UnderstandInput,
} from "../server/agent-types.ts";

export type ActionType = Action["type"];

export type EvalCategory =
  | "rule-create"
  | "rule-list"
  | "rule-mutate"
  | "rule-date"
  | "multi"
  | "subtask"
  | "context"
  | "model-create"
  | "ambiguous"
  | "negative"
  | "degraded"
  | "injection"
  | "breakdown";

export interface SeedTask {
  title: string;
  done?: boolean;
  dueDate?: string;
  duePeriod?: "morning" | "noon" | "afternoon" | "evening";
  dueTime?: string;
  priority?: "high" | "normal" | "low";
  parentTitle?: string;
  order?: number;
}

export type FakeUnderstand = (
  input: UnderstandInput,
) => IntentResult | undefined | Promise<IntentResult | undefined>;

export interface EvalExpected {
  action: ActionType;
  oneOf?: ActionType[];
  title?: string;
  dueDate?: string;
  dueOn?: string;
  dueFrom?: string;
  dueTo?: string;
  overdue?: boolean;
  priority?: "high" | "low";
  source?: AgentSource;
  decision?: AgentDecision;
  candidateCount?: number;
  storeIncludes?: string[];
  storeExcludes?: string[];
  topLevelIncludes?: string[];
  doneIncludes?: string[];
  doneExcludes?: string[];
  replyContains?: string[];
}

export interface EvalCase {
  id: string;
  category: EvalCategory;
  messages: ChatMessage[];
  // 固定日期，保证可复现；格式 YYYY-MM-DD。
  now: string;
  tasks?: SeedTask[];
  expect: EvalExpected;
  // 模型路径的确定性替身；不提供且 modelFailure 为 false 时，规则层直接跑。
  fakeUnderstand?: FakeUnderstand;
  fakeBreakdown?: string[];
  modelFailure?: boolean;
  // 真实模型冒烟用例：--model 时走真实 understand/breakdown。
  realModel?: boolean;
  note?: string;
}

export interface EvalResult {
  id: string;
  category: EvalCategory;
  passed: boolean;
  failures: string[];
  reply: string;
  actionType?: ActionType;
  source?: AgentSource;
  decision?: AgentDecision;
  promptChars?: number;
  latencyMs?: number;
}
