//! Everything that talks to Windows directly: the system media session
//! (what Spotify / Apple Music report as now playing), idle time, the
//! display-awake request and locking the PC.
//!
//! Other platforms get do-nothing stand-ins so the project still compiles.

use crate::monitor::NowPlaying;

/// Players whose sessions count as "music" when "any media app" is off.
/// Matched against the lower-cased app identifier Windows reports.
const MUSIC_APPS: &[&str] = &[
    "spotify",
    "applemusic",
    "itunes",
    "tidal",
    "deezer",
    "amazon music",
    "amazonmusic",
    "qobuz",
    "zunemusic", // Windows Media Player
    "foobar2000",
    "musicbee",
    "aimp",
    "cider",
    "youtube music",
    "youtubemusic",
];

fn is_music_app(app_id: &str) -> bool {
    let id = app_id.to_lowercase();
    MUSIC_APPS.iter().any(|m| id.contains(m))
}

/// Apple Music on Windows reports the artist as "Artist — Album".
fn split_apple_artist(source: &str, artist: &str, album: &str) -> (String, String) {
    if source.to_lowercase().contains("applemusic") {
        if let Some((a, b)) = artist.split_once(" \u{2014} ") {
            let album = if album.is_empty() { b.to_string() } else { album.to_string() };
            return (a.to_string(), album);
        }
    }
    (artist.to_string(), album.to_string())
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    };
    use windows::Storage::Streams::DataReader;
    use windows::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
    };
    use windows::Win32::System::Shutdown::LockWorkStation;
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

    /// Windows timestamps count 100 ns ticks from 1601; Unix time starts in 1970.
    const TICKS_1601_TO_1970: i64 = 116_444_736_000_000_000;
    const MAX_ART_BYTES: u64 = 6 * 1024 * 1024;

    fn now_ticks() -> i64 {
        let unix = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
        TICKS_1601_TO_1970 + (unix.as_nanos() / 100) as i64
    }

    pub struct MediaReader {
        manager: Option<Manager>,
    }

    impl MediaReader {
        pub fn new() -> Self {
            Self { manager: None }
        }

        fn manager(&mut self) -> Option<&Manager> {
            if self.manager.is_none() {
                self.manager = Manager::RequestAsync().and_then(|op| op.join()).ok();
            }
            self.manager.as_ref()
        }

        /// The session to follow: a playing music app first, then whatever
        /// Windows considers current, then any other allowed session.
        fn pick(&mut self, any_player: bool) -> Option<Session> {
            let manager = self.manager()?;
            let allowed = |s: &Session| {
                any_player
                    || s.SourceAppUserModelId()
                        .map(|id| is_music_app(&id.to_string()))
                        .unwrap_or(false)
            };
            let is_playing = |s: &Session| {
                s.GetPlaybackInfo()
                    .and_then(|i| i.PlaybackStatus())
                    .map(|st| st == Status::Playing)
                    .unwrap_or(false)
            };

            let mut candidates: Vec<Session> = Vec::new();
            if let Ok(current) = manager.GetCurrentSession() {
                if allowed(&current) {
                    candidates.push(current);
                }
            }
            if let Ok(all) = manager.GetSessions() {
                for s in all {
                    if allowed(&s) {
                        candidates.push(s);
                    }
                }
            }
            if let Some(i) = candidates.iter().position(|s| is_playing(s)) {
                return Some(candidates.swap_remove(i));
            }
            candidates.into_iter().next()
        }

        pub fn read(&mut self, any_player: bool) -> Option<NowPlaying> {
            let session = self.pick(any_player)?;
            let source = session.SourceAppUserModelId().ok()?.to_string();
            let props = session.TryGetMediaPropertiesAsync().ok()?.join().ok()?;

            let title = props.Title().map(|s| s.to_string()).unwrap_or_default();
            if title.trim().is_empty() {
                return None;
            }
            let raw_artist = props.Artist().map(|s| s.to_string()).unwrap_or_default();
            let raw_album = props.AlbumTitle().map(|s| s.to_string()).unwrap_or_default();
            let (artist, album) = split_apple_artist(&source, &raw_artist, &raw_album);

            let playing = session
                .GetPlaybackInfo()
                .and_then(|i| i.PlaybackStatus())
                .map(|st| st == Status::Playing)
                .unwrap_or(false);

            let (mut position, mut duration) = (0i64, 0i64);
            if let Ok(tl) = session.GetTimelineProperties() {
                let start = tl.StartTime().map(|t| t.Duration).unwrap_or(0);
                let end = tl.EndTime().map(|t| t.Duration).unwrap_or(0);
                let pos = tl.Position().map(|t| t.Duration).unwrap_or(0);
                let updated = tl.LastUpdatedTime().map(|t| t.UniversalTime).unwrap_or(0);
                duration = (end - start).max(0);
                position = (pos - start).max(0);

                // Players only publish the position now and then, so while
                // playing we add the time that has passed since the update.
                if playing && updated > TICKS_1601_TO_1970 {
                    let elapsed = now_ticks() - updated;
                    if elapsed > 0 && elapsed < 36_000_000_000 * 12 {
                        position += elapsed;
                    }
                }
                if duration > 0 {
                    position = position.min(duration);
                }
            }

            Some(NowPlaying {
                key: format!("{title}\u{1f}{artist}\u{1f}{album}"),
                title,
                artist,
                album,
                duration_ms: (duration / 10_000) as u64,
                position_ms: (position / 10_000) as u64,
                playing,
                source,
            })
        }

        /// Cover art bytes and their MIME type, if the player published any.
        pub fn artwork(&mut self, any_player: bool) -> Option<(Vec<u8>, &'static str)> {
            let session = self.pick(any_player)?;
            let props = session.TryGetMediaPropertiesAsync().ok()?.join().ok()?;
            let thumb = props.Thumbnail().ok()?;
            let stream = thumb.OpenReadAsync().ok()?.join().ok()?;
            let size = stream.Size().ok()?;
            if size == 0 || size > MAX_ART_BYTES {
                return None;
            }
            let reader = DataReader::CreateDataReader(&stream).ok()?;
            reader.LoadAsync(size as u32).ok()?.join().ok()?;
            let mut bytes = vec![0u8; size as usize];
            reader.ReadBytes(&mut bytes).ok()?;
            let mime = if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
                "image/png"
            } else {
                "image/jpeg"
            };
            Some((bytes, mime))
        }
    }

    pub fn idle_millis() -> Option<u64> {
        let mut info = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        // SAFETY: `info` is a valid, correctly sized LASTINPUTINFO.
        let ok = unsafe { GetLastInputInfo(&mut info) }.as_bool();
        if !ok {
            return None;
        }
        // SAFETY: no arguments, no preconditions.
        let now = unsafe { GetTickCount() };
        Some(now.wrapping_sub(info.dwTime) as u64)
    }

    pub fn keep_display_awake(on: bool) {
        let flags = if on {
            ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED
        } else {
            ES_CONTINUOUS
        };
        // SAFETY: plain flag call; the request is tied to the calling thread.
        unsafe {
            SetThreadExecutionState(flags);
        }
    }

    /// Ask the followed player to go back, play/pause, or skip. Returns whether it agreed.
    pub fn media_control(action: &str, any_player: bool) -> bool {
        let mut reader = MediaReader::new();
        let Some(session) = reader.pick(any_player) else {
            return false;
        };
        let request = match action {
            "previous" => session.TrySkipPreviousAsync(),
            "toggle" => session.TryTogglePlayPauseAsync(),
            "next" => session.TrySkipNextAsync(),
            _ => return false,
        };
        request.and_then(|op| op.join()).unwrap_or(false)
    }

    pub fn lock_workstation() {
        // SAFETY: no arguments; fails harmlessly if the session can't be locked.
        unsafe {
            let _ = LockWorkStation();
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;

    pub struct MediaReader;

    impl MediaReader {
        pub fn new() -> Self {
            Self
        }
        pub fn read(&mut self, _any_player: bool) -> Option<NowPlaying> {
            let _ = (is_music_app as fn(&str) -> bool, split_apple_artist as fn(&str, &str, &str) -> (String, String));
            None
        }
        pub fn artwork(&mut self, _any_player: bool) -> Option<(Vec<u8>, &'static str)> {
            None
        }
    }

    pub fn idle_millis() -> Option<u64> {
        None
    }
    pub fn keep_display_awake(_on: bool) {}
    pub fn media_control(_action: &str, _any_player: bool) -> bool {
        false
    }
    pub fn lock_workstation() {}
}

pub use imp::{idle_millis, keep_display_awake, lock_workstation, media_control, MediaReader};
