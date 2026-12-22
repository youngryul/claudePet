import { describe, expect, it, vi } from "vitest";
import { PosilyError } from "@/posily/api";
import { createMemoSync } from "./memoSync";
import type { Memo } from "./types";

const memo = (id: string, patch: Partial<Memo> = {}): Memo => ({
  id,
  content: id,
  color: "yellow",
  createdAt: 1,
  updatedAt: 1,
  opened: true,
  pinned: false,
  rev: 1,
  synced: false,
  deleted: false,
  ...patch,
});

function setup(memos: Memo[]) {
  const state = { key: "k1" as string | null, account: null as string | null, now: 0, memos };
  const api = {
    me: vi.fn(async (): Promise<{ ok: boolean; apiVersion: number; date: string; accountId?: string }> => ({ ok: true, apiVersion: 1, date: "", accountId: "acc" })),
    saveMemo: vi.fn(async (_key: string, _memo: Memo) => ({ ok: true })),
    deleteMemo: vi.fn(async (_key: string, _id: string) => ({ ok: true })),
  };
  const synced: [string, number][] = [];
  const sync = createMemoSync({
    getKey: async () => state.key,
    setAccount: async (a) => void (state.account = a),
    pending: async () => (state.account ? state.memos.map((m) => ({ ...m })) : []),
    markSynced: async (id, rev) => {
      synced.push([id, rev]);
      state.memos = state.memos.filter((m) => m.id !== id || m.rev > rev);
    },
    api,
    now: () => state.now,
  });
  return { state, api, synced, sync };
}

describe("memo sync", () => {
  it("confirms the account once, then saves and deletes", async () => {
    const { api, synced, sync } = setup([memo("a", { rev: 3 }), memo("b", { deleted: true, rev: 2 })]);
    await sync.flush();
    await sync.flush();
    expect(api.me).toHaveBeenCalledTimes(1);
    expect(api.saveMemo.mock.calls.map((c) => c[1].id)).toEqual(["a"]);
    expect(api.deleteMemo).toHaveBeenCalledWith("k1", "b");
    expect(synced).toEqual([["a", 3], ["b", 2]]);
  });

  it("does nothing without a key", async () => {
    const { state, api, sync } = setup([memo("a")]);
    state.key = null;
    await sync.flush();
    expect(api.me).not.toHaveBeenCalled();
  });

  it("keeps memos on this computer when the server is too old to know accounts", async () => {
    const { state, api, sync } = setup([memo("a")]);
    api.me.mockResolvedValue({ ok: true, apiVersion: 1, date: "" });
    await sync.flush();
    await sync.flush();
    expect(api.me).toHaveBeenCalledTimes(1);
    state.now = 11 * 60_000;
    await sync.flush();
    expect(api.me).toHaveBeenCalledTimes(2);
    expect(api.saveMemo).not.toHaveBeenCalled();
  });

  it("stops on a network error and sends everything next time", async () => {
    const { api, synced, sync } = setup([memo("a"), memo("b")]);
    api.saveMemo.mockRejectedValueOnce(new PosilyError(0, "network", "x"));
    await sync.flush();
    expect(api.saveMemo).toHaveBeenCalledTimes(1);
    expect(synced).toEqual([]);
    await sync.flush();
    expect(synced.map((s) => s[0])).toEqual(["a", "b"]);
  });

  it("skips a rejected memo until it is edited, without blocking the others", async () => {
    const { state, api, synced, sync } = setup([memo("bad"), memo("ok")]);
    api.saveMemo.mockRejectedValueOnce(new PosilyError(400, "bad_content", "x"));
    await sync.flush();
    await sync.flush();
    expect(api.saveMemo).toHaveBeenCalledTimes(2);
    expect(synced).toEqual([["ok", 1]]);
    state.memos = [memo("bad", { rev: 2 })];
    await sync.flush();
    expect(synced).toEqual([["ok", 1], ["bad", 2]]);
  });

  it("sends an edit made while an upload was running", async () => {
    const { state, api, synced, sync } = setup([memo("a")]);
    let release!: () => void;
    api.saveMemo.mockImplementationOnce(() => new Promise((r) => (release = () => r({ ok: true }))));
    const first = sync.flush();
    await vi.waitFor(() => expect(api.saveMemo).toHaveBeenCalledTimes(1));
    state.memos = [memo("a", { rev: 2, content: "new" })];
    const second = sync.flush();
    release();
    await Promise.all([first, second]);
    expect(api.saveMemo.mock.calls[1]![1].content).toBe("new");
    expect(synced).toEqual([["a", 1], ["a", 2]]);
  });

  it("does not bind an account when the key changed during the check", async () => {
    const { state, api, sync } = setup([memo("a")]);
    api.me.mockImplementationOnce(async () => {
      state.key = "k2";
      return { ok: true, apiVersion: 1, date: "", accountId: "old" };
    });
    await sync.flush();
    expect(state.account).toBeNull();
    sync.keyChanged();
    await sync.flush();
    expect(state.account).toBe("acc");
    expect(api.saveMemo.mock.calls[0]![0]).toBe("k2");
  });
});
