/**
 * 펫 창에서만 도는 포실이 타이머(스톱워치) 본체.
 * - 상태를 Rust SQLite(posily_store "timer")에 남겨 앱을 다시 켜도 이어진다.
 * - 끝난 기록은 대기열(posily_store "pending")에 넣고 포실이에 보낸다.
 *   네트워크가 끊기거나 키가 없으면 남겨 두었다가 1분마다, 키가 바뀌면 다시 보낸다.
 *   같은 기록을 두 번 보내도 서버가 clientId 로 한 번만 저장한다.
 */
import { backend, broadcast, on } from "@/lib/backend";
import { newClientId, PosilyError, posilyApi, STUDY_TIMER_SOURCE, type StudyCategory, type StudySource } from "./api";
import * as T from "./timer";
import {
  EVT_TIMER_COMMAND,
  EVT_TIMER_REQUEST,
  EVT_TIMER_SAVED,
  EVT_TIMER_STATE,
  useTimer,
  type TimerCommand,
  type TimerSavedNotice,
} from "./timerStore";

interface PendingSession {
  clientId: string;
  durationSeconds: number;
  taskId: string | null;
  taskTitle: string | null;
  category: StudyCategory;
  /** 없으면 이 기능 전에 쌓인 뽀모도로 기록 */
  source?: StudySource;
  createdAt: number;
}

const FLUSH_EVERY_MS = 60_000;
/** 대기열이 끝없이 커지지 않도록 (오래된 것부터 버림) */
const MAX_PENDING = 50;

let state: T.TimerState = T.IDLE_TIMER;
let pending: PendingSession[] = [];
let flushing: Promise<Set<string>> | null = null;

function parsePending(raw: string | null): PendingSession[] {
  try {
    const list = raw ? (JSON.parse(raw) as PendingSession[]) : [];
    return Array.isArray(list) ? list.filter((p) => p && typeof p.clientId === "string" && p.durationSeconds > 0) : [];
  } catch {
    return [];
  }
}

function publish() {
  const v = T.view(state, Date.now(), pending.length);
  useTimer.setState({ view: v });
  void broadcast(EVT_TIMER_STATE, v);
}

async function setState(next: T.TimerState) {
  state = next;
  publish();
  await backend.posilyStoreSet("timer", next.phase === "idle" ? null : JSON.stringify(next));
}

async function savePending() {
  await backend.posilyStoreSet("pending", pending.length ? JSON.stringify(pending) : null);
}

const notify = (n: TimerSavedNotice) => void broadcast(EVT_TIMER_SAVED, n);

/** 대기열을 순서대로 보낸다. 보낸(또는 이미 저장된) clientId 를 돌려준다 */
function flush(): Promise<Set<string>> {
  if (flushing) return flushing;
  flushing = (async () => {
    const sent = new Set<string>();
    if (!pending.length) return sent;
    const key = await backend.posilyGetKey();
    if (!key) return sent;

    for (const item of [...pending]) {
      try {
        const res = await posilyApi.addStudySession(key, {
          durationSeconds: item.durationSeconds,
          taskId: item.taskId,
          category: item.category,
          source: item.source ?? "pomodoro",
          clientId: item.clientId,
        });
        sent.add(item.clientId);
        notify({ durationSec: item.durationSeconds, taskTitle: item.taskTitle, jellyAwarded: res.jellyAwarded, queued: false });
      } catch (e) {
        const err = e instanceof PosilyError ? e : new PosilyError(0, "unknown", String(e));
        if (err.code === "duplicate_session") {
          sent.add(item.clientId);
        } else if (err.code === "task_not_found" && item.taskId) {
          // 그사이 할 일이 지워졌으면 할 일 연결 없이 시간만 남긴다
          item.taskId = null;
          break;
        } else if (err.invalidKey || err.retryable) {
          break;
        } else {
          console.error("포실이 기록을 버림:", err.code, err.message);
          sent.add(item.clientId);
        }
      }
    }

    pending = pending.filter((p) => !sent.has(p.clientId));
    await savePending();
    publish();
    return sent;
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

/** 끝난 타이머(src)의 기록을 대기열에 넣고 바로 보내 본다. 웹처럼 1초라도 흘렀으면 기록한다 */
async function record(src: T.TimerState, seconds: number) {
  if (seconds <= 0) return;
  const item: PendingSession = {
    clientId: newClientId(),
    durationSeconds: seconds,
    taskId: src.taskId,
    taskTitle: src.taskTitle,
    category: src.category,
    source: STUDY_TIMER_SOURCE,
    createdAt: Date.now(),
  };
  pending = [...pending, item].slice(-MAX_PENDING);
  await savePending();
  // 진행 중인 전송이 끝난 뒤 새 기록까지 한 번 더 보낸다
  await flushing;
  const sent = await flush();
  if (!sent.has(item.clientId)) {
    notify({ durationSec: seconds, taskTitle: item.taskTitle, jellyAwarded: 0, queued: true });
  }
}

async function apply(cmd: TimerCommand) {
  const now = Date.now();
  switch (cmd.type) {
    case "start":
      if (state.phase !== "idle") return;
      await setState(T.start(cmd, now));
      return;
    case "pause":
      await setState(T.pause(state, now));
      return;
    case "resume":
      await setState(T.resume(state, now));
      return;
    case "category":
      await setState(T.setCategory(state, cmd.category));
      return;
    case "stop": {
      if (state.phase === "idle") return;
      const src = state;
      await setState(T.IDLE_TIMER);
      if (cmd.save) await record(src, T.savedSeconds(src, now));
      return;
    }
  }
}

/** 펫 창에서 한 번 시작. 정리 함수를 돌려준다 */
export async function startTimerHost(): Promise<() => void> {
  state = T.restore(await backend.posilyStoreGet("timer").catch(() => null));
  pending = parsePending(await backend.posilyStoreGet("pending").catch(() => null));
  publish();

  // 명령은 순서대로 하나씩 처리한다 (빠른 연타에도 상태가 꼬이지 않게)
  let queue = Promise.resolve();
  const unsubs = await Promise.all([
    on<TimerCommand>(EVT_TIMER_COMMAND, (cmd) => {
      queue = queue.then(() => apply(cmd)).catch((e) => console.error("타이머 명령 실패:", e));
    }),
    on<null>(EVT_TIMER_REQUEST, () => publish()),
    on<boolean>("posily://key-changed", (connected) => connected && void flush()),
  ]);

  const tick = setInterval(() => {
    if (T.reachedLimit(state, Date.now())) {
      // 서버 한도(4시간)에 닿으면 멈춰 두고 사용자가 완료를 누르길 기다린다
      queue = queue.then(() => setState(T.pause(state, Date.now()))).catch((e) => console.error("타이머 멈춤 실패:", e));
    } else if (state.phase === "running") {
      publish();
    }
  }, 1000);
  const retry = setInterval(() => void flush(), FLUSH_EVERY_MS);
  void flush();

  return () => {
    clearInterval(tick);
    clearInterval(retry);
    unsubs.forEach((u) => u());
  };
}
