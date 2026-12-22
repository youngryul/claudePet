/**
 * 메모를 포실이로 보내는 일 (펫 창에서만 돈다).
 * 보낼 메모는 Rust SQLite 가 골라 준다(`memo_pending`). 여기서는 언제·어떤 순서로 보낼지만 정한다.
 */
import { backend, on } from "@/lib/backend";
import { PosilyError, posilyApi } from "@/posily/api";
import type { Memo } from "./types";

/** 마지막으로 고친 뒤 이만큼 조용하면 보낸다 */
const QUIET_MS = 3_000;
/** 계속 쓰고 있어도 이 간격마다는 보낸다 */
const MAX_WAIT_MS = 15_000;
/** 실패했거나 남은 메모를 다시 보내는 간격 */
const RETRY_EVERY_MS = 60_000;
/** 메모를 모르는 옛 서버일 때 다시 확인하는 간격 */
const RECHECK_ACCOUNT_MS = 10 * 60_000;
/** 한 번에 보내는 메모 수 (서버 한도: 키 하나당 분당 60회) */
const MAX_PER_FLUSH = 20;

export interface MemoSyncDeps {
  getKey: () => Promise<string | null>;
  setAccount: (account: string) => Promise<void>;
  pending: () => Promise<Memo[]>;
  markSynced: (id: string, rev: number) => Promise<void>;
  api: Pick<typeof posilyApi, "me" | "saveMemo" | "deleteMemo">;
  now: () => number;
}

export function createMemoSync(deps: MemoSyncDeps) {
  /** 계정을 확인한 키 */
  let confirmedKey: string | null = null;
  let recheckAt = 0;
  /** 서버가 거절한 메모(id → rev). 다시 고칠 때까지 보내지 않는다 */
  const rejected = new Map<string, number>();
  let running: Promise<void> | null = null;

  /** 이 키가 어느 계정 것인지 확인해 Rust 에 알린다. 메모를 보내도 되면 true */
  async function confirmAccount(key: string): Promise<boolean> {
    if (confirmedKey === key) return true;
    if (deps.now() < recheckAt) return false;
    const { accountId } = await deps.api.me(key);
    if (!accountId) {
      recheckAt = deps.now() + RECHECK_ACCOUNT_MS;
      return false;
    }
    // 확인하는 사이 키가 바뀌었으면 다음 번에 새 키로 다시 확인한다
    if ((await deps.getKey()) !== key) return false;
    await deps.setAccount(accountId);
    confirmedKey = key;
    return true;
  }

  async function run() {
    const key = await deps.getKey();
    if (!key) return;
    try {
      if (!(await confirmAccount(key))) return;
    } catch (e) {
      if (e instanceof PosilyError) return; // 끊김·한도·폐기된 키: 다음 번에 다시
      throw e;
    }
    const memos = (await deps.pending()).filter((m) => rejected.get(m.id) !== m.rev);
    for (const memo of memos.slice(0, MAX_PER_FLUSH)) {
      try {
        if (memo.deleted) await deps.api.deleteMemo(key, memo.id);
        else await deps.api.saveMemo(key, memo);
      } catch (e) {
        if (e instanceof PosilyError && e.status === 400) {
          console.error("포실이가 메모를 거절함:", e.code, e.message);
          rejected.set(memo.id, memo.rev);
          continue;
        }
        if (e instanceof PosilyError) return;
        throw e;
      }
      await deps.markSynced(memo.id, memo.rev);
    }
  }

  return {
    /** 한 번에 하나씩만 돈다. 도는 중에 부르면 끝난 뒤 한 번 더 돌아 최신 내용까지 보낸다 */
    async flush(): Promise<void> {
      while (running) await running;
      running = run()
        .catch((e) => console.error("메모 전송 실패:", e))
        .finally(() => {
          running = null;
        });
      await running;
    },
    /** 키가 바뀌면 계정을 다시 확인한다 */
    keyChanged() {
      confirmedKey = null;
      recheckAt = 0;
      rejected.clear();
    },
  };
}

/** 펫 창에서 한 번 시작. 정리 함수를 돌려준다 */
export async function startMemoSync(): Promise<() => void> {
  const sync = createMemoSync({
    getKey: backend.posilyGetKey,
    setAccount: backend.memoSetAccount,
    pending: backend.memoPending,
    markSynced: backend.memoMarkSynced,
    api: posilyApi,
    now: Date.now,
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  let firstChangeAt = 0;
  const schedule = () => {
    const now = Date.now();
    if (!timer) firstChangeAt = now;
    clearTimeout(timer);
    const wait = Math.max(0, Math.min(QUIET_MS, firstChangeAt + MAX_WAIT_MS - now));
    timer = setTimeout(() => {
      timer = undefined;
      void sync.flush();
    }, wait);
  };

  const unsubs = await Promise.all([
    on<string>("memo://changed", schedule),
    on<boolean>("posily://key-changed", () => {
      sync.keyChanged();
      void sync.flush();
    }),
  ]);
  const retry = setInterval(() => void sync.flush(), RETRY_EVERY_MS);
  void sync.flush();

  return () => {
    clearTimeout(timer);
    clearInterval(retry);
    unsubs.forEach((u) => u());
  };
}
