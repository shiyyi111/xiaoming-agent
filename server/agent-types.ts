import type { DuePeriod } from "../shared/due.ts";

export type Priority = "high" | "normal" | "low";
export type PriorityFilter = "high" | "low";

export interface Candidate {
  index: number;
  title: string;
  done: boolean;
}

export interface ChatContext {
  awaitingTitle: boolean;
  awaitingBreakdown?: boolean;
  pendingAction?: "complete" | "delete";
  candidates?: Candidate[];
  lastListed?: Candidate[];
  // 上一轮助手明确讨论过的父任务，用于“再加一条”这类续加语境。
  lastParent?: string;
  // 上一轮助手追问「要一起完成吗？」时，记住父任务标题。
  confirmCascade?: { title: string };
  // 上一轮追问「已经过了这个时间段，是指今天还是明天？」时，记住待创建内容。
  awaitingTime?: { title: string; period: DuePeriod; dueTime?: string };
}

export type Action =
  | {
      type: "create";
      title: string;
      dueDate?: string;
      duePeriod?: DuePeriod;
      dueTime?: string;
      priority?: Priority;
      // 只有用户明确说出的子任务才装配；模型推测的 source 为 model，执行器会忽略。
      subtasks?: string[];
      subtasksSource?: "user" | "model";
      timeChoice?: { period: DuePeriod; dueTime?: string };
    }
  | {
      type: "create_many";
      tasks: {
        title: string;
        dueDate?: string;
        duePeriod?: DuePeriod;
        dueTime?: string;
        priority?: Priority;
      }[];
    }
  | { type: "add_subtasks"; parentQuery: string; titles: string[] }
  | {
      type: "list";
      dueOn?: string;
      dueFrom?: string;
      dueTo?: string;
      overdue?: boolean;
      priority?: PriorityFilter;
      parentQuery?: string;
    }
  | { type: "complete"; query?: string; index?: number; cascade?: boolean }
  | { type: "delete"; query?: string; index?: number }
  | { type: "breakdown"; query?: string; index?: number; mode?: "explicit" | "suggested" }
  | { type: "plan"; steps: Action[] }
  | { type: "cancel" }
  | { type: "clarify"; question: string }
  | { type: "unknown" };

export interface MatchableTask {
  id: string;
  title: string;
  done: boolean;
  dueDate?: string;
  duePeriod?: DuePeriod;
  dueTime?: string;
  priority?: Priority;
  parentId?: string;
  order?: number;
}

export interface IntentTask {
  title: string;
  done: boolean;
  parent?: string;
  dueDate?: string;
  duePeriod?: DuePeriod;
  dueTime?: string;
}

export interface IntentResult {
  action: Action;
  confidence: number;
}

export type AgentSource = "rule" | "model" | "fallback";
export type AgentDecision = "executed" | "clarify" | "draft" | "degraded" | "cancelled" | "unknown";

// 仅用于调试和评测，不参与业务判断；action 只给本地面板看，不写日志。
export interface AgentTrace {
  source: AgentSource;
  confidence?: number;
  actionType?: Action["type"];
  action?: Action;
  decision: AgentDecision;
  latencyMs: number;
  promptChars?: number;
  degraded: boolean;
  candidateCount?: number;
}

export interface UnderstandInput {
  text: string;
  tasks: IntentTask[];
  today: string;
  lastListed?: { title: string; done: boolean }[];
  // 当前消息之前的最近几轮对话，用于「再加一条/它/刚才那个」这类上下文指代。
  recentMessages?: { role: "user" | "assistant"; content: string }[];
}
