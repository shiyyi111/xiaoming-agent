import type { ChatMessage } from "../shared/chat.ts";

export const STORAGE_KEY = "todo-agent:messages:v1";

// 只保留最近 200 条，避免长对话占满 localStorage。
const MAX_STORED = 200;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function loadMessages(storage: StorageLike | undefined = getLocalStorage()): ChatMessage[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isChatMessage).slice(-MAX_STORED);
  } catch {
    return [];
  }
}

export function saveMessages(
  messages: readonly ChatMessage[],
  storage: StorageLike | undefined = getLocalStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-MAX_STORED)));
  } catch {
    // 隐私模式或配额不足时静默放弃，不影响当前会话。
  }
}

export function clearMessages(storage: StorageLike | undefined = getLocalStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // 存储不可用时无需处理。
  }
}

// 与 shared/chat.ts 的消息校验保持一致，避免把 zod 打进前端产物。
function isChatMessage(value: unknown): value is ChatMessage {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    (record.role === "user" || record.role === "assistant") &&
    typeof record.content === "string" &&
    record.content.trim().length > 0
  );
}

function getLocalStorage(): StorageLike | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}
