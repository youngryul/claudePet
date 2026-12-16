/**
 * 포실이 타이머(스톱워치)의 순수 계산 (창·네트워크와 무관해서 테스트하기 쉽다).
 * 웹 포실이 타이머(StudyTimerView)처럼 0 부터 위로 센다. 끝나는 시각은 없고,
 * 사용자가 일시정지 후 "완료"를 눌러야 기록한다.
 * 시간은 벽시계(ms) 기준으로 저장해 앱을 껐다 켜도 이어서 흐른다.
 */
import { DEFAULT_STUDY_CATEGORY, normalizeStudyCategory, type StudyCategory } from "./api";

export type TimerPhase = "idle" | "running" | "paused";

export interface TimerState {
  phase: TimerPhase;
  taskId: string | null;
  taskTitle: string | null;
  category: StudyCategory;
  /** 지금 구간 이전까지 흐른 시간 (ms) */
  accumulatedMs: number;
  /** 지금 흐르는 구간의 시작 시각 (running 일 때만) */
  runStartedAt: number | null;
}

/** 다른 창에 보내는 모습: 상태 + 계산한 값 */
export interface TimerView extends TimerState {
  elapsedSec: number;
  /** 서버로 못 보내고 기다리는 기록 수 */
  pendingCount: number;
}

export const IDLE_TIMER: TimerState = {
  phase: "idle",
  taskId: null,
  taskTitle: null,
  category: DEFAULT_STUDY_CATEGORY,
  accumulatedMs: 0,
  runStartedAt: null,
};

/** 서버가 한 번에 받는 최대 길이 (pet-api MAX_SESSION_SECONDS). 닿으면 스스로 일시정지한다 */
export const MAX_SESSION_SEC = 4 * 60 * 60;

export function elapsedMs(s: TimerState, now: number): number {
  const ms = s.accumulatedMs + (s.phase === "running" && s.runStartedAt !== null ? Math.max(0, now - s.runStartedAt) : 0);
  return Math.min(ms, MAX_SESSION_SEC * 1000);
}

export function view(s: TimerState, now: number, pendingCount: number): TimerView {
  return { ...s, elapsedSec: Math.floor(elapsedMs(s, now) / 1000), pendingCount };
}

export function start(input: { taskId: string | null; taskTitle: string | null; category: StudyCategory }, now: number): TimerState {
  return {
    phase: "running",
    taskId: input.taskId,
    taskTitle: input.taskTitle,
    category: normalizeStudyCategory(input.category),
    accumulatedMs: 0,
    runStartedAt: now,
  };
}

export function pause(s: TimerState, now: number): TimerState {
  if (s.phase !== "running") return s;
  return { ...s, phase: "paused", accumulatedMs: elapsedMs(s, now), runStartedAt: null };
}

export function resume(s: TimerState, now: number): TimerState {
  if (s.phase !== "paused" || s.accumulatedMs >= MAX_SESSION_SEC * 1000) return s;
  return { ...s, phase: "running", runStartedAt: now };
}

/** 웹처럼 흐르는 동안은 카테고리를 못 바꾼다 */
export function setCategory(s: TimerState, category: StudyCategory): TimerState {
  if (s.phase !== "paused") return s;
  return { ...s, category: normalizeStudyCategory(category) };
}

/** 최대 길이에 닿아 더 흐를 수 없는 상태 */
export function reachedLimit(s: TimerState, now: number): boolean {
  return s.phase === "running" && elapsedMs(s, now) >= MAX_SESSION_SEC * 1000;
}

/** 저장할 초 */
export function savedSeconds(s: TimerState, now: number): number {
  return Math.floor(elapsedMs(s, now) / 1000);
}

/** 저장된 JSON 을 안전하게 되살린다. 모양이 이상하면 idle. 옛 뽀모도로 상태도 스톱워치로 이어 간다 */
export function restore(raw: string | null): TimerState {
  if (!raw) return IDLE_TIMER;
  try {
    const s = JSON.parse(raw) as Partial<TimerState>;
    if (s.phase !== "running" && s.phase !== "paused") return IDLE_TIMER;
    if (typeof s.accumulatedMs !== "number") return IDLE_TIMER;
    return {
      phase: s.phase,
      taskId: typeof s.taskId === "string" ? s.taskId : null,
      taskTitle: typeof s.taskTitle === "string" ? s.taskTitle : null,
      category: normalizeStudyCategory(s.category),
      accumulatedMs: s.accumulatedMs,
      runStartedAt: s.phase === "running" && typeof s.runStartedAt === "number" ? s.runStartedAt : null,
    };
  } catch {
    return IDLE_TIMER;
  }
}

/** 웹 타이머와 같은 모양: 00:23:41 */
export function formatClock(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(sec / 3600))}:${pad(Math.floor((sec % 3600) / 60))}:${pad(sec % 60)}`;
}

/** 웹 formatStudyDuration 과 같은 쪼개기: 45초 / 25분 / 1시간 / 1시간 20분 */
export function durationParts(totalSec: number): { h: number; m: number; s: number } {
  const sec = Math.max(0, Math.floor(totalSec));
  if (sec < 60) return { h: 0, m: 0, s: sec };
  return { h: Math.floor(sec / 3600), m: Math.floor((sec % 3600) / 60), s: 0 };
}
