// The settings window. Every change is saved straight away and pushed to the
// lyrics window by the backend.

import * as bridge from './bridge.js';
import { buildDoc, candidates } from './lyrics.js';
import { DEFAULT_PALETTE, paletteFromImage } from './palette.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;

let settings = { ...bridge.DEFAULT_SETTINGS };
let artPalette = null;
let trackKey = '';

// ---- saving ----------------------------------------------------------------

let saveTimer = 0;
function save(patch, { debounce = 0 } = {}) {
  settings = { ...settings, ...patch };
  paint();
  clearTimeout(saveTimer);
  const send = async () => {
    try {
      settings = { ...settings, ...(await bridge.setSettings(settings)) };
      paint();
    } catch (err) {
      // The backend refused something (usually a shortcut already in use).
      settings = await bridge.getSettings();
      paint();
      showHotkeyError(String(err));
    }
  };
  if (debounce) saveTimer = setTimeout(send, debounce);
  else send();
}

// ---- painting the controls from the settings -------------------------------

function activeColors() {
  if (settings.autoPalette && artPalette) return artPalette;
  return { lyric: settings.colorLyric, highlight: settings.colorHighlight, secondary: settings.colorSecondary };
}

function describeOffset(ms) {
  if (ms === 0) return 'In sync';
  return `${Math.abs(ms)} ms ${ms > 0 ? 'later' : 'earlier'}`;
}

function paint() {
  const colors = activeColors();
  root.style.setProperty('--lyric', colors.lyric);
  root.style.setProperty('--highlight', colors.highlight);
  root.style.setProperty('--secondary', colors.secondary);
  root.style.setProperty('--tint', (artPalette || DEFAULT_PALETTE).tint);

  for (const btn of document.querySelectorAll('#styles button')) {
    btn.setAttribute('aria-checked', String(btn.dataset.style === settings.style));
  }
  for (const btn of document.querySelectorAll('#typeface button')) {
    btn.setAttribute('aria-checked', String(btn.dataset.value === settings.typeface));
  }
  for (const sw of document.querySelectorAll('.switch')) {
    sw.setAttribute('aria-checked', String(Boolean(settings[sw.dataset.key])));
  }

  // With "match the album art" on, the wells show what the art gave us.
  const auto = settings.autoPalette;
  $('wells').classList.toggle('auto', auto);
  const shown = { colorLyric: colors.lyric, colorHighlight: colors.highlight, colorSecondary: colors.secondary };
  for (const well of document.querySelectorAll('#wells input')) {
    well.disabled = auto;
    well.value = (auto ? shown[well.dataset.key] : settings[well.dataset.key]).toLowerCase();
  }

  $('idle').value = String(settings.idleSeconds);
  if (!$('hotkey').classList.contains('listening')) $('hotkey').textContent = settings.hotkey || 'None';
  $('show-key').textContent = settings.hotkey || '';
  $('offset').value = String(settings.offsetMs);
  $('offset-readout').textContent = describeOffset(settings.offsetMs);
}

// ---- now playing -----------------------------------------------------------

const STATUS = {
  loading: 'Looking for lyrics',
  wordTimed: 'Synced lyrics with real word timing',
  synced: 'Synced lyrics found',
  unsynced: 'Only untimed lyrics exist for this track',
  instrumental: 'Instrumental',
  missing: 'No synced lyrics for this track',
  error: 'Couldn’t reach the lyrics service',
};

async function describeLyrics(track) {
  $('status').textContent = STATUS.loading;
  let state = 'missing';
  try {
    const result = await bridge.fetchLyrics(candidates(track));
    if (result.synced) state = buildDoc(result.synced).wordTimed ? 'wordTimed' : 'synced';
    else if (result.instrumental) state = 'instrumental';
    else if (result.plain) state = 'unsynced';
  } catch (_) {
    state = 'error';
  }
  if (trackKey === track.key) $('status').textContent = STATUS[state];
}

