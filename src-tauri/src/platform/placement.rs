//! Pet window placement: restore the saved position if it is still on a connected
//! monitor, otherwise fall back to the bottom-right corner of the primary work area.
//!
//! The same check runs again whenever the monitor layout changes: Windows 11 minimizes
//! the windows of a disconnected monitor, and the pet has no taskbar button to restore.

use crate::db::Db;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewWindow};

const POSITION_KEY: &str = "petPosition";
const MARGIN: i32 = 24;
/// Checks (one per flusher tick) after a layout change. Windows may minimize or move the
/// window a moment after the monitor list has already changed.
const SETTLE_CHECKS: u8 = 3;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct SavedPosition {
    pub x: i32,
    pub y: i32,
}

/// Pending (debounced) position write.
#[derive(Default)]
pub struct PositionState(pub Mutex<Option<SavedPosition>>);

pub(crate) fn on_some_monitor(win: &WebviewWindow, p: SavedPosition) -> bool {
    let size = win.outer_size().unwrap_or_default();
    // Require the window's centre to be inside a monitor.
    let cx = p.x + size.width as i32 / 2;
    let cy = p.y + size.height as i32 / 2;
    win.available_monitors()
        .unwrap_or_default()
        .iter()
        .any(|m| {
            let mp = m.position();
            let ms = m.size();
            cx >= mp.x && cx < mp.x + ms.width as i32 && cy >= mp.y && cy < mp.y + ms.height as i32
        })
}

pub fn default_position(win: &WebviewWindow) -> Option<SavedPosition> {
    let monitor = win
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| win.current_monitor().ok().flatten())?;
    let area = monitor.work_area();
    let size = win.outer_size().ok()?;
    let scale = monitor.scale_factor();
    let margin = (MARGIN as f64 * scale) as i32;
    // The window is resized for the target monitor's DPI once it gets there.
    let ratio = scale / win.scale_factor().unwrap_or(scale);
    let width = (size.width as f64 * ratio).round() as i32;
    let height = (size.height as f64 * ratio).round() as i32;
    Some(SavedPosition {
        x: area.position.x + area.size.width as i32 - width - margin,
        y: area.position.y + area.size.height as i32 - height - margin,
    })
}

fn unminimize(win: &WebviewWindow) {
    if win.is_minimized().unwrap_or(false) {
        let _ = win.unminimize();
    }
}

/// Make the pet reachable again: undo a minimize and, if it is not on any connected
/// monitor, move it to the default corner.
pub fn bring_back(app: &AppHandle, win: &WebviewWindow) {
    unminimize(win);
    let Ok(pos) = win.outer_position() else {
        return;
    };
    if on_some_monitor(win, SavedPosition { x: pos.x, y: pos.y }) {
        return;
    }
    if let Some(p) = default_position(win) {
        let _ = win.set_position(PhysicalPosition::new(p.x, p.y));
        remember(app, p);
    }
}

/// Position and size of every connected monitor.
type Layout = Vec<(i32, i32, u32, u32)>;

fn current_layout(win: &WebviewWindow) -> Layout {
    let mut layout: Layout = win
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let (p, s) = (m.position(), m.size());
            (p.x, p.y, s.width, s.height)
        })
        .collect();
    layout.sort_unstable();
    layout
}

/// Decides when the pet needs checking. Only layout changes count, so a pet the user
/// minimized on purpose (Win+D, Win+M) stays down.
#[derive(Default)]
struct LayoutWatch {
    last: Option<Layout>,
    checks_left: u8,
}

impl LayoutWatch {
    fn should_check(&mut self, now: Layout) -> bool {
        // No monitor at all (asleep, mid-switch): wait until one is back.
        if now.is_empty() {
            return false;
        }
        if self.last.as_ref() != Some(&now) {
            if self.last.is_some() {
                self.checks_left = SETTLE_CHECKS;
            }
            self.last = Some(now);
        }
        let check = self.checks_left > 0;
        self.checks_left = self.checks_left.saturating_sub(1);
        check
    }
}

pub fn restore(app: &AppHandle, win: &WebviewWindow) {
    let saved = app
        .state::<Db>()
        .kv_get(POSITION_KEY)
        .and_then(|s| serde_json::from_str::<SavedPosition>(&s).ok())
        .filter(|p| on_some_monitor(win, *p));
    if let Some(p) = saved.or_else(|| default_position(win)) {
        let _ = win.set_position(PhysicalPosition::new(p.x, p.y));
    }
}

pub fn reset(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("pet") {
        unminimize(&win);
        if let Some(p) = default_position(&win) {
            let _ = win.set_position(PhysicalPosition::new(p.x, p.y));
            remember(app, p);
        }
    }
}

pub fn remember(app: &AppHandle, p: SavedPosition) {
    *app.state::<PositionState>().0.lock().unwrap() = Some(p);
}

/// Every 2 seconds: bring the pet back after a monitor change, then flush the last known
/// position (moves fire per pixel).
pub fn spawn_flusher(app: AppHandle) {
    std::thread::spawn(move || {
        let mut watch = LayoutWatch::default();
        loop {
            std::thread::sleep(Duration::from_secs(2));
            if let Some(win) = app.get_webview_window("pet") {
                // A pet hidden from the tray stays hidden; showing it checks again.
                if watch.should_check(current_layout(&win)) && win.is_visible().unwrap_or(false) {
                    bring_back(&app, &win);
                }
            }
            flush(&app);
        }
    });
}

pub fn flush(app: &AppHandle) {
    crate::memo::flush_geometry(app);
    let pending = app.state::<PositionState>().0.lock().unwrap().take();
    if let Some(p) = pending {
        if let Ok(json) = serde_json::to_string(&p) {
            let _ = app.state::<Db>().kv_set(POSITION_KEY, &json);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one() -> Layout {
        vec![(0, 0, 1920, 1080)]
    }

    fn two() -> Layout {
        vec![(0, 0, 1920, 1080), (1920, -510, 2560, 1600)]
    }

    #[test]
    fn unchanged_layout_never_triggers() {
        let mut w = LayoutWatch::default();
        for _ in 0..5 {
            assert!(!w.should_check(two()));
        }
    }

    #[test]
    fn unplug_and_replug_each_trigger_a_few_checks() {
        let mut w = LayoutWatch::default();
        w.should_check(two());
        for layout in [one(), two()] {
            for _ in 0..SETTLE_CHECKS {
                assert!(w.should_check(layout.clone()));
            }
            assert!(!w.should_check(layout));
        }
    }

    #[test]
    fn empty_layout_waits_for_a_monitor() {
        let mut w = LayoutWatch::default();
        w.should_check(two());
        assert!(!w.should_check(vec![]));
        assert!(w.should_check(one()));
    }
}
