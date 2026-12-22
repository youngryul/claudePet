/** 브라우저 미리보기(npm run dev)용 메모 저장소. 실제 앱은 Rust SQLite 를 쓴다. */
import type { Memo } from "./types";

const KEY = "preview_memos";

const read = (): Memo[] => JSON.parse(localStorage.getItem(KEY) ?? "[]") as Memo[];
const write = (memos: Memo[]) => localStorage.setItem(KEY, JSON.stringify(memos));

export const browserMemos = {
  list: () => read().sort((a, b) => b.updatedAt - a.updatedAt),
  get: (id: string) => read().find((m) => m.id === id) ?? null,
  patch: (id: string, patch: Partial<Memo>) => write(read().map((m) => (m.id === id ? { ...m, ...patch } : m))),
  remove: (id: string) => write(read().filter((m) => m.id !== id)),
  create: () => {
    const now = Date.now();
    const memo: Memo = {
      id: crypto.randomUUID(),
      content: "",
      color: "yellow",
      createdAt: now,
      updatedAt: now,
      opened: true,
      pinned: false,
      rev: 1,
      synced: false,
      deleted: false,
    };
    write([...read(), memo]);
    return memo;
  },
};
