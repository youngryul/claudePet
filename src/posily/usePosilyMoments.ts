/**
 * 펫 창용: 포실이 타이머·할 일 완료를 펫의 상태와 말풍선으로 바꾼다.
 * - 타이머가 흐를 때: focus=true, 말풍선 "⏳ 00:23:41"
 * - 할 일 완료·기록 저장 직후 잠깐: celebrate=true, 말풍선 "완료! 젤리 +1 🍬"
 */
import { useEffect, useState } from "react";
import { on } from "@/lib/backend";
import { useT } from "@/i18n";
import { durationParts, formatClock } from "./timer";
import { EVT_TASK_COMPLETED, EVT_TIMER_SAVED, useTimer, type TimerSavedNotice } from "./timerStore";

const CELEBRATE_MS = 5000;

export function usePosilyMoments() {
  const t = useT().posily;
  const timer = useTimer((s) => s.view);
  const [moment, setMoment] = useState<{ id: number; text: string } | null>(null);

  useEffect(() => {
    let id = 0;
    const show = (text: string) => setMoment({ id: ++id, text });
    const subs = [
      on<TimerSavedNotice>(EVT_TIMER_SAVED, (n) => {
        const d = durationParts(n.durationSec);
        const time = t.duration(d.h, d.m, d.s);
        show(n.queued ? t.queued(time) : t.saved(time, n.jellyAwarded));
      }),
      on<{ title: string; jellyAwarded: number }>(EVT_TASK_COMPLETED, (n) => show(t.completedJelly(n.jellyAwarded))),
    ];
    return () => subs.forEach((p) => void p.then((u) => u()));
  }, [t]);

  useEffect(() => {
    if (!moment) return;
    const timeout = setTimeout(() => setMoment(null), CELEBRATE_MS);
    return () => clearTimeout(timeout);
  }, [moment]);

  const focus = timer.phase === "running";
  const bubble = moment
    ? { key: `moment-${moment.id}`, text: moment.text }
    : timer.phase === "running"
      ? { key: "focus", text: t.bubbleFocus(formatClock(timer.elapsedSec)) }
      : timer.phase === "paused"
        ? { key: "paused", text: t.bubblePaused(formatClock(timer.elapsedSec)) }
        : null;

  return { focus, celebrate: moment !== null, bubble };
}
