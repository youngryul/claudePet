/** 메모 색. Rust `memo::COLORS`, 포실이 서버 `MEMO_COLORS` 와 같아야 한다 */
export const MEMO_COLORS = ["yellow", "green", "pink", "purple", "blue", "gray"] as const;
export type MemoColor = (typeof MEMO_COLORS)[number];

/** 서버가 받는 최대 글자 수 */
export const MAX_MEMO_LENGTH = 20_000;
/** 동시에 열 수 있는 메모 창 수 (Rust `memo::MAX_OPEN`) */
export const MAX_OPEN_MEMOS = 10;

export interface Memo {
  id: string;
  content: string;
  color: MemoColor;
  createdAt: number;
  updatedAt: number;
  opened: boolean;
  pinned: boolean;
  /** 고칠 때마다 늘어나는 번호. 전송이 끝나면 보낸 번호를 돌려줘 그사이 고친 내용을 놓치지 않는다 */
  rev: number;
  /** 최신 내용이 포실이에 저장됨 */
  synced: boolean;
  deleted: boolean;
}
