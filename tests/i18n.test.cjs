'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const I18n = require('../i18n.js');

const EXPECTED = ['en', 'de', 'es', 'pt', 'fr', 'pl', 'uk', '01'];

function binaryOf(text) {
  return Array.from(Buffer.from(text, 'utf8'))
    .map((byte) => byte.toString(2).padStart(8, '0'))
    .join(' ');
}

test('the supported languages include 01', () => {
  assert.deepEqual(I18n.SUPPORTED, EXPECTED);
  assert.equal(I18n.FALLBACK, 'en');
});

test('every language has every key and no empty strings', () => {
  const keys = Object.keys(I18n.STRINGS.ru);
  for (const lang of Object.keys(I18n.STRINGS)) {
    assert.deepEqual(
      Object.keys(I18n.STRINGS[lang]).sort(),
      keys.slice().sort(),
      'keys of ' + lang + ' differ from ru'
    );
    for (const key of keys) {
      const value = I18n.STRINGS[lang][key];
      assert.equal(typeof value, 'string', lang + '.' + key + ' must be a string');
      assert.ok(value.trim().length > 0, lang + '.' + key + ' must not be empty');
    }
  }
});

test('normalizeLanguage understands BCP 47 tags and rejects unknown ones', () => {
  assert.equal(I18n.normalizeLanguage('en'), 'en');
  assert.equal(I18n.normalizeLanguage('en-US'), 'en');
  assert.equal(I18n.normalizeLanguage('EN_us'), 'en');
  assert.equal(I18n.normalizeLanguage('de-AT'), 'de');
  assert.equal(I18n.normalizeLanguage('pt-BR'), 'pt');
  assert.equal(I18n.normalizeLanguage('fr-CA'), 'fr');
  assert.equal(I18n.normalizeLanguage('uk-UA'), 'uk');
  assert.equal(I18n.normalizeLanguage('ru-RU'), 'ru');
  assert.equal(I18n.normalizeLanguage('01'), '01');
  assert.equal(I18n.normalizeLanguage('zh-CN'), '');
  assert.equal(I18n.normalizeLanguage(''), '');
  assert.equal(I18n.normalizeLanguage(null), '');
  assert.equal(I18n.normalizeLanguage(42), '');
});

test('detectLanguage follows the browser preference list and falls back to English', () => {
  assert.equal(I18n.detectLanguage(['de-DE', 'en-US', 'en']), 'de');
  assert.equal(I18n.detectLanguage(['zh-CN', 'es-ES']), 'es');
  assert.equal(I18n.detectLanguage(['pl']), 'pl');
  assert.equal(I18n.detectLanguage(['uk']), 'uk');
  assert.equal(I18n.detectLanguage(['ru-RU', 'en']), 'ru');
  assert.equal(I18n.detectLanguage(['zh-CN', 'ja']), 'en');
  assert.equal(I18n.detectLanguage('fr-FR'), 'fr');
  assert.equal(I18n.detectLanguage([]), 'en');
  assert.equal(I18n.detectLanguage(undefined), 'en');
  assert.equal(I18n.detectLanguage(null), 'en');
});

test('translate returns the language string, falling back to English and to the key', () => {
  assert.equal(I18n.translate('en', 'menuDislike'), 'Dislike');
  assert.equal(I18n.translate('de', 'toastDisliked'), 'Dislike gesetzt.');
  assert.equal(I18n.translate('ru', 'menuDislike'), 'Дизлайк');
  assert.equal(I18n.translate('zh', 'menuDislike'), 'Dislike');
  assert.equal(I18n.translate('en', 'no_such_key'), 'no_such_key');
  const en = I18n.translate('en', 'menuRemove');
  const de = I18n.translate('de', 'menuRemove');
  const uk = I18n.translate('uk', 'menuRemove');
  assert.notEqual(en, 'Убрать дизлайк');
  assert.notEqual(de, 'Убрать дизлайк');
  assert.notEqual(uk, 'Убрать дизлайк');
});

test('01 translates to the UTF-8 binary form of the regular localized string', () => {
  assert.equal(I18n.translate('01', 'menuDislike'), binaryOf('Dislike'));
  assert.equal(I18n.translate('01', 'popupSubtitle'), binaryOf('Extension for YouTube'));
  assert.equal(I18n.translate('01', 'no_such_key'), binaryOf('no_such_key'));
  for (const key of Object.keys(I18n.STRINGS.en)) {
    assert.equal(I18n.translate('01', key), binaryOf(I18n.translate('en', key)), key);
  }
});

test('encodeBinary handles ASCII, Cyrillic, special characters and long strings', () => {
  assert.equal(I18n.encodeBinary(''), '');
  assert.equal(I18n.encodeBinary('A'), '01000001');
  assert.equal(I18n.encodeBinary('Hi!'), '01001000 01101001 00100001');
  assert.equal(I18n.encodeBinary('Дизлайк'), binaryOf('Дизлайк'));
  assert.equal(I18n.encodeBinary('Привет, мир!'), binaryOf('Привет, мир!'));
  assert.equal(I18n.encodeBinary('«…» — “⋮” №✓ 😀'), binaryOf('«…» — “⋮” №✓ 😀'));
  const long = 'Дизлайк из меню ролика '.repeat(200);
  const encoded = I18n.encodeBinary(long);
  assert.equal(encoded, binaryOf(long));
  assert.equal(encoded.split(' ').length, Buffer.byteLength(long, 'utf8'));
  assert.ok(encoded.split(' ').every((byte) => /^[01]{8}$/.test(byte)));
});
