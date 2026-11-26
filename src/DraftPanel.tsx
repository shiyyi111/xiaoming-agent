import type { DraftPlan } from "./draft-storage.ts";

interface DraftPanelProps {
  draft: DraftPlan;
  disabled: boolean;
  onChange: (steps: string[]) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

export function DraftPanel({ draft, disabled, onChange, onConfirm, onCancel }: DraftPanelProps) {
  const canConfirm = draft.steps.some((step) => step.trim());

  function updateStep(index: number, value: string) {
    const next = [...draft.steps];
    next[index] = value;
    onChange(next);
  }

  function removeStep(index: number) {
    onChange(draft.steps.filter((_, current) => current !== index));
  }

  function moveStep(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= draft.steps.length) return;

    const next = [...draft.steps];
    const [step = ""] = next.splice(index, 1);
    next.splice(target, 0, step);
    onChange(next);
  }

  return (
    <section className="draft-panel" aria-label="待确认的计划">
      <div className="draft-head">
        <span>待确认的计划</span>
        <strong title={draft.parentTitle}>{draft.parentTitle}</strong>
      </div>

      <ol className="draft-steps">
        {draft.steps.map((step, index) => (
          <li key={index} className="draft-step">
            <span className="draft-index">{index + 1}.</span>
            <input
              aria-label={`第 ${index + 1} 步`}
              value={step}
              disabled={disabled}
              placeholder="写一步要做的事"
              onChange={(event) => updateStep(index, event.target.value)}
            />
            <button
              type="button"
              disabled={disabled || index === 0}
              onClick={() => moveStep(index, -1)}
              aria-label="上移"
            >
              ↑
            </button>
            <button
              type="button"
              disabled={disabled || index === draft.steps.length - 1}
              onClick={() => moveStep(index, 1)}
              aria-label="下移"
            >
              ↓
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => removeStep(index)}
              aria-label="删除这一步"
            >
              ×
            </button>
          </li>
        ))}
      </ol>

      <button
        className="draft-add"
        type="button"
        disabled={disabled || draft.steps.length >= 12}
        onClick={() => onChange([...draft.steps, ""])}
      >
        + 添加一步
      </button>

      <div className="draft-actions">
        <button
          className="primary"
          type="button"
          disabled={disabled || !canConfirm}
          onClick={onConfirm}
        >
          确认创建
        </button>
        <button className="ghost" type="button" disabled={disabled} onClick={onCancel}>
          取消
        </button>
      </div>
    </section>
  );
}
