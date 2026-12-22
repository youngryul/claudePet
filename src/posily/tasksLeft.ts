/**
 * 펫 말풍선용: 오늘 남은 할 일 개수.
 * 할 일 스토어(posilyStore)는 오늘 할 일 창에만 채워지므로 펫 창은 필요할 때 직접 물어본다.
 */
import { backend } from "@/lib/backend";
import { posilyApi, type PosilyTask } from "./api";

/** 남은 개수. 오늘 할 일이 하나도 없으면 null (다 끝낸 0 과 구분한다) */
export function countLeft(tasks: Pick<PosilyTask, "completed">[]): number | null {
  return tasks.length ? tasks.filter((t) => !t.completed).length : null;
}

/** 연결 안 됨·오류·할 일 없음이면 null */
export async function fetchTasksLeft(): Promise<number | null> {
  try {
    const key = await backend.posilyGetKey();
    return key ? countLeft((await posilyApi.today(key)).tasks) : null;
  } catch {
    return null;
  }
}
