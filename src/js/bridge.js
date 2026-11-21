// One interface for both windows. Inside the app it talks to the Rust side;
// opened in a plain browser it runs a looping demo track so the visuals can
// be worked on without Windows or a music player.

const tauri = window.__TAURI__;
export const isApp = Boolean(tauri);

export const DEFAULT_SETTINGS = {
  style: 'drift',
  glyphs: false,
  autoPalette: true,
  colorLyric: '#F7EFE3',
  colorHighlight: '#FFD166',
  colorSecondary: '#8A7BA3',
  typeface: 'grotesk',
  idleSeconds: 45,
  hotkey: 'Ctrl+Alt+L',
  offsetMs: 0,
  keepAwake: true,
  lockOnExit: false,
  anyPlayer: false,
  showClock: true,
  darkScreen: false,
  autostart: false,
};

// ---------------------------------------------------------------------------
// Demo stand-in

const DEMO_KEY = 'wick-demo-settings';
const listeners = new Map();

function emitLocal(event, payload) {
  for (const cb of listeners.get(event) || []) cb(payload);
}

// Placeholder lines written for the demo; not from any real song.
const DEMO_LRC = `
[00:07.20] Streetlights lean in close tonight
[00:10.60] The city hums a borrowed song
[00:14.10] I count the stars above the wires
[00:17.60] And every window keeps a fire
[00:21.40] Hold on to the light we found
[00:24.90] We run until the morning sun
[00:28.50] Rain on the glass, a slow drum beat
[00:31.90] Your voice, a candle in the dark
[00:35.60] Hold on to the light we found
[00:39.00] We run until the morning sun
[00:44.80]
[00:53.00] Streetlights lean in close tonight
[00:56.40] And the whole wide world goes quiet
`;

function demoArtwork() {
  const c = document.createElement('canvas');
  c.width = c.height = 240;
  const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 240, 240);
  sky.addColorStop(0, '#1B1340');
  sky.addColorStop(0.55, '#7A2E6B');
  sky.addColorStop(1, '#F2994A');
  g.fillStyle = sky;
  g.fillRect(0, 0, 240, 240);
  g.fillStyle = '#FFD9A0';
  g.beginPath();
  g.arc(168, 150, 44, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#120B26';
  for (let i = 0; i < 9; i++) g.fillRect(i * 28 - 4, 190 - ((i * 37) % 50), 22, 90);
  return c.toDataURL('image/png');
}

const demo = {
  startedAt: performance.now(),
  durationMs: 62000,
  track: { key: 'demo', title: 'Borrowed Song', artist: 'The Night Wires', album: 'Demo Reel', source: 'demo' },
  now() {
    const params = new URLSearchParams(location.search);
    const fixed = params.get('t');
    const positionMs = fixed !== null ? Number(fixed) * 1000 : (performance.now() - this.startedAt) % this.durationMs;
    return { ...this.track, durationMs: this.durationMs, positionMs, playing: fixed === null };
  },
  settings() {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(DEMO_KEY) || '{}');
    } catch (_) {
      /* storage unavailable: defaults are fine */
    }
    const params = new URLSearchParams(location.search);
    const fromUrl = {};
    if (params.get('style')) fromUrl.style = params.get('style');
    if (params.get('glyphs')) fromUrl.glyphs = params.get('glyphs') === '1';
    if (params.get('typeface')) fromUrl.typeface = params.get('typeface');
    if (params.get('dark')) fromUrl.darkScreen = params.get('dark') === '1';
    return { ...DEFAULT_SETTINGS, ...saved, ...fromUrl };
  },
};

if (!isApp) {
  setInterval(() => emitLocal('now-playing', demo.now()), 400);
  setTimeout(() => emitLocal('artwork', { key: 'demo', dataUrl: demoArtwork() }), 60);
  // A stand-in for the music: a kick twice a second over a quiet floor.
  setInterval(() => {
    if (!demo.listening) return;
    const beat = (performance.now() % 500) / 500;
    emitLocal('audio', [0.02 + 0.3 * Math.exp(-beat * 9), 0.2]);
  }, 25);
}

// ---------------------------------------------------------------------------
// Public API

export async function getSettings() {
  if (isApp) return { ...DEFAULT_SETTINGS, ...(await tauri.core.invoke('get_settings')) };
  return demo.settings();
}

/** Saves and returns the stored settings. Rejects with a readable message. */
export async function setSettings(next) {
  if (isApp) return tauri.core.invoke('set_settings', { settings: next });
  try {
    localStorage.setItem(DEMO_KEY, JSON.stringify(next));
  } catch (_) {
    /* storage unavailable */
  }
  emitLocal('settings', next);
  return next;
}

export async function getSnapshot() {
  if (isApp) return tauri.core.invoke('get_now_playing');
  return { now: demo.now(), artwork: { key: 'demo', dataUrl: demoArtwork() }, ambientVisible: true };
}

export async function fetchLyrics(candidates) {
  if (isApp) return tauri.core.invoke('fetch_lyrics', { candidates });
  return { found: true, synced: DEMO_LRC, plain: null, instrumental: false, source: 'demo' };
}

export function showAmbient() {
  if (isApp) return tauri.core.invoke('show_ambient');
  window.open('index.html', '_blank');
  return Promise.resolve();
}

export function hideAmbient(userInput) {
  if (isApp) return tauri.core.invoke('hide_ambient', { userInput });
  return Promise.resolve();
}

/** Start or stop the "audio" events that carry how loud the music is. */
export function listenToMusic(on) {
  if (isApp) return tauri.core.invoke(on ? 'audio_start' : 'audio_stop').catch(() => {});
  demo.listening = on;
  return Promise.resolve();
}

/** Events: now-playing, artwork, settings, ambient, audio ([bass, overall], 0..1). */
export function on(event, cb) {
  if (isApp) {
    tauri.event.listen(event, (e) => cb(e.payload));
    return;
  }
  if (!listeners.has(event)) listeners.set(event, []);
  listeners.get(event).push(cb);
}
