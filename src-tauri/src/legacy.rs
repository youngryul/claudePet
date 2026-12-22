//! Leaving the old "AI Coding Pet" install behind (Windows).
//!
//! The product was renamed after v0.1.13, and the NSIS installer put the renamed app in
//! a second folder. Our installer now removes the old copy (`windows/installer-hooks.nsh`);
//! right before that it runs `<new exe> migrate-legacy <old install dir>`, which makes
//! everything that still points at the old executable point at this one.

use crate::claude::settings_patch::is_ours;
use crate::collector::IntegrationState;
use serde_json::Value;
use std::path::Path;

/// Exit code 0 means nothing refers to the old executable any more.
pub fn run_migration(old_dir: Option<&str>) -> i32 {
    let Some(old_dir) = old_dir else { return 2 };
    // First, and regardless of the rest: the old app must stop starting at login.
    #[cfg(windows)]
    let autostart = autostart::migrate();
    #[cfg(not(windows))]
    let autostart: Result<(), String> = Ok(());

    let results = [autostart, migrate_claude(old_dir), migrate_codex(old_dir)];
    for e in results.iter().filter_map(|r| r.as_ref().err()) {
        eprintln!("migrate-legacy: {e}");
    }
    i32::from(results.iter().any(Result::is_err))
}

fn migrate_claude(old_dir: &str) -> Result<(), String> {
    let mut file = crate::claude::read_settings()?;
    let cmds = crate::claude::pet_commands()?;
    let changed = repoint(&mut file.value, old_dir, &|_, old| {
        if old.contains(" claude-statusline ") {
            Some(cmds.statusline.clone())
        } else if old.contains(" claude-hook ") {
            Some(cmds.hook.clone())
        } else {
            None
        }
    });
    if !changed {
        return Ok(());
    }
    crate::paths::backup("claude-settings", &file.raw)?;
    let mut state = IntegrationState::load();
    state.exe_path = crate::claude::exe_path().ok();
    state.save().map_err(|e| e.to_string())?;
    write_json(&file.path, &file.value)
}

fn migrate_codex(old_dir: &str) -> Result<(), String> {
    let mut file = crate::codex::read_hooks()?;
    let cmds = crate::codex::pet_commands()?;
    let changed = repoint(&mut file.value, old_dir, &|key, _| match key {
        "commandWindows" => cmds.command_windows.clone(),
        _ => Some(cmds.command.clone()),
    });
    if !changed {
        return Ok(());
    }
    crate::paths::backup("codex-hooks", &file.raw)?;
    write_json(&file.path, &file.value)
}

fn write_json(path: &Path, value: &Value) -> Result<(), String> {
    crate::paths::write_private_atomic(path, crate::claude::pretty(value).as_bytes())
        .map_err(|e| format!("cannot write {}: {e}", path.display()))
}

/// Replace our commands that call the executable in `old_dir`, wherever they are in the
/// file. What the user connected stays exactly that: nothing is added or removed.
fn repoint(
    v: &mut Value,
    old_dir: &str,
    new_command: &dyn Fn(&str, &str) -> Option<String>,
) -> bool {
    match v {
        Value::Object(map) => {
            let mut changed = false;
            for (key, child) in map.iter_mut() {
                let replacement = match child.as_str() {
                    Some(s) if key == "command" || key == "commandWindows" => (is_ours(s)
                        && calls_exe_in(s, old_dir))
                    .then(|| new_command(key, s))
                    .flatten(),
                    _ => None,
                };
                if let Some(new) = replacement {
                    *child = Value::String(new);
                    changed = true;
                } else {
                    changed |= repoint(child, old_dir, new_command);
                }
            }
            changed
        }
        Value::Array(items) => items
            .iter_mut()
            .fold(false, |c, i| repoint(i, old_dir, new_command) || c),
        _ => false,
    }
}

/// Compares only `/<folder>/ai-coding-pet.exe`: the part before it may be shell-escaped
/// (a user name with an apostrophe) and use either kind of slash.
fn calls_exe_in(command: &str, dir: &str) -> bool {
    let norm = |s: &str| s.replace('\\', "/").to_lowercase();
    let dir = norm(dir);
    let folder = dir.trim_end_matches('/').rsplit('/').next().unwrap_or("");
    !folder.is_empty() && norm(command).contains(&format!("/{folder}/ai-coding-pet.exe"))
}

