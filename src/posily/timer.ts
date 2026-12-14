/**
 * 뽀모도로 타이머의 순수 계산 (창·네트워크와 무관해서 테스트하기 쉽다).
 * 시간은 벽시계(ms) 기준으로 저장해 앱을 껐다 켜도 이어서 흐른다.
 */
import type { StudyCategory } from "./api";

export type TimerPhase = "idle" | "running" | "paused";

export interface TimerState {
  phase: TimerPhase;
  taskId: string | null;
  taskTitle: string | null;
  category: StudyCategory;
  /** 목표 길이 (초) */
  durationSec: number;
  /** 지금 구간 이전까지 흐른 시간 (ms) */
  accumulatedMs: number;
  /** 지금 흐르는 구간의 시작 시각 (running 일 때만) */
  runStartedAt: number | null;
}

/** 다른 창에 보내는 모습: 상태 + 계산한 값 */
export interface TimerView extends TimerState {
  elapsedSec: number;
  remainingSec: number;
  /** 서버로 못 보내고 기다리는 기록 수 */
  pendingCount: number;
}

export const IDLE_TIMER: TimerState = {
  phase: "idle",
  taskId: null,
  taskTitle: null,
  category: "coding",
  durationSec: 25 * 60,
  accumulatedMs: 0,
  runStartedAt: null,
};

/** 이보다 짧게 끝낸 기록은 저장하지 않는다 */
export const MIN_SAVE_SEC = 60;
export const MINUTE_CHOICES = [15, 25, 50] as const;

export function elapsedMs(s: TimerState, now: number): number {
  return s.accumulatedMs + (s.phase === "running" && s.runStartedAt !== null ? Math.max(0, now - s.runStartedAt) : 0);
}

export function view(s: TimerState, now: number, pendingCount: number): TimerView {
  const elapsedSec = Math.min(Math.floor(elapsedMs(s, now) / 1000), s.durationSec);
  return { ...s, elapsedSec, remainingSec: Math.max(0, s.durationSec - elapsedSec), pendingCount };
}

export function start(
  input: { taskId: string | null; taskTitle: string | null; minutes: number; category: StudyCategory },
  now: number,
): TimerState {
  const minutes = Math.min(Math.max(Math.round(input.minutes), 1), 240);
  return {
    phase: "running",
    taskId: input.taskId,
    taskTitle: input.taskTitle,
    category: input.category,
    durationSec: minutes * 60,
    accumulatedMs: 0,
    runStartedAt: now,
  };
}

export function pause(s: TimerState, now: number): TimerState {
  if (s.phase !== "running") return s;
  return { ...s, phase: "paused", accumulatedMs: elapsedMs(s, now), runStartedAt: null };
}

export function resume(s: TimerState, now: number): TimerState {
  if (s.phase !== "paused") return s;
  return { ...s, phase: "running", runStartedAt: now };
}

export function isFinished(s: TimerState, now: number): boolean {
  return s.phase === "running" && elapsedMs(s, now) >= s.durationSec * 1000;
}

/** 저장할 초 (목표 길이를 넘지 않게) */
export function savedSeconds(s: TimerState, now: number): number {
  return Math.min(Math.floor(elapsedMs(s, now) / 1000), s.durationSec);
}

/** 저장된 JSON 을 안전하게 되살린다. 모양이 이상하면 idle */
export function restore(raw: string | null): TimerState {
  if (!raw) return IDLE_TIMER;
  try {
    const s = JSON.parse(raw) as Partial<TimerState>;
    if (s.phase !== "running" && s.phase !== "paused") return IDLE_TIMER;
    if (typeof s.durationSec !== "number" || typeof s.accumulatedMs !== "number") return IDLE_TIMER;
    return { ...IDLE_TIMER, ...s } as TimerState;
  } catch {
    return IDLE_TIMER;
  }
}

/** 23:41 / 1:02:03 */
export function formatClock(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(h > 0 ? 2 : 1, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm.padStart(2, "0")}:${ss}`;
}
