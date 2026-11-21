// Wick: word-by-word lyrics as a fullscreen ambient display.
// Hide the console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ambient;
mod audio;
mod lyrics;
mod monitor;
mod platform;
mod settings;

use tauri::{Emitter, Manager};

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            ambient::open_settings(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        ambient::toggle(app);
                    }
                })
                .build(),
        )
        .manage(ambient::Ambient::default())
        .manage(monitor::Latest::default())
        .invoke_handler(tauri::generate_handler![
            settings::get_settings,
            settings::set_settings,
            monitor::get_now_playing,
            lyrics::fetch_lyrics,
            ambient::show_ambient,
            ambient::hide_ambient,
            ambient::show_settings,
            ambient::media_control,
            audio::audio_start,
            audio::audio_stop,
        ])
        .setup(|app| {
            let handle = app.handle().clone();

            let (loaded, first_run) = settings::load(&handle);
            app.manage(settings::Store::new(loaded.clone()));

            if let Err(e) = settings::apply_hotkey(&handle, "", &loaded.hotkey) {
                eprintln!("wick: could not register hotkey {}: {e}", loaded.hotkey);
            }

            build_tray(&handle)?;
            monitor::spawn(handle.clone());

            if first_run {
                ambient::open_settings(&handle);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Both windows live for the whole session: closing one only hides it.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if window.label() == "ambient" {
                    ambient::hide(window.app_handle(), false);
                } else {
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Wick");
}

fn build_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let show = MenuItem::with_id(app, "ambient", "Show lyrics", true, None::<&str>)?;
    let prefs = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Wick", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &prefs, &sep, &quit])?;

    let mut tray = TrayIconBuilder::with_id("wick")
        .tooltip("Wick")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "ambient" => ambient::show(app, false),
            "settings" => ambient::open_settings(app),
            "quit" => {
                let _ = app.emit("quitting", ());
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                ambient::open_settings(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
