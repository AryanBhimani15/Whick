//! Synced lyrics from LRCLIB (https://lrclib.net), cached on disk per track.

use serde::{Deserialize, Serialize};
use std::{
    collections::hash_map::DefaultHasher,
    fs,
    hash::{Hash, Hasher},
    path::PathBuf,
    time::Duration,
};
use tauri::{AppHandle, Manager};

const API: &str = "https://lrclib.net/api";
const USER_AGENT: &str = concat!("Wick/", env!("CARGO_PKG_VERSION"), " (Windows lyrics display)");

/// One way of naming the track. The frontend sends several, most exact first.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_s: Option<f64>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsResult {
    pub found: bool,
    /// LRC text with timestamps.
    pub synced: Option<String>,
    pub plain: Option<String>,
    pub instrumental: bool,
    /// lrclib | cache | none
    pub source: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    duration: Option<f64>,
    instrumental: Option<bool>,
    plain_lyrics: Option<String>,
    synced_lyrics: Option<String>,
}

impl Record {
    fn has_synced(&self) -> bool {
        self.synced_lyrics.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false)
    }
    fn into_result(self) -> LyricsResult {
        LyricsResult {
            found: true,
            instrumental: self.instrumental.unwrap_or(false),
            synced: self.synced_lyrics.filter(|s| !s.trim().is_empty()),
            plain: self.plain_lyrics.filter(|s| !s.trim().is_empty()),
            source: "lrclib".into(),
        }
    }
}

fn cache_path(app: &AppHandle, c: &Candidate) -> Option<PathBuf> {
    let mut h = DefaultHasher::new();
    c.title.to_lowercase().hash(&mut h);
    c.artist.to_lowercase().hash(&mut h);
    (c.duration_s.unwrap_or(0.0).round() as i64).hash(&mut h);
    let dir = app.path().app_cache_dir().ok()?.join("lyrics");
    Some(dir.join(format!("{:016x}.json", h.finish())))
}

fn read_cache(path: &PathBuf) -> Option<LyricsResult> {
    let text = fs::read_to_string(path).ok()?;
    let mut r: LyricsResult = serde_json::from_str(&text).ok()?;
    r.source = "cache".into();
    Some(r)
}

fn write_cache(path: &PathBuf, r: &LyricsResult) {
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_string(r) {
        let _ = fs::write(path, text);
    }
}

async fn get_exact(client: &reqwest::Client, c: &Candidate) -> Result<Option<Record>, String> {
    let mut query: Vec<(&str, String)> = vec![
        ("track_name", c.title.clone()),
        ("artist_name", c.artist.clone()),
    ];
    if let Some(album) = c.album.as_ref().filter(|a| !a.is_empty()) {
        query.push(("album_name", album.clone()));
    }
    if let Some(d) = c.duration_s.filter(|d| *d >= 1.0) {
        query.push(("duration", format!("{}", d.round() as i64)));
    }
    let resp = client
        .get(format!("{API}/get"))
        .query(&query)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !resp.status().is_success() {
        return Err(format!("LRCLIB answered {}", resp.status()));
    }
    resp.json::<Record>().await.map(Some).map_err(|e| e.to_string())
}

async fn search(client: &reqwest::Client, c: &Candidate) -> Result<Option<Record>, String> {
    let resp = client
        .get(format!("{API}/search"))
        .query(&[("track_name", c.title.as_str()), ("artist_name", c.artist.as_str())])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Ok(None);
    }
    let records = resp.json::<Vec<Record>>().await.map_err(|e| e.to_string())?;
    let want = c.duration_s;

    // Closest duration among the results that have timestamps.
    let mut best: Option<(f64, Record)> = None;
    for r in records.into_iter().filter(Record::has_synced) {
        let gap = match (want, r.duration) {
            (Some(w), Some(d)) => (w - d).abs(),
            _ => 0.0,
        };
        if gap > 4.0 {
            continue;
        }
        if best.as_ref().map(|(g, _)| gap < *g).unwrap_or(true) {
            best = Some((gap, r));
        }
    }
    Ok(best.map(|(_, r)| r))
}

#[tauri::command]
pub async fn fetch_lyrics(app: AppHandle, candidates: Vec<Candidate>) -> Result<LyricsResult, String> {
    let Some(first) = candidates.first() else {
        return Ok(LyricsResult { source: "none".into(), ..Default::default() });
    };
    let cache = cache_path(&app, first);
    if let Some(hit) = cache.as_ref().and_then(read_cache) {
        return Ok(hit);
    }

    let client = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;

    // A match without timestamps is kept as a fallback while we look for a better one.
    let mut fallback: Option<LyricsResult> = None;
    let mut last_error: Option<String> = None;

    for c in &candidates {
        match get_exact(&client, c).await {
            Ok(Some(rec)) => {
                if rec.has_synced() || rec.instrumental.unwrap_or(false) {
                    let result = rec.into_result();
                    if let Some(p) = &cache {
                        write_cache(p, &result);
                    }
                    return Ok(result);
                }
                fallback.get_or_insert(rec.into_result());
            }
            Ok(None) => {}
            Err(e) => last_error = Some(e),
        }
    }

    for c in &candidates {
        match search(&client, c).await {
            Ok(Some(rec)) => {
                let result = rec.into_result();
                if let Some(p) = &cache {
                    write_cache(p, &result);
                }
                return Ok(result);
            }
            Ok(None) => {}
            Err(e) => last_error = Some(e),
        }
    }

    if let Some(result) = fallback {
        return Ok(result);
    }
    if let Some(e) = last_error {
        return Err(e);
    }
    Ok(LyricsResult { source: "none".into(), ..Default::default() })
}
