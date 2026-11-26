export interface DraftPlanReply {
  parentTitle: string;
  steps: string[];
}

export const DRAFT_PROMPT = "要按这个创建吗？也可以直接说「可以」，或在右侧面板调整。";

// 草案文本同时供聊天展示和前端解析，格式只在这里维护一份。
export function formatDraftReply(parentTitle: string, steps: string[]): string {
  const lines = steps.map((step, index) => `${index + 1}. ${step}`);
  return `「${parentTitle}」可以拆成这几步：\n${lines.join("\n")}\n\n${DRAFT_PROMPT}`;
}

export function parseDraftReply(text: string): DraftPlanReply | undefined {
  const normalized = text.replace(/\r\n/gu, "\n");
  const match = normalized.match(/「([^」\n]+)」可以拆成这几步：\n((?:\d+\.\s*[^\n]*\n?)+)/u);
  const parentTitle = match?.[1]?.trim();
  const block = match?.[2];
  if (!parentTitle || !block) return undefined;

  const steps: string[] = [];
  for (const line of block.split("\n")) {
    const step = line.match(/^\d+\.\s*(.+)$/u)?.[1]?.trim();
    if (step) steps.push(step);
  }

  return steps.length ? { parentTitle, steps } : undefined;
}
