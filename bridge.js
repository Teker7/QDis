/*
 * Isolated-world content script (i18n.js is loaded right before it).
 *
 * content.js runs in the MAIN world (it needs window.ytcfg and the page's
 * cookies), so it cannot call chrome.* directly. This bridge mirrors the
 * animation and the language setting chosen in the extension popup
 * (chrome.storage.local) into localStorage of youtube.com, which content.js
 * reads.
 *
 * Language: the setting is "auto" (follow the browser's preferred languages,
 * unsupported -> English) or an explicit 2-letter code. The resolved code is
 * stored in chrome.storage.local as `detectedLanguage` so the extension menu
 * shows the same language as the YouTube item: Chrome may report only the
 * browser UI language in an extension page's navigator.languages.
 */
(function () {
  'use strict';

  if (window.__ytdlAnimationBridgeLoaded) return;
  window.__ytdlAnimationBridgeLoaded = true;

  var STORAGE_KEY = 'animationId';
  var LOCAL_KEY = 'ytdl-dislike-animation';
  var DEFAULT_ID = 'poop';
  var KNOWN_IDS = ['poop', 'none'];

  var SOUND_VOLUME_KEY = 'soundVolume';
  var DEFAULT_VOLUME = 50;
  var soundVolume = DEFAULT_VOLUME;

  var LANGUAGE_SETTING_KEY = 'language';
  var LANGUAGE_LOCAL_KEY = 'ytdl-dislike-language';
  var LANGUAGE_DETECTED_KEY = 'detectedLanguage';
  var LANGUAGE_RE = /^[a-z]{2}$/;
  var AUTO = 'auto';

  var i18n = window.__ytdlI18n || null;

  function normalizeVolume(value, fallback) {
    if (fallback === undefined) fallback = DEFAULT_VOLUME;
    var number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof number !== 'number' || !isFinite(number)) return fallback;
    return Math.max(0, Math.min(100, Math.round(number)));
  }

  function apply(id) {
    if (KNOWN_IDS.indexOf(id) === -1) id = DEFAULT_ID;
    try {
      window.localStorage.setItem(LOCAL_KEY, id);
    } catch (_) {
      /* storage can be unavailable on some YouTube pages */
    }
  }

  function browserLanguages() {
    try {
      if (typeof navigator !== 'undefined' && navigator.languages && navigator.languages.length) {
        return Array.prototype.slice.call(navigator.languages);
      }
      if (typeof navigator !== 'undefined' && navigator.language) return [navigator.language];
    } catch (_) {
      /* ignore */
    }
    return [];
  }

  // "auto" or a supported 2-letter code; anything else becomes "auto".
  function normalizeSetting(value) {
    if (value === AUTO) return AUTO;
    if (typeof value === 'string' && LANGUAGE_RE.test(value)) {
      if (!i18n || i18n.SUPPORTED.indexOf(value) !== -1) return value;
    }
    return AUTO;
  }

  // The concrete language for this page: an explicit choice wins, otherwise
  // the browser's preferred languages (unsupported -> English).
  function resolveSetting(setting) {
    if (!i18n) return setting === AUTO ? 'en' : setting;
    return i18n.resolveLanguage(setting, browserLanguages());
  }

  function saveDetected(code) {
    if (!LANGUAGE_RE.test(code)) return;
    try {
      var payload = {};
      payload[LANGUAGE_DETECTED_KEY] = code;
      chrome.storage.local.set(payload, function () {
        void chrome.runtime.lastError;
      });
    } catch (_) {
      /* ignore */
    }
  }

  function announce() {
    try {
      window.dispatchEvent(new CustomEvent('ytdl-language-changed'));
    } catch (_) {
      /* ignore */
    }
  }

  // Mirrors the language setting into localStorage (content.js reads it) and
  // publishes the resolved language for the popup.
  function applyLanguageSetting(value) {
    var setting = normalizeSetting(value);
    try {
      window.localStorage.setItem(LANGUAGE_LOCAL_KEY, setting);
    } catch (_) {
      /* ignore */
    }
    saveDetected(resolveSetting(setting));
    announce();
  }

  // content.js posts the language it resolved for this page; keep it for the
  // popup (the setting itself is never changed from here).
  function rememberDetected(lang) {
    if (typeof lang !== 'string' || !LANGUAGE_RE.test(lang)) return;
    saveDetected(lang);
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    var data = event.data;
    if (!data || data.type !== 'ytdl-language-detected') return;
    rememberDetected(data.language);
  });

  try {
    chrome.storage.local.get(
      { animationId: DEFAULT_ID, language: AUTO, soundVolume: DEFAULT_VOLUME, soundLastVolume: 0 },
      function (items) {
        var stored = items || {};
        apply(stored.animationId ? stored.animationId : DEFAULT_ID);
        applyLanguageSetting(stored.language ? stored.language : AUTO);
        soundVolume = normalizeVolume(stored.soundVolume);
        var lastVolume = normalizeVolume(stored.soundLastVolume, 0);
        // Zero without a remembered non-zero volume is a broken state, not a
        // deliberate mute.
        if (soundVolume <= 0 && lastVolume <= 0) soundVolume = DEFAULT_VOLUME;
      }
    );
  } catch (_) {
    /* ignore */
  }

  try {
    chrome.storage.onChanged.addListener(function (changes, areaName) {
      if (areaName !== 'local') return;
      if (changes[STORAGE_KEY]) apply(changes[STORAGE_KEY].newValue);
      if (changes[LANGUAGE_SETTING_KEY]) applyLanguageSetting(changes[LANGUAGE_SETTING_KEY].newValue);
      if (changes[SOUND_VOLUME_KEY]) soundVolume = normalizeVolume(changes[SOUND_VOLUME_KEY].newValue);
    });
  } catch (_) {
    /* ignore */
  }

  // Sound effects for the animations. content.js runs in the MAIN world and
  // cannot load chrome-extension:// files, so it dispatches a DOM event and we
  // play the bundled file here. A failed play() (e.g. missing user gesture /
  // autoplay policy) is ignored: the animation still works.
  function playBundledSound(file) {
    try {
      if (soundVolume <= 0) return;
      var audio = new Audio(chrome.runtime.getURL(file));
      audio.volume = soundVolume / 100;
      var played = audio.play();
      if (played && typeof played.catch === 'function') played.catch(function () {});
    } catch (_) {
      /* ignore */
    }
  }
  window.addEventListener('ytdl-play-poop-sound', function () {
    playBundledSound('poop.mp3');
  });
  window.addEventListener('ytdl-play-mocha-sound', function () {
    playBundledSound('mocha.mp3');
  });
})();
