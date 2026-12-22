//! 메모(포스트잇): 이 PC 의 SQLite 가 원본이고, 메모마다 작은 창 하나를 띄운다.
//!
//! - 메모 창은 `memo_save` 로 저장만 한다. 포실이로 보내는 일은 늘 떠 있는 펫 창이
//!   맡는다(`src/memo/memoSync.ts`). 그래서 메모 창을 바로 닫아도 전송이 끊기지 않는다.
//! - `rev` 는 고칠 때마다 1씩 늘고 `synced_rev` 는 서버에 닿은 rev 다. 보내는 사이 또
//!   고치면 rev 가 더 커져 있으므로 새 내용이 빠지지 않고 다시 전송된다.
//! - `account` 는 메모 주인 계정이다. 키를 다른 계정 것으로 바꿔도 이전 메모를 새 계정에
//!   올리지 않는다. 연결 전에 쓴 메모(NULL)는 처음 연결한 계정 것이 된다.
//! - 창 위치·크기·고정 여부는 PC 마다 다르므로 서버로 보내지 않는다.

use crate::db::Db;
use crate::platform::placement::{on_some_monitor, SavedPosition};
use rusqlite::{params, OptionalExtension, Row};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, Window, WindowEvent};

pub const ACCOUNT_KEY: &str = "posily_account";
const LABEL_PREFIX: &str = "memo-";
const LIST_LABEL: &str = "memos";
/// 창마다 웹뷰가 하나씩 떠서 메모리를 쓰므로 동시에 여는 수를 제한한다
/// (`src/memo/types.ts` 의 MAX_OPEN_MEMOS 와 같아야 한다)
const MAX_OPEN: usize = 10;
const COLORS: &[&str] = &["yellow", "green", "pink", "purple", "blue", "gray"];
const WIDTH: f64 = 260.0;
const HEIGHT: f64 = 260.0;
const MIN_WIDTH: f64 = 200.0;
const MIN_HEIGHT: f64 = 150.0;

const COLUMNS: &str = "id, content, color, created_at, updated_at, opened, pinned,
    rev, account IS NOT NULL AND synced_rev >= rev, deleted_at IS NOT NULL";

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Memo {
    pub id: String,
    pub content: String,
    pub color: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub opened: bool,
    pub pinned: bool,
    pub rev: i64,
    pub synced: bool,
    pub deleted: bool,
}

fn from_row(r: &Row) -> rusqlite::Result<Memo> {
    Ok(Memo {
        id: r.get(0)?,
        content: r.get(1)?,
        color: r.get(2)?,
        created_at: r.get(3)?,
        updated_at: r.get(4)?,
        opened: r.get(5)?,
        pinned: r.get(6)?,
        rev: r.get(7)?,
        synced: r.get(8)?,
        deleted: r.get(9)?,
    })
}

/// 저장된 창 위치(물리 px)와 크기(논리 px)
#[derive(Debug, Clone, Copy, Default, PartialEq)]
struct Geometry {
    pos: Option<(i32, i32)>,
    size: Option<(f64, f64)>,
}

/// 아직 저장하지 않은 창 위치·크기 (움직이는 동안 픽셀마다 이벤트가 온다)
#[derive(Default)]
pub struct GeometryState(Mutex<HashMap<String, Geometry>>);

fn now() -> i64 {
    crate::paths::now_ms() as i64
}

/// uuid v4 (서버가 uuid 형식만 받는다)
fn new_id() -> String {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).expect("OS RNG unavailable");
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &h[..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..]
    )
}

// ===== 저장소 =====

