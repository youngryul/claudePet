//! Window management for the pet overlay and the dashboard.

use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub fn set_pet_visible(app: &AppHandle, visible: bool) {
    if let Some(win) = app.get_webview_window("pet") {
        if visible {
            let _ = win.show();
            // `show` alone does not undo a minimize or an off-screen position.
            crate::platform::placement::bring_back(app, &win);
        } else {
            let _ = win.hide();
        }
        let _ = app.emit("pet://visibility", visible);
    }
}

pub fn open_dashboard(app: &AppHandle, tab: Option<&str>) {
    if let Some(win) = app.get_webview_window("dashboard") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    } else {
        let url = match tab {
            Some(t) => format!("index.html#{t}"),
            None => "index.html".into(),
        };
        let built = WebviewWindowBuilder::new(app, "dashboard", WebviewUrl::App(url.into()))
            .title("포실이펫")
            .inner_size(920.0, 680.0)
            .min_inner_size(720.0, 520.0)
            .center()
            .build();
        if let Err(e) = built {
            log::error!("failed to open dashboard: {e}");
            return;
        }
        crate::platform::set_dock_visible(app, true);
    }
    if let Some(t) = tab {
        let _ = app.emit_to("dashboard", "dashboard://navigate", t);
    }
}

/// 오늘 할 일 창 크기 (논리 px)
const TODAY_WIDTH: f64 = 320.0;
const TODAY_HEIGHT: f64 = 440.0;
/// 펫과 오늘 할 일 창 사이 간격 (논리 px)
const TODAY_GAP: f64 = 8.0;

/// 오늘 할 일 창을 마지막으로 숨긴 시각 (ms)
static TODAY_HIDDEN_AT: AtomicU64 = AtomicU64::new(0);
/// 펫을 눌러 창을 닫을 때는 포커스를 잃어 먼저 숨겨진 뒤 토글이 온다.
/// 숨긴 지 이 시간 안의 토글은 "닫기"로 보고 다시 열지 않는다.
const TODAY_REOPEN_GUARD_MS: u64 = 400;

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 오늘 할 일 창 숨기기 (창이 포커스를 잃거나 Esc 를 눌렀을 때)
pub fn hide_today(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("today") {
        if win.is_visible().unwrap_or(false) {
            TODAY_HIDDEN_AT.store(now_ms(), Ordering::Relaxed);
            let _ = win.hide();
        }
    }
}

/// 펫을 오른쪽 클릭하면 여는 오늘 할 일 창. 펫 창은 크기·위치를 바꾸지 않고(예전 팝오버의
/// 점프 문제), 별도 창을 펫 옆에 띄운다. 이미 보이면 숨긴다.
pub fn toggle_today(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("today") {
        if win.is_visible().unwrap_or(false) {
            hide_today(app);
            return;
        }
        if now_ms().saturating_sub(TODAY_HIDDEN_AT.load(Ordering::Relaxed)) < TODAY_REOPEN_GUARD_MS {
            return;
        }
        place_beside_pet(app, &win, TODAY_WIDTH, TODAY_HEIGHT, 0.0);
        let _ = win.show();
        let _ = win.set_focus();
        let _ = app.emit_to("today", "today://opened", ());
        return;
    }

    let built = WebviewWindowBuilder::new(app, "today", WebviewUrl::App("index.html".into()))
        .title("포실이펫 · 오늘 할 일")
        .inner_size(TODAY_WIDTH, TODAY_HEIGHT)
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible_on_all_workspaces(true)
        .visible(false)
        .build();
    match built {
        Ok(win) => {
            place_beside_pet(app, &win, TODAY_WIDTH, TODAY_HEIGHT, 0.0);
            let _ = win.show();
            let _ = win.set_focus();
        }
        Err(e) => log::error!("failed to open today window: {e}"),
    }
}

