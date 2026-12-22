import { useEffect, useState } from "react";
import { backend, on } from "@/lib/backend";
import { useDocumentLang, useT } from "@/i18n";
import { MAX_OPEN_MEMOS, type Memo } from "@/memo/types";

/** 메모 목록 창: 닫아 둔 메모를 찾아 다시 연다 */
export function MemoListApp() {
  const t = useT().memo;
  useDocumentLang();
  const [memos, setMemos] = useState<Memo[] | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const refresh = () => void backend.memoList().then(setMemos);
    refresh();
    const subs = [on<string>("memo://changed", refresh), on<string>("memo://synced", refresh)];
    return () => subs.forEach((p) => void p.then((u) => u()));
  }, []);

  if (!memos) return null;
  const q = query.trim().toLowerCase();
  const shown = memos.filter((m) => !q || m.content.toLowerCase().includes(q));
  const full = memos.filter((m) => m.opened).length >= MAX_OPEN_MEMOS;

  return (
    <div className="flex h-full flex-col">
      <header className="flex gap-2 p-3">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.search}
          aria-label={t.search}
          className="min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 text-[13px]"
          style={{ borderColor: "var(--border)", background: "var(--surface)", color: "var(--text)" }}
        />
        <button className="btn btn-primary shrink-0" disabled={full} onClick={() => void backend.memoNew()}>
          ＋ {t.add}
        </button>
      </header>
      {full && <p className="px-3 pb-2 text-[12px] text-[color:var(--danger)]">{t.tooMany(MAX_OPEN_MEMOS)}</p>}
      <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
        {shown.length === 0 && (
          <li className="py-10 text-center text-[12px] text-[color:var(--text-muted)]">{q ? t.noMatch : t.empty}</li>
        )}
        {shown.map((m) => (
          <li key={m.id}>
            <button
              className="memo memo-card w-full px-3 py-2 text-left disabled:opacity-60"
              data-color={m.color}
              disabled={full && !m.opened}
              onClick={() => void backend.memoOpen(m.id)}
            >
              <span className="line-clamp-3 text-[13px] break-words whitespace-pre-wrap">{m.content.trim() || t.blank}</span>
              <span className="tnum mt-1 block text-[11px]" style={{ color: "var(--memo-muted)" }}>
                {new Date(m.updatedAt).toLocaleString(document.documentElement.lang, { dateStyle: "short", timeStyle: "short" })}
                {m.opened && ` · ${t.opened}`}
                {m.synced && ` · ${t.syncedShort}`}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