impl Db {
    fn memo_query(&self, tail: &str, args: impl rusqlite::Params) -> rusqlite::Result<Vec<Memo>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(&format!("SELECT {COLUMNS} FROM memos {tail}"))?;
        let rows = st.query_map(args, from_row)?;
        rows.collect()
    }

    fn memo_exec(&self, sql: &str, args: impl rusqlite::Params) -> rusqlite::Result<bool> {
        Ok(self.0.lock().unwrap().execute(sql, args)? > 0)
    }

    fn memo_list(&self) -> rusqlite::Result<Vec<Memo>> {
        self.memo_query("WHERE deleted_at IS NULL ORDER BY updated_at DESC", [])
    }

    fn memo_get(&self, id: &str) -> rusqlite::Result<Option<Memo>> {
        Ok(self
            .memo_query("WHERE id = ?1 AND deleted_at IS NULL", [id])?
            .pop())
    }

    /// 새 메모는 마지막으로 쓴 메모의 색을 따른다
    fn memo_create(&self) -> rusqlite::Result<String> {
        let account = self.kv_get(ACCOUNT_KEY);
        let id = new_id();
        self.memo_exec(
            "INSERT INTO memos (id, color, account, created_at, updated_at)
             VALUES (?1, COALESCE((SELECT color FROM memos WHERE deleted_at IS NULL
                                   ORDER BY updated_at DESC LIMIT 1), 'yellow'), ?2, ?3, ?3)",
            params![id, account, now()],
        )?;
        Ok(id)
    }

    /// 내용이 달라졌을 때만 저장한다. 바뀌었으면 true
    fn memo_save(&self, id: &str, content: &str) -> rusqlite::Result<bool> {
        self.memo_exec(
            "UPDATE memos SET content = ?2, updated_at = ?3, rev = rev + 1
             WHERE id = ?1 AND deleted_at IS NULL AND content <> ?2",
            params![id, content, now()],
        )
    }

    fn memo_set_color(&self, id: &str, color: &str) -> rusqlite::Result<bool> {
        // 색만 바꾼 것은 글을 고친 게 아니므로 updated_at(목록 순서)은 그대로 둔다
        self.memo_exec(
            "UPDATE memos SET color = ?2, rev = rev + 1
             WHERE id = ?1 AND deleted_at IS NULL AND color <> ?2",
            params![id, color],
        )
    }

    /// 계정이 정해진 메모는 서버에도 알려야 하므로 내용만 비운 삭제 표시를 남긴다
    fn memo_delete(&self, id: &str) -> rusqlite::Result<bool> {
        let gone = self.memo_exec("DELETE FROM memos WHERE id = ?1 AND account IS NULL", [id])?;
        Ok(gone
            || self.memo_exec(
                "UPDATE memos SET deleted_at = ?2, content = '', opened = 0, rev = rev + 1
                 WHERE id = ?1 AND deleted_at IS NULL",
                params![id, now()],
            )?)
    }

    /// 지금 계정으로 보낼 메모. 한 번도 보내지 않은 빈 메모는 뺀다
    fn memo_pending(&self) -> rusqlite::Result<Vec<Memo>> {
        let Some(account) = self.kv_get(ACCOUNT_KEY) else {
            return Ok(vec![]);
        };
        self.memo_query(
            "WHERE account = ?1 AND rev > synced_rev
               AND (deleted_at IS NOT NULL OR synced_rev > 0 OR TRIM(content, ' ' || char(9, 10, 13)) <> '')
             ORDER BY updated_at",
            [account],
        )
    }

    fn memo_mark_synced(&self, id: &str, rev: i64) -> rusqlite::Result<()> {
        self.memo_exec(
            "UPDATE memos SET synced_rev = MAX(synced_rev, ?2) WHERE id = ?1",
            params![id, rev],
        )?;
        self.memo_exec(
            "DELETE FROM memos WHERE id = ?1 AND deleted_at IS NOT NULL AND synced_rev >= rev",
            [id],
        )?;
        Ok(())
    }

    fn memo_set_account(&self, account: &str) -> rusqlite::Result<()> {
        self.kv_set(ACCOUNT_KEY, account)?;
        self.memo_exec(
            "UPDATE memos SET account = ?1 WHERE account IS NULL",
            [account],
        )?;
        Ok(())
    }

    fn memo_geometry(&self, id: &str) -> rusqlite::Result<Geometry> {
        let c = self.0.lock().unwrap();
        let row = c
            .query_row("SELECT x, y, w, h FROM memos WHERE id = ?1", [id], |r| {
                Ok((
                    r.get::<_, Option<i32>>(0)?,
                    r.get::<_, Option<i32>>(1)?,
                    r.get::<_, Option<f64>>(2)?,
                    r.get::<_, Option<f64>>(3)?,
                ))
            })
            .optional()?;
        let (x, y, w, h) = row.unwrap_or_default();
        Ok(Geometry {
            pos: x.zip(y),
            size: w.zip(h),
        })
    }

    fn memo_set_geometry(&self, id: &str, g: Geometry) -> rusqlite::Result<()> {
        self.memo_exec(
            "UPDATE memos SET x = COALESCE(?2, x), y = COALESCE(?3, y),
                              w = COALESCE(?4, w), h = COALESCE(?5, h) WHERE id = ?1",
            params![
                id,
                g.pos.map(|p| p.0),
                g.pos.map(|p| p.1),
                g.size.map(|s| s.0),
                g.size.map(|s| s.1)
            ],
        )?;
        Ok(())
    }
}

