import { useEffect, useRef } from "react";
import type { ChatMessage } from "../shared/chat.ts";
import type { AgentTrace } from "../server/agent-types.ts";
import { AgentTracePanel } from "./AgentTracePanel.tsx";

const examplePrompts = ["提醒我买牛奶", "看看我的待办"];

interface ChatHistoryProps {
  messages: ChatMessage[];
  pending: boolean;
  trace?: AgentTrace;
  onSelectPrompt: (prompt: string) => void;
}

export function ChatHistory({ messages, pending, trace, onSelectPrompt }: ChatHistoryProps) {
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [messages, pending]);

  return (
    <div className="scroll" ref={viewport}>
      {messages.length === 0 ? (
        <section className="welcome">
          <img src="/logo.png" alt="" />
          <h1>小明智能体</h1>
          <p>今天有什么待办？</p>
          <div className="examples">
            {examplePrompts.map((prompt) => (
              <button key={prompt} onClick={() => onSelectPrompt(prompt)}>
                {prompt}
                <span aria-hidden="true">↗</span>
              </button>
            ))}
          </div>
        </section>
      ) : (
        <div className="thread" role="log" aria-label="对话记录" aria-live="polite">
          {messages.map((message, index) => (
            <div key={index} className={`message ${message.role}`}>
              <small>{message.role === "user" ? "你" : "小明智能体"}</small>
              <div>{message.content}</div>
              {index === messages.length - 1 && message.role === "assistant" && trace && (
                <AgentTracePanel trace={trace} />
              )}
            </div>
          ))}
          {pending && <p role="status">正在回复…</p>}
        </div>
      )}
    </div>
  );
}
