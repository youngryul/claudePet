import { useEffect } from "react";
import { useT } from "@/i18n";
import { followPosilyKey, usePosily } from "@/posily/posilyStore";
import { PosilyConnectForm } from "../Posily/PosilyConnectForm";

/** 설정 › 포실이 연결: 키 연결·해제 */
export function PosilySettings() {
  const t = useT().posily;
  const { key, loaded, loadKey, disconnect } = usePosily();

  useEffect(() => {
    void loadKey();
    const p = followPosilyKey();
    return () => void p.then((u) => u());
  }, [loadKey]);

  if (!loaded) return null;

  return (
    <section className="card space-y-2 px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[13px] font-semibold">🥔 {t.connectTitle}</div>
          <div className="text-[12px] text-[color:var(--text-muted)]">{t.settingsHint}</div>
        </div>
        {key && (
          <div className="flex shrink-0 items-center gap-2">
            <span className="chip">
              {t.connected} · <span className="mono">{key.slice(0, 12)}…</span>
            </span>
            <button
              className="btn btn-danger"
              onClick={() => window.confirm(t.disconnectConfirm) && void disconnect()}
            >
              {t.disconnect}
            </button>
          </div>
        )}
      </div>
      {!key && <PosilyConnectForm compact />}
    </section>
  );
}
