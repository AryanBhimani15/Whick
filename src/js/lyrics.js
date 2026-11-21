// Turns LRC text into lines of words with a start and end time each.
// LRCLIB gives one timestamp per line, so word times inside a line are
// estimated from syllable counts. If the LRC carries real per-word stamps
// (<mm:ss.xx> "enhanced LRC"), those are used instead.

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TAG = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
const OFFSET_TAG = /\[offset:\s*([+-]?\d+)\s*\]/i;

function toSeconds(min, sec, frac) {
  let f = 0;
  if (frac) f = Number(frac) / (frac.length === 3 ? 1000 : frac.length === 2 ? 100 : 10);
  return Number(min) * 60 + Number(sec) + f;
}

/** Raw LRC -> [{ t, text, stamps? }] sorted by time. Empty text marks a break. */
export function parseLRC(lrc) {
  const entries = [];
  if (!lrc) return entries;
  const offsetMatch = lrc.match(OFFSET_TAG);
  // The LRC offset tag is in milliseconds; positive means lyrics show earlier.
  const shift = offsetMatch ? -Number(offsetMatch[1]) / 1000 : 0;

  for (const rawLine of lrc.split(/\r?\n/)) {
    const times = [];
    let rest = rawLine;
    // A line can carry several leading timestamps (a repeated chorus).
    for (;;) {
      const m = /^\s*\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/.exec(rest);
      if (!m) break;
      times.push(toSeconds(m[1], m[2], m[3]));
      rest = rest.slice(m[0].length);
    }
    if (!times.length) continue;

    let stamps = null;
    if (WORD_TAG.test(rest)) {
      WORD_TAG.lastIndex = 0;
      stamps = [];
      let m;
      let last = null;
      let cursor = 0;
      while ((m = WORD_TAG.exec(rest))) {
        if (last) last.text = rest.slice(cursor, m.index);
        last = { t: toSeconds(m[1], m[2], m[3]), text: '' };
        stamps.push(last);
        cursor = m.index + m[0].length;
      }
      if (last) last.text = rest.slice(cursor);
      stamps = stamps.map((s) => ({ t: s.t, text: s.text.trim() }));
      rest = rest.replace(WORD_TAG, ' ');
    }
    WORD_TAG.lastIndex = 0;
    TIME_TAG.lastIndex = 0;

    const text = rest.replace(/\s+/g, ' ').trim();
    for (const t of times) {
      const base = times[0];
      entries.push({
        t: Math.max(0, t + shift),
        text,
        stamps: stamps ? stamps.map((s) => ({ t: Math.max(0, s.t - base + t + shift), text: s.text })) : null,
      });
    }
  }
  entries.sort((a, b) => a.t - b.t);
  return entries;
}

// Japanese and Chinese are written without spaces. (Korean has them.)
const CJK = /[\u3040-\u30ff\u3400-\u9fff]/;
const LATIN_VOWELS = /[aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýÿœ]+/gi;

const KANA_JOINS_BACK = /^[\u3083\u3085\u3087\u30e3\u30e5\u30e7\u3041\u3043\u3045\u3047\u3049\u30a1\u30a3\u30a5\u30a7\u30a9\u30fc]$/;
const KANA_JOINS_FORWARD = /^[\u3063\u30c3]$/;

function splitWords(text) {
  const parts = text.split(/\s+/).filter(Boolean);
  const out = [];
  for (const part of parts) {
    if (!(CJK.test(part) && part.length > 2)) {
      out.push(part);
      continue;
    }
    // Scripts written without spaces light up one character at a time.
    // Small kana and the long-vowel mark stay with their neighbour.
    let carry = '';
    for (const ch of Array.from(part)) {
      if (KANA_JOINS_BACK.test(ch) && out.length && !carry) out[out.length - 1] += ch;
      else if (KANA_JOINS_FORWARD.test(ch)) carry += ch;
      else {
        out.push(carry + ch);
        carry = '';
      }
    }
    if (carry && out.length) out[out.length - 1] += carry;
  }
  return out;
}