// ===== 창 =====

fn label(id: &str) -> String {
    format!("{LABEL_PREFIX}{id}")
}

fn changed(app: &AppHandle, id: &str) {
    let _ = app.emit("memo://changed", id);
}

fn open_count(app: &AppHandle) -> usize {
    app.webview_windows()
        .keys()
        .filter(|l| l.starts_with(LABEL_PREFIX))
        .count()
}

/// 메모 창 띄우기. 이미 떠 있으면 앞으로 가져온다.
fn open_window(app: &AppHandle, id: &str, focus: bool) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(&label(id)) {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(());
    }
    let opened = open_count(app);
    if opened >= MAX_OPEN {
        return Err("too_many".into());
    }
    let db = app.state::<Db>();
    let memo = db
        .memo_get(id)
        .map_err(|e| e.to_string())?
        .ok_or("not_found")?;
    let geometry = db.memo_geometry(id).map_err(|e| e.to_string())?;
    let (w, h) = geometry.size.unwrap_or((WIDTH, HEIGHT));
    let (w, h) = (w.max(MIN_WIDTH), h.max(MIN_HEIGHT));

    let win = WebviewWindowBuilder::new(app, label(id), WebviewUrl::App("index.html".into()))
        .title("포실이펫 · 메모")
        .inner_size(w, h)
        .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
        .resizable(true)
        .minimizable(false)
        .maximizable(false)
        .decorations(false)
        .always_on_top(memo.pinned)
        .skip_taskbar(true)
        .focused(focus)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;

    match geometry
        .pos
        .map(|(x, y)| SavedPosition { x, y })
        .filter(|p| on_some_monitor(&win, *p))
    {
        Some(p) => {
            let _ = win.set_position(tauri::PhysicalPosition::new(p.x, p.y));
        }
        // 여러 장이 완전히 겹치지 않게 조금씩 비켜 놓는다
        None => crate::windows::place_beside_pet(app, &win, w, h, opened as f64 * -24.0),
    }
    let _ = win.show();
    if focus {
        let _ = win.set_focus();
    }
    db.memo_exec("UPDATE memos SET opened = 1 WHERE id = ?1", [id])
        .map_err(|e| e.to_string())?;
    changed(app, id);
    Ok(())
}

pub fn open_list(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(LIST_LABEL) {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return;
    }
    let built = WebviewWindowBuilder::new(app, LIST_LABEL, WebviewUrl::App("index.html".into()))
        .title("포실이펫 · 메모 목록")
        .inner_size(340.0, 480.0)
        .min_inner_size(280.0, 300.0)
        .center()
        .build();
    if let Err(e) = built {
        log::error!("failed to open memo list: {e}");
    }
}

/// 새 메모를 만들어 연다. 더 열 수 없으면 목록을 보여 준다 (목록이 이유를 안내한다)
pub fn create_and_open(app: &AppHandle) -> Result<(), String> {
    if open_count(app) >= MAX_OPEN {
        open_list(app);
        return Ok(());
    }
    let id = app.state::<Db>().memo_create().map_err(|e| e.to_string())?;
    open_window(app, &id, true)
}

/// 앱을 켤 때 지난번에 열려 있던 메모를 되살린다 (포커스는 빼앗지 않는다)
pub fn restore(app: &AppHandle) {
    let memos = app.state::<Db>().memo_list().unwrap_or_default();
    for m in memos.iter().filter(|m| m.opened).take(MAX_OPEN) {
        if let Err(e) = open_window(app, &m.id, false) {
            log::error!("failed to restore memo: {e}");
        }
    }
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let Some(id) = window.label().strip_prefix(LABEL_PREFIX) else {
        return;
    };
    let state = window.state::<GeometryState>();
    match event {
        WindowEvent::Moved(p) if !window.is_minimized().unwrap_or(false) => {
            state.0.lock().unwrap().entry(id.into()).or_default().pos = Some((p.x, p.y));
        }
        WindowEvent::Resized(s) if s.width > 0 && s.height > 0 => {
            let l = s.to_logical::<f64>(window.scale_factor().unwrap_or(1.0));
            state.0.lock().unwrap().entry(id.into()).or_default().size = Some((l.width, l.height));
        }
        WindowEvent::CloseRequested { api, .. } => {
            // Alt+F4 등: 창이 남은 글을 저장한 뒤 스스로 memo_close 를 부르게 한다
            api.prevent_close();
            // 창을 지정해 보내도 다른 창의 전역 리스너가 받을 수 있어 id 로 구분한다
            let _ = window.app_handle().emit("memo://close", id);
        }
        _ => {}
    }
}

