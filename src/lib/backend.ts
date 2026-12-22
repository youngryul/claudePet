/**
 * Typed bridge to the Rust backend. The only file that calls `invoke` directly.
 * When running in a plain browser (`npm run dev` without Tauri) calls resolve to
 * harmless defaults so the UI can still be previewed.
 */
import { invoke, isTauri } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { browserMemos } from "@/memo/browserMemos";
import type { Memo, MemoColor } from "@/memo/types";
import type { CollectorEvent, CollectorSnapshot } from "@/providers/claude/ClaudeTypes";

export const inTauri = isTauri();

async function call<T>(cmd: string, args?: Record<string, unknown>, fallback?: T): Promise<T> {
  if (!inTauri) return fallback as T;
  return invoke<T>(cmd, args);
}

export async function on<T>(event: string, handler: (payload: T) => void): Promise<UnlistenFn> {
  if (!inTauri) return () => {};
  return listen<T>(event, (e) => handler(e.payload));
}

export async function broadcast<T>(event: string, payload: T): Promise<void> {
  if (!inTauri) {
    window.dispatchEvent(new CustomEvent(event, { detail: payload }));
    return;
  }
  await emit(event, payload);
}

export interface AppInfo {
  version: string;
  devMode: boolean;
  platform: string;
  dataDir: string | null;
  collectorPort: number | null;
}

export interface DailyRow {
  date: string;
  codingMs: number;
  sessions: number;
  turns: number;
  inputTokens: number;
  outputTokens: number;
  linesAdded: number;
  linesRemoved: number;
  costUsd: number;
  xp: number;
}

export interface PetProgress {
  xp: number;
  streak: number;
  bestStreak: number;
  lastActiveDate: string | null;
  streakBonusXp: number;
}

export interface DashboardData {
  today: DailyRow;
  totals: DailyRow;
  days: DailyRow[];
  progress: PetProgress;
}

export interface SessionCursorRow {
  sessionId: string;
  model: string | null;
  ended: boolean;
  cursor: unknown;
  lastSeen: number;
}

export interface UsageDeltaBatch {
  date: string;
  provider: string;
  codingMs: number;
  sessions: number;
  turns: number;
  inputTokens: number;
  outputTokens: number;
  linesAdded: number;
  linesRemoved: number;
  costUsd: number;
  xp: number;
  cursors: SessionCursorRow[];
}

export interface UsageSample {
  ts: number;
  provider: string;
  metric: string;
  value: number;
  source: string;
  resetDetected: boolean;
}

export interface HitRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ConnectionStatus {
  statusLineConnected: boolean;
  connectedHooks: string[];
  missingHooks: string[];
  foreignStatusLine: unknown | null;
  fullyConnected: boolean;
}

export interface ClaudeDetection {
  installed: boolean;
  cliPath: string | null;
  version: string | null;
  configDir: string | null;
  configDirExists: boolean;
  settingsPath: string | null;
  settingsExists: boolean;
  settingsError: string | null;
  status: ConnectionStatus;
  exePath: string | null;
  isDevBuild: boolean;
  shell: string;
}

export interface SettingsChange {
  kind: "add" | "update" | "wrap" | "remove" | "restore";
  description: string;
}

export interface SettingsPreview {
  action: "connect" | "disconnect";
  settingsPath: string;
  before: string;
  after: string;
  changes: SettingsChange[];
  baseHash: string;
  warnings: string[];
}

export interface ApplyResult {
  backupPath: string | null;
  status: ConnectionStatus;
  changed: boolean;
}

export interface ConnectionTest {
  collectorOk: boolean;
  lastClaudeEventAt: number | null;
  message: string;
}

export interface CodexHookStatus {
  connectedHooks: string[];
  missingHooks: string[];
  fullyConnected: boolean;
}

export interface CodexDetection {
  installed: boolean;
  cliPath: string | null;
  version: string | null;
  homeDir: string | null;
  homeDirExists: boolean;
  sessionsDir: string | null;
  sessionsDirExists: boolean;
  hooksPath: string | null;
  hooksExists: boolean;
  hooksError: string | null;
  status: CodexHookStatus;
  exePath: string | null;
  isDevBuild: boolean;
}