/// 펫 왼쪽(공간이 없으면 오른쪽)에 펫 아래쪽과 맞춰 놓고, 화면 작업 영역 안으로 당긴다.
/// 크기와 `offset`(왼쪽 위로 비켜 놓을 거리, 음수)은 논리 px.
pub(crate) fn place_beside_pet(
    app: &AppHandle,
    win: &tauri::WebviewWindow,
    width: f64,
    height: f64,
    offset: f64,
) {
    let Some(pet) = app.get_webview_window("pet") else {
        let _ = win.center();
        return;
    };
    let (Ok(pos), Ok(size), Ok(scale)) = (pet.outer_position(), pet.outer_size(), pet.scale_factor())
    else {
        let _ = win.center();
        return;
    };
    let w = (width * scale).round() as i32;
    let h = (height * scale).round() as i32;
    let gap = (TODAY_GAP * scale).round() as i32;
    let offset = (offset * scale).round() as i32;
    let pet_w = size.width as i32;
    let pet_h = size.height as i32;

    let mut x = pos.x - w - gap + offset;
    let mut y = pos.y + pet_h - h + offset;

    if let Ok(Some(monitor)) = pet.current_monitor() {
        let area = monitor.work_area();
        let (ax, ay) = (area.position.x, area.position.y);
        let (aw, ah) = (area.size.width as i32, area.size.height as i32);
        if x < ax {
            x = pos.x + pet_w + gap;
        }
        x = x.clamp(ax, (ax + aw - w).max(ax));
        y = y.clamp(ay, (ay + ah - h).max(ay));
    }
    let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
}

/// Keep the pet above other windows. On macOS the regular "always on top" level
/// (floating) is not enough for full-screen apps such as a full-screen browser, so
/// the window is also raised to the status-bar level and allowed into full-screen
/// spaces as an auxiliary window.
pub fn set_pet_always_on_top(app: &AppHandle, on: bool) {
    let Some(win) = app.get_webview_window("pet") else {
        return;
    };
    let _ = win.set_always_on_top(on);
    #[cfg(target_os = "macos")]
    {
        let w = win.clone();
        let _ = win.run_on_main_thread(move || macos_set_level(&w, on));
    }
}

#[cfg(target_os = "macos")]
fn macos_set_level(win: &tauri::WebviewWindow, on: bool) {
    if let Ok(ptr) = win.ns_window() {
        // SAFETY: `ns_window` is this window's live NSWindow and we are on the main
        // thread (run_on_main_thread), as AppKit requires.
        unsafe { mac_panel::apply(ptr, on) };
    }
}

/// macOS only shows another app's window inside a full-screen Space (e.g. a
/// full-screen Chrome) when that window is a non-activating *panel*. Tauri creates
/// a regular NSWindow, so we swap the pet window's class to an NSPanel subclass
/// (the same technique as the `tauri-nspanel` plugin) and configure it as an
/// auxiliary, non-activating, all-Spaces panel.
#[cfg(target_os = "macos")]
mod mac_panel {
    use objc2::runtime::{AnyObject, NSObject};
    use objc2::{define_class, ClassType, MainThreadOnly};
    use objc2_app_kit::{
        NSPanel, NSResponder, NSWindow, NSWindowCollectionBehavior as B, NSWindowStyleMask,
    };
    use std::ffi::c_void;

    /// kCGStatusWindowLevel — above normal and floating windows.
    const STATUS_LEVEL: isize = 25;
    const NORMAL_LEVEL: isize = 0;

    define_class!(
        // SAFETY: NSPanel has no subclassing requirements; no Drop impl, no ivars.
        #[unsafe(super(NSPanel, NSWindow, NSResponder, NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "AICodingPetPanel"]
        struct PetPanel;

        impl PetPanel {
            // Borderless panels refuse key status by default; the pet popover needs
            // keyboard focus (Escape, focus-loss to close).
            #[unsafe(method(canBecomeKeyWindow))]
            fn can_become_key_window(&self) -> bool {
                true
            }

            #[unsafe(method(canBecomeMainWindow))]
            fn can_become_main_window(&self) -> bool {
                false
            }
        }
    );

    /// # Safety
    /// `ptr` must be a live NSWindow, and this must run on the main thread.
    pub unsafe fn apply(ptr: *mut c_void, on: bool) {
        let obj: &AnyObject = &*(ptr as *const AnyObject);
        if obj.class() != PetPanel::class() {
            AnyObject::set_class(obj, PetPanel::class());
        }
        let panel: &NSPanel = &*(ptr as *const NSPanel);
        panel.setStyleMask(panel.styleMask() | NSWindowStyleMask::NonactivatingPanel);
        panel.setFloatingPanel(on);
        panel.setHidesOnDeactivate(false);
        panel.setLevel(if on { STATUS_LEVEL } else { NORMAL_LEVEL });
        panel.setCollectionBehavior(
            B::CanJoinAllSpaces | B::FullScreenAuxiliary | B::Stationary | B::IgnoresCycle,
        );
    }
}
