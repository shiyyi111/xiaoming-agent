import type { MatchableTask } from "./agent-types.ts";

export interface MatchResult {
  kind: "single" | "multiple" | "none";
  task?: MatchableTask;
  candidates: MatchableTask[];
}

export function matchTask(query: string, tasks: MatchableTask[]): MatchResult {
  const cleaned = query.trim();
  if (!cleaned || !tasks.length) return { kind: "none", candidates: [] };

  const scored = tasks
    .map((task) => ({ task, value: score(cleaned, task.title) }))
    .filter((item) => item.value >= 40)
    .sort((a, b) => b.value - a.value);

  const best = scored[0];
  if (!best) return { kind: "none", candidates: [] };

  const second = scored[1];
  if (best.value >= 60 && (!second || best.value - second.value >= 15)) {
    return { kind: "single", task: best.task, candidates: [best.task] };
  }

  const top = scored.filter((item) => item.value >= 50).slice(0, 5);
  if (top.length > 1) {
    return { kind: "multiple", candidates: top.map((item) => item.task) };
  }

  if (best.value >= 60) {
    return { kind: "single", task: best.task, candidates: [best.task] };
  }

  return { kind: "none", candidates: scored.slice(0, 3).map((item) => item.task) };
}

function score(query: string, title: string): number {
  if (!query || !title) return 0;
  if (query === title) return 100;
  if (title.includes(query)) return 80 + (query.length / title.length) * 20;
  if (query.includes(title)) return 70 + (title.length / query.length) * 10;

  const byBigram = bigramSimilarity(query, title) * 60;
  const byEdit = (1 - levenshtein(query, title) / Math.max(query.length, title.length)) * 50;
  return Math.max(byBigram, byEdit);
}

function bigramSimilarity(a: string, b: string): number {
  const left = bigrams(a);
  const right = bigrams(b);

  let overlap = 0;
  for (const [gram, count] of left) {
    overlap += Math.min(count, right.get(gram) ?? 0);
  }

  const total = Math.max(a.length - 1, 0) + Math.max(b.length - 1, 0);
  return total === 0 ? 0 : (2 * overlap) / total;
}

function bigrams(text: string): Map<string, number> {
  const result = new Map<string, number>();
  for (let index = 0; index < text.length - 1; index += 1) {
    const gram = text.slice(index, index + 2);
    result.set(gram, (result.get(gram) ?? 0) + 1);
  }
  return result;
}

function levenshtein(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  const current = Array.from({ length: b.length + 1 }, () => 0);

  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const deletion = (previous[j] ?? 0) + 1;
      const insertion = (current[j - 1] ?? 0) + 1;
      const substitution = (previous[j - 1] ?? 0) + cost;
      current[j] = Math.min(deletion, insertion, substitution);
    }
    for (let j = 0; j <= b.length; j += 1) {
      previous[j] = current[j] ?? 0;
    }
  }

  return previous[b.length] ?? 0;
}
