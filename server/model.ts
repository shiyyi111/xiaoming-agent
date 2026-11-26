import OpenAI from "openai";

const DEFAULT_TIMEOUT_MS = 12_000;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 60_000;
const MAX_RETRY_COUNT = 2;

function positiveNumber(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

export function resolveModelTimeout(raw: string | undefined): number {
  return Math.min(
    Math.max(positiveNumber(raw) ?? DEFAULT_TIMEOUT_MS, MIN_TIMEOUT_MS),
    MAX_TIMEOUT_MS,
  );
}

export function resolveModelRetry(raw: string | undefined): number {
  return Math.min(Math.floor(positiveNumber(raw) ?? 0), MAX_RETRY_COUNT);
}

export const model = process.env.DEEPSEEK_MODEL || "deepseek-flash";
export const modelTimeoutMs = resolveModelTimeout(process.env.DEEPSEEK_TIMEOUT_MS);
export const modelRetryCount = resolveModelRetry(process.env.DEEPSEEK_RETRY);

export function getModelClient(): OpenAI {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) throw new Error("请在 .env 中设置 DEEPSEEK_API_KEY 后重启服务。");
  return new OpenAI({ apiKey, baseURL: "https://api.deepseek.com" });
}
