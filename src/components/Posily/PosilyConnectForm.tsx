import { useState } from "react";
import { useT } from "@/i18n";
import { usePosily, type PosilyErrorKind } from "@/posily/posilyStore";

/** 연결 키 붙여 넣기 (오늘 할 일 창·설정 화면 공용) */
export function PosilyConnectForm({ compact = false }: { compact?: boolean }) {
  const t = useT().posily;
  const connect = usePosily((s) => s.connect);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<PosilyErrorKind | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !key.trim()) return;
    setBusy(true);
    setError(await connect(key));
    setBusy(false);
  };

  return (
    <form onSubmit={submit} className="space-y-2">
      {!compact && <div className="text-[13px] font-semibold">{t.connectTitle}</div>}
      <p className="text-[12px] leading-relaxed text-[color:var(--text-muted)]">{t.connectIntro}</p>
      <div className="flex gap-2">
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={t.keyPlaceholder}
          className="mono min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 text-[12px]"
          style={{ borderColor: "var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
          aria-label={t.connectTitle}
          autoFocus={compact}
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !key.trim()}>
          {busy ? t.connecting : t.connectBtn}
        </button>
      </div>
      {error && <p className="text-[12px] text-[#e5484d]">{t.errors[error]}</p>}
    </form>
  );
}
