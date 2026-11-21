// Draws the lyrics. Text is laid out and painted on a 2D canvas, then that
// canvas is used as a texture and pushed through one WebGL pass that tilts
// it in 3D (Drift), bends it under a lens (Lens), and adds colour fringing.

import { lineAt } from './lyrics.js';
import { glyphFor } from './glyphs.js';

/** Layout per display style. Sizes are fractions of the screen height / width. */
const STYLES = {
  // A tight wall of capitals, seen at an angle.
  drift: { size: 0.098, weight: 800, stretch: 'condensed', upper: true, leading: 0.9, gap: 0.06, width: 0.74, left: 0.13, align: 'left', anchor: 0.5 },
  // Centred stack; the lens does the rest.
  lens: { size: 0.076, weight: 700, stretch: 'semi-condensed', upper: false, leading: 1.04, gap: 0.34, width: 0.6, left: 0.2, align: 'center', anchor: 0.5 },
  // Flat and calm, like a printed page.
  page: { size: 0.066, weight: 600, stretch: 'normal', upper: false, leading: 1.1, gap: 0.5, width: 0.62, left: 0.1, align: 'left', anchor: 0.45 },
  // Only the line being sung, as large as it will go.
  solo: { size: 0.19, weight: 800, stretch: 'condensed', upper: true, leading: 0.9, gap: 0, width: 0.84, left: 0.08, align: 'left', anchor: 0.5 },
  // One word at a time over the album cover. Drawn by coverwords.js, not on this canvas.
  cover: { size: 0.1, weight: 800, stretch: 'normal', upper: false, leading: 1, gap: 0.3, width: 0.6, left: 0.2, align: 'center', anchor: 0.5 },
};

/** What the WebGL pass does per style. Angles in radians. */
const POST = {
  drift: { tiltY: -0.36, tiltX: 0.05, sway: 0.1, lens: 0, fringe: 0.35, zoom: 1.08 },
  lens: { tiltY: 0, tiltX: 0, sway: 0, lens: 1, fringe: 0.65, zoom: 1 },
  page: { tiltY: 0, tiltX: 0, sway: 0, lens: 0, fringe: 0, zoom: 1 },
  solo: { tiltY: 0.1, tiltX: -0.02, sway: 0.05, lens: 0, fringe: 0.2, zoom: 1 },
  // Flat and square to the screen; the movement is in the words themselves.
  cover: { tiltY: 0, tiltX: 0, sway: 0, lens: 0, fringe: 0, zoom: 1 },
};

const MAX_PIXELS = 4096 * 2160;
const MAX_CANVAS_EDGE = 8192;
const SANS = '"Bricolage Grotesque", "Segoe UI Variable", "Segoe UI", "Nirmala UI", system-ui, sans-serif';
const SERIF = '"Instrument Serif", Georgia, "Times New Roman", serif';
const EMOJI = '"Segoe UI Emoji", "Noto Color Emoji", "Apple Color Emoji", sans-serif';
const GLYPH_ENTER_SECONDS = 0.16;
const GLYPH_FADE_START = 0.2;
const GLYPH_DURATION = 0.38;
// Solo has one line on screen, so its glyphs stay up this much longer before fading.
const GLYPH_HOLD_SOLO = 1.3;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOut = (v) => 1 - (1 - v) * (1 - v) * (1 - v);
const backOut = (v) => 1 + 2.4 * Math.pow(v - 1, 3) + 1.4 * Math.pow(v - 1, 2);

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  const n = m ? parseInt(m[1], 16) : 0xffffff;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const mix = (a, b, k) => `rgb(${Math.round(a[0] + (b[0] - a[0]) * k)},${Math.round(a[1] + (b[1] - a[1]) * k)},${Math.round(a[2] + (b[2] - a[2]) * k)})`;

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex;
uniform vec2 uRes;
uniform vec2 uTilt;    // rotation of the text plane: around Y, around X
uniform float uLens;   // 0 flat .. 1 full fisheye
uniform float uFringe; // colour fringing in backing pixels
uniform float uZoom;

mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }

// Sample the text plane; fades out toward its edges instead of cutting off.
vec4 plane(vec2 s, float aspect) {
  vec2 uv = s / vec2(aspect, 1.0) + 0.5;
  vec2 edge = smoothstep(vec2(0.0), vec2(0.05, 0.09), uv) * smoothstep(vec2(0.0), vec2(0.05, 0.09), 1.0 - uv);
  return texture(uTex, uv) * edge.x * edge.y;
}

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);

  // Where does the view ray through this pixel hit the tilted plane?
  mat3 R = rotY(uTilt.x) * rotX(uTilt.y);
  vec3 n = R * vec3(0.0, 0.0, 1.0);
  vec3 ro = vec3(0.0, 0.0, 1.9);
  vec3 rd = vec3(p, -1.9);
  float t = -dot(ro, n) / dot(rd, n);
  vec3 hit = ro + t * rd;
  vec2 s = vec2(dot(hit, R * vec3(1.0, 0.0, 0.0)), dot(hit, R * vec3(0.0, 1.0, 0.0))) / uZoom;

  // Convex lens: the middle is magnified, the rim squeezed.
  float r2 = dot(p, p);
  s *= mix(1.0, 0.64 + 0.92 * r2, uLens);

  vec4 col = plane(s, aspect);
  if (uFringe > 0.02) {
    vec2 dir = normalize(p + 1e-5) * (uFringe / uRes.y) * (0.25 + sqrt(r2) * 2.2);
    vec4 warm = plane(s + dir, aspect);
    vec4 cool = plane(s - dir, aspect);
    col = vec4(warm.r, col.g, cool.b, max(col.a, max(warm.a, cool.a)));
  }

  // Text dims toward the rim of the glass.
  col *= 1.0 - smoothstep(0.3, 1.0, r2) * mix(0.25, 0.85, uLens);

  // A soft highlight on the glass, upper left.
  float sheen = 1.0 - smoothstep(0.0, 0.75, length(p - vec2(-aspect * 0.3, 0.34)));
  float reflection = uLens * 0.035 * sheen * sheen;
  outColor = col + vec4(reflection) * (1.0 - col.a);
}`;

export class LyricRenderer {
  /** @param {HTMLCanvasElement} canvas the visible canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.scene = document.createElement('canvas');
    this.ctx = this.scene.getContext('2d');
    this.doc = null;
    this.look = { style: 'drift', glyphs: false, typeface: 'grotesk' };
    this.colors = { lyric: [247, 239, 227], highlight: [255, 209, 102], secondary: [138, 123, 163] };
    this.cur = -1;
    this.scroll = null;
    this.lastFrame = 0;
    this.post = { ...POST.drift };
    this.calm = false; // always animate: Wick is the animation, whatever Windows' "Animation effects" says
    this.dirty = true;
    this.empty = false;
    this.maxWidth = this.maxHeight = MAX_CANVAS_EDGE;
    this.initGL();
    this.resize();
  }

  initGL() {
    const gl = this.canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false });
    if (!gl) {
      // No WebGL2: show the flat 2D scene directly. Every style still reads fine.
      this.gl = null;
      this.flat = this.canvas.getContext('2d');
      return;
    }
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      return sh;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

    this.gl = gl;
    const maxBuffer = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
    const maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const [maxViewportWidth, maxViewportHeight] = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
    this.maxWidth = Math.min(MAX_CANVAS_EDGE, maxBuffer, maxTexture, maxViewportWidth);
    this.maxHeight = Math.min(MAX_CANVAS_EDGE, maxBuffer, maxTexture, maxViewportHeight);
    this.uniform = {};
    for (const name of ['uTex', 'uRes', 'uTilt', 'uLens', 'uFringe', 'uZoom']) {
      this.uniform[name] = gl.getUniformLocation(prog, name);
    }
    gl.uniform1i(this.uniform.uTex, 0);
  }

  resize() {
    const cssW = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const cssH = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    // Keep a native 4K backing buffer within the GPU and per-frame pixel limits.
    const ratio = Math.min(
      window.devicePixelRatio || 1,
      this.maxWidth / cssW,
      this.maxHeight / cssH,
      Math.sqrt(MAX_PIXELS / (cssW * cssH)),
    );
    const W = Math.max(2, Math.floor(cssW * ratio));
    const H = Math.max(2, Math.floor(cssH * ratio));
    if (W === this.W && H === this.H) return;
    if (this.scroll !== null) this.scroll *= H / this.H;
    this.W = W;
    this.H = H;
    this.canvas.width = this.scene.width = W;
    this.canvas.height = this.scene.height = H;
    if (this.gl) {
      const gl = this.gl;
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    this.dirty = true;
    this.empty = false;
  }

  setDoc(doc) {
    this.doc = doc && doc.lines && doc.lines.length ? doc : null;
    this.cur = -1;
    this.scroll = null;
    this.dirty = true;
  }

  setLook(look) {
    const next = { ...this.look, ...look };
    if (!STYLES[next.style]) next.style = 'drift';
    if (next.style !== this.look.style) this.scroll = null;
    this.look = next;
    this.dirty = true;
  }

  setColors({ lyric, highlight, secondary }) {
    this.colors = { lyric: hexToRgb(lyric), highlight: hexToRgb(highlight), secondary: hexToRgb(secondary) };
  }

  // ---- layout -------------------------------------------------------------

  font(px, weight) {
    const ctx = this.ctx;
    const serif = this.look.typeface === 'serif';
    ctx.font = serif ? `400 ${px * 1.03}px ${SERIF}` : `${weight} ${px}px ${SANS}`;
    ctx.fontStretch = serif ? 'normal' : STYLES[this.look.style].stretch;
    ctx.letterSpacing = serif ? '0px' : `${(-0.012 * px).toFixed(2)}px`;
  }

  layout() {
    this.dirty = false;
    if (!this.doc) return;
    const st = STYLES[this.look.style];
    const { W, H, ctx } = this;
    const serif = this.look.typeface === 'serif';
    const upper = st.upper && !serif;
    const maxW = W * st.width;
    const basePx = H * st.size;
    const solo = this.look.style === 'solo';

    const wrap = (line, px, limit = maxW) => {
      this.font(px, st.weight);
      const space = line.pause ? px * 0.3 : ctx.measureText(' ').width || px * 0.25;
      const rows = [];
      let row = { items: [], width: 0 };
      line.words.forEach((word, index) => {
        const text = upper ? word.text.toUpperCase() : word.text;
        const glyph = !line.pause && this.look.glyphs ? glyphFor(word.text) : null;
        const textW = line.pause ? px * 0.34 : ctx.measureText(text).width;
        if (row.items.length && row.width + space + textW > limit) {
          rows.push(row);
          row = { items: [], width: 0 };
        }
        const x = row.items.length ? row.width + space : 0;
        row.items.push({ index, text, x, textW, glyph });
        row.width = x + textW;
      });
      if (row.items.length) rows.push(row);
      return rows;
    };

    // Avoid a last row with one stranded word: re-wrap to rows of similar length.
    const balanced = (line, px) => {
      const rows = wrap(line, px);
      if (rows.length < 2 || this.look.style === 'drift') return rows;
      const total = rows.reduce((sum, r) => sum + r.width, 0);
      const even = wrap(line, px, Math.min(maxW, (total / rows.length) * 1.18));
      return even.length <= rows.length ? even : rows;
    };

    // Glyphs sit above their word, so rows need headroom when they're on.
    const headroom = this.look.glyphs ? 0.34 : 0;

    let y = 0;
    for (const line of this.doc.lines) {
      let px = basePx;
      let rows = balanced(line, px);
      if (solo) {
        // Shrink long lines until they fit in three rows.
        while (rows.length > 3 && px > H * 0.07) {
          px *= 0.88;
          rows = balanced(line, px);
        }
      }
      line.px = px;
      line.rows = rows;
      line.rowH = px * (st.leading * (serif ? 1.08 : 1) + headroom);
      line.h = rows.length * line.rowH;
      line.y = y;
      y += line.h + px * st.gap;
    }
  }

  // ---- drawing ------------------------------------------------------------

  drawLine(line, top, t, isCurrent, alpha) {
    if (alpha <= 0.01) return;
    const st = STYLES[this.look.style];
    const { ctx, W, colors } = this;
    const px = line.px;
    const left = W * st.left;
    const maxW = W * st.width;
    this.font(px, st.weight);
    ctx.textBaseline = 'alphabetic';

    line.rows.forEach((row, r) => {
      const rowX = st.align === 'center' ? left + (maxW - row.width) / 2 : left;
      const baseline = top + (r + 1) * line.rowH - px * 0.16;
      for (const item of row.items) {
        const word = line.words[item.index];
        const x = rowX + item.x;

        // Unsung -> lit -> sung.
        let fill;
        let glow = 0;
        let a = alpha;
        if (t < word.start) {
          fill = mix(colors.secondary, colors.secondary, 0); // still to come
          a *= isCurrent ? 0.8 : 0.62;
        } else if (t < word.end) {
          const on = easeOut(clamp01((t - word.start) / 0.11));
          fill = mix(colors.secondary, colors.highlight, on);
          glow = on;
          a *= 0.8 + 0.2 * on;
        } else {
          const off = clamp01((t - word.end) / 0.32);
          fill = mix(colors.highlight, colors.lyric, off);
          glow = 1 - off;
        }

        ctx.globalAlpha = a;
        ctx.fillStyle = fill;
        const lift = -px * 0.035 * glow;

        if (line.pause) {
          const radius = px * (0.1 + 0.03 * glow);
          if (glow > 0.02) {
            ctx.shadowColor = `rgba(${colors.highlight.join(',')},${0.9 * glow})`;
            ctx.shadowBlur = px * 0.4 * glow;
          }
          ctx.beginPath();
          ctx.arc(x + item.textW / 2, baseline - px * 0.3 + lift, radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.shadowColor = 'transparent';
          continue;
        }

        if (glow > 0.02) {
          ctx.shadowColor = `rgba(${colors.highlight.join(',')},${0.7 * glow})`;
          ctx.shadowBlur = px * 0.24 * glow;
        }
        ctx.fillText(item.text, x, baseline + lift);
        ctx.shadowBlur = 0;
        ctx.shadowColor = 'transparent';

        // Give the glyph a short burst at the word's onset.
        const glyphAge = t - word.start;
        const glyphHold = this.look.style === 'solo' ? GLYPH_HOLD_SOLO : 0;
        if (item.glyph && glyphAge > 0 && glyphAge < GLYPH_DURATION + glyphHold) {
          const enter = clamp01(glyphAge / GLYPH_ENTER_SECONDS);
          const exit = clamp01((glyphAge - GLYPH_FADE_START - glyphHold) / (GLYPH_DURATION - GLYPH_FADE_START));
          const scale = this.calm ? 1 : (0.58 + 0.42 * backOut(enter)) * (1 - 0.14 * exit);
          const rise = this.calm ? 0 : px * (0.14 * (1 - easeOut(enter)) - 0.16 * easeOut(exit));
          ctx.save();
          ctx.globalAlpha = (isCurrent ? 1 : alpha * 0.85) * easeOut(enter) * (1 - exit);
          ctx.font = `${px * 0.42}px ${EMOJI}`;
          ctx.letterSpacing = '0px';
          ctx.fontStretch = 'normal';
          ctx.translate(x + item.textW / 2, baseline - px * 0.98 + rise);
          ctx.scale(scale, scale);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(item.glyph, 0, 0);
          ctx.restore();
          this.font(px, st.weight);
          ctx.textBaseline = 'alphabetic';
        }
      }
    });
    ctx.globalAlpha = 1;
  }

  drawScene(t, dt) {
    const { ctx, W, H } = this;
    ctx.clearRect(0, 0, W, H);
    if (!this.doc) return;
    if (this.dirty) this.layout();
    // The Cover style's words are elements of their own (coverwords.js).
    if (this.look.style === 'cover') return;

    const lines = this.doc.lines;
    const st = STYLES[this.look.style];
    const cur = (this.cur = lineAt(lines, t, this.cur));

    if (this.look.style === 'solo') {
      const shown = cur >= 0 ? cur : 0;
      const line = lines[shown];
      const enter = cur >= 0 ? easeOut(clamp01((t - line.start) / 0.28)) : 1;
      const top = H * st.anchor - line.h / 2 + (1 - enter) * line.px * 0.22;
      const prev = lines[shown - 1];
      if (prev && cur >= 0 && enter < 1) {
        this.drawLine(prev, H * st.anchor - prev.h / 2 - enter * prev.px * 0.3, t, false, 1 - enter);
      }
      this.drawLine(line, top, t, cur >= 0, cur >= 0 ? enter : 0.4);
      return;
    }

    // The line being sung sits on the anchor; the rest scrolls past it.
    const target = cur >= 0 ? lines[cur].y + lines[cur].h / 2 : lines[0].y - lines[0].px * 0.3;
    if (this.scroll === null || this.calm) this.scroll = target;
    else this.scroll += (target - this.scroll) * (1 - Math.exp(-dt * 5.5));
    const origin = H * st.anchor - this.scroll;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const top = origin + line.y;
      if (top > H + line.px || top + line.h < -line.px) continue;
      const dist = cur < 0 ? i + 1 : Math.abs(i - cur);
      const alpha = i === cur ? 1 : i < cur ? Math.max(0.1, 0.5 - 0.1 * dist) : Math.max(0.16, 0.92 - 0.14 * dist);
      this.drawLine(line, top, t, i === cur, alpha);
    }
  }

  /** @param {number} t song position in seconds */
  render(t) {
    const now = performance.now();
    const dt = this.lastFrame ? Math.min(0.1, (now - this.lastFrame) / 1000) : 0.016;
    this.lastFrame = now;
    this.resize();
    // Nothing to draw here without lyrics, or in the Cover style (its words are elements).
    if (!this.doc || this.look.style === 'cover') {
      if (!this.empty) {
        if (this.gl) this.gl.clear(this.gl.COLOR_BUFFER_BIT);
        else this.flat.clearRect(0, 0, this.W, this.H);
        this.empty = true;
      }
      return;
    }
    this.empty = false;
    this.drawScene(t, dt);

    if (!this.gl) {
      this.flat.clearRect(0, 0, this.W, this.H);
      this.flat.drawImage(this.scene, 0, 0);
      return;
    }

    // Ease between styles so switching doesn't snap.
    const goal = POST[this.look.style] || POST.page;
    const k = 1 - Math.exp(-dt * 4);
    for (const key of Object.keys(goal)) this.post[key] += (goal[key] - this.post[key]) * k;

    const clock = this.calm ? 0 : now / 1000;
    const sway = this.post.sway;
    const tiltY = this.post.tiltY + sway * Math.sin(clock * 0.19);
    const tiltX = this.post.tiltX + sway * 0.45 * Math.sin(clock * 0.13 + 1.3);

    const gl = this.gl;
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.scene);
    // Mipmaps keep the squeezed rim of the lens from shimmering; the other styles don't need them.
    const squeezed = this.post.lens > 0.02;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, squeezed ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (squeezed) gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform2f(this.uniform.uRes, this.W, this.H);
    gl.uniform2f(this.uniform.uTilt, tiltY, tiltX);
    gl.uniform1f(this.uniform.uLens, this.post.lens);
    gl.uniform1f(this.uniform.uFringe, this.post.fringe);
    gl.uniform1f(this.uniform.uZoom, this.post.zoom);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

export const STYLE_NAMES = { drift: 'Drift', lens: 'Lens', page: 'Page', solo: 'Solo', cover: 'Cover' };