export interface CodexApplyResult {
  backupPath: string | null;
  status: CodexHookStatus;
  changed: boolean;
}

export interface CodexConnectionTest {
  collectorOk: boolean;
  lastEventAt: number | null;
}

export interface SyncStatus {
  account: { id: string; email: string | null } | null;
  folder: string | null;
  /** Folder set, reachable, and a Claude account found: totals are account-wide. */
  active: boolean;
  devices: { deviceId: string; deviceName: string; updatedAt: number; thisDevice: boolean }[];
  candidates: { label: string; path: string }[];
  lastError: string | null;
}

/** 펫 창의 작은 저장소 이름 (Rust `posily::STORE_NAMES` 와 같아야 한다) */
export type PosilyStoreName = "timer" | "pending";

function browserSet(key: string, value: string | null) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
}

const browserSyncStatus: SyncStatus = {
  account: { id: "preview-account", email: "you@example.com" },
  folder: null,
  active: false,
  devices: [],
  candidates: [{ label: "OneDrive", path: "C:\\Users\\you\\OneDrive" }],
  lastError: null,
};

const emptyDay = (date: string): DailyRow => ({
  date,
  codingMs: 0,
  sessions: 0,
  turns: 0,
  inputTokens: 0,
  outputTokens: 0,
  linesAdded: 0,
  linesRemoved: 0,
  costUsd: 0,
  xp: 0,
});

