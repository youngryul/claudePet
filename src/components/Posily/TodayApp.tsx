import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { backend, inTauri, on } from "@/lib/backend";
import { useDocumentLang, useT } from "@/i18n";
import { STUDY_CATEGORIES, STUDY_CATEGORY_EMOJI, type PosilyTask, type StudyCategory } from "@/posily/api";
import { followPosilyKey, usePosily } from "@/posily/posilyStore";
import { durationParts, formatClock } from "@/posily/timer";
import { EVT_TIMER_SAVED, followTimer, sendTimer, useTimer, type TimerSavedNotice } from "@/posily/timerStore";
import { useSettings } from "@/stores/settingsStore";
import { PosilyConnectForm } from "./PosilyConnectForm";

/** 저장 알림을 보여 주는 시간 */
const NOTICE_MS = 6000;

const close = () => void backend.hideToday();

/**
 * 펫을 오른쪽 클릭하면 뜨는 오늘 할 일 창.
 * 할 일 완료 체크, 포실이 타이머(웹과 같은 스톱워치) 시작·일시정지·완료를 한다.
 * 포커스를 잃거나 Esc 를 누르면 숨는다 (창은 닫지 않고 다시 쓴다).
 */
export function TodayApp() {
  const t = useT().posily;
  const tm = useT().memo;
  useDocumentLang();
  const { key, loaded, date, tasks, loading, error, busyIds, loadKey, refresh, setCompleted } = usePosily();
  const timer = useTimer((s) => s.view);
  const prefs = useSettings((s) => s.settings.posily);
  const updateSettings = useSettings((s) => s.update);
  const [notice, setNotice] = useState<string | null>(null);

  // 키·타이머 따라가기, 창이 다시 열릴 때마다 새로고침
  useEffect(() => {
    void loadKey().then(() => usePosily.getState().refresh());
    const subs = [
      followPosilyKey(),
      followTimer(),
      on<null>("today://opened", () => void usePosily.getState().refresh()),
      on<TimerSavedNotice>(EVT_TIMER_SAVED, (n) => {
        const d = durationParts(n.durationSec);
        const time = t.duration(d.h, d.m, d.s);
        setNotice(n.queued ? t.queued(time) : t.saved(time, n.jellyAwarded));
        if (!n.queued) void usePosily.getState().refresh();
      }),
    ];
    return () => subs.forEach((p) => void p.then((u) => u()));
    // t 는 언어가 바뀔 때만 달라지고, 알림 문구는 다음 알림부터 반영돼도 된다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadKey]);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(id);
  }, [notice]);

  // 포커스를 잃거나 Esc → 숨기기
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    const p = inTauri ? getCurrentWindow().onFocusChanged(({ payload }) => !payload && close()) : null;
    return () => {
      window.removeEventListener("keydown", onKey);
      void p?.then((u) => u());
    };
  }, []);

  const setPrefs = (patch: Partial<typeof prefs>) =>
    void updateSettings((s) => ({ ...s, posily: { ...s.posily, ...patch } }));

  const startFocus = (task: PosilyTask | null) =>
    void sendTimer({
      type: "start",
      taskId: task?.id ?? null,
      taskTitle: task?.title ?? null,
      category: prefs.category,
    });

  // 웹처럼 흐르는 동안은 잠그고, 멈춰 있을 때 바꾸면 진행 중인 기록의 카테고리도 바뀐다
  const changeCategory = (category: StudyCategory) => {
    setPrefs({ category });
    if (timer.phase === "paused") void sendTimer({ type: "category", category });
  };

  // 취소는 두 번 눌러야 한다 (confirm 대화상자는 창 포커스를 빼앗아 창이 숨어 버린다)
  const [confirmCancel, setConfirmCancel] = useState(false);
  useEffect(() => {
    if (!confirmCancel) return;
    const id = setTimeout(() => setConfirmCancel(false), 3000);
    return () => clearTimeout(id);
  }, [confirmCancel]);

  const stop = (save: boolean) => {
    if (!save && !confirmCancel) {
      setConfirmCancel(true);
      return;
    }
    setConfirmCancel(false);
    void sendTimer({ type: "stop", save });
  };

  const active = timer.phase !== "idle";
  const done = tasks.filter((x) => x.completed).length;
  const running = timer.phase === "running";
  const shownCategory = active ? timer.category : prefs.category;

  return (
    <div className="today flex h-full flex-col overflow-hidden">
      {/* 머리: 창 끌기 영역 */}
      <header data-tauri-drag-region className="flex items-center gap-2 border-b px-3 py-2" style={{ borderColor: "var(--border)" }}>
        <span data-tauri-drag-region className="text-[14px] font-bold">
          🥔 {t.today}
        </span>
        {date && (
          <span data-tauri-drag-region className="tnum text-[11px] text-[color:var(--text-muted)]">
            {date.slice(5).replace("-", "/")} · {done}/{tasks.length}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <button className="icon-btn" onClick={() => void backend.memoNew()} title={tm.add} aria-label={tm.add}>
            📝
          </button>
          <button className="icon-btn" onClick={() => void backend.openMemoList()} title={tm.list} aria-label={tm.list}>
            ☰
          </button>
          {key && (
            <button className="icon-btn" onClick={() => void refresh()} disabled={loading} title={t.refresh} aria-label={t.refresh}>
              <span className={loading ? "inline-block animate-spin" : ""}>↻</span>
            </button>
          )}
          <button className="icon-btn" onClick={close} title={t.close} aria-label={t.close}>
            ✕
          </button>
        </div>
      </header>

      {!loaded ? null : !key ? (
        <div className="p-3">
          <PosilyConnectForm compact />
        </div>
      ) : (
        <>
          {/* 타이머 */}
          <section className="border-b px-3 py-2.5" style={{ borderColor: "var(--border)" }}>
            {/* 웹 포실이 타이머(StudyTimerView)와 같은 흐름: 시작 → 일시정지 → 완료 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[12px] font-semibold">
                    {STUDY_CATEGORY_EMOJI[shownCategory]} {(active && timer.taskTitle) || t.timer}
                  </div>
                  <div className="text-[11px] text-[color:var(--text-muted)]">
                    {running ? t.statusRunning : active ? t.statusPaused : t.finishHint}
                  </div>
                </div>
                <div className={`tnum shrink-0 text-[22px] font-bold leading-none ${active ? "" : "text-[color:var(--text-muted)]"}`}>
                  {formatClock(timer.elapsedSec)}
                </div>
              </div>
              <div className="flex gap-1.5">
                <select
                  className="btn px-2"
                  value={shownCategory}
                  disabled={running}
                  onChange={(e) => changeCategory(e.target.value as StudyCategory)}
                  aria-label={t.timer}
                >
                  {STUDY_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {STUDY_CATEGORY_EMOJI[c]} {t.categories[c]}
                    </option>
                  ))}
                </select>
                {active && (
                  <button className={`btn flex-1 ${confirmCancel ? "btn-danger" : ""}`} onClick={() => stop(false)}>
                    {confirmCancel ? t.cancelConfirm : t.cancel}
                  </button>
                )}
                {!active ? (
                  <button className="btn btn-primary flex-1" onClick={() => startFocus(null)}>
                    {t.start}
                  </button>
                ) : running ? (
                  <button className="btn flex-1" onClick={() => void sendTimer({ type: "pause" })}>
                    {t.pause}
                  </button>
                ) : (
                  <button className="btn flex-1" onClick={() => void sendTimer({ type: "resume" })}>
                    {t.resume}
                  </button>
                )}
                {/* 웹처럼 멈춰 있고 1초라도 흘렀을 때만 완료할 수 있다 */}
                {active && !running && timer.elapsedSec > 0 && (
                  <button className="btn btn-primary flex-1" onClick={() => stop(true)}>
                    {t.finish}
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* 오늘 할 일 */}
          <ul className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1">
            {tasks.length === 0 && !loading && <li className="px-2 py-6 text-center text-[12px] text-[color:var(--text-muted)]">{t.empty}</li>}
            {tasks.length === 0 && loading && <li className="px-2 py-6 text-center text-[12px] text-[color:var(--text-muted)]">{t.loading}</li>}
            {tasks.map((task) => {
              const busy = busyIds.includes(task.id);
              const focusing = active && timer.taskId === task.id;
              return (
                <li
                  key={task.id}
                  className="group flex items-center gap-2 rounded-lg px-1.5 py-1.5 hover:bg-[color:var(--surface-2)]"
                  style={focusing ? { background: "var(--accent-soft)" } : undefined}
                >
                  <button
                    role="checkbox"
                    aria-checked={task.completed}
                    aria-label={task.title}
                    disabled={busy}
                    onClick={() => void setCompleted(task, !task.completed)}
                    className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md border text-[11px] text-white"
                    style={{
                      borderColor: task.completed ? "var(--accent)" : "var(--border)",
                      background: task.completed ? "var(--accent)" : "transparent",
                    }}
                  >
                    {task.completed ? "✓" : ""}
                  </button>
                  <span className="shrink-0 text-[14px]" aria-hidden>
                    {task.categoryEmoji}
                  </span>
                  <span
                    className={`min-w-0 flex-1 truncate text-[13px] ${task.completed ? "text-[color:var(--text-muted)] line-through" : ""}`}
                    title={task.memoPreview ? `${task.title}\n${task.memoPreview}` : task.title}
                  >
                    {task.isKey && <span title={t.keyTask}>⭐ </span>}
                    {task.title}
                  </span>
                  {!task.completed && !active && (
                    <button
                      className="icon-btn shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100"
                      onClick={() => startFocus(task)}
                      title={`${t.startFocus} · ${STUDY_CATEGORY_EMOJI[prefs.category]} ${t.categories[prefs.category]}`}
                      aria-label={`${t.startFocus}: ${task.title}`}
                    >
                      ▶
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          {/* 알림·오류 */}
          {(notice || error || timer.pendingCount > 0) && (
            <footer className="space-y-0.5 border-t px-3 py-1.5 text-[11px]" style={{ borderColor: "var(--border)" }}>
              {notice && <div className="font-semibold text-[color:var(--accent)]">{notice}</div>}
              {error && <div className="text-[#e5484d]">{t.errors[error]}</div>}
              {timer.pendingCount > 0 && <div className="text-[color:var(--text-muted)]">{t.pending(timer.pendingCount)}</div>}
            </footer>
          )}
        </>
      )}
    </div>
  );
}
