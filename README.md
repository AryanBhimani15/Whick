# Wick

Word-by-word lyrics as a fullscreen ambient display for Windows. It follows
whatever is playing in Spotify or Apple Music, lights each word as it is sung,
and takes its colours from the album art.

Wick lives in the system tray. The lyrics come up when you press the shortcut
(Ctrl+Alt+L by default), when the PC has been idle while music plays, or from
the tray menu. Touch the mouse or keyboard and they go away.

## Build it

You need Windows 10 or 11 and three tools:

1. [Rust](https://rustup.rs) (the default `stable-msvc` toolchain)
2. Visual Studio Build Tools with the "Desktop development with C++" workload
3. [Node.js](https://nodejs.org) 20 or newer

Then, in this folder:

```
npm install
npm run build
```

The installer lands in `src-tauri\target\release\bundle\nsis\`. The first
build takes a few minutes. To run without installing, use `npm run dev`.

## Use it

| Where | What |
| --- | --- |
| Tray icon, left click | Settings |
| Tray icon, right click | Show lyrics, Settings, Quit |
| Ctrl+Alt+L | Show or hide the lyrics from anywhere |
| On the lyrics screen: 1 2 3 4 5 | Drift, Lens, Page, Solo, Cover |
| D | Dark screen on or off |
| G | Glyphs on or off |
| [ and ] | Lyrics 50 ms earlier or later |
| Any other key, or a click | Dismiss |

Five display styles:

- **Drift** is a wall of capitals seen at an angle, slowly swaying.
- **Lens** puts a centred stack under a convex glass.
- **Page** is flat and calm.
- **Solo** shows only the line being sung, as large as it fits.
- **Cover** shows a centered player with framed album art and playback controls.
  A bundled moving cover plays in the artwork frame when it matches the album.
  Select **Lyrics** to show synced words beneath the player.

**Dark screen** (D, or the switch in settings) puts plain black behind the
words in any style.

Glyphs (a small picture above words like fire, rain or stars) and the
typeface work with every style.

## What to know

- **It is not the real lock screen.** Windows does not let apps draw there.
  Wick is a fullscreen window that behaves like one. Turn on "Lock Windows on
  exit" and touching the PC goes straight to the sign-in screen. If you press
  Win+L yourself, Windows covers Wick.
- **Word timing is estimated.** Lyrics come from [LRCLIB](https://lrclib.net),
  which times each line, not each word. Wick spreads the words across the line
  by syllable count. It is close, not exact. If an LRC file carries real
  per-word stamps, Wick uses them. Use the Timing slider or `[` `]` if a
  player runs early or late.
- **Music players only, by default.** Browsers and video apps are ignored so a
  video doesn't trigger lyrics. "Follow any media app" changes that.
- Tracks without synced lyrics show the title instead.

## Layout

```
src/                 the two windows (plain HTML, CSS and JS modules, no bundler)
  index.html         fullscreen lyrics
  settings.html      settings
  js/lyrics.js       LRC parsing and word timing
  js/renderer.js     text layout, the five styles, the WebGL pass
  js/motioncover.js  the Cover style's bundled album videos
  js/glyphs.js       word to emoji table (add your own rows)
  js/palette.js      colours from album art
  js/bridge.js       talks to the Rust side; runs a demo track in a browser
src-tauri/src/
  platform.rs        Windows media session, idle time, keep-awake, lock
  monitor.rs         background loop that drives everything
  lyrics.rs          LRCLIB requests and the on-disk cache
  ambient.rs         showing and hiding the windows
  settings.rs        saved settings, shortcut, start with Windows
tests/               `npm test`
```

To work on the visuals without Windows or a player, serve `src/` with any
static server and open `index.html`. It plays a looping demo track.
`?style=lens&glyphs=1&t=16` pins the style and freezes the song at 16 seconds.

## Credits

Lyrics: LRCLIB. Typefaces: Bricolage Grotesque and Instrument Serif, both
under the SIL Open Font License (see `src/fonts/`).
