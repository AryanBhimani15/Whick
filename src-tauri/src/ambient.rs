use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize};

use crate::{platform, settings};

/// Whether the fullscreen lyrics window is currently up.
#[derive(Default)]
pub struct Ambient {
    pub visible: AtomicBool,
}

pub fn is_visible(app: &AppHandle) -> bool {
    app.state::<Ambient>().visible.load(Ordering::Relaxed)
}

/// Bring the lyrics up fullscreen on the monitor the cursor is on.
pub fn show(app: &AppHandle, by_idle: bool) {
    let Some(win) = app.get_webview_window("ambient") else {
        return;
    };
    if is_visible(app) {
        return;
    }

    if let (Ok(cursor), Ok(monitors)) = (app.cursor_position(), win.available_monitors()) {
        for m in monitors {
            let pos = m.position();
            let size = m.size();
            let inside = cursor.x >= pos.x as f64
                && cursor.x < pos.x as f64 + size.width as f64
                && cursor.y >= pos.y as f64
                && cursor.y < pos.y as f64 + size.height as f64;
            if inside {
                let _ = win.set_fullscreen(false);
                let _ = win.set_position(PhysicalPosition::new(pos.x, pos.y));
                let _ = win.set_size(PhysicalSize::new(size.width, size.height));
                break;
            }
        }
    }

    let _ = win.set_fullscreen(true);
    let _ = win.set_always_on_top(true);
    let _ = win.show();
    let _ = win.set_focus();

    app.state::<Ambient>().visible.store(true, Ordering::Relaxed);
    let _ = app.emit(
        "ambient",
        serde_json::json!({ "visible": true, "byIdle": by_idle }),
    );
}

/// Take the lyrics down. `user_input` is true when a key or the mouse dismissed them.
pub fn hide(app: &AppHandle, user_input: bool) {
    if let Some(win) = app.get_webview_window("ambient") {
        let _ = win.hide();
    }
    let was_visible = app.state::<Ambient>().visible.swap(false, Ordering::Relaxed);
    let _ = app.emit(
        "ambient",
        serde_json::json!({ "visible": false, "byIdle": false }),
    );

    if was_visible && user_input {
        let lock = app.state::<settings::Store>().snapshot().lock_on_exit;
        if lock {
            platform::lock_workstation();
        }
    }
}

pub fn toggle(app: &AppHandle) {
    if is_visible(app) {
        hide(app, false);
    } else {
        show(app, false);
    }
}

/// Open the settings window near the bottom-right corner, where the tray is.
pub fn open_settings(app: &AppHandle) {
    let Some(win) = app.get_webview_window("settings") else {
        return;
    };
    let already_open = win.is_visible().unwrap_or(false);
    if !already_open {
        if let (Ok(Some(monitor)), Ok(size)) = (win.primary_monitor(), win.outer_size()) {
            let scale = monitor.scale_factor();
            let mpos = monitor.position();
            let msize = monitor.size();
            let margin_x = (20.0 * scale) as i32;
            let margin_y = (72.0 * scale) as i32; // clears the taskbar
            let x = mpos.x + msize.width as i32 - size.width as i32 - margin_x;
            let y = mpos.y + msize.height as i32 - size.height as i32 - margin_y;
            let _ = win.set_position(PhysicalPosition::new(x.max(mpos.x), y.max(mpos.y)));
        }
    }
    let _ = win.show();
    let _ = win.unminimize();
    let _ = win.set_focus();
}

/// Control bar: take the lyrics down and open the settings window.
#[tauri::command]
pub fn show_settings(app: AppHandle) {
    hide(&app, false);
    open_settings(&app);
}

/// Control bar: previous / toggle / next, sent to the player being followed.
#[tauri::command]
pub fn media_control(app: AppHandle, action: String) {
    let any_player = app.state::<settings::Store>().snapshot().any_player;
    // The player can take a moment to answer, so don't hold up the window.
    std::thread::spawn(move || {
        platform::media_control(&action, any_player);
    });
}

#[tauri::command]
pub fn show_ambient(app: AppHandle) {
    show(&app, false);
}

#[tauri::command]
pub fn hide_ambient(app: AppHandle, user_input: bool) {
    hide(&app, user_input);
}