/** Rough sung length of a word, in syllable units. */
export function wordWeight(word) {
  const letters = word.replace(/[^\p{L}\p{N}']/gu, '');
  if (!letters) return 0.5;
  let syllables;
  if (/[a-z]/i.test(letters)) {
    const groups = letters.match(LATIN_VOWELS);
    syllables = groups ? groups.length : 1;
    if (syllables > 1 && /[^aeiouy]e$/i.test(letters) && !/le$/i.test(letters)) syllables -= 1;
  } else {
    syllables = Math.max(1, Array.from(letters).length * 0.6);
  }
  // A comma or full stop usually comes with a breath.
  const breath = /[,.;:!?…]$/.test(word) ? 0.5 : 0;
  return Math.max(1, syllables) + 0.35 + breath;
}

const SECONDS_PER_UNIT = 0.33;
const QUICK_WORDS = new Set('a an the and or but so if of in on at to for from with by as is it i me my we you he she they this that'.split(' '));
const PAUSE_MIN_GAP = 7;
const PAUSE_LENGTH = 4.5;

function pauseLine(start, end) {
  const step = (end - start) / 3;
  return {
    pause: true,
    start,
    end,
    text: '',
    words: [0, 1, 2].map((i) => ({ text: '●', start: start + i * step, end: start + (i + 1) * step })),
  };
}

/**
 * LRC text -> { lines, wordTimed }.
 * Each line: { start, end, text, words: [{ text, start, end }], pause? }.
 */
export function buildDoc(lrc, durationS = 0) {
  const entries = parseLRC(lrc);
  const lines = [];
  let wordTimed = false;

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e.text) continue;
    const next = entries[i + 1];
    let slotEnd = next ? next.t : durationS > e.t ? Math.min(durationS, e.t + 12) : e.t + 6;
    if (slotEnd <= e.t) slotEnd = e.t + 0.5;
    const slot = slotEnd - e.t;

    let words;
    const stamped = e.stamps && e.stamps.filter((s) => s.text).length > 1 ? e.stamps.filter((s) => s.text) : null;
    if (stamped) {
      wordTimed = true;
      words = [];
      stamped.forEach((s, k) => {
        const following = stamped[k + 1];
        const until = following ? following.t : Math.min(slotEnd, s.t + wordWeight(s.text) * SECONDS_PER_UNIT * 1.6);
        const end = Math.max(until, s.t + 0.05);
        // A stamp usually covers one word; when it covers a few, share its span by syllables.
        const tokens = splitWords(s.text);
        const weights = tokens.map(wordWeight);
        const total = weights.reduce((a, b) => a + b, 0) || 1;
        let acc = 0;
        tokens.forEach((text, j) => {
          const start = s.t + (acc / total) * (end - s.t);
          acc += weights[j];
          words.push({ text, start, end: s.t + (acc / total) * (end - s.t), weight: weights[j] });
        });
      });
    } else {
      const tokens = splitWords(e.text);
      // Little words are sung quickly and the last word of a line is usually held.
      const weights = tokens.map((token, k) => {
        const quick = QUICK_WORDS.has(token.toLowerCase().replace(/[^a-z]/g, '')) ? 0.72 : 1;
        const held = k === tokens.length - 1 && tokens.length > 1 ? 1.3 : 1;
        return wordWeight(token) * quick * held;
      });
      const total = weights.reduce((a, b) => a + b, 0) || 1;
      const natural = total * SECONDS_PER_UNIT + 0.2;
      // Singers mostly fill the slot up to the next line. When the slot is
      // far longer than the words need, it's an instrumental gap: don't crawl.
      // A singer rarely fills a line right up to the next one: leave room for a breath.
      const sung = slot <= natural * 1.7 ? slot * 0.9 : natural * 1.25;
      let acc = 0;
      words = tokens.map((text, k) => {
        const start = e.t + (acc / total) * sung;
        acc += weights[k];
        return { text, start, end: e.t + (acc / total) * sung, weight: weights[k] };
      });
    }
    if (!words.length) continue;
    lines.push({ start: e.t, end: words[words.length - 1].end, text: e.text, words });
  }

  // Three dots count in long silences (intro, instrumental breaks).
  const out = [];
  let prevEnd = 0;
  for (const line of lines) {
    const gap = line.start - prevEnd;
    if (gap >= PAUSE_MIN_GAP) {
      out.push(pauseLine(line.start - Math.min(PAUSE_LENGTH, gap), line.start));
    }
    out.push(line);
    prevEnd = line.end;
  }
  markChorus(out);
  return { lines: out, wordTimed };
}

