/*
 * Extension popup (the icon in the top-right corner of the browser).
 * Two tabs: «Эффекты» (pick which animation plays on the video preview after a
 * dislike is set from YouTube's "⋮" menu) and «О расширении» (short info).
 *
 * The animation choice is stored in chrome.storage.local and mirrored to
 * youtube.com by bridge.js. The language is automatic by default (follows the
 * browser's preferred languages); the small picker in the top-right corner of
 * the header forces one of the supported languages. The choice is stored under
 * `language` ("auto" or a 2-letter code).
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'animationId';
  var LANGUAGE_KEY = 'language';
  var SOUND_VOLUME_KEY = 'soundVolume';
  var SOUND_LAST_VOLUME_KEY = 'soundLastVolume';
  // The language resolved on a YouTube page (written by bridge.js). Chrome may
  // report only the browser UI language in an extension page, so this value
  // keeps the popup in sync with the page while the setting is "auto".
  var DETECTED_KEY = 'detectedLanguage';
  var DEFAULT_ID = 'none';
  var DEFAULT_VOLUME = 50;
  var AUTO = 'auto';

  var I18n = (typeof window !== 'undefined' && window.__ytdlI18n) || null;
  var FALLBACK = I18n ? I18n.FALLBACK : 'en';
  var SUPPORTED = (I18n && I18n.SUPPORTED) || ['en', 'de', 'es', 'pt', 'fr', 'pl', 'uk', '01'];
  var LANGUAGE_CODES = (I18n && I18n.LANGUAGE_CODES) || {};
  var LANGUAGE_NAMES = (I18n && I18n.LANGUAGE_NAMES) || {};

  // Two cards side by side: the poop animation and "no animation". Add a new
  // effect by appending an entry here and implementing its id in content.js
  // and bridge.js (KNOWN_IDS).
  // `nameKey` is the card label (localized); `title` is the Russian tooltip
  // used only if a translation key is missing.
  var ANIMATIONS = [
    {
      id: 'poop',
      image: 'icons/card-poop.png',
      nameKey: 'popupNamePoop',
      titleKey: 'popupTitlePoop',
      title: 'Какашка падает на превью',
      name: 'Какашка'
    },
    {
      id: 'none',
      image: 'icons/card-none.png',
      nameKey: 'popupNameNone',
      titleKey: 'popupTitleNone',
      title: 'Без анимации',
      name: 'Без анимации'
    }
  ];

  var optionsEl = document.getElementById('options');
  var langButton = document.getElementById('lang-button');
  var langCurrent = document.getElementById('lang-current');
  var langMenu = document.getElementById('lang-menu');
  var soundToggle = document.getElementById('sound-toggle');
  var soundIcon = document.getElementById('sound-icon');
  var soundSlider = document.getElementById('sound-volume');
  var soundValue = document.getElementById('sound-value');
  var selectedId = DEFAULT_ID;
  var soundVolume = DEFAULT_VOLUME;
  var soundLastVolume = DEFAULT_VOLUME;
  var languageSetting = AUTO;
  var detectedLanguage = '';
  var currentLanguage = FALLBACK;

  function t(key) {
    if (I18n) return I18n.translate(currentLanguage, key);
    return '';
  }

  function findAnimation(id) {
    for (var i = 0; i < ANIMATIONS.length; i += 1) {
      if (ANIMATIONS[i].id === id) return ANIMATIONS[i];
    }
    return null;
  }

  function isKnown(id) {
    return Boolean(findAnimation(id));
  }

  function buildOption(anim) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'option';
    button.setAttribute('data-anim-id', anim.id);
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', 'false');

    var top = document.createElement('span');
    top.className = 'option-top';

    var icon = document.createElement('span');
    icon.className = 'option-icon';
    if (anim.image) {
      var img = document.createElement('img');
      img.src = anim.image;
      img.alt = '';
      img.width = 48;
      img.height = 48;
      img.draggable = false;
      icon.appendChild(img);
    } else {
      icon.innerHTML = anim.icon;
    }

    var radio = document.createElement('span');
    radio.className = 'option-radio';
    radio.setAttribute('aria-hidden', 'true');

    top.appendChild(icon);
    top.appendChild(radio);

    var name = document.createElement('span');
    name.className = 'option-title';
    name.textContent = anim.name;

    button.appendChild(top);
    button.appendChild(name);

    button.addEventListener('click', function () {
      select(anim.id);
    });
    return button;
  }

  function renderOptions() {
    optionsEl.textContent = '';
    ANIMATIONS.forEach(function (anim) {
      optionsEl.appendChild(buildOption(anim));
    });
  }

  /* ---------- Sound volume ---------- */

  function normalizeVolume(value, fallback) {
    var number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof number !== 'number' || !isFinite(number)) return fallback;
    return Math.max(0, Math.min(100, Math.round(number)));
  }

  function volumeLevel(volume) {
    if (volume <= 0) return 0;
    if (volume < 34) return 1;
    if (volume < 67) return 2;
    return 3;
  }

  function soundToggleLabel() {
    return t(soundVolume > 0 ? 'popupSoundMute' : 'popupSoundUnmute');
  }

  function applySoundToggleLabel() {
    if (!soundToggle) return;
    var label = soundToggleLabel();
    if (label) {
      soundToggle.setAttribute('title', label);
      soundToggle.setAttribute('aria-label', label);
    }
  }

  // Updates the icon, slider and percentage in place.
  function renderSound() {
    if (soundIcon) soundIcon.setAttribute('data-level', String(volumeLevel(soundVolume)));
    if (soundSlider) {
      soundSlider.value = String(soundVolume);
      soundSlider.setAttribute('value', String(soundVolume));
      soundSlider.setAttribute('aria-valuetext', soundVolume + '%');
      try {
        if (soundSlider.style && typeof soundSlider.style.setProperty === 'function') {
          soundSlider.style.setProperty('--volume', soundVolume + '%');
        }
      } catch (_) {
        /* ignore */
      }
    }
    if (soundValue) soundValue.textContent = soundVolume + '%';
    applySoundToggleLabel();
  }

  function saveSound() {
    var payload = {};
    payload[SOUND_VOLUME_KEY] = soundVolume;
    payload[SOUND_LAST_VOLUME_KEY] = soundLastVolume;
    savePayload(payload);
  }

  function setSoundVolume(value) {
    var next = normalizeVolume(value, soundVolume);
    if (next > 0) soundLastVolume = next;
    soundVolume = next;
    saveSound();
    renderSound();
  }

  function toggleSoundMute() {
    if (soundVolume > 0) {
      soundLastVolume = soundVolume;
      setSoundVolume(0);
    } else {
      setSoundVolume(soundLastVolume > 0 ? soundLastVolume : DEFAULT_VOLUME);
    }
  }

  if (soundToggle) {
    soundToggle.addEventListener('click', function () {
      toggleSoundMute();
    });
  }
  if (soundSlider) {
    soundSlider.addEventListener('input', function () {
      setSoundVolume(soundSlider.value);
    });
    soundSlider.addEventListener('change', function () {
      setSoundVolume(soundSlider.value);
    });
  }

  /* ---------- Language ---------- */

  function browserLanguages() {
    var list = [];
    try {
      if (typeof navigator !== 'undefined') {
        if (Array.isArray(navigator.languages) && navigator.languages.length) {
          list = navigator.languages.slice();
        } else if (navigator.language) {
          list = [navigator.language];
        }
      }
    } catch (_) {
      list = [];
    }
    return list;
  }

  // "auto" or a supported 2-letter code; anything else becomes "auto".
  function normalizeSetting(value) {
    if (value === AUTO) return AUTO;
    if (typeof value === 'string' && SUPPORTED.indexOf(value) !== -1) return value;
    return AUTO;
  }

  // The language actually shown. An explicit choice wins; "auto" uses the
  // language resolved on the YouTube page when there is one (so the menu and
  // the YouTube item match), otherwise the popup's own browser languages.
  function resolveCurrentLanguage() {
    if (!I18n) return FALLBACK;
    if (languageSetting !== AUTO) return I18n.resolveLanguage(languageSetting, browserLanguages());
    var detected = I18n.normalizeLanguage(detectedLanguage);
    if (detected) return detected;
    return I18n.detectLanguage(browserLanguages());
  }

  function languageLabel(value) {
    if (value === AUTO) return 'AUTO';
    return LANGUAGE_CODES[value] || String(value).toUpperCase();
  }

  function languageTitle(value) {
    if (value === AUTO) {
      var auto = t('popupLangAuto');
      var hint = t('popupLangAutoHint');
      return hint ? auto + ' — ' + hint : auto;
    }
    return LANGUAGE_NAMES[value] || languageLabel(value);
  }

  function buildLanguageOption(value) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'lang-option';
    button.setAttribute('data-lang', value);
    button.setAttribute('role', 'option');
    button.setAttribute('aria-selected', 'false');
    button.textContent = languageLabel(value);
    button.addEventListener('click', function () {
      selectLanguage(value);
    });
    return button;
  }

  function renderLanguages() {
    if (!langMenu) return;
    langMenu.textContent = '';
    langMenu.appendChild(buildLanguageOption(AUTO));
    SUPPORTED.forEach(function (code) {
      langMenu.appendChild(buildLanguageOption(code));
    });
  }

  function applyLanguageSelection() {
    if (!langMenu) return;
    if (langCurrent) langCurrent.textContent = languageLabel(languageSetting);
    if (langButton) {
      var label = t('popupTabLanguage') || 'Language';
      langButton.setAttribute('title', label);
      langButton.setAttribute('aria-label', label);
    }
    var buttons = langMenu.querySelectorAll('.lang-option');
    for (var i = 0; i < buttons.length; i += 1) {
      var value = buttons[i].getAttribute('data-lang');
      var on = value === languageSetting;
      buttons[i].classList.toggle('lang-option--selected', on);
      buttons[i].setAttribute('aria-selected', on ? 'true' : 'false');
      buttons[i].setAttribute('title', languageTitle(value));
      buttons[i].setAttribute('aria-label', languageTitle(value));
    }
  }

  function openLanguageMenu(open) {
    if (!langMenu || !langButton) return;
    langMenu.hidden = !open;
    langButton.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      var first = langMenu.querySelector('.lang-option--selected') || langMenu.querySelector('.lang-option');
      if (first && typeof first.focus === 'function') first.focus();
    }
  }

  if (langButton) {
    langButton.addEventListener('click', function (event) {
      if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
      openLanguageMenu(langMenu ? langMenu.hidden : false);
    });
    langButton.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        openLanguageMenu(true);
      } else if (event.key === 'Escape') {
        openLanguageMenu(false);
      }
    });
  }
  if (langMenu) {
    langMenu.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        openLanguageMenu(false);
        if (langButton) langButton.focus();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      var options = langMenu.querySelectorAll('.lang-option');
      if (!options.length) return;
      var index = -1;
      for (var i = 0; i < options.length; i += 1) {
        if (options[i] === event.target) index = i;
      }
      var next = (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      options[next].focus();
    });
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('click', function (event) {
      if (!langMenu || langMenu.hidden) return;
      var picker = document.getElementById('lang-picker');
      if (picker && event.target && typeof picker.contains === 'function' && picker.contains(event.target)) {
        return;
      }
      openLanguageMenu(false);
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && langMenu && !langMenu.hidden) openLanguageMenu(false);
    });
  }

  function setText(el, text) {
    if (el && typeof text === 'string' && text) el.textContent = text;
  }

  // Applies the current language to every element with data-i18n / data-i18n-aria.
  function applyDocumentLanguage() {
    currentLanguage = resolveCurrentLanguage();
    try {
      document.documentElement.lang = currentLanguage;
    } catch (_) {
      /* ignore */
    }
    if (!I18n) return;

    var nodes = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < nodes.length; i += 1) {
      setText(nodes[i], t(nodes[i].getAttribute('data-i18n')));
    }
    var ariaNodes = document.querySelectorAll('[data-i18n-aria]');
    for (var j = 0; j < ariaNodes.length; j += 1) {
      var key = ariaNodes[j].getAttribute('data-i18n-aria');
      ariaNodes[j].setAttribute('aria-label', t(key));
    }

    var buttons = optionsEl.querySelectorAll('.option');
    for (var k = 0; k < buttons.length; k += 1) {
      var anim = findAnimation(buttons[k].getAttribute('data-anim-id'));
      if (!anim) continue;
      setText(buttons[k].querySelector('.option-title'), t(anim.nameKey));
      var title = t(anim.titleKey) || anim.title;
      buttons[k].setAttribute('title', title);
      buttons[k].setAttribute('aria-label', title);
    }

    applyLanguageSelection();
    applySoundToggleLabel();
  }

  // Updates the radio state in place so keyboard focus is not lost.
  function applySelection() {
    var buttons = optionsEl.querySelectorAll('.option');
    for (var i = 0; i < buttons.length; i += 1) {
      var on = buttons[i].getAttribute('data-anim-id') === selectedId;
      buttons[i].classList.toggle('option--selected', on);
      buttons[i].setAttribute('aria-checked', on ? 'true' : 'false');
    }
  }

  /* ---------- Tabs ---------- */

  var tabButtons = document.querySelectorAll('.tab');
  var panels = {
    effects: document.getElementById('panel-effects'),
    about: document.getElementById('panel-about')
  };
  var TAB_ORDER = ['effects', 'about'];

  function showTab(name) {
    if (!panels[name]) name = 'effects';
    for (var i = 0; i < tabButtons.length; i += 1) {
      var on = tabButtons[i].getAttribute('data-tab') === name;
      tabButtons[i].classList.toggle('tab--active', on);
      tabButtons[i].setAttribute('aria-selected', on ? 'true' : 'false');
      tabButtons[i].setAttribute('tabindex', on ? '0' : '-1');
    }
    Object.keys(panels).forEach(function (key) {
      panels[key].hidden = key !== name;
    });
  }

  for (var tIndex = 0; tIndex < tabButtons.length; tIndex += 1) {
    tabButtons[tIndex].addEventListener('click', function () {
      showTab(this.getAttribute('data-tab'));
    });
    tabButtons[tIndex].addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      var current = TAB_ORDER.indexOf(this.getAttribute('data-tab'));
      if (current === -1) current = 0;
      var step = event.key === 'ArrowRight' ? 1 : -1;
      var next = TAB_ORDER[(current + step + TAB_ORDER.length) % TAB_ORDER.length];
      showTab(next);
      for (var i = 0; i < tabButtons.length; i += 1) {
        if (tabButtons[i].getAttribute('data-tab') === next) tabButtons[i].focus();
      }
    });
  }

  /* ---------- Storage ---------- */

  function getStorage() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        return chrome.storage.local;
      }
    } catch (_) {
      /* no extension storage (e.g. opened outside the extension) */
    }
    return null;
  }

  function savePayload(payload) {
    var storage = getStorage();
    if (!storage) return;
    try {
      storage.set(payload, function () {
        // Reading lastError prevents "Unchecked runtime.lastError" noise.
        if (typeof chrome !== 'undefined' && chrome.runtime) void chrome.runtime.lastError;
      });
    } catch (_) {
      /* ignore */
    }
  }

  function save(id) {
    var payload = {};
    payload[STORAGE_KEY] = id;
    savePayload(payload);
  }

  function saveLanguage(value) {
    var payload = {};
    payload[LANGUAGE_KEY] = value;
    savePayload(payload);
  }

  function select(id) {
    if (!isKnown(id)) return;
    selectedId = id;
    save(id);
    applySelection();
  }

  function selectLanguage(value) {
    var setting = normalizeSetting(value);
    languageSetting = setting;
    saveLanguage(setting);
    openLanguageMenu(false);
    applyDocumentLanguage();
  }

  function showVersion() {
    var el = document.getElementById('version');
    if (!el) return;
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest) {
        var manifest = chrome.runtime.getManifest();
        if (manifest && manifest.version) el.textContent = manifest.version;
      }
    } catch (_) {
      /* keep the fallback value from the markup */
    }
  }

  function applyStored(items) {
    if (!items) return;
    var stored = items[STORAGE_KEY] ? items[STORAGE_KEY] : DEFAULT_ID;
    selectedId = isKnown(stored) ? stored : DEFAULT_ID;
    soundVolume = normalizeVolume(items[SOUND_VOLUME_KEY], DEFAULT_VOLUME);
    soundLastVolume = normalizeVolume(items[SOUND_LAST_VOLUME_KEY], 0);
    // A zero volume without a remembered non-zero volume is a broken state,
    // not a deliberate mute: fall back to the default so sound still plays.
    if (soundVolume <= 0 && soundLastVolume <= 0) soundVolume = DEFAULT_VOLUME;
    if (soundLastVolume <= 0) soundLastVolume = soundVolume > 0 ? soundVolume : DEFAULT_VOLUME;
    languageSetting = normalizeSetting(items[LANGUAGE_KEY]);
    detectedLanguage = typeof items[DETECTED_KEY] === 'string' ? items[DETECTED_KEY] : '';
    applySelection();
    renderSound();
    applyDocumentLanguage();
  }

  function boot() {
    renderOptions();
    renderLanguages();
    applyDocumentLanguage();
    applySelection();
    applyLanguageSelection();
    renderSound();
    showTab('effects');
    showVersion();

    var storage = getStorage();
    if (!storage) return;
    try {
      storage.get(
        {
          animationId: DEFAULT_ID,
          language: AUTO,
          detectedLanguage: '',
          soundVolume: DEFAULT_VOLUME,
          soundLastVolume: 0
        },
        function (items) {
          if (typeof chrome !== 'undefined' && chrome.runtime) void chrome.runtime.lastError;
          applyStored(items || {});
        }
      );
    } catch (_) {
      /* keep the default selection */
    }

    // The YouTube page may resolve "auto" (or another tab may change the
    // setting) while the popup is open.
    try {
      if (chrome.storage && chrome.storage.onChanged && chrome.storage.onChanged.addListener) {
        chrome.storage.onChanged.addListener(function (changes, areaName) {
          if (areaName !== 'local') return;
          if (changes[LANGUAGE_KEY]) languageSetting = normalizeSetting(changes[LANGUAGE_KEY].newValue);
          if (changes[DETECTED_KEY]) detectedLanguage = changes[DETECTED_KEY].newValue || '';
          if (changes[LANGUAGE_KEY] || changes[DETECTED_KEY]) applyDocumentLanguage();
          if (changes[SOUND_VOLUME_KEY]) {
            soundVolume = normalizeVolume(changes[SOUND_VOLUME_KEY].newValue, DEFAULT_VOLUME);
            if (soundVolume > 0) soundLastVolume = soundVolume;
            renderSound();
          }
        });
      }
    } catch (_) {
      /* ignore */
    }
  }

  boot();
})();
