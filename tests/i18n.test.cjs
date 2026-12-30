'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const I18n = require('../i18n.js');

const EXPECTED = ['en', 'de', 'es', 'pt', 'fr', 'pl', 'uk'];

test('the seven requested languages are supported', () => {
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

test('detectLanguageFromHeader reads Accept-Language values, ordered by q', () => {
  assert.equal(I18n.detectLanguageFromHeader('de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7'), 'de');
  assert.equal(I18n.detectLanguageFromHeader('en-US,en;q=0.9'), 'en');
  assert.equal(I18n.detectLanguageFromHeader('zh-CN,zh;q=0.9,es-ES;q=0.8'), 'es');
  assert.equal(I18n.detectLanguageFromHeader('fr-CA;q=0.5,en;q=0.9'), 'en');
  // q=0 means "not acceptable": skip it.
  assert.equal(I18n.detectLanguageFromHeader('uk;q=0,pl;q=0.8'), 'pl');
  assert.equal(I18n.detectLanguageFromHeader('ja,zh;q=0.9'), '');
  assert.equal(I18n.detectLanguageFromHeader(''), '');
  assert.equal(I18n.detectLanguageFromHeader(null), '');
  assert.equal(I18n.detectLanguageFromHeader('*'), '');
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
