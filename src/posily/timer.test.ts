import { describe, expect, it } from "vitest";
import * as T from "./timer";

const base = { taskId: "t1", taskTitle: "보고서", category: "coding" as const };

describe("포실이 타이머 (스톱워치)", () => {
  it("0 부터 위로 센다", () => {
    const s = T.start(base, 0);
    expect(T.view(s, 60_500, 0).elapsedSec).toBe(60);
    expect(T.view(s, 3_723_000, 0).elapsedSec).toBe(3723);
  });

  it("일시정지 동안은 흐르지 않고, 재개하면 이어서 흐른다", () => {
    let s = T.start(base, 0);
    s = T.pause(s, 10_000);
    expect(T.elapsedMs(s, 999_999)).toBe(10_000);
    s = T.resume(s, 100_000);
    expect(T.elapsedMs(s, 105_000)).toBe(15_000);
  });

  it("4시간(서버 한도)에서 멈추고 더 재개되지 않는다", () => {
    const max = T.MAX_SESSION_SEC * 1000;
    const s = T.start(base, 0);
    expect(T.reachedLimit(s, max - 1)).toBe(false);
    expect(T.reachedLimit(s, max)).toBe(true);
    expect(T.savedSeconds(s, max * 2)).toBe(T.MAX_SESSION_SEC);
    const paused = T.pause(s, max * 2);
    expect(paused.accumulatedMs).toBe(max);
    expect(T.resume(paused, max * 3)).toBe(paused);
  });

  it("카테고리는 일시정지 중에만 바꾼다", () => {
    const s = T.start(base, 0);
    expect(T.setCategory(s, "book").category).toBe("coding");
    expect(T.setCategory(T.pause(s, 1000), "book").category).toBe("book");
  });

  it("모르는 카테고리는 웹 기본값(공부)으로 맞춘다", () => {
    expect(T.start({ ...base, category: "nope" as never }, 0).category).toBe("study");
  });

  it("저장된 값을 되살리고, 이상하면 idle 로 둔다", () => {
    const s = T.start(base, 1000);
    expect(T.restore(JSON.stringify(s))).toEqual(s);
    expect(T.restore(null).phase).toBe("idle");
    expect(T.restore("{broken").phase).toBe("idle");
    expect(T.restore(JSON.stringify({ phase: "running" })).phase).toBe("idle");
  });

  it("업데이트 전 뽀모도로 상태도 스톱워치로 이어 간다", () => {
    const old = { phase: "paused", taskId: null, taskTitle: null, category: "coding", durationSec: 1500, accumulatedMs: 90_000, runStartedAt: null };
    const s = T.restore(JSON.stringify(old));
    expect(s).not.toHaveProperty("durationSec");
    expect(T.view(s, 0, 0).elapsedSec).toBe(90);
  });

  it("시계 형식은 웹과 같은 00:00:00", () => {
    expect(T.formatClock(0)).toBe("00:00:00");
    expect(T.formatClock(25 * 60)).toBe("00:25:00");
    expect(T.formatClock(3723)).toBe("01:02:03");
  });

  it("기록 길이는 웹처럼 초 / 분 / 시간 분으로 쪼갠다", () => {
    expect(T.durationParts(45)).toEqual({ h: 0, m: 0, s: 45 });
    expect(T.durationParts(25 * 60 + 30)).toEqual({ h: 0, m: 25, s: 0 });
    expect(T.durationParts(80 * 60)).toEqual({ h: 1, m: 20, s: 0 });
  });
});
