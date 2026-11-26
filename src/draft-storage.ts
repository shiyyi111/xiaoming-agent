export interface DraftPlan {
  parentTitle: string;
  steps: string[];
}

const STORAGE_KEY = "todo-agent:draft-plan";

export function loadDraftPlan(): DraftPlan | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;

    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;

    const record = parsed as Record<string, unknown>;
    if (typeof record.parentTitle !== "string" || !record.parentTitle.trim()) return null;
    if (!Array.isArray(record.steps)) return null;

    const steps = record.steps.filter((step): step is string => typeof step === "string");
    if (!steps.length) return null;

    return { parentTitle: record.parentTitle.trim(), steps: steps.slice(0, 20) };
  } catch {
    return null;
  }
}

export function saveDraftPlan(plan: DraftPlan | null): void {
  try {
    if (!plan) {
      localStorage.removeItem(STORAGE_KEY);
      return;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(plan));
  } catch {
    // localStorage 不可用时忽略，草案只保留在当前页面。
  }
}
