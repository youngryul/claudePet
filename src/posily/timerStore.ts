/**
 * 모든 창이 보는 타이머 모습과 명령 보내기.
 * 실제 타이머는 펫 창의 `timerHost` 하나만 돌리고, 다른 창(오늘 할 일)은 이벤트로
 * 상태를 받아 보여 주고 명령을 보낸다. 펫 창은 늘 떠 있어서(숨김만 됨) 타이머가 끊기지 않는다.
 */
import { create } from "zustand";
import { broadcast, on } from "@/lib/backend";
import type { StudyCategory } from "./api";
import { IDLE_TIMER, view, type TimerView } from "./timer";

export const EVT_TIMER_STATE = "timer://state";
export const EVT_TIMER_COMMAND = "timer://command";
export const EVT_TIMER_REQUEST = "timer://request";
/** 기록을 서버에 저장했거나(queued=false) 대기열에 넣었을 때(queued=true) */
export const EVT_TIMER_SAVED = "timer://saved";
/** 오늘 할 일 창에서 할 일을 완료했을 때 (펫이 기뻐한다) */
export const EVT_TASK_COMPLETED = "posily://task-completed";

export type TimerCommand =
  | { type: "start"; taskId: string | null; taskTitle: string | null; category: StudyCategory }
  | { type: "pause" }
  | { type: "resume" }
  /** 일시정지 중에만 바꿀 수 있다 (웹처럼 흐르는 동안은 잠김) */
  | { type: "category"; category: StudyCategory }
  | { type: "stop"; save: boolean };

export interface TimerSavedNotice {
  durationSec: number;
  taskTitle: string | null;
  jellyAwarded: number;
  queued: boolean;
}

export const useTimer = create<{ view: TimerView }>(() => ({ view: view(IDLE_TIMER, Date.now(), 0) }));

export const sendTimer = (cmd: TimerCommand) => broadcast(EVT_TIMER_COMMAND, cmd);

/** 다른 창에서 타이머 상태를 따라간다. 처음 한 번 현재 상태를 요청한다 */
export async function followTimer(): Promise<() => void> {
  const un = await on<TimerView>(EVT_TIMER_STATE, (v) => useTimer.setState({ view: v }));
  await broadcast(EVT_TIMER_REQUEST, null);
  return un;
}
