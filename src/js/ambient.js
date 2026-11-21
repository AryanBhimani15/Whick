// The fullscreen lyrics window: follows the player, loads lyrics per track,
// and takes itself down when the keyboard or mouse is touched.

import * as bridge from './bridge.js';
import { buildDoc, candidates } from './lyrics.js';
import { CoverScene } from './coverscene.js';
import { CoverWords } from './coverwords.js';
import { MotionCover, findMotionCover } from './motioncover.js';
import { DEFAULT_PALETTE, loadImage, paletteFromImage } from './palette.js';
import { LyricRenderer, STYLE_NAMES } from './renderer.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;

const renderer = new LyricRenderer($('stage'));
const cover = new CoverScene($('cover'));
const motion = new MotionCover($('motion'));
let coverOn = false; // the Cover style is showing the drawn cover and disc
let motionOn = false; // ...or this album's moving cover instead
let motionEntry = null; // the moving cover for the current track, if it has one
const words = new CoverWords($('words')); // the Cover style's lyrics

function setLyrics(doc) {
  renderer.setDoc(doc);
  words.setDoc(doc);
}

motion.onFail = () => refreshScene();

function setScenePlaying(playing) {
  cover.setPlaying(playing);
  motion.setPlaying(playing);
}

/** Decide what sits behind the words: moving cover, drawn disc, or neither. */
function refreshScene() {
  const wanted = settings.style === 'cover' && !settings.darkScreen;
  motionOn = wanted && motion.canShow(motionEntry);
  coverOn = wanted && !motionOn;
  if (motionOn) motion.show(motionEntry);
  else motion.hide();
  document.body.classList.toggle('cover-on', coverOn);
  document.body.classList.toggle('motion-on', motionOn);
}
let settings = { ...bridge.DEFAULT_SETTINGS };
let visible = !bridge.isApp; // the browser demo is always "up"
let shownByIdle = false;
let shownAt = performance.now();

// ---- song position ---------------------------------------------------------
// The backend reports the position a couple of times a second; between
// reports the position runs on the local clock.

const song = { key: '', positionS: 0, at: performance.now(), playing: false, track: null };

function positionNow() {
  const run = song.playing ? (performance.now() - song.at) / 1000 : 0;
  return song.positionS + run;
}

function syncPosition(now) {
  const reported = now.positionMs / 1000;
  const drift = reported - positionNow();
  if (now.playing !== song.playing || Math.abs(drift) > 0.35) {
    // Play/pause or a seek: jump.
    song.positionS = reported;
    song.at = performance.now();
  } else {
    // Small disagreement: lean toward the report without a visible jump.
    song.positionS += drift * 0.2;
  }
  song.playing = now.playing;
  setScenePlaying(song.playing);
}

// ---- lyrics per track ------------------------------------------------------

let lyricsState = 'none'; // none | loading | synced | unsynced | instrumental | missing | error
const lyricCache = new Map();

async function loadLyrics(track) {
  const key = track.key;
  lyricsState = 'loading';
  setLyrics(null);
  refreshEmpty();

  let result = lyricCache.get(key);
  if (!result) {
    try {
      result = await bridge.fetchLyrics(candidates(track));
    } catch (err) {
      result = { error: String(err) };
    }
    // Misses aren't remembered, so a track is retried the next time it plays.
    if (result && result.synced) lyricCache.set(key, result);
  }
  if (song.key !== key) return; // the track changed while we were waiting

  if (result.error) lyricsState = 'error';
  else if (result.synced) {
    const doc = buildDoc(result.synced, track.durationMs / 1000);
    if (doc.lines.length) {
      setLyrics(doc);
      lyricsState = 'synced';
    } else lyricsState = 'missing';
  } else if (result.instrumental) lyricsState = 'instrumental';
  else if (result.plain) lyricsState = 'unsynced';
  else lyricsState = 'missing';
  refreshEmpty();
}

const REASONS = {
  loading: 'Looking for lyrics',
  unsynced: 'These lyrics have no timestamps yet, so they can’t follow the song.',
  instrumental: 'Instrumental',
  missing: 'No synced lyrics for this track.',
  error: 'Couldn’t reach the lyrics service. Check your connection.',
};

