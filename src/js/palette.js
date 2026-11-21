// Three text colours and a backdrop tint taken from album art.

export const DEFAULT_PALETTE = {
  lyric: '#F7EFE3',
  highlight: '#FFD166',
  secondary: '#8A7BA3',
  tint: '#2A1440',
  // Cover style colours for main lyrics and highlighted words.
  cream: '#EFE7B8',
  ink: '#0B0A07',
};

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

export function hsl(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const hex = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase();
}

/** Pixel data (RGBA) -> palette. Exported separately so it can be tested without a DOM. */
export function paletteFromPixels(data) {
  const BINS = 18;
  const weight = new Float32Array(BINS);
  const sat = new Float32Array(BINS);
  const sinH = new Float32Array(BINS);
  const cosH = new Float32Array(BINS);
  let colourful = 0;
  let count = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    count++;
    const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    // Vivid mid-tones say the most about a cover; near-black and near-white say little.
    const w = s * s * Math.max(0, 1 - Math.abs(l - 0.5) * 1.8);
    if (w < 0.02) continue;
    colourful += w;
    const bin = Math.min(BINS - 1, Math.floor((h / 360) * BINS));
    weight[bin] += w;
    sat[bin] += s * w;
    sinH[bin] += Math.sin((h * Math.PI) / 180) * w;
    cosH[bin] += Math.cos((h * Math.PI) / 180) * w;
  }

  // A black-and-white cover keeps the default flame colours.
  if (!count || colourful / count < 0.012) return { ...DEFAULT_PALETTE, tint: '#22202A' };

  let best = 0;
  for (let b = 1; b < BINS; b++) if (weight[b] > weight[best]) best = b;
  const hue = (Math.atan2(sinH[best], cosH[best]) * 180) / Math.PI;
  const s = sat[best] / weight[best];

  // Second colour: the strongest hue at least 60 degrees away, for the backdrop.
  let second = -1;
  for (let b = 0; b < BINS; b++) {
    const dist = Math.min(Math.abs(b - best), BINS - Math.abs(b - best)) * (360 / BINS);
    if (dist >= 60 && weight[b] > weight[best] * 0.18 && (second < 0 || weight[b] > weight[second])) second = b;
  }
  const hue2 = second >= 0 ? (Math.atan2(sinH[second], cosH[second]) * 180) / Math.PI : hue + 40;

  // Blues and violets need more lightness than yellows to read as "lit".
  const h360 = ((hue % 360) + 360) % 360;
  const lift = h360 > 200 && h360 < 300 ? 0.74 : 0.66;

  return {
    highlight: hsl(hue, Math.min(0.95, Math.max(0.7, s)), lift),
    lyric: hsl(hue, 0.3, 0.95),
    secondary: hsl(hue2, 0.26, 0.6),
    tint: hsl(hue, Math.min(0.7, Math.max(0.35, s * 0.8)), 0.16),
    // Close to the cover's own colour, a step lighter.
    cream: hsl(hue, 0.74, 0.8),
    ink: hsl(hue, 0.4, 0.06),
  };
}

/** Image element or data URL -> palette. */
export async function paletteFromImage(src) {
  const img = typeof src === 'string' ? await loadImage(src) : src;
  const size = 40;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, size, size);
  return paletteFromPixels(ctx.getImageData(0, 0, size, size).data);
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}
