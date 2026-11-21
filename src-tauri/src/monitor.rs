//! Background loop: reads what's playing, decides when to show the lyrics,
//! and keeps the display awake while they're up.

use serde::Serialize;
use std::{sync::Mutex, thread, time::Duration};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{ambient, platform, settings};

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NowPlaying {
    /// Changes when the track changes.
    pub key: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: u64,
    pub position_ms: u64,
    pub playing: bool,
    /// App identifier of the player (e.g. Spotify.exe).
    pub source: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Artwork {
    pub key: String,
    pub data_url: Option<String>,
}

/// Last values sent, so a window that opens late can catch up.
#[derive(Default)]
pub struct Latest {
    pub now: Mutex<Option<NowPlaying>>,
    pub art: Mutex<Option<Artwork>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    now: Option<NowPlaying>,
    artwork: Option<Artwork>,
    ambient_visible: bool,
}

#[tauri::command]
pub fn get_now_playing(app: AppHandle, latest: State<'_, Latest>) -> Snapshot {
    Snapshot {
        now: latest.now.lock().ok().and_then(|g| g.clone()),
        artwork: latest.art.lock().ok().and_then(|g| g.clone()),
        ambient_visible: ambient::is_visible(&app),
    }
}

const TICK: Duration = Duration::from_millis(400);
/// Players often publish the cover a moment after the title, so keep looking briefly.
const ART_RETRIES: u32 = 8;

pub fn spawn(app: AppHandle) {
    thread::spawn(move || {
        let mut reader = platform::MediaReader::new();
        let mut last_key = String::new();
        let mut art_tries_left = 0u32;
        let mut last_art_len = usize::MAX;

        loop {
            let cfg = app.state::<settings::Store>().snapshot();
            let now = reader.read(cfg.any_player);

            // Track changed (or stopped): reset artwork and tell the windows.
            let key = now.as_ref().map(|n| n.key.clone()).unwrap_or_default();
            if key != last_key {
                last_key = key.clone();
                last_art_len = usize::MAX;
                art_tries_left = if key.is_empty() { 0 } else { ART_RETRIES };
                let cleared = Artwork { key: key.clone(), data_url: None };
                if let Ok(mut g) = app.state::<Latest>().art.lock() {
                    *g = Some(cleared.clone());
                }
                let _ = app.emit("artwork", &cleared);
            }

            if art_tries_left > 0 {
                art_tries_left -= 1;
                if let Some((bytes, mime)) = reader.artwork(cfg.any_player) {
                    if bytes.len() != last_art_len {
                        last_art_len = bytes.len();
                        use base64::Engine;
                        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
                        let art = Artwork {
                            key: key.clone(),
                            data_url: Some(format!("data:{mime};base64,{b64}")),
                        };
                        if let Ok(mut g) = app.state::<Latest>().art.lock() {
                            *g = Some(art.clone());
                        }
                        let _ = app.emit("artwork", &art);
                    }
                }
            }

            if let Ok(mut g) = app.state::<Latest>().now.lock() {
                *g = now.clone();
            }
            let _ = app.emit("now-playing", &now);

            let playing = now.as_ref().map(|n| n.playing).unwrap_or(false);
            let visible = ambient::is_visible(&app);

            // Idle trigger: music is playing and nobody has touched the PC for a while.
            if !visible && playing && cfg.idle_seconds > 0 {
                if let Some(idle_ms) = platform::idle_millis() {
                    if idle_ms >= cfg.idle_seconds as u64 * 1000 {
                        ambient::show(&app, true);
                    }
                }
            }

            // The awake request belongs to this thread, so it's refreshed here.
            platform::keep_display_awake(cfg.keep_awake && visible && playing);

            thread::sleep(TICK);
        }
    });
}