function refreshEmpty() {
  const track = song.track;
  const empty = $('empty');
  if (!track) {
    $('empty-headline').textContent = 'Nothing playing';
    $('empty-byline').textContent = '';
    $('empty-reason').textContent = settings.anyPlayer
      ? 'Start a song and the words will follow.'
      : 'Start a song in Spotify or Apple Music and the words will follow.';
    empty.classList.add('on');
    $('track').classList.add('off');
    return;
  }
  const showCard = lyricsState !== 'synced';
  $('empty-headline').textContent = track.title;
  $('empty-byline').textContent = track.artist;
  $('empty-reason').textContent = REASONS[lyricsState] || '';
  empty.classList.toggle('on', showCard);
  // The small track label would repeat the big card, so only one shows.
  $('track').classList.toggle('off', showCard);
}

function onNowPlaying(now) {
  if (!now) {
    if (song.key) {
      song.key = '';
      song.track = null;
      song.playing = false;
      setScenePlaying(false);
      motionEntry = null;
      refreshScene();
      lyricsState = 'none';
      setLyrics(null);
      refreshEmpty();
    }
    return;
  }
  if (now.key !== song.key) {
    song.key = now.key;
    song.track = now;
    song.positionS = now.positionMs / 1000;
    song.at = performance.now();
    song.playing = now.playing;
    $('track-title').textContent = now.title;
    $('track-artist').textContent = now.artist;
    setScenePlaying(now.playing);
    motionEntry = findMotionCover(now);
    refreshScene();
    loadLyrics(now);
  } else {
    // Some players fill in the duration a moment after the title. If the
    // lyrics were looked up with the wrong length and not found, look again.
    const lengthChanged = Math.abs((now.durationMs || 0) - (song.track?.durationMs || 0)) > 1500;
    song.track = now;
    if (lengthChanged && (lyricsState === 'missing' || lyricsState === 'unsynced')) loadLyrics(now);
    syncPosition(now);
  }
}

// ---- colours and backdrop --------------------------------------------------

let artPalette = null;
let artSlot = 0;

function applyColors() {
  const fromArt = settings.autoPalette && artPalette;
  const colors = fromArt
    ? artPalette
    : { lyric: settings.colorLyric, highlight: settings.colorHighlight, secondary: settings.colorSecondary };
  renderer.setColors(colors);
  root.style.setProperty('--lyric', colors.lyric);
  root.style.setProperty('--highlight', colors.highlight);
  root.style.setProperty('--secondary', colors.secondary);
  root.style.setProperty('--tint', (artPalette || DEFAULT_PALETTE).tint);
  // Cover style: light text from the album (or the chosen lyric colour), dark text from the album.
  words.setColors({
    cream: fromArt ? artPalette.cream : settings.autoPalette ? DEFAULT_PALETTE.cream : settings.colorLyric,
    ink: (artPalette || DEFAULT_PALETTE).ink,
  });
}

async function onArtwork(art) {
  const layers = document.querySelectorAll('.backdrop .art');
  const thumb = $('track-cover');
  if (!art || !art.dataUrl) {
    artPalette = null;
    thumb.removeAttribute('src');
    layers.forEach((l) => l.classList.remove('on'));
    cover.setArt(null);
    applyColors();
    return;
  }
  thumb.src = art.dataUrl;
  // Cross-fade between the two backdrop layers.
  artSlot = 1 - artSlot;
  layers[artSlot].style.backgroundImage = `url("${art.dataUrl}")`;
  layers[artSlot].classList.add('on');
  layers[1 - artSlot].classList.remove('on');
  try {
    const img = await loadImage(art.dataUrl);
    cover.setArt(img);
    artPalette = await paletteFromImage(img);
  } catch (_) {
    cover.setArt(null);
    artPalette = null;
  }
  applyColors();
}

// ---- settings --------------------------------------------------------------

function applySettings(next) {
  settings = { ...bridge.DEFAULT_SETTINGS, ...next };
  refreshScene();
  document.body.classList.toggle('dark', settings.darkScreen);
  renderer.setLook({ style: settings.style, glyphs: settings.glyphs, typeface: settings.typeface });
  document.body.classList.toggle('words-on', settings.style === 'cover');
  $('clock').classList.toggle('off', !settings.showClock);
  applyColors();
  refreshEmpty();
}

let toastTimer = 0;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 1400);
}

async function change(patch, message) {
  applySettings({ ...settings, ...patch });
  toast(message);
  try {
    await bridge.setSettings(settings);
  } catch (_) {
    /* the look already changed on screen; saving can be retried from Settings */
  }
}

