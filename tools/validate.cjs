#!/usr/bin/env node
/*
 * Preflight-проверка проекта перед сборкой и тестами.
 *
 * Проверяет то, что раньше ломалось незаметно: существование файлов из
 * manifest.json и build.ps1, лимиты Chrome для названия/описания расширения,
 * полноту _locales и i18n.js, совпадение версии в попапе и манифесте.
 *
 * Зависимостей нет: только Node.js и стандартная библиотека.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_ROOT = path.resolve(__dirname, '..');
const DESCRIPTION_LIMIT = 132;
const NAME_LIMIT = 75;

function readText(root, relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function readJson(root, relativePath) {
  return JSON.parse(readText(root, relativePath));
}

function validateProject(root) {
  root = root || DEFAULT_ROOT;
  const errors = [];

  function fail(message) {
    errors.push(message);
  }

  function requireFile(relativePath, source) {
    if (!relativePath) return;
    const absolute = path.join(root, relativePath);
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
      fail(source + ': файл не найден — ' + relativePath);
    }
  }

  let manifest;
  try {
    manifest = readJson(root, 'manifest.json');
  } catch (error) {
    return { ok: false, version: '', errors: ['manifest.json не читается: ' + error.message] };
  }

  if (!/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(String(manifest.version || ''))) {
    fail('manifest.json: некорректная версия "' + manifest.version + '"');
  }

  requireFile('THIRD_PARTY_NOTICES.md', 'third-party notices');
  requireFile('LICENSE', 'project license');
  requireFile('fonts/OFL-Manrope.txt', 'third-party notices');
  requireFile('fonts/OFL-Unbounded.txt', 'third-party notices');

  // Все файлы, на которые ссылается манифест.
  Object.values(manifest.icons || {}).forEach(function (file) {
    requireFile(file, 'manifest.icons');
  });
  const action = manifest.action || {};
  Object.values(action.default_icon || {}).forEach(function (file) {
    requireFile(file, 'manifest.action.default_icon');
  });
  requireFile(action.default_popup, 'manifest.action.default_popup');
  (manifest.content_scripts || []).forEach(function (entry, index) {
    (entry.js || []).forEach(function (file) {
      requireFile(file, 'manifest.content_scripts[' + index + '].js');
    });
    (entry.css || []).forEach(function (file) {
      requireFile(file, 'manifest.content_scripts[' + index + '].css');
    });
  });
  (manifest.web_accessible_resources || []).forEach(function (entry, index) {
    (entry.resources || []).forEach(function (file) {
      requireFile(file, 'manifest.web_accessible_resources[' + index + ']');
    });
  });
  if (!manifest.default_locale) {
    fail('manifest.json: не указан default_locale');
  } else if (!fs.existsSync(path.join(root, '_locales', manifest.default_locale, 'messages.json'))) {
    fail('manifest.json: для default_locale "' + manifest.default_locale + '" нет _locales');
  }

  // Все ключи __MSG_* должны быть определены во всех локалях.
  const messageKeys = new Set();
  (function collectMessages(value) {
    if (typeof value === 'string') {
      const match = /^__MSG_([A-Za-z0-9_]+)__$/.exec(value);
      if (match) messageKeys.add(match[1]);
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach(collectMessages);
    }
  })(manifest);

  const localesDir = path.join(root, '_locales');
  const localeNames = fs.existsSync(localesDir)
    ? fs
        .readdirSync(localesDir, { withFileTypes: true })
        .filter(function (entry) {
          return entry.isDirectory();
        })
        .map(function (entry) {
          return entry.name;
        })
        .sort()
    : [];
  if (localeNames.length === 0) fail('_locales: каталоги локалей не найдены');

  for (const locale of localeNames) {
    const relative = '_locales/' + locale + '/messages.json';
    let messages;
    try {
      messages = readJson(root, relative);
    } catch (error) {
      fail(relative + ': JSON не читается — ' + error.message);
      continue;
    }
    for (const key of messageKeys) {
      const entry = messages[key];
      if (!entry || typeof entry.message !== 'string' || !entry.message.trim()) {
        fail(relative + ': отсутствует или пуст ключ ' + key);
      }
    }
    for (const key of ['extName', 'extDescription']) {
      const entry = messages[key];
      if (entry && typeof entry.message === 'string') {
        const limit = key === 'extName' ? NAME_LIMIT : DESCRIPTION_LIMIT;
        if (entry.message.length > limit) {
          fail(
            relative + ': ' + key + ' длиннее ' + limit + ' символов (' + entry.message.length + ')'
          );
        }
      }
    }
  }

  // Список файлов, которые tools/build.ps1 обязан скопировать.
  let buildSource = '';
  try {
    buildSource = readText(root, 'tools/build.ps1');
  } catch (error) {
    fail('tools/build.ps1 не читается: ' + error.message);
  }
  if (buildSource) {
    const block = /\$files\s*=\s*@\(([\s\S]*?)\)/.exec(buildSource);
    if (!block) {
      fail('tools/build.ps1: не найден список $files');
    } else {
      const listed = Array.from(block[1].matchAll(/'([^']+)'/g), function (match) {
        return match[1];
      });
      if (listed.length === 0) fail('tools/build.ps1: список $files пуст');
      if (!listed.includes('THIRD_PARTY_NOTICES.md')) {
        fail('tools/build.ps1: THIRD_PARTY_NOTICES.md не попадает в распространяемый пакет');
      }
      listed.forEach(function (file) {
        requireFile(file, 'tools/build.ps1 $files');
      });
    }
  }

  // Версия в попапе должна совпадать с манифестом (запасной текст до boot).
  try {
    const popupHtml = readText(root, 'popup.html');
    const versionMatch = /id="version"[^>]*>([^<]+)</.exec(popupHtml);
    if (!versionMatch) {
      fail('popup.html: не найден запасной номер версии (#version)');
    } else if (versionMatch[1].trim() !== String(manifest.version)) {
      fail(
        'popup.html: версия "' +
          versionMatch[1].trim() +
          '" не совпадает с manifest.json "' +
          manifest.version +
          '"'
      );
    }

    // Ключи data-i18n / data-i18n-aria должны существовать в i18n.js.
    let I18n;
    try {
      I18n = require(path.join(root, 'i18n.js'));
    } catch (error) {
      fail('i18n.js не загружается: ' + error.message);
    }
    if (I18n) {
      const reference = Object.keys(I18n.STRINGS.ru || {});
      for (const lang of Object.keys(I18n.STRINGS)) {
        const keys = Object.keys(I18n.STRINGS[lang]).sort();
        if (keys.join('\n') !== reference.slice().sort().join('\n')) {
          fail('i18n.js: набор ключей ' + lang + ' отличается от ru');
        }
        for (const key of keys) {
          if (typeof I18n.STRINGS[lang][key] !== 'string' || !I18n.STRINGS[lang][key].trim()) {
            fail('i18n.js: пустое значение ' + lang + '.' + key);
          }
        }
      }
      for (const match of popupHtml.matchAll(/data-i18n(?:-aria)?="([^"]+)"/g)) {
        if (!Object.prototype.hasOwnProperty.call(I18n.STRINGS.ru, match[1])) {
          fail('popup.html: ключ локализации отсутствует в i18n.js — ' + match[1]);
        }
      }
      const i18nLanguages = Object.keys(I18n.STRINGS)
        .sort()
        .join(',');
      if (i18nLanguages !== localeNames.join(',')) {
        fail(
          'i18n.js и _locales: разные наборы языков (' +
            i18nLanguages +
            ' vs ' +
            localeNames.join(',') +
            ')'
        );
      }
    }
  } catch (error) {
    fail('popup.html не читается: ' + error.message);
  }

  // package.json (если появится) должен держать ту же версию.
  if (fs.existsSync(path.join(root, 'package.json'))) {
    try {
      const pkg = readJson(root, 'package.json');
      if (pkg.version && String(pkg.version) !== String(manifest.version)) {
        fail('package.json: версия "' + pkg.version + '" не совпадает с manifest.json');
      }
    } catch (error) {
      fail('package.json не читается: ' + error.message);
    }
  }

  return { ok: errors.length === 0, version: String(manifest.version), errors };
}

if (require.main === module) {
  const result = validateProject();
  if (!result.ok) {
    console.error('Preflight-проверка не пройдена:');
    result.errors.forEach(function (error) {
      console.error('  - ' + error);
    });
    process.exitCode = 1;
  } else {
    console.log('Preflight-проверка пройдена (версия ' + result.version + ').');
  }
}

module.exports = { validateProject, DESCRIPTION_LIMIT, NAME_LIMIT };
