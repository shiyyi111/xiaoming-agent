import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ChatMessage } from "../shared/chat.ts";
import type { AgentTrace } from "../server/agent-types.ts";
import { parseDraftReply } from "../shared/draft.ts";
import { ASK_CASCADE, ASK_TITLE } from "../shared/prompts.ts";
import { requestReply } from "./chat-client.ts";
import { clearMessages, loadMessages, saveMessages } from "./chat-storage.ts";
import { ChatHistory } from "./ChatHistory.tsx";
import { loadDraftPlan, saveDraftPlan, type DraftPlan } from "./draft-storage.ts";
import { Overview } from "./Overview.tsx";
import { TaskPanel } from "./TaskPanel.tsx";
import {
  createSubtasks,
  deleteTask,
  fetchTasks,
  requestBreakdown,
  setTaskDone,
  updateTaskTitle,
  type Task,
} from "./task-client.ts";

const DRAFT_CONFIRM = /^(?:可以|好|好的|行|就这样|创建吧|确认|创建|嗯|要得|ok)$/iu;
const DRAFT_CANCEL = /^(?:不用了|不拆了|取消|算了|不要了|不用)$/u;
const DRAFT_EDIT = /(?:第[一二三四五六七八九十\d]+条)|^(?:加一条|再加一条|改成|换成)/u;

function isSendShortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
  // 中文输入法会用 Enter 确认选词，部分浏览器此时只报告键码 229。
  const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
  return event.key === "Enter" && !event.shiftKey && !composing;
}