export const backend = {
  appInfo: () =>
    call<AppInfo>("app_info", undefined, {
      version: "dev",
      devMode: true,
      platform: "browser",
      dataDir: null,
      collectorPort: null,
    }),
  collectorSnapshot: () =>
    call<CollectorSnapshot>("collector_snapshot", undefined, {
      port: null,
      lastStatusline: null,
      recentHooks: [],
      lastEventAt: null,
    }),
  onCollectorEvent: (h: (e: CollectorEvent) => void) => on<CollectorEvent>("collector://event", h),
  claudeProcessRunning: () => call<boolean | null>("claude_process_running", undefined, null),
  codexProcessRunning: () => call<boolean | null>("codex_process_running", undefined, null),

  settingsLoad: () => call<unknown | null>("settings_load", undefined, null),
  settingsSave: (settings: unknown) => call<void>("settings_save", { settings }),

  statsApply: (batch: UsageDeltaBatch) =>
    call<PetProgress>("stats_apply", { batch }, { xp: 0, streak: 0, bestStreak: 0, lastActiveDate: null, streakBonusXp: 0 }),
  statsDashboard: (today: string, days: number) =>
    call<DashboardData>("stats_dashboard", { today, days }, {
      today: emptyDay(today),
      totals: emptyDay("total"),
      days: Array.from({ length: days }, (_, i) => emptyDay(`d${i}`)),
      progress: { xp: 0, streak: 0, bestStreak: 0, lastActiveDate: null, streakBonusXp: 0 },
    }),
  statsSessionCursor: (provider: string, sessionId: string) =>
    call<unknown | null>("stats_session_cursor", { provider, sessionId }, null),
  statsRecordSamples: (samples: UsageSample[]) => call<void>("stats_record_samples", { samples }),

  petSetInteraction: (clickThrough: boolean, interactive: boolean, hit: HitRect | null) =>
    call<void>("pet_set_interaction", { clickThrough, interactive, hit }),
  petSetVisible: (visible: boolean) => call<void>("pet_set_visible", { visible }),
  petSetAlwaysOnTop: (on: boolean) => call<void>("pet_set_always_on_top", { on }),
  petResetPosition: () => call<void>("pet_reset_position"),
  openDashboard: (tab?: string) => call<void>("open_dashboard", { tab: tab ?? null }),
  traySetStatus: (label: string) => call<void>("tray_set_status", { label }),
  autostartChanged: () => call<void>("autostart_changed"),

  claudeDetect: () => call<ClaudeDetection>("claude_detect"),
  claudePreview: (action: "connect" | "disconnect") => call<SettingsPreview>("claude_preview", { action }),
  claudeApply: (action: "connect" | "disconnect", baseHash: string) =>
    call<ApplyResult>("claude_apply", { action, baseHash }),
  claudeTestConnection: () => call<ConnectionTest>("claude_test_connection"),

  codexDetect: () => call<CodexDetection>("codex_detect"),
  codexPreview: (action: "connect" | "disconnect") => call<SettingsPreview>("codex_preview", { action }),
  codexApply: (action: "connect" | "disconnect", baseHash: string) =>
    call<CodexApplyResult>("codex_apply", { action, baseHash }),
  codexTestConnection: () => call<CodexConnectionTest>("codex_test_connection"),

  // ----- 포실이 연결 (키는 설정과 따로 Rust SQLite 에 보관) -----
  // 브라우저 미리보기(npm run dev)에서는 localStorage 로 흉내 낸다.
  posilyGetKey: () => call<string | null>("posily_get_key", undefined, localStorage.getItem("posily_key")),
  posilySetKey: (key: string | null) =>
    inTauri ? call<void>("posily_set_key", { key }) : Promise.resolve(browserSet("posily_key", key)),
  posilyStoreGet: (name: PosilyStoreName) =>
    call<string | null>("posily_store_get", { name }, localStorage.getItem(`posily_store_${name}`)),
  posilyStoreSet: (name: PosilyStoreName, value: string | null) =>
    inTauri ? call<void>("posily_store_set", { name, value }) : Promise.resolve(browserSet(`posily_store_${name}`, value)),
  openToday: () => call<void>("open_today"),
  hideToday: () => call<void>("hide_today"),

  // ----- 메모 (원본은 Rust SQLite. 바뀌면 모든 창에 `memo://changed` 가 간다) -----
  memoList: () => call<Memo[]>("memo_list", undefined, browserMemos.list()),
  memoGet: (id: string) => call<Memo | null>("memo_get", { id }, browserMemos.get(id)),
  memoNew: async () => {
    if (inTauri) return call<void>("memo_new");
    window.open(`?window=memo-${browserMemos.create().id}`);
  },
  memoOpen: async (id: string) => {
    if (inTauri) return call<void>("memo_open", { id });
    window.open(`?window=memo-${id}`);
  },
  memoSave: async (id: string, content: string) =>
    inTauri ? call<void>("memo_save", { id, content }) : browserMemos.patch(id, { content, updatedAt: Date.now() }),
  memoSetColor: async (id: string, color: MemoColor) =>
    inTauri ? call<void>("memo_set_color", { id, color }) : browserMemos.patch(id, { color }),
  memoSetPinned: async (id: string, pinned: boolean) =>
    inTauri ? call<void>("memo_set_pinned", { id, pinned }) : browserMemos.patch(id, { pinned }),
  memoClose: async (id: string) => (inTauri ? call<void>("memo_close", { id }) : browserMemos.patch(id, { opened: false })),
  memoDelete: async (id: string) => (inTauri ? call<void>("memo_delete", { id }) : browserMemos.remove(id)),
  openMemoList: async () => {
    if (inTauri) return call<void>("open_memo_list");
    window.open("?window=memos");
  },
  memoPending: () => call<Memo[]>("memo_pending", undefined, []),
  memoMarkSynced: (id: string, rev: number) => call<void>("memo_mark_synced", { id, rev }),
  memoSetAccount: (account: string) => call<void>("memo_set_account", { account }),

  syncStatus: () => call<SyncStatus>("sync_status", undefined, browserSyncStatus),
  syncSetFolder: (path: string | null) =>
    call<SyncStatus>("sync_set_folder", { path }, {
      ...browserSyncStatus,
      folder: path,
      active: !!path,
      devices: path ? [{ deviceId: "preview", deviceName: "This PC", updatedAt: Date.now(), thisDevice: true }] : [],
    }),
};
