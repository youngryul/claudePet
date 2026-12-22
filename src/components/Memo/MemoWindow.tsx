import { useCallback, useEffect, useRef, useState } from "react";
import { backend, on } from "@/lib/backend";
import { useDocumentLang, useT } from "@/i18n";
import { MAX_MEMO_LENGTH, MEMO_COLORS, type Memo, type MemoColor } from "@/memo/types";

/** 첫 글자를 고친 뒤 저장까지. 계속 입력해도 이 간격마다 저장돼 잃는 글이 거의 없다 */
const SAVE_MS = 500;
const CONFIRM_MS = 3000;

/** 메모 한 장. 글은 이 창에서만 고치므로 화면의 글이 늘 최신이다 */
export function MemoWindow({ id }: { id: string }) {
  const t = useT().memo;
  useDocumentLang();
  const [memo, setMemo] = useState<Memo | null>(null);
  const [text, setText] = useState("");
  const [palette, setPalette] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [failed, setFailed] = useState(false);

  const latest = useRef("");
  const saved = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));

  /** 남은 글을 저장한다. 저장은 순서대로 하나씩. 실패하면 false */
  const save = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    queue.current = queue.current.then(async () => {
      const content = latest.current;
      if (content === saved.current) return true;
      try {
        await backend.memoSave(id, content);
        saved.current = content;
        setFailed(false);
        return true;
      } catch (e) {
        console.error("메모 저장 실패:", e);
        setFailed(true);
        return false;
      }
    });
    return queue.current;
  }, [id]);

  const close = useCallback(async () => {
    // 저장하지 못했으면 글을 잃지 않게 창을 남겨 둔다
    if (await save()) await backend.memoClose(id);
  }, [id, save]);

  useEffect(() => {
    const refresh = () => backend.memoGet(id).then((m) => m && setMemo(m));
    void backend.memoGet(id).then((m) => {
      if (!m) return;
      latest.current = saved.current = m.content;
      setText(m.content);
      setMemo(m);
    });
    const mine = (changed: string) => changed === id && void refresh();
    const subs = [
      on<string>("memo://changed", mine),
      on<string>("memo://synced", mine),
      on<string>("memo://close", (closing) => closing === id && void close()),
    ];
    const onBlur = () => void save();
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("blur", onBlur);
      subs.forEach((p) => void p.then((u) => u()));
    };
  }, [id, save, close]);

  useEffect(() => {
    if (!confirmDelete) return;
    const h = setTimeout(() => setConfirmDelete(false), CONFIRM_MS);
    return () => clearTimeout(h);
  }, [confirmDelete]);

  if (!memo) return null;

  const edit = (value: string) => {
    setText(value);
    latest.current = value;
    timer.current ??= setTimeout(() => void save(), SAVE_MS);
  };
  const pickColor = (color: MemoColor) => {
    setMemo({ ...memo, color });
    setPalette(false);
    void backend.memoSetColor(id, color);
  };
  const togglePin = () => {
    setMemo({ ...memo, pinned: !memo.pinned });
    void backend.memoSetPinned(id, !memo.pinned);
  };
  const remove = () => {
    if (text.trim() && !confirmDelete) return setConfirmDelete(true);
    clearTimeout(timer.current);
    void backend.memoDelete(id);
  };

  const status = failed
    ? t.saveFailed
    : confirmDelete
      ? t.deleteConfirm
      : text.length >= MAX_MEMO_LENGTH
        ? t.tooLong
        : memo.synced && text === memo.content
          ? t.synced
          : t.local;

  return (
    <div className="memo flex h-full flex-col overflow-hidden" data-color={memo.color}>
      <header data-tauri-drag-region className="memo-head flex items-center px-1 py-1">
        <button className="icon-btn" onClick={() => void backend.memoNew()} title={t.add} aria-label={t.add}>
          ＋
        </button>
        <button className="icon-btn" onClick={() => void backend.openMemoList()} title={t.list} aria-label={t.list}>
          ☰
        </button>
        <div data-tauri-drag-region className="h-6 flex-1" />
        <button
          className="icon-btn"
          onClick={() => setPalette(!palette)}
          title={t.color}
          aria-label={t.color}
          aria-expanded={palette}
        >
          🎨
        </button>
        <button
          className="icon-btn"
          style={{ opacity: memo.pinned ? 1 : 0.45 }}
          onClick={togglePin}
          title={t.pin}
          aria-label={t.pin}
          aria-pressed={memo.pinned}
        >
          📌
        </button>
        <button className="icon-btn" onClick={remove} title={t.remove} aria-label={t.remove}>
          {confirmDelete ? "❗" : "🗑"}
        </button>
        <button className="icon-btn" onClick={() => void close()} title={t.close} aria-label={t.close}>
          ✕
        </button>
      </header>
      {palette && (
        <div className="memo-head flex justify-center gap-2 pb-2" role="group" aria-label={t.color}>
          {MEMO_COLORS.map((c) => (
            <button
              key={c}
              data-color={c}
              className="memo-dot"
              onClick={() => pickColor(c)}
              title={t.colors[c]}
              aria-label={t.colors[c]}
              aria-pressed={c === memo.color}
            />
          ))}
        </div>
      )}
      <textarea
        className="min-h-0 flex-1 resize-none bg-transparent px-3 py-2 text-[14px] leading-relaxed outline-none"
        value={text}
        maxLength={MAX_MEMO_LENGTH}
        onChange={(e) => edit(e.target.value)}
        placeholder={t.placeholder}
        aria-label={t.title}
        spellCheck={false}
        autoFocus
      />
      <footer
        className="truncate px-3 pb-1.5 text-[11px]"
        style={{ color: failed || confirmDelete ? "#b42318" : "var(--memo-muted)" }}
        role="status"
      >
        {status}
      </footer>
    </div>
  );
}
