import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { inTauri } from "@/lib/backend";
import { startRuntime } from "@/services/runtime";
import { startTimerHost } from "@/posily/timerHost";
import { syncSettingsAcrossWindows, useSettings } from "@/stores/settingsStore";
import { DashboardApp } from "@/components/Dashboard/DashboardApp";
import { PetWindow } from "@/components/Pet/PetWindow";
import { TodayApp } from "@/components/Posily/TodayApp";
import "./styles.css";

/** One bundle, three windows (pet, dashboard, today): the label decides what to render. */
const label = inTauri ? getCurrentWindow().label : new URLSearchParams(location.search).get("window") ?? "pet";
const isPet = label === "pet";
const isToday = label === "today";
document.body.classList.add(isPet ? "is-pet" : isToday ? "is-today" : "is-dashboard");

function PetApp() {
  // Restart the runtime when providers are switched on/off (e.g. after connecting Codex).
  const providersKey = useSettings((s) => `${s.settings.providers.enabled.join(",")}|${s.settings.providers.primary}`);
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void startRuntime().then((s) => (cancelled ? s() : (stop = s)));
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [providersKey]);

  // 포실이 집중 타이머는 늘 떠 있는 펫 창에서만 돈다 (오늘 할 일 창은 명령만 보낸다)
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void startTimerHost().then((s) => (cancelled ? s() : (stop = s)));
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  return <PetWindow />;
}

async function boot() {
  await useSettings.getState().load();
  void syncSettingsAcrossWindows();
  createRoot(document.getElementById("root")!).render(
    <StrictMode>{isPet ? <PetApp /> : isToday ? <TodayApp /> : <DashboardApp />}</StrictMode>,
  );
}

void boot();
