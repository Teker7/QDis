'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const I18n = require('../i18n.js');

function readUnicodeSet(fontPath) {
  const font = fs.readFileSync(fontPath);
  const tableCount = font.readUInt16BE(4);
  let cmapOffset = -1;
  for (let i = 0; i < tableCount; i += 1) {
    const record = 12 + i * 16;
    if (font.toString('ascii', record, record + 4) === 'cmap') {
      cmapOffset = font.readUInt32BE(record + 8);
      break;
    }
  }
  if (cmapOffset < 0) throw new Error('cmap table not found');

  const codepoints = new Set();
  const subtableCount = font.readUInt16BE(cmapOffset + 2);
  for (let i = 0; i < subtableCount; i += 1) {
    const record = cmapOffset + 4 + i * 8;
    const subtable = cmapOffset + font.readUInt32BE(record + 4);
    if (font.readUInt16BE(subtable) !== 4) continue;
    const segmentCount = font.readUInt16BE(subtable + 6) / 2;
    const endBase = subtable + 14;
    const startBase = endBase + segmentCount * 2 + 2;
    const deltaBase = startBase + segmentCount * 2;
    const rangeBase = deltaBase + segmentCount * 2;
    for (let segment = 0; segment < segmentCount; segment += 1) {
      const end = font.readUInt16BE(endBase + segment * 2);
      const start = font.readUInt16BE(startBase + segment * 2);
      const delta = font.readInt16BE(deltaBase + segment * 2);
      const rangeOffset = font.readUInt16BE(rangeBase + segment * 2);
      if (start === 0xffff) continue;
      for (let codepoint = start; codepoint <= end; codepoint += 1) {
        let glyph;
        if (rangeOffset === 0) {
          glyph = (codepoint + delta) & 0xffff;
        } else {
          const address = rangeBase + segment * 2 + rangeOffset + (codepoint - start) * 2;
          const raw = font.readUInt16BE(address);
          glyph = raw ? (raw + delta) & 0xffff : 0;
        }
        if (glyph) codepoints.add(codepoint);
      }
    }
  }
  if (codepoints.size === 0) throw new Error('no Unicode cmap coverage found');
  return codepoints;
}

test('Unbounded covers the letters and symbols used by every supported language', () => {
  const covered = readUnicodeSet(path.join(ROOT, 'fonts', 'unbounded-variable.ttf'));
  const strings = [];
  for (const [language, table] of Object.entries(I18n.STRINGS)) {
    for (const [key, value] of Object.entries(table)) {
      strings.push({ source: language + '.' + key, text: value });
    }
  }
  const popupHtml = fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');
  for (const match of popupHtml.matchAll(/>([^<>]+)</g)) {
    if (match[1].trim()) strings.push({ source: 'popup.html', text: match[1] });
  }
  strings.push({ source: 'ui', text: 'YouTube QDis AUTO EN DE ES PT FR PL UK 0123456789%' });

  // U+22EE (vertical ellipsis in the YouTube menu symbol «⋮») intentionally
  // falls back to the system font; it is not a letter of any language.
  const fallbackOnly = new Set(['⋮']);
  const missing = new Map();
  for (const entry of strings) {
    for (const character of entry.text) {
      const codepoint = character.codePointAt(0);
      if (codepoint < 0x20 || fallbackOnly.has(character)) continue;
      if (!covered.has(codepoint)) {
        if (!missing.has(character)) missing.set(character, new Set());
        missing.get(character).add(entry.source);
      }
    }
  }
  assert.deepEqual(
    Array.from(missing.keys()),
    [],
    'Unbounded is missing UI characters: ' +
      Array.from(missing, ([character, sources]) => JSON.stringify(character) + ' in ' + Array.from(sources).slice(0, 4).join(', ')).join('; ')
  );
});
