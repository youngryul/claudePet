/**
 * 포실이 pet-api 클라이언트 (웹뷰 fetch).
 * 명세: 포실이 저장소 POSILY_PET_SETUP.md / supabase/functions/pet-api
 * 주소를 바꾸면 tauri.conf.json 의 CSP connect-src 도 같이 바꿔야 한다.
 */

import type { Memo } from "@/memo/types";

export const POSILY_API_BASE = "https://dxerloskhvgmglxogtnw.supabase.co/functions/v1/pet-api";

/** 웹 포실이 타이머 카테고리와 같은 값·순서 (포실이 src/constants/studyTimerCategories.js) */
export const STUDY_CATEGORIES = ["book", "study", "exercise", "coding"] as const;
export type StudyCategory = (typeof STUDY_CATEGORIES)[number];
export const DEFAULT_STUDY_CATEGORY: StudyCategory = "study";
export const STUDY_CATEGORY_EMOJI: Record<StudyCategory, string> = { book: "📖", study: "📚", exercise: "🏃", coding: "💻" };

export function normalizeStudyCategory(c: unknown): StudyCategory {
  return STUDY_CATEGORIES.includes(c as StudyCategory) ? (c as StudyCategory) : DEFAULT_STUDY_CATEGORY;
}

/**
 * study_sessions.source 값. 웹 포실이 타이머와 같은 값으로 저장해야 할 일 달력에 쌓인다
 * (달력은 pomodoro 기록을 뺀다). 이 값을 모르는 옛 서버는 무시하고 pomodoro 로 저장한다.
 */
export const STUDY_TIMER_SOURCE = "study-timer";
export type StudySource = typeof STUDY_TIMER_SOURCE | "pomodoro";

export interface PosilyTask {
  id: string;
  title: string;
  category: string;
  categoryEmoji: string;
  completed: boolean;
  completedAt: number | null;
  memoPreview: string | null;
  timeSlot: string | null;
  isKey: boolean;
}

export interface TodayResponse {
  date: string;
  tasks: PosilyTask[];
}

export interface CompleteResponse {
  task: { id: string; title: string; completed: boolean; completedAt: number | null };
  jellyAwarded: number;
}

export interface StudySessionInput {
  durationSeconds: number;
  taskId?: string | null;
  category?: StudyCategory;
  source?: StudySource;
  /** 재전송해도 한 번만 저장되도록 기록마다 만드는 uuid */
  clientId?: string;
}

export interface StudySessionResponse {
  session: {
    id: string;
    date: string;
    durationSeconds: number;
    category: string;
    taskId: string | null;
    taskTitle: string | null;
  };
  jellyAwarded: number;
}

/** 서버 오류 코드. network 는 요청 자체가 실패한 경우 */
export class PosilyError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
  /** 키가 틀렸거나 폐기됨 → 다시 연결해야 함 */
  get invalidKey() {
    return this.status === 401;
  }
  /** 잠시 뒤 다시 보내면 되는 오류 */
  get retryable() {
    return this.code === "network" || this.status === 429 || this.status >= 500;
  }
}

async function request<T>(key: string, method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${POSILY_API_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    throw new PosilyError(0, "network", e instanceof Error ? e.message : String(e));
  }

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // 게이트웨이 오류 등 JSON 이 아닌 응답
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new PosilyError(res.status, err?.code ?? `http_${res.status}`, err?.message ?? (text.slice(0, 200) || res.statusText));
  }
  return data as T;
}

export const posilyApi = {
  /** accountId: 계정 구분값. 메모를 모르는 옛 서버는 주지 않는다 */
  me: (key: string) =>
    request<{ ok: boolean; apiVersion: number; date: string; accountId?: string }>(key, "GET", "/me"),
  today: (key: string) => request<TodayResponse>(key, "GET", "/today"),
  setCompleted: (key: string, taskId: string, completed: boolean) =>
    request<CompleteResponse>(key, "POST", `/tasks/${encodeURIComponent(taskId)}/complete`, { completed }),
  addStudySession: (key: string, input: StudySessionInput) =>
    request<StudySessionResponse>(key, "POST", "/study-sessions", input),
  saveMemo: (key: string, { id, content, color, createdAt, updatedAt }: Memo) =>
    request<{ ok: boolean }>(key, "PUT", `/memos/${encodeURIComponent(id)}`, { content, color, createdAt, updatedAt }),
  deleteMemo: (key: string, id: string) => request<{ ok: boolean }>(key, "DELETE", `/memos/${encodeURIComponent(id)}`),
};

/** 연결 키 모양 확인 (서버 확인 전 오타 거르기) */
export const looksLikeKey = (key: string) => /^psl_[0-9a-f]{16,}$/i.test(key.trim());

/** uuid v4. randomUUID 가 없는 환경 대비 */
export function newClientId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
