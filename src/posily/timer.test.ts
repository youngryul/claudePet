import { describe, expect, it } from "vitest";
import * as T from "./timer";

const base = { taskId: "t1", taskTitle: "보고서", minutes: 25, category: "coding" as const };

describe("포실이 집중 타이머", () => {
  it("흐른 시간과 남은 시간을 벽시계로 계산한다", () => {
    const s = T.start(base, 0);
    const v = T.view(s, 60_500, 0);
    expect(v.elapsedSec).toBe(60);
    expect(v.remainingSec).toBe(25 * 60 - 60);
  });

  it("일시정지 동안은 흐르지 않고, 계속하면 이어서 흐른다", () => {
    let s = T.start(base, 0);
    s = T.pause(s, 10_000);
    expect(T.elapsedMs(s, 999_999)).toBe(10_000);
    s = T.resume(s, 100_000);
    expect(T.elapsedMs(s, 105_000)).toBe(15_000);
  });

  it("목표 시간이 지나면 끝나고, 저장 시간은 목표를 넘지 않는다", () => {
    const s = T.start({ ...base, minutes: 1 }, 0);
    expect(T.isFinished(s, 59_999)).toBe(false);
    expect(T.isFinished(s, 60_000)).toBe(true);
    expect(T.savedSeconds(s, 500_000)).toBe(60);
  });

  it("일시정지 상태에서는 끝나지 않는다", () => {
    const s = T.pause(T.start({ ...base, minutes: 1 }, 0), 30_000);
    expect(T.isFinished(s, 10_000_000)).toBe(false);
  });

  it("분은 1~240 사이로 맞춘다", () => {
    expect(T.start({ ...base, minutes: 0 }, 0).durationSec).toBe(60);
    expect(T.start({ ...base, minutes: 999 }, 0).durationSec).toBe(240 * 60);
  });

  it("저장된 값을 되살리고, 이상하면 idle 로 둔다", () => {
    const s = T.start(base, 1000);
    expect(T.restore(JSON.stringify(s))).toEqual(s);
    expect(T.restore(null).phase).toBe("idle");
    expect(T.restore("{broken").phase).toBe("idle");
    expect(T.restore(JSON.stringify({ phase: "running" })).phase).toBe("idle");
  });

  it("시계 형식", () => {
    expect(T.formatClock(0)).toBe("00:00");
    expect(T.formatClock(25 * 60)).toBe("25:00");
    expect(T.formatClock(61)).toBe("01:01");
    expect(T.formatClock(3723)).toBe("1:02:03");
  });
});
