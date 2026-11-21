// The words of the Cover style. Each word (or short run of quick words) is a
// real element turned in 3D, and they move the way a stack of cards is dealt:
//
//   - The word being sung is large in the middle. The one before it sits
//     above, smaller and tipped back. The next word of the same line waits
//     below, small and leaning, often on a pale slab.
//   - When the song moves on, the whole stack jumps up one place in about a
//     tenth of a second, streaking as it goes: the waiting word grows into the
//     middle and loses its slab, the middle word shrinks to the top, the top
//     word leaves.
//   - A new line is one big roll: the old line's words are thrown up and away
//     while the new line's first word rises from below and settles.
//
// Nothing from the next line is ever shown early, and words that go by faster
// than the eye can follow are shown together.

import { iconFor, iconShape } from './icons.js';

/** How a word looks at each place: two above, the one being sung, two below. */
const PLACES = {
  y: [-0.3, -0.185, 0, 0.16, 0.24], // distance from the middle, in screen heights
  size: [0.3, 0.5, 1, 0.4, 0.3],
  alpha: [0, 0.92, 1, 0.95, 0],
  waiting: [0, 0, 0, 1, 1], // 1 = on its slab (if it has one)
};
function at(values, d) {
  const x = Math.max(-2, Math.min(2, d)) + 2;
  const i = Math.min(3, Math.floor(x));
  return values[i] + (values[i + 1] - values[i]) * (x - i);
}

const MIN_SHOW_SECONDS = 0.42;
const MAX_GROUP_WORDS = 3;
const MAX_GROUP_LETTERS = 16;
// The eye needs a moment, so words change slightly ahead of the voice.
const LEAD_SECONDS = 0.06;
// Pull and drag of the spring that moves the stack up a place. Matched so it
// gets there in about a tenth of a second with a gentle ease-out at the end.
const SPRING = { pull: 820, drag: 58 };
// How long the old line's words take to dissolve away.
const LINE_LEAVE_SECONDS = 0.28;
// How long the new line's first word takes to swell in.
const LINE_ARRIVE_SECONDS = 0.5;
// How far below the middle the new line starts from, in places.
const LINE_RISE = 1.3;

const FONT = '"Inter", "Segoe UI Variable Display", "Segoe UI", "Nirmala UI", "Malgun Gothic", "Yu Gothic UI", system-ui, sans-serif';

const SMALL_WORDS = new Set(
  ('a an the and or but so if of in on at to for from with by as is am are was were be been it its i im me my we us our ' +
    'you your he him his she her they them their this that these those do does did not no oh ooh ah yeah uh la na')
    .split(' '),
);

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const bare = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * Lyric lines -> the list of things shown one at a time. Quick words from the
 * same line are joined until the group has had long enough to be read.
 * Each item remembers which line it came from.
 */