#[cfg(windows)]
mod autostart {
    use std::io::ErrorKind::NotFound;
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};
    use winreg::RegKey;

    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    /// Task Manager's on/off switch; the last 8 bytes are non-zero when turned off.
    const APPROVED: &str =
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
    const OLD_NAME: &str = "AI Coding Pet";
    /// tauri-plugin-autostart names the entry after `productName`.
    const NEW_NAME: &str = "포실이펫";

    pub fn migrate() -> Result<(), String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let run = match hkcu.open_subkey_with_flags(RUN, KEY_READ | KEY_WRITE) {
            Ok(k) => k,
            Err(e) if e.kind() == NotFound => return Ok(()),
            Err(e) => return Err(e.to_string()),
        };
        let approved = hkcu
            .open_subkey_with_flags(APPROVED, KEY_READ | KEY_WRITE)
            .ok();
        move_entry(
            &run,
            approved.as_ref(),
            &format!("\"{}\" --autostart", exe.display()),
        )
        .map_err(|e| format!("autostart: {e}"))
    }

    fn move_entry(run: &RegKey, approved: Option<&RegKey>, command: &str) -> std::io::Result<()> {
        match run.get_raw_value(OLD_NAME) {
            Ok(_) => {}
            Err(e) if e.kind() == NotFound => return Ok(()),
            Err(e) => return Err(e),
        }
        let turned_off = approved
            .and_then(|k| k.get_raw_value(OLD_NAME).ok())
            .is_some_and(|v| v.bytes.iter().rev().take(8).any(|b| *b != 0));
        if !turned_off && run.get_raw_value(NEW_NAME).is_err() {
            run.set_value(NEW_NAME, &command)?;
        }
        run.delete_value(OLD_NAME)?;
        if let Some(k) = approved {
            let _ = k.delete_value(OLD_NAME);
        }
        Ok(())
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use winreg::enums::RegType::REG_BINARY;
        use winreg::RegValue;

        /// Runs against scratch keys, never the real Run key.
        fn with_keys(name: &str, test: impl FnOnce(&RegKey, &RegKey)) {
            let hkcu = RegKey::predef(HKEY_CURRENT_USER);
            let path = format!(r"Software\ai-coding-pet-test-{}-{name}", std::process::id());
            let (run, _) = hkcu.create_subkey(format!(r"{path}\Run")).unwrap();
            let (approved, _) = hkcu.create_subkey(format!(r"{path}\Approved")).unwrap();
            test(&run, &approved);
            hkcu.delete_subkey_all(&path).unwrap();
        }

        #[test]
        fn product_name_matches_the_autostart_entry() {
            let conf: serde_json::Value =
                serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
            assert_eq!(conf["productName"], NEW_NAME);
        }

        #[test]
        fn carries_autostart_over() {
            with_keys("on", |run, approved| {
                run.set_value(OLD_NAME, &"old.exe --autostart").unwrap();
                move_entry(run, Some(approved), "new").unwrap();
                assert_eq!(run.get_value::<String, _>(NEW_NAME).unwrap(), "new");
                assert!(run.get_raw_value(OLD_NAME).is_err());
            });
        }

        #[test]
        fn stays_off_when_it_was_off() {
            with_keys("off", |run, approved| {
                move_entry(run, Some(approved), "new").unwrap();
                assert!(run.get_raw_value(NEW_NAME).is_err());

                run.set_value(OLD_NAME, &"old.exe").unwrap();
                let bytes = vec![3, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8];
                let off = RegValue {
                    vtype: REG_BINARY,
                    bytes,
                };
                approved.set_raw_value(OLD_NAME, &off).unwrap();
                move_entry(run, Some(approved), "new").unwrap();
                assert!(run.get_raw_value(NEW_NAME).is_err());
                assert!(run.get_raw_value(OLD_NAME).is_err());
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const OLD_DIR: &str = r"C:\Users\o'neil\AppData\Local\AI Coding Pet";

    #[test]
    fn repoints_only_our_commands_from_the_old_folder() {
        let old = r"'C:/Users/o'\''neil/AppData/Local/AI Coding Pet/ai-coding-pet.exe' claude-hook --source=ai-coding-pet";
        let dev = "'C:/src/target/debug/ai-coding-pet.exe' claude-hook --source=ai-coding-pet";
        let mut v = json!({
            "theme": "dark",
            "hooks": {
                "Stop": [{"hooks": [
                    {"type": "command", "command": old, "timeout": 10},
                    {"type": "command", "command": "~/mine.sh"},
                    {"type": "command", "command": dev}
                ]}]
            }
        });
        let mut expected = v.clone();
        expected["hooks"]["Stop"][0]["hooks"][0]["command"] = "new".into();
        assert!(repoint(&mut v, OLD_DIR, &|_, _| Some("new".into())));
        assert_eq!(v, expected);
        assert!(!repoint(&mut v, OLD_DIR, &|_, _| Some("new".into())));
    }

    #[test]
    fn codex_windows_commands_use_backslashes() {
        let old = r#""C:\Users\me\AppData\Local\AI Coding Pet\ai-coding-pet.exe" codex-hook --source=ai-coding-pet"#;
        let mut v = json!({"command": old, "commandWindows": old});
        assert!(repoint(&mut v, OLD_DIR, &|k, _| Some(format!("new {k}"))));
        assert_eq!(
            v,
            json!({"command": "new command", "commandWindows": "new commandWindows"})
        );
    }
}
