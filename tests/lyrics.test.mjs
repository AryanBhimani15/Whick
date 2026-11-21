// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDoc, candidates, cleanTitle, lineAt, parseLRC, primaryArtist } from '../src/js/lyrics.js';
import { glyphFor } from '../src/js/glyphs.js';
import { paletteFromPixels } from '../src/js/palette.js';

const LRC = `[ar: Somebody]
[00:05.00] First line of words here
[00:08.50] Second, shorter
[00:10.00]
[00:30.00][00:40.00] Repeated chorus line
[00:50.123] Last one`;

test('parses timestamps, repeats and blank lines', () => {
  const e = parseLRC(LRC);
  assert.deepEqual(e.map((x) => x.t), [5, 8.5, 10, 30, 40, 50.123]);
  assert.equal(e[2].text, '');
  assert.equal(e[3].text, e[4].text);
});

test('words are in order, inside their line, and never overlap', () => {
  const { lines, wordTimed } = buildDoc(LRC, 60);
  assert.equal(wordTimed, false);
  for (const line of lines) {
    let prev = line.start;
    for (const w of line.words) {
      assert.ok(w.start >= prev - 1e-9, 'starts after the previous word');
      assert.ok(w.end > w.start);
      prev = w.end;
    }
    assert.ok(line.end <= line.start + 12.01);
  }
  for (let i = 1; i < lines.length; i++) assert.ok(lines[i].start >= lines[i - 1].end - 1e-9);
});

test('a blank line ends the one before it', () => {
  const { lines } = buildDoc(LRC, 60);
  const second = lines.find((l) => l.text === 'Second, shorter');
  assert.ok(second.end <= 10);
});

test('long silences get a three-dot count-in that ends on the next line', () => {
  const { lines } = buildDoc(LRC, 60);
  const pauses = lines.filter((l) => l.pause);
  assert.ok(pauses.length >= 1);
  for (const p of pauses) {
    assert.equal(p.words.length, 3);
    const after = lines[lines.indexOf(p) + 1];
    assert.ok(Math.abs(p.end - after.start) < 1e-9);
  }
});

test('long gaps do not stretch a short line across the silence', () => {
  const { lines } = buildDoc('[00:01.00] Hey you\n[00:31.00] Next', 60);
  assert.ok(lines[0].end - lines[0].start < 4);
});

test('real per-word stamps are used when present', () => {
  const { lines, wordTimed } = buildDoc('[00:10.00] <00:10.00> One <00:10.80> two <00:12.00> three\n[00:14.00] End', 30);
  assert.equal(wordTimed, true);
  const sung = lines.find((l) => !l.pause);
  assert.deepEqual(sung.words.map((w) => w.start), [10, 10.8, 12]);
  assert.equal(sung.words[0].end, 10.8);
});

test('lineAt follows the song forwards and after a seek back', () => {
  const { lines } = buildDoc('[00:05.00] a b\n[00:10.00] c d\n[00:15.00] e f', 30);
  assert.equal(lineAt(lines, 1), -1);
  assert.equal(lineAt(lines, 11, 0), 1);
  assert.equal(lineAt(lines, 99, 1), 2);
  assert.equal(lineAt(lines, 6, 2), 0);
});

test('title clean-up keeps real subtitles and drops edition noise', () => {
  assert.equal(cleanTitle('Song Name - Remastered 2011'), 'Song Name');
  assert.equal(cleanTitle('Song Name (feat. Someone)'), 'Song Name');
  assert.equal(cleanTitle('Song Name (Part II)'), 'Song Name (Part II)');
  assert.equal(cleanTitle('Up - Down'), 'Up - Down');
  assert.equal(primaryArtist('Lead Artist, Guest & Other'), 'Lead Artist');
});

test('candidates are unique, most exact first', () => {
  const c = candidates({ title: 'Song (Live)', artist: 'A, B', album: 'Rec', durationMs: 200000 });
  assert.equal(c[0].title, 'Song (Live)');
  assert.equal(c[0].album, 'Rec');
  assert.equal(new Set(c.map((x) => `${x.title}|${x.artist}|${x.album}|${x.durationS}`)).size, c.length);
  // The last one ignores the song's length, for players that report it wrong.
  assert.equal(c.at(-1).durationS, null);
  assert.ok(c.slice(0, -1).every((x) => x.durationS === 200));
  assert.ok(c.some((x) => x.title === 'Song' && x.artist === 'A'));
});