export function groupWords(lines) {
  const items = [];
  let lineNumber = 0;
  for (const line of lines) {
    if (line.pause) continue;
    let group = null;
    let inBrackets = false;
    let inQuotes = false;
    for (const sung of line.words) {
      // Words in (brackets) are asides, usually backing vocals; words in
      // "quotes" are someone speaking. Their styling takes the place of the
      // punctuation marks on screen.
      const raw = sung.text;
      if (raw.includes('(')) inBrackets = true;
      const marks = (raw.match(/["\u201C\u201D]/gu) || []).length;
      if (marks && !inQuotes) inQuotes = true;
      const kind = inBrackets ? 'aside' : inQuotes ? 'quote' : '';
      if (raw.includes(')')) inBrackets = false;
      if (marks && (marks > 1 || !/^["\u201C]/u.test(raw))) inQuotes = false;
      // Commas and full stops are for reading, not for singing along.
      const text = raw.replace(/[()"\u201C\u201D]/gu, '').replace(/[,.;:]+$/u, '');
      const word = { ...sung, text: text || raw };
      const fits =
        group &&
        group.kind === kind &&
        group.end - group.start < MIN_SHOW_SECONDS &&
        group.words.length < MAX_GROUP_WORDS &&
        group.text.length + 1 + word.text.length <= MAX_GROUP_LETTERS;
      if (fits) {
        group.words.push(word.text);
        group.text += ` ${word.text}`;
        group.end = word.end;
      } else {
        group = { text: word.text, words: [word.text], start: word.start, end: word.end, line: lineNumber, kind };
        items.push(group);
      }
    }
    lineNumber++;
  }
  for (const item of items) {
    const key = bare(item.text);
    let hash = 0;
    for (const ch of key) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
    const small = item.words.every((w) => SMALL_WORDS.has(bare(w)));
    item.small = small;
    // Sizes vary a little, never a lot: the same words always come out the same size.
    item.size = small ? 0.82 : 0.92 + (hash % 4) * 0.05;
    if (item.kind === 'aside') item.size *= 0.86; // asides sit back a little
    // Keep quotes and ad-libs translucent even while they wait below.
    item.slab = !item.kind && !small && hash % 3 !== 0;
    item.icon = item.words.map(iconFor).find(Boolean) || null;
    item.iconFirst = hash % 5 === 1;
  }
  return items;
}

const SVG = 'http://www.w3.org/2000/svg';

export class CoverWords {
  /** @param {HTMLElement} root the element the words live in */
  constructor(root) {
    this.root = root;
    this.items = [];
    this.shown = new Map(); // item index -> its element
    this.spare = [];
    this.pos = -1;
    this.vel = 0;
    this.live = -1;
    this.leaving = null; // the previous line while it dissolves: { anchor, line, since }
    this.arrivedAt = 0; // when the current line's first word came in
    this.H = 0;
    this.measure = document.createElement('canvas').getContext('2d');
    this.calm = false; // always animate: Wick is the animation, whatever Windows' "Animation effects" says
    this.makeSmear();
  }

  /** A blur that only runs up and down: the streak the stack leaves when it jumps. */
  makeSmear() {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.position = 'absolute';
    const filter = document.createElementNS(SVG, 'filter');
    filter.id = 'cover-words-smear';
    // Room above and below for the streak to spill into.
    filter.setAttribute('x', '0');
    filter.setAttribute('width', '100%');
    filter.setAttribute('y', '-10%');
    filter.setAttribute('height', '120%');
    this.smear = document.createElementNS(SVG, 'feGaussianBlur');
    this.smear.setAttribute('stdDeviation', '0 0');
    filter.append(this.smear);
    svg.append(filter);
    document.body.append(svg);
    this.smearing = false;
  }

  setDoc(doc) {
    this.items = doc && doc.lines ? groupWords(doc.lines) : [];
    this.widthsReady = false;
    this.pos = -1;
    this.vel = 0;
    this.live = -1;
    this.leaving = null;
    for (const [index] of this.shown) this.retire(index);
  }

  /** Call after the fonts have loaded: widths measured before then are wrong. */
  remeasure() {
    this.widthsReady = false;
    this.H = 0;
  }

  /**
   * @param {{cream: string, ink: string}} colors
   */
  setColors({ cream, ink }) {
    this.root.style.setProperty('--cream', cream);
    this.root.style.setProperty('--ink', ink);
  }

  /** The background behind the words is bright: give them a firmer shadow. */
  setBright(bright) {
    this.root.classList.toggle('bright', Boolean(bright));
  }

  measureAll() {
    const m = this.measure;
    m.font = `800 100px ${FONT}`;
    m.letterSpacing = '-3.5px';
    for (const item of this.items) {
      // Width in units of the font size: the text, then a gap and the icon.
      item.units = m.measureText(item.text).width / 100 + (item.icon ? 1 : 0) + 0.28;
    }
    this.widthsReady = true;
  }

  create() {
    const el = document.createElement('div');
    el.className = 'word';
    el.plate = document.createElement('span');
    el.plate.className = 'plate';
    el.face = document.createElement('span');
    el.face.className = 'face';
    el.ink = document.createElement('span');
    el.ink.className = 'ink';
    el.append(el.plate, el.face, el.ink);
    return el;
  }

  build(item) {
    const el = this.spare.pop() || this.create();
    el.className = item.kind ? `word ${item.kind}` : 'word';
    // The same content twice: once as light text, once as dark text for the slab.
    for (const layer of [el.face, el.ink]) {
      const parts = [document.createTextNode(item.text)];
      if (item.icon) {
        const svg = document.createElementNS(SVG, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        const path = document.createElementNS(SVG, 'path');
        path.setAttribute('d', iconShape(item.icon));
        svg.append(path);
        if (item.iconFirst) parts.unshift(svg);
        else parts.push(svg);
      }
      layer.replaceChildren(...parts);
    }
    el.sized = 0;
    this.root.append(el);
    return el;
  }

  retire(index) {
    const el = this.shown.get(index);
    if (!el) return;
    el.remove();
    this.spare.push(el);
    this.shown.delete(index);
  }

  /** Put one item on screen at `d` places from the middle (negative = above). */
  place(index, d, fade, resized, slabShare = 1) {
    const item = this.items[index];
    const alpha = at(PLACES.alpha, d) * fade;
    let el = this.shown.get(index);
    if (alpha <= 0.01) {
      if (el) this.retire(index);
      return;
    }
    if (!el) {
      el = this.build(item);
      this.shown.set(index, el);
    }
    const { W, H } = this;
    if (resized || !el.sized) {
      // One size for the word's whole life; the places scale it from there.
      let px = H * 0.165 * item.size;
      if (item.units * px > W * 0.6) px = (W * 0.6) / item.units;
      el.style.fontSize = `${px.toFixed(1)}px`;
      el.sized = px;
    }

    const y = at(PLACES.y, d) * H;
    const scale = at(PLACES.size, d);
    const off = Math.max(-1.4, Math.min(1.4, d));
    // Above the middle a word is tipped back, below it is tipped forward, and
    // both sit a little deeper in the scene and lean like italics.
    const tip = -off * 40;
    const depth = -Math.abs(off) * H * 0.1;
    const lean = -9 * clamp01(Math.abs(d));
    el.style.transform =
      `translate(-50%, -50%) translate3d(0, ${y.toFixed(1)}px, ${depth.toFixed(1)}px) ` +
      `rotateX(${tip.toFixed(2)}deg) skewX(${lean.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
    el.style.opacity = alpha.toFixed(3);
    el.style.zIndex = String(10 - Math.round(Math.abs(d) * 3));
    // The slab is gone by the time the word is halfway to the middle, so the
    // big word is never seen through a fading box.
    const slab = item.slab ? clamp01(at(PLACES.waiting, d) * 2 - 1) * slabShare : 0;
    el.style.setProperty('--slab', slab.toFixed(3));
  }

  /**
   * @param {number} songSeconds position in the song
   * @param {number} dt seconds since the last frame
   */
  render(songSeconds, dt) {
    const items = this.items;
    const n = items.length;
    if (!n) return;
    if (!this.widthsReady) this.measureAll();
    const W = window.innerWidth;
    const H = window.innerHeight;
    const resized = H !== this.H || W !== this.W;
    this.H = H;
    this.W = W;
    const t = songSeconds + LEAD_SECONDS;
    const now = performance.now();

    // The item being sung: the last one that has started.
    let i = Math.min(Math.max(this.live, 0), n - 1);
    while (i > 0 && items[i].start > t) i--;
    while (i < n - 1 && items[i + 1].start <= t) i++;
    const live = items[i].start <= t ? i : -1;
    const was = this.live;
    this.live = live;

    // A new line (or a jump in the song) gets its own, bigger move: see below.
    const line = live >= 0 ? items[live].line : items[0].line;
    const changedLine = live !== was && (was < 0 || live < 0 || items[was].line !== line || Math.abs(live - was) > 1);
    if (changedLine) {
      this.leaving = was >= 0 && !this.calm ? { anchor: was, line: items[was].line, since: now } : null;
      this.pos = live;
      this.vel = 0;
      this.arrivedAt = now;
    } else if (this.calm) {
      this.pos = live;
      this.vel = 0;
    } else {
      // Within a line the stack is pulled up one place by a stiff spring.
      const step = Math.min(dt, 0.05) / 4;
      for (let k = 0; k < 4; k++) {
        this.vel += (SPRING.pull * (live - this.pos) - SPRING.drag * this.vel) * step;
        this.pos += this.vel * step;
      }
    }
    const pos = this.pos;
    const leaving = this.leaving;
    const gone = leaving ? clamp01((now - leaving.since) / 1000 / LINE_LEAVE_SECONDS) : 1;
    if (leaving && gone >= 1) this.leaving = null;
    // A line change is one big roll upwards: the old line is thrown up and
    // away while the new one rises from below and settles at the middle.
    const arrived = this.calm ? 1 : clamp01((now - this.arrivedAt) / 1000 / LINE_ARRIVE_SECONDS);
    const rise = LINE_RISE * Math.pow(1 - arrived, 3);
    const riseSpeed = dt > 0 && this.rise !== undefined ? Math.abs(this.rise - rise) / dt : 0;
    this.rise = rise;

    // In a long gap the last word steps back until singing resumes.
    let lull = 0;
    if (live >= 0) {
      const next = items[live + 1];
      const untilNext = next ? clamp01((next.start - t - 0.5) / 0.5) : 1;
      lull = clamp01((t - items[live].end - 0.7) / 0.6) * untilNext;
    }

    // What should be on screen: this line's words around the one being sung,
    // and the previous line's words for as long as they are dissolving.
    const wanted = new Map(); // index -> [d, fade, slabShare]
    if (this.leaving) {
      const { anchor } = leaving;
      const up = 1.6 * (1 - (1 - gone) * (1 - gone)); // off at once, so it clears the middle for the new word
      for (let j = Math.max(0, anchor - 1); j <= anchor; j++) {
        if (items[j].line === leaving.line) wanted.set(j, [j - anchor - up, 1 - gone, 0]);
      }
    }
    if (live >= 0) {
      const from = Math.max(0, Math.floor(pos) - 2);
      const to = Math.min(n - 1, Math.ceil(pos) + 1);
      const fadeIn = clamp01(arrived * 3);
      const settled = clamp01(1 - Math.abs(rise) * 4);
      for (let j = from; j <= to; j++) {
        if (items[j].line !== line) continue; // never a word from another line
        const fade = fadeIn * (j === live ? 1 - 0.6 * lull : 1);
        wanted.set(j, [j - pos + rise, fade, settled]);
      }
    }

    for (const index of [...this.shown.keys()]) if (!wanted.has(index)) this.retire(index);
    for (const [index, [d, fade, slabShare]] of wanted) this.place(index, d, fade, resized, slabShare);

    // While the stack is jumping it streaks up and down; at rest it is sharp.
    const streak = this.calm ? 0 : Math.min(18, Math.max(Math.abs(this.vel) * 2.2, riseSpeed * 0.8)) * (H / 900);
    if (streak > 0.6) {
      this.smear.setAttribute('stdDeviation', `0 ${streak.toFixed(1)}`);
      if (!this.smearing) this.root.style.filter = 'url(#cover-words-smear)';
      this.smearing = true;
    } else if (this.smearing) {
      this.root.style.filter = '';
      this.smearing = false;
    }
  }
}
