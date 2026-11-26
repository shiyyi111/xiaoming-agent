import type { ChatMessage } from "../shared/chat.ts";
import type { AgentTrace } from "../server/agent-types.ts";

export interface ChatReply {
  reply: string;
  trace?: AgentTrace;
}

export async function requestReply(messages: ChatMessage[]): Promise<ChatReply> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
  });
  const body: unknown = await response.json();
  if (typeof body === "object" && body !== null) {
    if (response.ok && "reply" in body && typeof body.reply === "string") {
      const trace = "trace" in body && isTrace(body.trace) ? body.trace : undefined;
      return trace ? { reply: body.reply, trace } : { reply: body.reply };
    }
    if ("error" in body && typeof body.error === "string") throw new Error(body.error);
  }
  throw new Error("服务暂时不可用。");
}

function isTrace(value: unknown): value is AgentTrace {
  return (
    typeof value === "object" &&
    value !== null &&
    "source" in value &&
    "decision" in value &&
    "latencyMs" in value
  );
}