const plain = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();

/**
 * Flags lines that belong to a chorus. A chorus is a block that comes back:
 * a line counts when its words appear three or more times in the song, or
 * twice with a neighbour that also repeats.
 */
export function markChorus(lines) {
  const sung = lines.filter((l) => !l.pause);
  const keys = sung.map((l) => plain(l.text));
  const count = new Map();
  for (const k of keys) count.set(k, (count.get(k) || 0) + 1);
  const repeats = keys.map((k) => k.length >= 6 && count.get(k) >= 2);
  sung.forEach((line, i) => {
    line.chorus = repeats[i] && (count.get(keys[i]) >= 3 || Boolean(repeats[i - 1]) || Boolean(repeats[i + 1]));
  });
}

/** Index of the line being sung at time t (-1 before the first). */
export function lineAt(lines, t, hint = 0) {
  let i = Math.min(Math.max(hint, 0), lines.length - 1);
  if (i < 0) return -1;
  while (i > 0 && lines[i].start > t) i--;
  while (i < lines.length - 1 && lines[i + 1].start <= t) i++;
  return lines[i].start <= t ? i : -1;
}

// ---------------------------------------------------------------------------
// Ways to name a track when asking for its lyrics.

const NOISE =
  /\b(feat\.?|ft\.?|featuring|with|remaster(ed)?|version|edit|mix|remix|live|mono|stereo|deluxe|bonus|explicit|clean|acoustic|demo|from|soundtrack|anniversary|single|original|radio|instrumental|edition|recorded|session)\b/i;

export function cleanTitle(title) {
  let t = title || '';
  t = t.replace(/\s*[([]([^)\]]*)[)\]]/g, (whole, inner) => (NOISE.test(inner) ? '' : whole));
  const dash = t.search(/\s[-–—]\s/);
  if (dash > 0 && NOISE.test(t.slice(dash))) t = t.slice(0, dash);
  return t.replace(/\s+/g, ' ').trim() || title;
}

export function primaryArtist(artist) {
  const first = (artist || '').split(/\s*(?:,|;|\sfeat\.?\s|\sft\.?\s|\sfeaturing\s|\sx\s|\swith\s)\s*/i)[0];
  return (first || artist || '').trim();
}

/** Most exact first. The backend tries each until one has synced lyrics. */
export function candidates(track) {
  const durationS = track.durationMs ? track.durationMs / 1000 : null;
  const title = (track.title || '').trim();
  const artist = (track.artist || '').trim();
  const album = (track.album || '').trim() || null;
  const simpleTitle = cleanTitle(title);
  const lead = primaryArtist(artist);
  const andSplit = lead.split(/\s&\s/)[0].trim();

  const list = [
    { title, artist, album, durationS },
    { title, artist: lead, album: null, durationS },
    { title: simpleTitle, artist, album: null, durationS },
    { title: simpleTitle, artist: lead, album: null, durationS },
    { title: simpleTitle, artist: andSplit, album: null, durationS },
    // Last resort: ignore the length. Some players report the wrong one, or the
    // previous song's, for a moment after a track change.
    { title: simpleTitle, artist: lead, album: null, durationS: null },
  ];
  const seen = new Set();
  return list.filter((c) => {
    if (!c.title || !c.artist) return false;
    const key = `${c.title}|${c.artist}|${c.album || ''}|${c.durationS === null ? 'any' : ''}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
