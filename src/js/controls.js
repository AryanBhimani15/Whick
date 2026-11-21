// The control bar at the bottom of the lyrics screen. It appears when the
// mouse moves and fades out again after a few seconds.
//
// Because the bar needs the mouse, this file changes two older rules of the
// lyrics screen: moving the mouse no longer takes the lyrics down (it shows
// the bar), and clicks or keys that land on the bar don't dismiss either.
// A click anywhere else, or any other key, still does.

import * as bridge from './bridge.js';
import { STYLE_NAMES } from './renderer.js';

const $ = (id) => document.getElementById(id);
const bar = $('controls');
const HIDE_AFTER_MS = 3200;
const STYLE_ORDER = Object.keys(STYLE_NAMES);

let settings = { ...bridge.DEFAULT_SETTINGS };
let hideTimer = 0;
let moved = 0;

function invoke(command, args) {
  if (!bridge.isApp) return Promise.resolve(); // nothing to control in the browser demo
  return window.__TAURI__.core.invoke(command, args);
}

// ---- showing and hiding -----------------------------------------------------

function show() {
  document.body.classList.add('controls-on');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hide, HIDE_AFTER_MS);
}

function hide() {
  // Stay up while the pointer rests on the bar or a button has keyboard focus.
  if (bar.matches(':hover') || bar.contains(document.activeElement)) {
    hideTimer = setTimeout(hide, HIDE_AFTER_MS);
    return;
  }
  document.body.classList.remove('controls-on');
  moved = 0;
}

// These run before the lyrics screen's own listeners and stop the event there.
window.addEventListener(
  'mousemove',
  (e) => {
    e.stopPropagation();
    moved += Math.abs(e.movementX) + Math.abs(e.movementY);
    // Ignore the twitch of a window appearing under a resting cursor.
    if (moved > 12) show();
  },
  true,
);
window.addEventListener(
  'mousedown',
  (e) => {
    if (bar.contains(e.target)) e.stopPropagation();
  },
  true,
);
window.addEventListener(
  'keydown',
  (e) => {
    if (bar.contains(document.activeElement) && ['Enter', ' ', 'Tab'].includes(e.key)) e.stopPropagation();
  },
  true,
);
bridge.on('ambient', (state) => {
  if (!state.visible) {
    document.body.classList.remove('controls-on');
    moved = 0;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }
});

// ---- messages ---------------------------------------------------------------

let toastTimer = 0;
function say(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 1400);
}

// ---- buttons ----------------------------------------------------------------

async function change(patch, message) {
  settings = { ...settings, ...patch };
  paint();
  say(message);
  try {
    await bridge.setSettings(settings);
  } catch (_) {
    settings = await bridge.getSettings();
    paint();
  }
}

function nudge(ms) {
  const offsetMs = Math.max(-3000, Math.min(3000, settings.offsetMs + ms));
  const label = offsetMs === 0 ? 'Timing reset' : `Lyrics ${Math.abs(offsetMs)} ms ${offsetMs > 0 ? 'later' : 'earlier'}`;
  change({ offsetMs }, label);
}

const ACTIONS = {
  previous: () => invoke('media_control', { action: 'previous' }),
  toggle: () => invoke('media_control', { action: 'toggle' }),
  next: () => invoke('media_control', { action: 'next' }),
  earlier: () => nudge(-50),
  later: () => nudge(50),
  dark: () => change({ darkScreen: !settings.darkScreen }, settings.darkScreen ? 'Dark screen off' : 'Dark screen on'),
  glyphs: () => change({ glyphs: !settings.glyphs }, settings.glyphs ? 'Glyphs off' : 'Glyphs on'),
  style: () => {
    const style = STYLE_ORDER[(STYLE_ORDER.indexOf(settings.style) + 1) % STYLE_ORDER.length];
    change({ style }, STYLE_NAMES[style]);
  },
  settings: () => invoke('show_settings'),
  close: () => bridge.hideAmbient(false),
};

bar.addEventListener('click', (e) => {
  const button = e.target.closest('button[data-action]');
  if (!button) return;
  show();
  ACTIONS[button.dataset.action]();
});

function paint() {
  bar.querySelector('[data-action="dark"]').setAttribute('aria-pressed', String(Boolean(settings.darkScreen)));
  bar.querySelector('[data-action="glyphs"]').setAttribute('aria-pressed', String(Boolean(settings.glyphs)));
}

function paintPlaying(playing) {
  const button = bar.querySelector('[data-action="toggle"]');
  button.classList.toggle('playing', playing);
  button.setAttribute('aria-label', playing ? 'Pause' : 'Play');
}

// ---- start ------------------------------------------------------------------

bridge.on('settings', (next) => {
  settings = { ...bridge.DEFAULT_SETTINGS, ...next };
  paint();
});
bridge.on('now-playing', (now) => paintPlaying(Boolean(now && now.playing)));
bridge.getSnapshot().then(({ now }) => paintPlaying(Boolean(now && now.playing)));
bridge.getSettings().then((s) => {
  settings = s;
  paint();
});
