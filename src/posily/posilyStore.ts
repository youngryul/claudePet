/**
 * 포실이 연결 상태와 오늘 할 일 (오늘 할 일 창·설정 화면에서 사용).
 * 키는 Rust 에 있고, 바뀌면 `posily://key-changed` 로 모든 창이 다시 읽는다.
 */
import { create } from "zustand";
import { backend, broadcast, on } from "@/lib/backend";
import { looksLikeKey, PosilyError, posilyApi, type PosilyTask } from "./api";
import { EVT_TASK_COMPLETED } from "./timerStore";

/** 화면에 보여 줄 오류 종류 (i18n `posily.errors` 의 키) */
export type PosilyErrorKind = "invalid_key" | "bad_format" | "network" | "rate_limited" | "task_not_found" | "unknown";

export function errorKind(e: unknown): PosilyErrorKind {
  if (!(e instanceof PosilyError)) return "unknown";
  if (e.invalidKey) return "invalid_key";
  if (e.code === "network") return "network";
  if (e.status === 429) return "rate_limited";
  if (e.code === "task_not_found") return "task_not_found";
  return "unknown";
}

interface PosilyStore {
  key: string | null;
  loaded: boolean;
  date: string | null;
  tasks: PosilyTask[];
  loading: boolean;
  error: PosilyErrorKind | null;
  /** 완료 체크 중인 할 일 */
  busyIds: string[];
  /** 마지막 완료로 받은 젤리 (잠깐 보여 주기용) */
  lastJelly: { taskId: string; jelly: number; at: number } | null;

  loadKey: () => Promise<void>;
  /** 키를 서버에 확인하고 저장. 실패하면 오류 종류를 돌려준다 */
  connect: (key: string) => Promise<PosilyErrorKind | null>;
  disconnect: () => Promise<void>;
  refresh: () => Promise<void>;
  setCompleted: (task: PosilyTask, completed: boolean) => Promise<void>;
}

export const usePosily = create<PosilyStore>((set, get) => ({
  key: null,
  loaded: false,
  date: null,
  tasks: [],
  loading: false,
  error: null,
  busyIds: [],
  lastJelly: null,

  loadKey: async () => {
    const key = await backend.posilyGetKey().catch(() => null);
    set({ key, loaded: true, ...(key ? {} : { tasks: [], date: null, error: null }) });
  },

  connect: async (raw) => {
    const key = raw.trim();
    if (!looksLikeKey(key)) return "bad_format";
    try {
      await posilyApi.me(key);
    } catch (e) {
      return errorKind(e);
    }
    await backend.posilySetKey(key);
    set({ key, error: null });
    await get().refresh();
    return null;
  },

  disconnect: async () => {
    await backend.posilySetKey(null);
    set({ key: null, tasks: [], date: null, error: null });
  },

  refresh: async () => {
    const key = get().key;
    if (!key) return;
    set({ loading: true });
    try {
      const res = await posilyApi.today(key);
      set({ tasks: res.tasks, date: res.date, error: null });
    } catch (e) {
      set({ error: errorKind(e) });
    } finally {
      set({ loading: false });
    }
  },

  setCompleted: async (task, completed) => {
    const key = get().key;
    if (!key || get().busyIds.includes(task.id)) return;
    // 먼저 화면에 반영하고, 실패하면 되돌린다
    const patch = (c: boolean) =>
      set((s) => ({ tasks: s.tasks.map((t) => (t.id === task.id ? { ...t, completed: c } : t)) }));
    patch(completed);
    set((s) => ({ busyIds: [...s.busyIds, task.id] }));
    try {
      const res = await posilyApi.setCompleted(key, task.id, completed);
      if (completed) {
        set({ lastJelly: { taskId: task.id, jelly: res.jellyAwarded, at: Date.now() } });
        void broadcast(EVT_TASK_COMPLETED, { title: task.title, jellyAwarded: res.jellyAwarded });
      }
      set({ error: null });
    } catch (e) {
      patch(!completed);
      set({ error: errorKind(e) });
    } finally {
      set((s) => ({ busyIds: s.busyIds.filter((id) => id !== task.id) }));
    }
  },
}));

/** 다른 창에서 키가 바뀌면 다시 읽는다 */
export function followPosilyKey() {
  return on<boolean>("posily://key-changed", () => {
    void usePosily
      .getState()
      .loadKey()
      .then(() => usePosily.getState().refresh());
  });
}