export default function App() {
  const [messages, setMessages] = useState<ChatMessage[]>(loadMessages);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [trace, setTrace] = useState<AgentTrace | undefined>();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskError, setTaskError] = useState("");
  const [draftPlan, setDraftPlan] = useState<DraftPlan | null>(loadDraftPlan);
  const draftPlanRef = useRef<DraftPlan | null>(draftPlan);
  const input = useRef<HTMLTextAreaElement>(null);

  function updateDraftPlan(plan: DraftPlan | null) {
    draftPlanRef.current = plan;
    setDraftPlan(plan);
    saveDraftPlan(plan);
  }

  async function refreshTasks() {
    try {
      const next = await fetchTasks();
      setTasks(next);
      setTaskError("");
      const plan = draftPlanRef.current;
      if (plan && !next.some((task) => !task.parentId && task.title === plan.parentTitle)) {
        updateDraftPlan(null);
      }
    } catch {
      setTaskError("任务清单加载失败，稍后会自动重试。");
    }
  }

  useEffect(() => {
    void refreshTasks();
  }, []);

  useEffect(() => {
    if (messages.length) {
      saveMessages(messages);
    } else {
      clearMessages();
    }
  }, [messages]);

  function reset() {
    if (pending) return;
    if (!window.confirm("清空当前对话记录？待办任务不会受影响。")) return;
    setMessages([]);
    setError("");
    setTrace(undefined);
    updateDraftPlan(null);
  }

  async function send(text: string) {
    const content = text.trim();
    if (!content || pending) return;
    setDraft("");
    setError("");
    setTrace(undefined);

    // 助手正在问「要一起完成吗 / 要提醒你做什么」时，优先把回答交给服务端。
    const lastAssistant =
      messages.at(-1)?.role === "assistant" ? (messages.at(-1)?.content.trimEnd() ?? "") : "";
    const answeringOtherPrompt =
      lastAssistant.endsWith(ASK_CASCADE) || lastAssistant.endsWith(ASK_TITLE);

    if (!answeringOtherPrompt && draftPlan && DRAFT_CONFIRM.test(content)) {
      await confirmDraft(content);
      return;
    }
    if (!answeringOtherPrompt && draftPlan && DRAFT_CANCEL.test(content)) {
      cancelDraft(content);
      return;
    }
    if (!answeringOtherPrompt && draftPlan && DRAFT_EDIT.test(content)) {
      appendLocal(content, "草案请在右侧面板调整：可以改标题、上下移动、删除或添加。");
      return;
    }

    const outgoing: ChatMessage[] = [...messages, { role: "user", content }];
    setMessages(outgoing);
    setPending(true);
    try {
      const answer = await requestReply(outgoing);
      const parsed = parseDraftReply(answer.reply);
      if (parsed) updateDraftPlan(parsed);
      setMessages([...outgoing, { role: "assistant", content: answer.reply }]);
      setTrace(answer.trace);
      void refreshTasks();
    } catch (cause) {
      setMessages(messages);
      setDraft(text);
      setTrace(undefined);
      setError(cause instanceof Error ? `发送失败：${cause.message}` : "发送失败，请重试。");
    } finally {
      setPending(false);
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  function appendLocal(userText: string | undefined, assistantText: string) {
    setTrace(undefined);
    setMessages((current) => [
      ...current,
      ...(userText ? [{ role: "user" as const, content: userText }] : []),
      { role: "assistant" as const, content: assistantText },
    ]);
  }

  async function confirmDraft(userText?: string) {
    if (!draftPlan || pending) return;

    const titles = draftPlan.steps.map((step) => step.trim()).filter(Boolean);
    if (!titles.length) {
      appendLocal(userText, "草案里还没有步骤，先在右侧面板添加一步。");
      return;
    }

    // 同名父任务可能不止一条，优先挂到最近创建且未完成的那条。
    const matches = tasks.filter((task) => !task.parentId && task.title === draftPlan.parentTitle);
    const parent = matches.findLast((task) => !task.done) ?? matches.at(-1);
    if (!parent) {
      updateDraftPlan(null);
      appendLocal(userText, `找不到「${draftPlan.parentTitle}」这个父任务，草案已失效。`);
      return;
    }

    setPending(true);
    setError("");
    try {
      await createSubtasks(parent.id, titles);
      updateDraftPlan(null);
      await refreshTasks();
      appendLocal(userText, `已添加 ${titles.length} 个子任务（属于「${parent.title}」）。`);
    } catch {
      setError("创建子任务失败，请重试。");
    } finally {
      setPending(false);
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  function cancelDraft(userText?: string) {
    updateDraftPlan(null);
    appendLocal(userText, "好的，没有创建子任务。");
    requestAnimationFrame(() => input.current?.focus());
  }

  function changeDraftSteps(steps: string[]) {
    if (!draftPlan) return;
    updateDraftPlan({ ...draftPlan, steps });
  }

  async function renameTask(task: Task, title: string) {
    if (pending) return;
    setPending(true);
    try {
      await updateTaskTitle(task.id, title);
      if (draftPlan?.parentTitle === task.title) {
        updateDraftPlan({ ...draftPlan, parentTitle: title });
      }
      await refreshTasks();
    } catch {
      setTaskError("任务更新失败，请重试。");
    } finally {
      setPending(false);
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  async function removeTask(task: Task) {
    if (pending) return;

    const children = tasks.filter((item) => item.parentId === task.id);
    const message = children.length
      ? `删除「${task.title}」会连同 ${children.length} 个子任务一起删除，确定吗？`
      : `删除「${task.title}」？`;
    if (!window.confirm(message)) return;

    setPending(true);
    try {
      await deleteTask(task.id);
      if (draftPlan?.parentTitle === task.title) updateDraftPlan(null);
      await refreshTasks();
    } catch {
      setTaskError("任务删除失败，请重试。");
    } finally {
      setPending(false);
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  async function breakdownTask(task: Task) {
    if (pending) return;
    setPending(true);
    setTaskError("");
    try {
      const steps = await requestBreakdown(task.id);
      if (!steps.length) {
        setTaskError("这次没能生成拆解建议，可以手动添加子任务。");
        return;
      }
      updateDraftPlan({ parentTitle: task.title, steps });
    } catch (cause) {
      setTaskError(
        cause instanceof Error ? cause.message : "这次没能生成拆解建议，可以手动添加子任务。",
      );
    } finally {
      setPending(false);
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  async function toggleTask(task: Task) {
    if (pending) return;

    try {
      if (!task.done) {
        const undone = tasks.filter((item) => item.parentId === task.id && !item.done);
        if (undone.length) {
          const together = window.confirm(
            `「${task.title}」还有 ${undone.length} 个子任务未完成，要一起完成吗？\n\n确定：一起完成\n取消：只完成父任务`,
          );
          await setTaskDone(task.id, true);
          if (together) {
            await Promise.all(undone.map((item) => setTaskDone(item.id, true)));
          }
          await refreshTasks();
          return;
        }
      }

      await setTaskDone(task.id, !task.done);
      await refreshTasks();
    } catch {
      setError("任务更新失败，请重试。");
    }
  }

  return (
    <div className="app">
      <header>
        <img src="/logo.png" alt="" />
        <strong>TokeNow</strong>
        <span>小明智能体</span>
        <button
          className="reset"
          type="button"
          onClick={reset}
          disabled={pending || messages.length === 0}
        >
          清空对话
        </button>
      </header>

      <Overview tasks={tasks} disabled={pending} onSelect={(prompt) => void send(prompt)} />

      {taskError && (
        <p className="banner-error" role="alert">
          {taskError}
        </p>
      )}

      <div className="workspace">
        <main>
          <ChatHistory messages={messages} pending={pending} trace={trace} onSelectPrompt={send} />
          <div className="compose">
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void send(draft);
              }}
            >
              <textarea
                aria-label="消息"
                ref={input}
                placeholder="输入消息…"
                rows={2}
                value={draft}
                readOnly={pending}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (isSendShortcut(event)) {
                    event.preventDefault();
                    void send(draft);
                  }
                }}
              />
              <button className="send" disabled={pending || !draft.trim()} aria-label="发送消息">
                ↑
              </button>
            </form>
            <small>Enter 发送 · Shift + Enter 换行</small>
          </div>
        </main>

        <TaskPanel
          tasks={tasks}
          draft={draftPlan}
          disabled={pending}
          onToggle={(task) => void toggleTask(task)}
          onRename={(task, title) => void renameTask(task, title)}
          onDelete={(task) => void removeTask(task)}
          onBreakdown={(task) => void breakdownTask(task)}
          onDraftChange={changeDraftSteps}
          onDraftConfirm={() => void confirmDraft()}
          onDraftCancel={() => cancelDraft()}
        />
      </div>
    </div>
  );
}
