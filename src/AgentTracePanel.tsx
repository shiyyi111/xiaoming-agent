import type { AgentTrace } from "../server/agent-types.ts";

const SOURCE_LABEL: Record<AgentTrace["source"], string> = {
  rule: "规则命中",
  model: "模型理解",
  fallback: "降级",
};

const DECISION_LABEL: Record<AgentTrace["decision"], string> = {
  executed: "已执行",
  clarify: "追问",
  draft: "草案",
  degraded: "降级",
  cancelled: "取消",
  unknown: "未识别",
};

export function AgentTracePanel({ trace }: { trace: AgentTrace }) {
  return (
    <details className="agent-trace">
      <summary>
        <span className={`trace-dot ${trace.source}`} aria-hidden="true" />
        本轮理解 · {SOURCE_LABEL[trace.source]} · {DECISION_LABEL[trace.decision]} ·{" "}
        {trace.latencyMs}ms
      </summary>
      <dl>
        <div>
          <dt>来源</dt>
          <dd>{SOURCE_LABEL[trace.source]}</dd>
        </div>
        <div>
          <dt>动作</dt>
          <dd>{trace.actionType ?? "—"}</dd>
        </div>
        <div>
          <dt>决策</dt>
          <dd>{DECISION_LABEL[trace.decision]}</dd>
        </div>
        {trace.confidence !== undefined && (
          <div>
            <dt>置信度</dt>
            <dd>{trace.confidence.toFixed(2)}</dd>
          </div>
        )}
        {trace.promptChars !== undefined && (
          <div>
            <dt>上下文</dt>
            <dd>{trace.promptChars} 字符</dd>
          </div>
        )}
        {trace.candidateCount !== undefined && (
          <div>
            <dt>候选</dt>
            <dd>{trace.candidateCount} 条</dd>
          </div>
        )}
        {trace.degraded && (
          <div>
            <dt>状态</dt>
            <dd>模型不可用，已降级</dd>
          </div>
        )}
      </dl>
    </details>
  );
}
