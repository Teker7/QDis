'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { validateProject } = require('../tools/validate.cjs');

const ROOT = path.join(__dirname, '..');

function write(root, relativePath, content) {
  const target = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function makeValidFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qdis-validate-'));
  write(
    root,
    'manifest.json',
    JSON.stringify(
      {
        manifest_version: 3,
        name: '__MSG_extName__',
        version: '1.0.0',
        description: '__MSG_extDescription__',
        default_locale: 'en',
        icons: { 16: 'icon.png' },
        action: { default_popup: 'popup.html' },
        content_scripts: [{ matches: ['https://www.youtube.com/*'], js: ['content.js'] }],
        web_accessible_resources: [{ resources: ['sound.mp3'], matches: ['https://www.youtube.com/*'] }]
      },
      null,
      2
    )
  );
  write(root, 'icon.png', 'icon');
  write(root, 'content.js', 'console.log("ok");\n');
  write(root, 'sound.mp3', 'sound');
  write(root, 'LICENSE', 'MIT License\n');
  write(root, 'THIRD_PARTY_NOTICES.md', 'Third-party notices.\n');
  write(root, 'fonts/OFL-Manrope.txt', 'OFL\n');
  write(root, 'fonts/OFL-Unbounded.txt', 'OFL\n');
  write(
    root,
    'popup.html',
    '<!doctype html><html><body><strong id="version">1.0.0</strong></body></html>\n'
  );
  write(
    root,
    'i18n.js',
    "'use strict';\nmodule.exports = { STRINGS: { en: { popupDocTitle: 'Title' }, ru: { popupDocTitle: 'Заголовок' } } };\n"
  );
  write(
    root,
    '_locales/en/messages.json',
    JSON.stringify({
      extName: { message: 'Test extension' },
      extDescription: { message: 'Short description.' }
    })
  );
  write(
    root,
    '_locales/ru/messages.json',
    JSON.stringify({
      extName: { message: 'Тестовое расширение' },
      extDescription: { message: 'Короткое описание.' }
    })
  );
  write(
    root,
    'tools/build.ps1',
    "$files = @(\n  'content.js'\n  'LICENSE'\n  'THIRD_PARTY_NOTICES.md'\n)\n"
  );
  return root;
}

test('preflight validation passes for the current project', () => {
  const result = validateProject(ROOT);
  assert.equal(result.ok, true, result.errors.join('\n'));
});

test('localized extension descriptions fit the Chrome 132-character limit', () => {
  const localeRoot = path.join(ROOT, '_locales');
  const locales = fs
    .readdirSync(localeRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  assert.equal(locales.length, 8);
  for (const locale of locales) {
    const messages = JSON.parse(
      fs.readFileSync(path.join(localeRoot, locale, 'messages.json'), 'utf8')
    );
    assert.ok(messages.extName.message.length <= 75, locale + ' extName');
    assert.ok(
      messages.extDescription.message.length <= 132,
      locale + ' extDescription: ' + messages.extDescription.message.length
    );
  }
});

test('preflight rejects a missing resource, an overlong description and a stale version', () => {
  const root = makeValidFixture();
  try {
    assert.equal(validateProject(root).ok, true, validateProject(root).errors.join('\n'));

    fs.rmSync(path.join(root, 'sound.mp3'));
    let result = validateProject(root);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((message) => message.includes('sound.mp3')), result.errors.join('\n'));
    write(root, 'sound.mp3', 'sound');

    write(
      root,
      '_locales/en/messages.json',
      JSON.stringify({
        extName: { message: 'Test extension' },
        extDescription: { message: 'x'.repeat(133) }
      })
    );
    result = validateProject(root);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((message) => message.includes('132')), result.errors.join('\n'));
    write(
      root,
      '_locales/en/messages.json',
      JSON.stringify({
        extName: { message: 'Test extension' },
        extDescription: { message: 'Short description.' }
      })
    );

    write(root, 'popup.html', '<!doctype html><html><body><strong id="version">0.9.0</strong></body></html>\n');
    result = validateProject(root);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((message) => message.includes('popup.html')), result.errors.join('\n'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the retired mocha/splash/pee code is gone from the shipped runtime', () => {
  const files = ['manifest.json', 'content.js', 'bridge.js', 'i18n.js', 'popup.js', 'tools/build.ps1'];
  for (const file of files) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8').toLowerCase();
    assert.equal(source.includes('mocha'), false, file + ' still mentions mocha');
    assert.equal(source.includes('playsplashanimation'), false, file + ' still has splash code');
    assert.equal(source.includes('playpeeanimation'), false, file + ' still has pee code');
  }
});

test('project license and third-party notices cover MIT, Unbounded, Manrope, poop.mp3 and Material icons', () => {
  const license = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8');
  assert.ok(license.includes('MIT License'));
  assert.ok(license.includes('Copyright (c) 2026 QDis contributors'));
  assert.ok(license.includes('THE SOFTWARE IS PROVIDED "AS IS"'));
  const notice = fs.readFileSync(path.join(ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8');
  for (const expected of [
    'MIT License',
    'Unbounded',
    'The Unbounded Project Authors',
    'https://github.com/googlefonts/unbounded',
    'Manrope',
    'The Manrope Project Authors',
    'https://github.com/googlefonts/manrope',
    'Breviceps',
    'https://freesound.org/people/Breviceps/',
    'Creative Commons CC0 1.0 Universal',
    'https://creativecommons.org/publicdomain/zero/1.0/legalcode',
    'SIL OPEN FONT LICENSE Version 1.1',
    'Statement of Purpose',
    '4. Limitations and Disclaimers.',
    'Material Design',
    'Google LLC',
    'https://github.com/google/material-design-icons',
    'Apache License',
    'Version 2.0, January 2004',
    'http://www.apache.org/licenses/LICENSE-2.0',
    'icons/',
    'ChatGPT ImageGen',
    'OpenAI'
  ]) {
    assert.ok(notice.includes(expected), 'THIRD_PARTY_NOTICES.md is missing: ' + expected);
  }
});

test('the internal note stays in the repository and contains only Morse separators', () => {
  const note = fs.readFileSync(path.join(ROOT, 'DO_NOT_OPEN_01.md'), 'utf8');
  assert.ok(note.trim().length > 0);
  assert.match(note, /^[.\-\s/]+$/);
});
