// A moving album cover (a short looping video) behind the words in the Cover
// style. It takes the place of the drawn disc for the albums listed in
// covers/index.js. The video slows to a stop when the music pauses and picks
// up again on play, the way the drawn disc does.

import { COVERS } from '../covers/index.js';

const GRID = 24;

/** Lower-case, no brackets ("feat. ..."), "&" as "and", punctuation dropped. */
export function plainName(text) {
  return (text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\s*[([][^)\]]*[)\]]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The moving cover for a track, or null. `covers` is only passed in tests. */
export function findMotionCover(track, covers = COVERS) {
  if (!track) return null;
  const album = plainName(track.album);
  const title = plainName(track.title);
  const artist = plainName(track.artist);
  for (const entry of covers) {
    if (album && album === plainName(entry.album)) return entry;
    const sameArtist = artist.includes(plainName(entry.artist));
    if (sameArtist && (entry.tracks || []).some((t) => plainName(t) === title)) return entry;
  }
  return null;
}

export class MotionCover {
  /** @param {HTMLVideoElement} video */
  constructor(video) {
    this.video = video;
    this.file = null;
    this.failed = new Set(); // files that would not play; they fall back to the drawn disc
    this.playing = false;
    this.rate = 0;
    this.last = 0;
    this.luma = null;
    this.sampledAt = 0;
    this.sampler = document.createElement('canvas');
    this.sampler.width = this.sampler.height = GRID;
    this.samplerCtx = this.sampler.getContext('2d', { willReadFrequently: true });
    /** Set by the page: called when a video can't be played. */
    this.onFail = null;
    /** Set by the page: called when the first frame's brightness is known. */
    this.onReady = null;

    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    this.url = null;
    this.request = null;
    video.addEventListener('loadeddata', () => {
      if (!this.url) return;
      // Fade the clip in once it has a frame to show.
      video.parentElement.classList.add('ready');
    });
    video.addEventListener('error', () => {
      if (this.url) this.fail(this.file);
    });
  }

  canShow(entry) {
    return Boolean(entry) && !this.failed.has(entry.file);
  }

  async show(entry) {
    if (this.file === entry.file) return;
    this.release();
    this.file = entry.file;
    this.luma = null;
    this.rate = 0;
    const request = new AbortController();
    this.request = request;
    try {
      // The built app serves its files whole and can't answer the partial
      // requests a video player makes when it loops, so the clip is read into
      // memory first and played from there.
      const response = await fetch(`covers/${encodeURIComponent(entry.file)}`, { signal: request.signal });
      if (!response.ok) throw new Error(`Cover video returned ${response.status}`);
      const blob = await response.blob();
      if (request.signal.aborted) return;
      const type = entry.file.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4';
      this.url = URL.createObjectURL(blob.slice(0, blob.size, type));
      this.video.src = this.url;
    } catch (_) {
      if (!request.signal.aborted) this.fail(entry.file);
    }
  }

  fail(file) {
    if (!file || file !== this.file) return;
    this.failed.add(file);
    this.file = null;
    this.release();
    if (this.onFail) this.onFail();
  }

  /** Stop and let go of the current clip. */
  release() {
    if (this.request) this.request.abort();
    this.request = null;
    this.video.parentElement.classList.remove('ready');
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
  }

  hide() {
    if (!this.file) return;
    this.file = null;
    this.release();
  }

  setPlaying(playing) {
    this.playing = playing;
  }

  /** Brightness (0..1) of the video behind a point on screen (0..1 across and down). */
  lumaAt(nx, ny) {
    if (!this.luma) return 0;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const side = Math.max(w, h);
    const u = ((nx - 0.5) * w) / side + 0.5;
    const v = ((ny - 0.5) * h) / side + 0.5;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) return 0;
    return this.luma[Math.floor(v * GRID) * GRID + Math.floor(u * GRID)];
  }

  sample(now) {
    if (now - this.sampledAt < 500 || this.video.readyState < 2) return;
    this.sampledAt = now;
    try {
      this.samplerCtx.drawImage(this.video, 0, 0, GRID, GRID);
      const data = this.samplerCtx.getImageData(0, 0, GRID, GRID).data;
      const first = !this.luma;
      if (first) this.luma = new Float32Array(GRID * GRID);
      for (let i = 0; i < this.luma.length; i++) {
        this.luma[i] = (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255;
      }
      if (first && this.onReady) this.onReady();
    } catch (_) {
      /* the frame isn't readable yet; try again next time */
    }
  }

  /** Call once per frame while the moving cover is showing. */
  tick() {
    if (!this.file) return;
    const now = performance.now();
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0.016;
    this.last = now;

    // Speed leans toward playing or stopped, so pausing winds the disc down.
    const target = this.playing ? 1 : 0;
    this.rate += (target - this.rate) * (1 - Math.exp(-dt / (this.playing ? 0.4 : 0.7)));
    const video = this.video;
    if (this.rate < 0.08 && !this.playing) {
      if (!video.paused) video.pause();
    } else {
      video.playbackRate = Math.min(1, Math.max(0.1, this.rate));
      if (video.paused) video.play().catch(() => {});
    }

    this.sample(now);
  }
}
