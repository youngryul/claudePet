//! 포실이 연결: 연결 키 보관과 펫 전용 작은 저장소.
//!
//! 포실이 API(pet-api) 호출과 뽀모도로 타이머는 TypeScript(`src/posily/`)에 있다.
//! reqwest 는 업데이터용으로 TLS 암호화 공급자 없이 빌드되어 여기서 쓰면 런타임에 멈추므로,
//! 네트워크는 웹뷰의 fetch 가 맡고 Rust 는 키·상태를 SQLite 에 남기는 일만 한다.
//!
//! 키는 모든 창에 퍼지는 설정(`settings`)과 따로 둔다. 설정은 동기화 폴더나 화면에
//! 쉽게 노출될 수 있어서, 키는 필요한 창이 그때그때 꺼내 쓴다.

use crate::db::Db;
use tauri::{AppHandle, Emitter};

const KV_KEY: &str = "posily_key";
const KEY_PREFIX: &str = "psl_";
/// `posily_store_*` 로 읽고 쓸 수 있는 이름 (펫 창의 타이머·전송 대기 기록)
const STORE_NAMES: &[&str] = &["timer", "pending"];

fn store_key(name: &str) -> Result<String, String> {
    if STORE_NAMES.contains(&name) {
        Ok(format!("posily_store_{name}"))
    } else {
        Err(format!("unknown store: {name}"))
    }
}

#[tauri::command]
pub fn posily_get_key(db: tauri::State<'_, Db>) -> Option<String> {
    db.kv_get(KV_KEY)
}

/// 키 저장(Some) 또는 연결 해제(None). 모든 창에 `posily://key-changed` 를 알린다.
/// 키가 맞는지는 프런트가 `/me` 로 확인한 뒤에 부른다.
#[tauri::command]
pub fn posily_set_key(
    app: AppHandle,
    db: tauri::State<'_, Db>,
    key: Option<String>,
) -> Result<(), String> {
    match key.map(|k| k.trim().to_string()) {
        Some(k) => {
            if !k.starts_with(KEY_PREFIX) || k.len() < 20 {
                return Err("invalid_key".into());
            }
            db.kv_set(KV_KEY, &k).map_err(|e| e.to_string())?;
        }
        None => db.kv_delete(KV_KEY).map_err(|e| e.to_string())?,
    }
    // 새 키가 어느 계정 것인지는 펫 창이 `/me` 로 다시 확인한다 (메모 전송, memo.rs)
    db.kv_delete(crate::memo::ACCOUNT_KEY)
        .map_err(|e| e.to_string())?;
    let connected = db.kv_get(KV_KEY).is_some();
    let _ = app.emit("posily://key-changed", connected);
    Ok(())
}

#[tauri::command]
pub fn posily_store_get(db: tauri::State<'_, Db>, name: String) -> Result<Option<String>, String> {
    Ok(db.kv_get(&store_key(&name)?))
}

#[tauri::command]
pub fn posily_store_set(
    db: tauri::State<'_, Db>,
    name: String,
    value: Option<String>,
) -> Result<(), String> {
    let key = store_key(&name)?;
    match value {
        Some(v) => db.kv_set(&key, &v),
        None => db.kv_delete(&key),
    }
    .map_err(|e| e.to_string())
}

// 창을 만드는 명령은 async 여야 한다 (Windows 에서 동기 명령 안의 창 생성은 멈춤)
#[tauri::command]
pub async fn open_today(app: AppHandle) {
    crate::windows::toggle_today(&app);
}

#[tauri::command]
pub fn hide_today(app: AppHandle) {
    crate::windows::hide_today(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn store_names_are_allow_listed() {
        assert_eq!(store_key("timer").unwrap(), "posily_store_timer");
        assert_eq!(store_key("pending").unwrap(), "posily_store_pending");
        assert!(store_key("settings").is_err());
        assert!(store_key("posily_key").is_err());
    }
}