// ---- clock -----------------------------------------------------------------

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dateFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
function tickClock() {
  const d = new Date();
  $('clock-time').textContent = timeFormat.format(d);
  $('clock-date').textContent = dateFormat.format(d);
}
tickClock();
setInterval(tickClock, 1000);

// ---- taking the window down ------------------------------------------------

function dismiss() {
  if (!bridge.isApp || !visible) return;
  visible = false;
  bridge.hideAmbient(true);
}

const STYLE_KEYS = { 1: 'drift', 2: 'lens', 3: 'page', 4: 'solo', 5: 'cover' };

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey) return; // leave the global shortcut alone
  if (STYLE_KEYS[e.key]) {
    const style = STYLE_KEYS[e.key];
    change({ style }, STYLE_NAMES[style]);
  } else if (e.key === 'g' || e.key === 'G') {
    change({ glyphs: !settings.glyphs }, settings.glyphs ? 'Glyphs off' : 'Glyphs on');
  } else if (e.key === 'd' || e.key === 'D') {
    change({ darkScreen: !settings.darkScreen }, settings.darkScreen ? 'Dark screen off' : 'Dark screen on');
  } else if (e.key === '[' || e.key === ']') {
    const offsetMs = Math.max(-3000, Math.min(3000, settings.offsetMs + (e.key === ']' ? 50 : -50)));
    const label = offsetMs === 0 ? 'Timing reset' : `Lyrics ${Math.abs(offsetMs)} ms ${offsetMs > 0 ? 'later' : 'earlier'}`;
    change({ offsetMs }, label);
  } else if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) {
    dismiss();
  }
});
window.addEventListener('mousedown', dismiss);

// When idle time brought the lyrics up, moving the mouse takes them down,
// the way a lock screen wakes. A short grace period ignores the jitter of the
// window appearing under a resting cursor.
let moved = 0;
window.addEventListener('mousemove', (e) => {
  if (!shownByIdle || performance.now() - shownAt < 800) return;
  moved += Math.abs(e.movementX) + Math.abs(e.movementY);
  if (moved > 24) dismiss();
});

// ---- frame loop ------------------------------------------------------------

let raf = 0;
let lastFrameAt = 0;
let brightCheck = 0;
function frame() {
  raf = 0;
  if (!visible) return;
  if (coverOn) cover.render();
  if (motionOn) motion.tick();
  const now = performance.now();
  const dt = lastFrameAt ? Math.min(0.1, (now - lastFrameAt) / 1000) : 0.016;
  lastFrameAt = now;
  const songSeconds = positionNow() - settings.offsetMs / 1000;
  if (settings.style === 'cover') {
    words.render(songSeconds, dt);
    // Now and then, check how bright it is behind the words.
    if (++brightCheck % 30 === 0) {
      const behind = motionOn ? motion.lumaAt(0.5, 0.5) : coverOn ? cover.lumaAt(0.5, 0.5) : 0;
      words.setBright(behind > 0.58);
    }
  }
  renderer.render(songSeconds);
  raf = requestAnimationFrame(frame);
}
function startLoop() {
  if (!raf && visible) raf = requestAnimationFrame(frame);
}

function onAmbient(state) {
  visible = Boolean(state.visible);
  shownByIdle = Boolean(state.byIdle);
  shownAt = performance.now();
  moved = 0;
  if (visible) startLoop();
}

// ---- start -----------------------------------------------------------------

async function start() {
  bridge.on('settings', applySettings);
  bridge.on('now-playing', onNowPlaying);
  bridge.on('artwork', onArtwork);
  bridge.on('ambient', onAmbient);

  applySettings(await bridge.getSettings());
  const snap = await bridge.getSnapshot();
  if (bridge.isApp) visible = Boolean(snap.ambientVisible);
  onNowPlaying(snap.now);
  if (snap.artwork) onArtwork(snap.artwork);
  refreshEmpty();

  await Promise.allSettled([
    document.fonts.load('800 40px "Bricolage Grotesque"'),
    document.fonts.load('800 40px "Inter"'),
    document.fonts.load('400 40px "Instrument Serif"'),
    document.fonts.load('italic 400 40px "Instrument Serif"'),
  ]);
  renderer.dirty = true;
  words.remeasure();
  window.addEventListener('resize', () => renderer.resize());
  startLoop();
}

start();
