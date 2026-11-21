// The Cover backdrop keeps the album art steady while the disc winds down on
// pause and winds back up on play.

const TAU = Math.PI * 2;
const MAX_WIDTH = 1920; // album art is small; more pixels would not add detail
const LUMA_GRID = 24;

const PLAY_SPEED = 1.7; // radians per second, a little under 17 rpm
const DISC_SHARE = 0.2; // how much of the cover's width the disc is cut from
const COVER_SCALE = 1.5;

export class CoverScene {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.art = null;
    this.luma = null;
    this.discLuma = 0.5;
    this.angle = 0;
    this.speed = 0;
    this.playing = false;
    this.back = null; // the cover, softened, for behind everything
    this.label = null; // the middle of the cover, for the disc
    this.last = 0;
    this.calm = false; // always animate: Wick is the animation, whatever Windows' "Animation effects" says
  }

  /** @param {HTMLImageElement|null} img */
  setArt(img) {
    this.art = img;
    this.luma = null;
    this.back = this.label = null;
    if (!img) return;
    // Player artwork is small. Blown up to fill a screen it turns blocky and
    // fights the words, so the backdrop is deliberately soft, like something
    // out of focus behind them. Made once per song, not once per frame.
    const back = document.createElement('canvas');
    back.width = back.height = 1024;
    const bg = back.getContext('2d');
    bg.filter = 'blur(2.5px)';
    bg.drawImage(img, -24, -24, 1072, 1072);
    this.back = back;
    // The disc keeps more detail, so it reads as an object in front, but is
    // dimmed so words stay easy to read across it.
    const label = document.createElement('canvas');
    label.width = label.height = 640;
    const lg = label.getContext('2d');
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    lg.filter = 'blur(1.5px)';
    lg.drawImage(img, w * (0.5 - DISC_SHARE / 2), h * (0.5 - DISC_SHARE / 2), w * DISC_SHARE, h * DISC_SHARE, 0, 0, 640, 640);
    lg.filter = 'none';
    lg.fillStyle = 'rgba(0,0,0,0.34)';
    lg.fillRect(0, 0, 640, 640);
    this.label = label;
    // A coarse brightness map of the cover, so text can tell what it sits on.
    const c = document.createElement('canvas');
    c.width = c.height = LUMA_GRID;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, LUMA_GRID, LUMA_GRID);
    const data = g.getImageData(0, 0, LUMA_GRID, LUMA_GRID).data;
    this.luma = new Float32Array(LUMA_GRID * LUMA_GRID);
    let discSum = 0;
    let discCount = 0;
    for (let i = 0; i < this.luma.length; i++) {
      const l = (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255;
      this.luma[i] = l;
      const u = ((i % LUMA_GRID) + 0.5) / LUMA_GRID - 0.5;
      const v = (Math.floor(i / LUMA_GRID) + 0.5) / LUMA_GRID - 0.5;
      if (Math.hypot(u, v) < DISC_SHARE / 2) {
        discSum += l;
        discCount++;
      }
    }
    this.discLuma = discCount ? discSum / discCount : 0.5;
  }

  setPlaying(playing) {
    this.playing = playing;
  }

  /** Fixed size used to draw the cover and sample its brightness. */
  coverSide() {
    return Math.max(this.W, this.H) * COVER_SCALE;
  }

  /**
   * Brightness (0 dark .. 1 bright) of what is behind a point on screen.
   * @param {number} nx 0..1 across  @param {number} ny 0..1 down
   */
  lumaAt(nx, ny) {
    if (!this.luma || !this.W) return 0;
    const side = this.coverSide();
    const u = ((nx - 0.5) * this.W) / side;
    const v = ((ny - 0.5) * this.H) / side;
    if (Math.hypot(u, v) < DISC_SHARE / 2) return this.discLuma * 0.9;
    const gx = Math.min(LUMA_GRID - 1, Math.max(0, Math.floor((u + 0.5) * LUMA_GRID)));
    const gy = Math.min(LUMA_GRID - 1, Math.max(0, Math.floor((v + 0.5) * LUMA_GRID)));
    return this.luma[gy * LUMA_GRID + gx] * 0.9;
  }

  resize() {
    const cssW = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const cssH = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const ratio = Math.min(window.devicePixelRatio || 1, MAX_WIDTH / cssW);
    const W = Math.max(2, Math.round(cssW * ratio));
    const H = Math.max(2, Math.round(cssH * ratio));
    if (W === this.W && H === this.H) return;
    this.W = this.canvas.width = W;
    this.H = this.canvas.height = H;
  }

  render() {
    const now = performance.now();
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0.016;
    this.last = now;
    this.resize();

    // The disc has weight: its speed leans toward the target instead of snapping.
    const target = this.playing ? PLAY_SPEED : 0;
    this.speed += (target - this.speed) * (1 - Math.exp(-dt / (this.playing ? 0.55 : 0.9)));
    if (!this.calm) this.angle = (this.angle + this.speed * dt) % TAU;

    const { ctx, W, H, art } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    if (!art) return;

    const side = this.coverSide();
    const cx = W / 2;
    const cy = H / 2;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.back || art, cx - side / 2, cy - side / 2, side, side);

    // Calm the cover down so the words always win.
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.fillRect(0, 0, W, H);

    this.drawDisc(cx, cy, (side * DISC_SHARE) / 2);

    const shade = ctx.createRadialGradient(cx, cy, Math.min(W, H) * 0.3, cx, cy, Math.hypot(W, H) * 0.62);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(0,0,0,0.5)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);
  }

  drawDisc(cx, cy, r) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(cx, cy);

    // Shadow under the disc.
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = r * 0.22;
    ctx.shadowOffsetY = r * 0.05;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // The middle of the cover, turning.
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.clip();
    ctx.rotate(this.angle);
    if (this.label) ctx.drawImage(this.label, -r, -r, r * 2, r * 2);
    ctx.restore();

    // Light sliding across the surface, fixed in place while the disc turns.
    if (ctx.createConicGradient) {
      const shine = ctx.createConicGradient(-0.5, 0, 0);
      const stops = [0, 0.05, 0.12, 0.2, 0.5, 0.55, 0.62, 0.7, 1];
      const alpha = [0.02, 0.22, 0.03, 0, 0.02, 0.16, 0.03, 0, 0.02];
      stops.forEach((s, i) => shine.addColorStop(s, `rgba(255,255,255,${alpha[i]})`));
      ctx.fillStyle = shine;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fill();
    }

    // Outer band with timing marks that show the spin.
    ctx.lineWidth = r * 0.05;
    ctx.strokeStyle = 'rgba(8,8,10,0.9)';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.975, 0, TAU);
    ctx.stroke();
    ctx.save();
    ctx.rotate(this.angle);
    ctx.strokeStyle = 'rgba(255,255,255,0.32)';
    ctx.lineWidth = r * 0.01;
    for (let i = 0; i < 72; i++) {
      // Marks come in uneven groups, so the turning reads at a glance.
      if ((i * 7) % 5 === 0) continue;
      const a = (i / 72) * TAU;
      const inner = r * (i % 3 === 0 ? 0.958 : 0.966);
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
      ctx.lineTo(Math.cos(a) * r * 0.992, Math.sin(a) * r * 0.992);
      ctx.stroke();
    }
    ctx.restore();

    // Hub: pressed rings and the hole.
    const ring = (radius, width, style) => {
      ctx.lineWidth = r * width;
      ctx.strokeStyle = style;
      ctx.beginPath();
      ctx.arc(0, 0, r * radius, 0, TAU);
      ctx.stroke();
    };
    ring(0.5, 0.012, 'rgba(0,0,0,0.28)');
    ring(0.485, 0.01, 'rgba(255,255,255,0.22)');
    ring(0.3, 0.02, 'rgba(0,0,0,0.3)');
    ring(0.28, 0.012, 'rgba(255,255,255,0.25)');
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.2, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(6,6,8,0.95)';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.085, 0, TAU);
    ctx.fill();
    ring(0.085, 0.014, 'rgba(255,255,255,0.3)');

    ctx.restore();
  }
}