/// 미뤄 둔 위치·크기를 저장한다 (2초마다, 그리고 종료할 때)
pub fn flush_geometry(app: &AppHandle) {
    let pending = std::mem::take(&mut *app.state::<GeometryState>().0.lock().unwrap());
    for (id, g) in pending {
        let _ = app.state::<Db>().memo_set_geometry(&id, g);
    }
}

// ===== 명령 =====

#[tauri::command]
pub fn memo_list(db: tauri::State<'_, Db>) -> Result<Vec<Memo>, String> {
    db.memo_list().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn memo_get(db: tauri::State<'_, Db>, id: String) -> Result<Option<Memo>, String> {
    db.memo_get(&id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn memo_save(
    app: AppHandle,
    db: tauri::State<'_, Db>,
    id: String,
    content: String,
) -> Result<(), String> {
    if db.memo_save(&id, &content).map_err(|e| e.to_string())? {
        changed(&app, &id);
    }
    Ok(())
}

#[tauri::command]
pub fn memo_set_color(
    app: AppHandle,
    db: tauri::State<'_, Db>,
    id: String,
    color: String,
) -> Result<(), String> {
    if !COLORS.contains(&color.as_str()) {
        return Err(format!("unknown color: {color}"));
    }
    if db.memo_set_color(&id, &color).map_err(|e| e.to_string())? {
        changed(&app, &id);
    }
    Ok(())
}

#[tauri::command]
pub fn memo_set_pinned(
    app: AppHandle,
    db: tauri::State<'_, Db>,
    id: String,
    pinned: bool,
) -> Result<(), String> {
    db.memo_exec(
        "UPDATE memos SET pinned = ?2 WHERE id = ?1",
        params![id, pinned],
    )
    .map_err(|e| e.to_string())?;
    if let Some(win) = app.get_webview_window(&label(&id)) {
        win.set_always_on_top(pinned).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 메모 창 닫기. 메모는 목록에 남고, 빈 메모만 지운다.
#[tauri::command]
pub fn memo_close(app: AppHandle, db: tauri::State<'_, Db>, id: String) -> Result<(), String> {
    flush_geometry(&app);
    let empty = db
        .memo_get(&id)
        .map_err(|e| e.to_string())?
        .is_some_and(|m| m.content.trim().is_empty());
    if empty {
        db.memo_delete(&id)
    } else {
        db.memo_exec("UPDATE memos SET opened = 0 WHERE id = ?1", [&id])
    }
    .map_err(|e| e.to_string())?;
    if let Some(win) = app.get_webview_window(&label(&id)) {
        let _ = win.destroy();
    }
    changed(&app, &id);
    Ok(())
}

#[tauri::command]
pub fn memo_delete(app: AppHandle, db: tauri::State<'_, Db>, id: String) -> Result<(), String> {
    db.memo_delete(&id).map_err(|e| e.to_string())?;
    if let Some(win) = app.get_webview_window(&label(&id)) {
        let _ = win.destroy();
    }
    changed(&app, &id);
    Ok(())
}

// 창을 만드는 명령은 async 여야 한다 (Windows 에서 동기 명령 안의 창 생성은 멈춤)
#[tauri::command]
pub async fn memo_new(app: AppHandle) -> Result<(), String> {
    create_and_open(&app)
}

#[tauri::command]
pub async fn memo_open(app: AppHandle, id: String) -> Result<(), String> {
    open_window(&app, &id, true)
}

#[tauri::command]
pub async fn open_memo_list(app: AppHandle) {
    open_list(&app);
}

#[tauri::command]
pub fn memo_pending(db: tauri::State<'_, Db>) -> Result<Vec<Memo>, String> {
    db.memo_pending().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn memo_mark_synced(
    app: AppHandle,
    db: tauri::State<'_, Db>,
    id: String,
    rev: i64,
) -> Result<(), String> {
    db.memo_mark_synced(&id, rev).map_err(|e| e.to_string())?;
    let _ = app.emit("memo://synced", &id);
    Ok(())
}

#[tauri::command]
pub fn memo_set_account(db: tauri::State<'_, Db>, account: String) -> Result<(), String> {
    db.memo_set_account(&account).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pending_ids(db: &Db) -> Vec<String> {
        db.memo_pending()
            .unwrap()
            .into_iter()
            .map(|m| m.id)
            .collect()
    }

    #[test]
    fn ids_are_uuid_v4() {
        let id = new_id();
        assert_eq!(id.len(), 36);
        assert_eq!(id.as_bytes()[14], b'4');
        assert!(b"89ab".contains(&id.as_bytes()[19]));
        assert_ne!(id, new_id());
    }

    #[test]
    fn saves_only_real_changes() {
        let db = Db::in_memory();
        let id = db.memo_create().unwrap();
        assert!(db.memo_save(&id, "우유 사기").unwrap());
        assert!(!db.memo_save(&id, "우유 사기").unwrap());
        let m = db.memo_get(&id).unwrap().unwrap();
        assert_eq!(
            (m.content.as_str(), m.color.as_str()),
            ("우유 사기", "yellow")
        );
        assert!(!m.synced);
    }

    #[test]
    fn new_memo_follows_the_last_color() {
        let db = Db::in_memory();
        let a = db.memo_create().unwrap();
        db.memo_set_color(&a, "pink").unwrap();
        let b = db.memo_create().unwrap();
        assert_eq!(db.memo_get(&b).unwrap().unwrap().color, "pink");
    }

    #[test]
    fn edits_made_during_an_upload_stay_pending() {
        let db = Db::in_memory();
        db.memo_set_account("a").unwrap();
        let id = db.memo_create().unwrap();
        assert!(pending_ids(&db).is_empty(), "빈 메모는 보내지 않는다");
        db.memo_save(&id, " \n\t").unwrap();
        assert!(pending_ids(&db).is_empty(), "공백뿐인 메모도 보내지 않는다");
        db.memo_save(&id, "1").unwrap();
        let sent = db.memo_pending().unwrap()[0].rev;
        db.memo_save(&id, "2").unwrap();
        db.memo_mark_synced(&id, sent).unwrap();
        assert_eq!(pending_ids(&db), [id.clone()]);
        let latest = db.memo_pending().unwrap()[0].rev;
        db.memo_mark_synced(&id, latest).unwrap();
        assert!(pending_ids(&db).is_empty());
        assert!(db.memo_get(&id).unwrap().unwrap().synced);
    }

    #[test]
    fn deleted_memo_is_reported_then_removed() {
        let db = Db::in_memory();
        db.memo_set_account("a").unwrap();
        let id = db.memo_create().unwrap();
        db.memo_save(&id, "비밀").unwrap();
        let put_rev = db.memo_pending().unwrap()[0].rev;
        db.memo_delete(&id).unwrap();
        assert!(db.memo_list().unwrap().is_empty());
        assert!(!db.memo_save(&id, "늦은 저장").unwrap());
        // 지우기 전에 보낸 저장이 뒤늦게 끝나도 삭제는 계속 대기한다
        db.memo_mark_synced(&id, put_rev).unwrap();
        let p = db.memo_pending().unwrap();
        assert!(p[0].deleted && p[0].content.is_empty());
        db.memo_mark_synced(&id, p[0].rev).unwrap();
        let left: i64 =
            db.0.lock()
                .unwrap()
                .query_row("SELECT COUNT(*) FROM memos", [], |r| r.get(0))
                .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn memos_never_move_to_another_account() {
        let db = Db::in_memory();
        let before = db.memo_create().unwrap();
        db.memo_save(&before, "연결 전에 쓴 메모").unwrap();
        assert!(pending_ids(&db).is_empty());
        db.memo_set_account("a").unwrap();
        assert_eq!(pending_ids(&db), [before.clone()]);
        db.memo_set_account("b").unwrap();
        assert!(pending_ids(&db).is_empty());
        db.memo_set_account("a").unwrap();
        assert_eq!(pending_ids(&db), [before]);
    }

    #[test]
    fn geometry_updates_keep_the_other_half() {
        let db = Db::in_memory();
        let id = db.memo_create().unwrap();
        let pos = Geometry {
            pos: Some((-5, 9)),
            size: None,
        };
        db.memo_set_geometry(&id, pos).unwrap();
        let size = Geometry {
            pos: None,
            size: Some((300.0, 200.0)),
        };
        db.memo_set_geometry(&id, size).unwrap();
        let g = db.memo_geometry(&id).unwrap();
        assert_eq!((g.pos, g.size), (pos.pos, size.size));
    }
}