function onNowPlaying(now) {
  const key = now ? now.key : '';
  if (key === trackKey) return;
  trackKey = key;
  if (!now) {
    $('title').textContent = 'Nothing playing';
    $('artist').textContent = settings.anyPlayer ? 'Start a song.' : 'Start a song in Spotify or Apple Music.';
    $('status').textContent = '';
    return;
  }
  $('title').textContent = now.title;
  $('artist').textContent = now.artist;
  describeLyrics(now);
}

async function onArtwork(art) {
  const cover = $('cover');
  const glow = $('glow');
  if (!art || !art.dataUrl) {
    cover.removeAttribute('src');
    glow.classList.remove('on');
    artPalette = null;
    paint();
    return;
  }
  cover.src = art.dataUrl;
  glow.style.backgroundImage = `url("${art.dataUrl}")`;
  glow.classList.add('on');
  try {
    artPalette = await paletteFromImage(art.dataUrl);
  } catch (_) {
    artPalette = null;
  }
  paint();
}

// ---- shortcut recorder -----------------------------------------------------

const KEY_NAMES = { Space: 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Enter: 'Enter', Backquote: '`' };

function keyName(code) {
  let m;
  if ((m = /^Key([A-Z])$/.exec(code))) return m[1];
  if ((m = /^Digit(\d)$/.exec(code))) return m[1];
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  return KEY_NAMES[code] || null;
}

function showHotkeyError(text) {
  const hint = $('hotkey-hint');
  hint.textContent = text;
  hint.classList.add('error');
}
function clearHotkeyError() {
  const hint = $('hotkey-hint');
  hint.textContent = 'Shows and hides the lyrics from anywhere.';
  hint.classList.remove('error');
}

function stopListening() {
  $('hotkey').classList.remove('listening');
  window.removeEventListener('keydown', onRecordKey, true);
  paint();
}

function onRecordKey(e) {
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Escape') return stopListening();
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return undefined;
  const key = keyName(e.code);
  if (!key) return showHotkeyError('Use a letter, a number, an F key, Space or an arrow.');
  if (!e.ctrlKey && !e.altKey) return showHotkeyError('Include Ctrl or Alt so it doesn’t fire while typing.');
  const combo = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
  stopListening();
  clearHotkeyError();
  save({ hotkey: combo });
  return undefined;
}

// ---- wiring ----------------------------------------------------------------

function wire() {
  $('show').addEventListener('click', () => bridge.showAmbient());

  $('styles').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-style]');
    if (btn) save({ style: btn.dataset.style });
  });
  $('typeface').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-value]');
    if (btn) save({ typeface: btn.dataset.value });
  });
  for (const sw of document.querySelectorAll('.switch')) {
    sw.addEventListener('click', () => save({ [sw.dataset.key]: !settings[sw.dataset.key] }));
  }
  for (const well of document.querySelectorAll('#wells input')) {
    well.addEventListener('input', () => save({ [well.dataset.key]: well.value.toUpperCase() }, { debounce: 120 }));
  }
  $('idle').addEventListener('change', (e) => save({ idleSeconds: Number(e.target.value) }));
  $('offset').addEventListener('input', (e) => save({ offsetMs: Number(e.target.value) }, { debounce: 120 }));
  $('offset').addEventListener('dblclick', () => save({ offsetMs: 0 }));

  $('hotkey').addEventListener('click', () => {
    const btn = $('hotkey');
    if (btn.classList.contains('listening')) return stopListening();
    clearHotkeyError();
    btn.classList.add('listening');
    btn.textContent = 'Press keys';
    window.addEventListener('keydown', onRecordKey, true);
    return undefined;
  });
}

async function start() {
  wire();
  bridge.on('settings', (next) => {
    settings = { ...bridge.DEFAULT_SETTINGS, ...next };
    paint();
  });
  bridge.on('now-playing', onNowPlaying);
  bridge.on('artwork', onArtwork);

  settings = await bridge.getSettings();
  paint();
  const snap = await bridge.getSnapshot();
  onNowPlaying(snap.now);
  if (snap.artwork) onArtwork(snap.artwork);
}

start();