test('glyph lookup handles punctuation, plurals and dropped g', () => {
  assert.equal(glyphFor('Fire,'), '🔥');
  assert.equal(glyphFor("burnin'"), '🔥');
  assert.equal(glyphFor('stars'), '⭐');
  assert.equal(glyphFor('the'), null);
});

test('palette: vivid art sets the highlight hue, grey art keeps the defaults', () => {
  const px = (r, g, b, n) => Array.from({ length: n }, () => [r, g, b, 255]).flat();
  const teal = paletteFromPixels(new Uint8ClampedArray([...px(20, 160, 150, 300), ...px(10, 10, 10, 100)]));
  assert.match(teal.highlight, /^#[0-9A-F]{6}$/);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(teal.highlight.slice(i, i + 2), 16));
  assert.ok(g > r && b > r, 'highlight stays teal');
  const grey = paletteFromPixels(new Uint8ClampedArray(px(120, 120, 120, 400)));
  assert.equal(grey.highlight, '#FFD166');
});

// ---- Cover style ------------------------------------------------------------
test('a block that comes back is a chorus; one-off lines are not', () => {
  const lrc = ['verse one goes here', 'hook line number one', 'hook line number two', 'verse two is new', 'hook line number one', 'hook line number two']
    .map((text, i) => `[00:${String(i * 4 + 1).padStart(2, '0')}.00] ${text}`)
    .join('\n');
  const { lines } = buildDoc(lrc, 40);
  assert.deepEqual(lines.filter((l) => !l.pause).map((l) => l.chorus), [false, true, true, false, true, true]);
});

test('every word carries a weight, used to spot held notes', () => {
  const { lines } = buildDoc('[00:01.00] hello there world', 10);
  assert.ok(lines.every((l) => l.pause || l.words.every((w) => w.weight > 0)));
});

// ---- moving covers ------------------------------------------------------------
import { findMotionCover } from '../src/js/motioncover.js';

test('a moving cover matches by album, or by artist plus a listed title', () => {
  const covers = [{ file: 'x.mp4', album: 'Some & Album', artist: 'The Artist', tracks: ['First Song', 'Stay'] }];
  const hit = (t) => findMotionCover(t, covers)?.file ?? null;
  assert.equal(hit({ title: 'Anything', artist: 'Whoever', album: 'some and album (Deluxe)' }), 'x.mp4');
  assert.equal(hit({ title: 'First Song (feat. Guest)', artist: 'The Artist, Guest', album: '' }), 'x.mp4');
  // Same title by someone else, or another song by the same artist: no.
  assert.equal(hit({ title: 'Stay', artist: 'Another Act', album: '' }), null);
  assert.equal(hit({ title: 'Other Song', artist: 'The Artist', album: 'Different' }), null);
  assert.equal(hit(null), null);
});

// ---- Cover words -------------------------------------------------------------
import { groupWords } from '../src/js/coverwords.js';

test('quick words are shown together; slow words stand alone', () => {
  const word = (text, start, end) => ({ text, start, end });
  const lines = [
    { words: [word('in', 0, 0.12), word('my', 0.12, 0.25), word('van', 0.25, 0.45), word('though', 0.45, 1.4), word('slowly', 1.4, 2.4)] },
    { pause: true, words: [word('●', 3, 4)] },
    { words: [word('next', 5, 5.1), word('line', 5.1, 6)] },
  ];
  const items = groupWords(lines);
  assert.deepEqual(items.map((i) => i.text), ['in my van', 'though', 'slowly', 'next line']);
  // Groups never reach across lines, and keep the first word's start and the last word's end.
  assert.equal(items[0].start, 0);
  assert.equal(items[0].end, 0.45);
  for (const item of items) assert.ok(item.size >= 0.8 && item.size <= 1.08, 'sizes stay close together');
  // Each item knows its line, so nothing from the next line is shown early.
  assert.deepEqual(items.map((i) => i.line), [0, 0, 0, 1]);
});
