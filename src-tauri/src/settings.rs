use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, sync::Mutex};
use tauri::{AppHandle, Emitter, Manager, State};

/// Everything the user can change. Field names are camelCase on the JS side.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    /// drift | lens | page | solo | cover
    pub style: String,
    /// Show matched emoji beside words.
    pub glyphs: bool,
    /// Take the three colours from the album art.
    pub auto_palette: bool,
    pub color_lyric: String,
    pub color_highlight: String,
    pub color_secondary: String,
    /// grotesk | serif
    pub typeface: String,
    /// Show the lyrics after this many idle seconds while music plays. 0 = never.
    pub idle_seconds: u32,
    /// Global shortcut that toggles the lyrics, e.g. "Ctrl+Alt+L".
    pub hotkey: String,
    /// Shift the lyrics earlier (negative) or later (positive), in milliseconds.
    pub offset_ms: i32,
    pub keep_awake: bool,
    /// Lock Windows when the lyrics are dismissed by mouse or keyboard.
    pub lock_on_exit: bool,
    /// Follow any media app, not only music players.
    pub any_player: bool,
    pub show_clock: bool,
    /// Plain black behind the lyrics instead of the album art.
    pub dark_screen: bool,
    pub autostart: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            style: "drift".into(),
            glyphs: false,
            auto_palette: true,
            color_lyric: "#F7EFE3".into(),
            color_highlight: "#FFD166".into(),
            color_secondary: "#8A7BA3".into(),
            typeface: "grotesk".into(),
            idle_seconds: 45,
            hotkey: "Ctrl+Alt+L".into(),
            offset_ms: 0,
            keep_awake: true,
            lock_on_exit: false,
            any_player: false,
            show_clock: true,
            dark_screen: false,
            autostart: false,
        }
    }
}

pub struct Store(pub Mutex<Settings>);

impl Store {
    pub fn new(s: Settings) -> Self {
        Self(Mutex::new(s))
    }
    pub fn snapshot(&self) -> Settings {
        self.0.lock().map(|s| s.clone()).unwrap_or_default()
    }
}

fn path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}

/// Returns the saved settings and whether this is the first run.
pub fn load(app: &AppHandle) -> (Settings, bool) {
    let Some(p) = path(app) else {
        return (Settings::default(), true);
    };
    match fs::read_to_string(&p) {
        Ok(text) => (serde_json::from_str(&text).unwrap_or_default(), false),
        Err(_) => (Settings::default(), true),
    }
}

fn save(app: &AppHandle, s: &Settings) -> Result<(), String> {
    let p = path(app).ok_or("No config folder available")?;
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    fs::write(p, text).map_err(|e| e.to_string())
}

/// Swap the global shortcut. `old` may be empty (nothing registered yet).
pub fn apply_hotkey(app: &AppHandle, old: &str, new: &str) -> Result<(), String> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let gs = app.global_shortcut();
    if !old.is_empty() {
        let _ = gs.unregister(old);
    }
    if new.is_empty() {
        return Ok(());
    }
    gs.register(new).map_err(|e| e.to_string())
}

fn apply_autostart(app: &AppHandle, on: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let auto = app.autolaunch();
    if on {
        auto.enable().map_err(|e| e.to_string())
    } else {
        auto.disable().map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn get_settings(store: State<'_, Store>) -> Settings {
    store.snapshot()
}

#[tauri::command]
pub fn set_settings(
    app: AppHandle,
    store: State<'_, Store>,
    settings: Settings,
) -> Result<Settings, String> {
    let old = store.snapshot();
    let mut next = settings;

    if next.hotkey != old.hotkey {
        if let Err(e) = apply_hotkey(&app, &old.hotkey, &next.hotkey) {
            // Put the old shortcut back and report why the new one failed.
            let _ = apply_hotkey(&app, "", &old.hotkey);
            return Err(format!("That shortcut can't be used: {e}"));
        }
    }
    if next.autostart != old.autostart {
        if let Err(e) = apply_autostart(&app, next.autostart) {
            next.autostart = old.autostart;
            eprintln!("wick: autostart change failed: {e}");
        }
    }

    if let Ok(mut guard) = store.0.lock() {
        *guard = next.clone();
    }
    save(&app, &next)?;
    let _ = app.emit("settings", &next);
    Ok(next)
}
