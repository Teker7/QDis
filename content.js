/*
 * YouTube Dislike Menu — content script (MAIN world).
 *
 * Adds a "Дизлайк" / "Убрать дизлайк" item to the three-dot menu of video cards
 * on youtube.com (home, search, recommendations, history, ...) and sends the
 * rating request through YouTube's own InnerTube API.
 *
 * The dislike is stored in the user's YouTube account exactly like the normal
 * dislike button on the watch page. No data leaves the browser except requests
 * to www.youtube.com.
 */
(function () {
  'use strict';

  const Core = window.__ytdlMenuCore;
  if (!Core || window.__ytdlMenuContentLoaded) return;
  window.__ytdlMenuContentLoaded = true;

  const LOG = '[YouTube Dislike Menu]';
  const ORIGIN = 'https://www.youtube.com';
  const CACHE_TTL_MS = 15 * 60 * 1000;
  const POLL_INTERVAL_MS = 60;
  const POLL_DURATION_MS = 2000;
  // The dislike animation starts this soon after the click instead of waiting
  // for the two sequential InnerTube requests (usually ~1-2 seconds).
  const ANIMATION_START_DELAY_MS = 500;

  // Material Design "thumb_down" icon paths (24x24 viewBox):
  // filled (video is disliked) and outlined (video is not disliked).
  const THUMB_DOWN_PATH =
    'M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2zm4 0v12h4V3h-4z';
  const THUMB_DOWN_OUTLINE_PATH =
    'M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57l-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2m0 12l-4.34 4.34L12 14H3v-2l3-7h9zm4-12h4v12h-4z';

  // Animation chosen in the extension popup (top-right corner of the browser).
  // The popup saves it in chrome.storage.local; bridge.js mirrors that value
  // into localStorage of youtube.com, which is what we read here.
  const ANIMATION_STORAGE_KEY = 'ytdl-dislike-animation';
  const DEFAULT_ANIMATION_ID = 'poop';
  const KNOWN_ANIMATION_IDS = ['poop', 'none'];

  // Language: "auto" (default) follows the browser's preferred languages
  // (navigator.languages); unsupported languages get English. An explicit
  // choice from the small picker in the extension menu is mirrored into
  // localStorage by bridge.js as a concrete code.
  const LANGUAGE_STORAGE_KEY = 'ytdl-dislike-language';

  function getLanguageSetting() {
    const i18n = window.__ytdlI18n;
    let stored = '';
    try {
      stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY) || '';
    } catch (_) {
      stored = '';
    }
    if (!i18n) return 'auto';
    if (stored === i18n.AUTO) return 'auto';
    return i18n.normalizeLanguage(stored) || 'auto';
  }
  function browserLanguages() {
    try {
      if (navigator && Array.isArray(navigator.languages) && navigator.languages.length) {
        return navigator.languages.slice();
      }
      if (navigator && navigator.language) return [navigator.language];
    } catch (_) {
      /* ignore */
    }
    return [];
  }

  let currentLanguage = 'en';

  function tr(key) {
    const i18n = window.__ytdlI18n;
    if (!i18n) return key;
    try {
      return i18n.translate(currentLanguage, key);
    } catch (_) {
      return key;
    }
  }

  // Resolves the setting: an explicit choice wins, otherwise the browser's
  // preferred languages (unsupported -> English). bridge.js is told the
  // resolved code so the extension menu can use it while the setting is auto.
  function detectCurrentLanguage() {
    const i18n = window.__ytdlI18n;
    if (!i18n) return 'en';
    return i18n.resolveLanguage(getLanguageSetting(), browserLanguages());
  }

  function updateLanguage() {
    const next = detectCurrentLanguage();
    const changed = next !== currentLanguage;
    currentLanguage = next;

    // Tell bridge.js (ISOLATED world) which language the page uses; it stores
    // the code so the next page load starts with the same value.
    try {
      window.postMessage({ type: 'ytdl-language-detected', language: next }, '*');
    } catch (_) {
      /* ignore */
    }

    if (changed) refreshInjectedItems();
    return next;
  }

  // Labels of the menu item in the already-injected menus that depend on the
  // language (text only; the item state is refreshed elsewhere). Uses the
  // namespaced attribute so YouTube's own menu markup is never touched.
  function refreshInjectedItems() {
    try {
      const labels = document.querySelectorAll('[data-ytdl-item] .ytdl-menu-label');
      for (let i = 0; i < labels.length; i += 1) {
        const item = labels[i].closest('[data-ytdl-item]');
        if (!item) continue;
        const action = item.getAttribute('data-ytdl-action') === 'remove' ? 'remove' : 'set';
        labels[i].textContent = action === 'remove' ? tr('menuRemove') : tr('menuDislike');
      }
    } catch (error) {
      console.warn(LOG, 'language refresh failed', error);
    }
  }

  // Video cards across the old (ytd-*) and the newer (yt-lockup-view-model) layouts.
  const VIDEO_RENDERER_SELECTOR = [
    'ytd-rich-item-renderer',
    'ytd-rich-grid-media',
    'ytd-video-renderer',
    'ytd-grid-video-renderer',
    'ytd-compact-video-renderer',
    'ytd-playlist-video-renderer',
    'ytd-playlist-panel-video-renderer',
    'ytd-reel-item-renderer',
    'ytd-reel-video-renderer',
    'ytm-reel-video-renderer',
    'ytm-shorts-video-renderer',
    'ytd-shorts',
    'ytd-radio-renderer',
    'ytd-movie-renderer',
    'ytd-notification-renderer',
    'ytm-shorts-lockup-view-model',
    'ytm-shorts-lockup-view-model-v2',
    'yt-shorts-lockup-view-model',
    'yt-shorts-lockup-view-model-v2',
    'yt-lockup-view-model'
  ].join(',');

  // Labels used by YouTube for the three-dot button in different locales.
  const MORE_LABEL_RE =
    /(^|\s)(ещё|еще|меню действий|дополнительные действия|дополнительно|действия|опции|параметры|more actions|more options|additional actions|options|more)(\s|$)/i;

  const NON_MENU_LABEL_RE =
    /(поделиться|share|сохранить|save|скачать|download|пожаловаться|report|уведом|notif|воспроизв|play)/i;

  /** @type {Map<string, {disliked: boolean, ts: number}>} */
  const ratingCache = new Map();

  let activePollId = 0;
  let pollTimer = 0;
  /** Card whose "⋮" menu was opened last: used to find the preview for the animation. */
  let lastCardContext = null;

  /* ------------------------------------------------------------------ */
  /*  Styles                                                            */
  /* ------------------------------------------------------------------ */

  const STYLE_ID = 'ytdl-menu-style';

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const parent = document.head || document.documentElement;
    if (!parent) return;

    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      'tp-yt-paper-item.ytdl-menu-item {',
      '  display: flex; align-items: center; box-sizing: border-box;',
      '  width: 100%; height: 48px; padding: 0 16px; margin: 0;',
      '  cursor: pointer; user-select: none; white-space: nowrap;',
      '  color: var(--yt-spec-text-primary, #f1f1f1);',
      '  font-family: "Roboto", "Arial", sans-serif;',
      '  font-size: 14px; font-weight: 400; line-height: 20px;',
      '  background: transparent;',
      '}',
      '.ytdl-menu-item:hover,',
      '.ytdl-menu-item:focus-visible {',
      '  background: var(--yt-spec-10-percent-layer, rgba(255, 255, 255, 0.1));',
      '  outline: none;',
      '}',
      '.ytdl-menu-icon {',
      '  width: 24px; height: 24px; flex: 0 0 auto; display: block; fill: currentColor;',
      '}',
      'tp-yt-paper-item.ytdl-menu-item .ytdl-menu-icon {',
      '  margin-right: 16px;',
      '}',
      '.ytdl-menu-label {',
      '  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;',
      '}',
      '.ytdl-toasts {',
      '  position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%);',
      '  z-index: 2147483647; display: flex; flex-direction: column;',
      '  align-items: center; gap: 8px; pointer-events: none;',
      '}',
      '.ytdl-toast {',
      '  max-width: min(90vw, 440px); padding: 12px 18px; border-radius: 10px;',
      '  background: rgba(24, 24, 24, 0.96); color: #fff; text-align: center;',
      '  font: 500 14px/20px "Roboto", "Arial", sans-serif;',
      '  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);',
      '  animation: ytdl-toast-in 0.18s ease-out;',
      '}',
      '.ytdl-toast--error { background: #b3261e; }',
      '.ytdl-toast--success { background: #1a5c33; }',
      '.ytdl-toast--out { opacity: 0; transition: opacity 0.2s ease; }',
      '@keyframes ytdl-toast-in {',
      '  from { opacity: 0; transform: translateY(8px); }',
      '  to { opacity: 1; transform: translateY(0); }',
      '}'
    ].join('\n');
    parent.appendChild(style);
  }

  /* ------------------------------------------------------------------ */
  /*  Toasts                                                            */
  /* ------------------------------------------------------------------ */

  let toastTimer = 0;

  function showToast(message, kind, duration) {
    try {
      ensureStyle();

      let wrap = document.getElementById('ytdl-menu-toasts');
      if (!wrap) {
        wrap = document.createElement('div');
        wrap.id = 'ytdl-menu-toasts';
        wrap.className = 'ytdl-toasts';
        wrap.setAttribute('role', 'status');
        wrap.setAttribute('aria-live', 'polite');
        (document.body || document.documentElement).appendChild(wrap);
      }

      const toast = document.createElement('div');
      toast.className =
        'ytdl-toast' +
        (kind === 'error' ? ' ytdl-toast--error' : kind === 'success' ? ' ytdl-toast--success' : '');
      toast.textContent = message;
      wrap.replaceChildren(toast);

      window.clearTimeout(toastTimer);
      const ms = typeof duration === 'number' ? duration : 2800;
      toastTimer = window.setTimeout(function () {
        toast.classList.add('ytdl-toast--out');
        window.setTimeout(function () {
          try {
            toast.remove();
          } catch (_) {
            /* ignore */
          }
        }, 220);
      }, ms);
    } catch (error) {
      console.warn(LOG, 'toast failed', error);
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Rating cache                                                      */
  /* ------------------------------------------------------------------ */

  function getCachedRating(videoId) {
    const entry = ratingCache.get(videoId);
    if (!entry) return null;
    if (Date.now() - entry.ts > CACHE_TTL_MS) {
      ratingCache.delete(videoId);
      return null;
    }
    return entry;
  }

  function rememberRating(videoId, disliked) {
    ratingCache.set(videoId, { disliked: Boolean(disliked), ts: Date.now() });
  }

  function actionFor(videoId) {
    const entry = getCachedRating(videoId);
    return entry && entry.disliked ? 'remove' : 'set';
  }

  /* ------------------------------------------------------------------ */
  /*  Animation selection                                               */
  /* ------------------------------------------------------------------ */

  function getAnimationId() {
    let stored = '';
    try {
      stored = window.localStorage.getItem(ANIMATION_STORAGE_KEY) || '';
    } catch (_) {
      stored = '';
    }
    return KNOWN_ANIMATION_IDS.indexOf(stored) !== -1 ? stored : DEFAULT_ANIMATION_ID;
  }

  function findCardByVideoId(videoId) {
    if (!videoId) return null;
    const cards = document.querySelectorAll(VIDEO_RENDERER_SELECTOR);
    for (let i = 0; i < cards.length; i += 1) {
      if (Core.extractVideoId(cards[i]) === videoId) return cards[i];
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /*  Menu item DOM                                                     */
  /* ------------------------------------------------------------------ */

  function makeIcon(pathData) {
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '24');
    svg.setAttribute('height', '24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.classList.add('ytdl-menu-icon');

    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', pathData);
    svg.appendChild(path);
    return svg;
  }

  function applyItemState(item, videoId, action) {
    const isRemove = action === 'remove';
    const label = isRemove ? tr('menuRemove') : tr('menuDislike');
    const iconPath = isRemove ? THUMB_DOWN_PATH : THUMB_DOWN_OUTLINE_PATH;

    item.setAttribute('data-ytdl-item', '1');
    item.setAttribute('data-ytdl-video-id', videoId);
    item.setAttribute('data-ytdl-action', action);

    if (!item.hasAttribute('role')) item.setAttribute('role', 'menuitem');
    if (!item.hasAttribute('tabindex')) item.setAttribute('tabindex', '0');

    const labelEl = item.querySelector('.ytdl-menu-label');
    if (labelEl && labelEl.textContent !== label) labelEl.textContent = label;

    const pathEl = item.querySelector('svg.ytdl-menu-icon path');
    if (pathEl && pathEl.getAttribute('d') !== iconPath) {
      pathEl.setAttribute('d', iconPath);
    }
  }

  function onItemActivate(event) {
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();

    const item = event.currentTarget;
    if (!item || item.getAttribute('data-ytdl-busy') === '1') return;

    const videoId = item.getAttribute('data-ytdl-video-id') || '';
    const action = item.getAttribute('data-ytdl-action') === 'remove' ? 'remove' : 'set';

    closeOpenMenu(item);

    if (!Core.isVideoId(videoId)) {
      showToast(tr('toastNoVideo'), 'error', 3500);
      return;
    }

    const container =
      lastCardContext && lastCardContext.videoId === videoId
        ? lastCardContext.container
        : findCardByVideoId(videoId);

    void performRate(videoId, action, container);
  }

  function attachItemHandlers(item) {
    item.addEventListener('click', onItemActivate, true);
    item.addEventListener(
      'keydown',
      function (event) {
        if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
          onItemActivate(event);
        }
      },
      true
    );
  }

  function buildPaperItem(videoId) {
    const item = document.createElement('tp-yt-paper-item');
    item.className = 'ytdl-menu-item';
    item.setAttribute('role', 'menuitem');
    item.setAttribute('tabindex', '0');

    item.appendChild(makeIcon(THUMB_DOWN_OUTLINE_PATH));

    const label = document.createElement('span');
    label.className = 'ytdl-menu-label';
    label.textContent = tr('menuDislike');
    item.appendChild(label);

    attachItemHandlers(item);
    applyItemState(item, videoId, actionFor(videoId));
    return item;
  }

  function prepareClone(sample) {
    let clone;
    try {
      clone = sample.cloneNode(true);
    } catch (_) {
      return null;
    }

    // Duplicate ids would confuse YouTube's list widgets.
    clone.removeAttribute('id');
    clone.querySelectorAll('[id]').forEach(function (node) {
      node.removeAttribute('id');
    });

    clone.removeAttribute('aria-selected');
    clone.removeAttribute('aria-disabled');
    clone.removeAttribute('disabled');
    clone.classList.add('ytdl-menu-item');
    return clone;
  }

  function setCloneIcon(clone, iconPath) {
    // Reuse YouTube's own <svg> element when it is present: that keeps the
    // native sizing/color attributes and any CSS classes the menu relies on.
    // (Replacing the svg with a fresh one can leave it invisible in some
    // layouts, because those wrappers style the icon through the old node.)
    const nativeSvg = clone.querySelector('svg');
    if (nativeSvg) {
      nativeSvg.classList.add('ytdl-menu-icon');
      nativeSvg.setAttribute('viewBox', '0 0 24 24');
      nativeSvg.replaceChildren();
      const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      pathEl.setAttribute('d', iconPath);
      nativeSvg.appendChild(pathEl);
      if (!nativeSvg.getAttribute('width')) nativeSvg.setAttribute('width', '24');
      if (!nativeSvg.getAttribute('height')) nativeSvg.setAttribute('height', '24');
    } else {
      // Unknown item markup: put our icon into the leading slot (or the front).
      const leading = clone.querySelector('[class*="Leading"], [class*="leading"]');
      (leading || clone).prepend(makeIcon(iconPath));
    }
  }

  function setCloneLabel(clone, text) {
    const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
    let textNode = null;
    while (walker.nextNode()) {
      const current = walker.currentNode;
      if (current.textContent && current.textContent.trim()) {
        textNode = current;
        break;
      }
    }
    if (!textNode) return false;

    const label = document.createElement('span');
    label.className = 'ytdl-menu-label';
    label.textContent = text;
    textNode.parentNode.replaceChild(label, textNode);
    return true;
  }

  /**
   * The newer menus (and Shorts menus) are built from yt-list-item-view-model.
   * Cloning an existing item keeps YouTube's layout and theme, so we only
   * replace the label text and the icon.
   */
  function buildClonedItem(sample, videoId) {
    const clone = prepareClone(sample);
    if (!clone) return null;

    const iconPath = actionFor(videoId) === 'remove' ? THUMB_DOWN_PATH : THUMB_DOWN_OUTLINE_PATH;
    setCloneIcon(clone, iconPath);
    if (!setCloneLabel(clone, tr('menuDislike'))) return null;

    clone.style.cursor = 'pointer';
    attachItemHandlers(clone);
    applyItemState(clone, videoId, actionFor(videoId));
    return clone;
  }

  /* ------------------------------------------------------------------ */
  /*  Finding and injecting into the open menu                          */
  /* ------------------------------------------------------------------ */

  function isShown(element) {
    if (!element || !element.isConnected) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return false;
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }

  function findOwnItem(container) {
    const children = container.children;
    for (let i = 0; i < children.length; i += 1) {
      if (children[i].hasAttribute && children[i].hasAttribute('data-ytdl-item')) {
        return children[i];
      }
    }
    return null;
  }

  /**
   * @returns {Array<{type: 'paper', list: Element} | {type: 'list', list: Element, sample: Element}>}
   */
  function findOpenMenus() {
    const menus = [];
    const handledLists = new Set();

    function addListMenu(sample) {
      // A menu item can itself contain another yt-list-item-view-model: for
      // example YouTube's "Скачать" row is a yt-download-list-item-view-model
      // with its own list item inside. Always inject into the top-level list,
      // otherwise the item is added twice (once inside "Скачать").
      const list = sample.closest('yt-list-view-model') || sample.parentElement;
      if (!list || handledLists.has(list)) return;
      handledLists.add(list);
      menus.push({ type: 'list', list: list, sample: sample });
    }

    // New-style menus: yt-menu-popup-view-model / yt-list-view-model / Shorts dropdowns.
    const listSelectors = [
      'yt-menu-popup-view-model yt-list-item-view-model',
      'yt-sheet-view-model yt-list-item-view-model',
      'yt-contextual-sheet-layout yt-list-item-view-model',
      'tp-yt-iron-dropdown yt-list-item-view-model',
      'ytd-menu-popup-renderer yt-list-item-view-model',
      'ytd-popup-container yt-list-view-model yt-list-item-view-model',
      'tp-yt-iron-dropdown yt-list-view-model yt-list-item-view-model'
    ].join(',');

    document.querySelectorAll(listSelectors).forEach(function (sample) {
      if (isShown(sample)) addListMenu(sample);
    });

    // Classic menus: ytd-menu-popup-renderer > tp-yt-paper-listbox.
    const paperSelectors = [
      'ytd-menu-popup-renderer tp-yt-paper-listbox',
      'ytd-popup-container tp-yt-paper-listbox',
      'tp-yt-iron-dropdown tp-yt-paper-listbox',
      'yt-sheet-view-model tp-yt-paper-listbox',
      'yt-contextual-sheet-layout tp-yt-paper-listbox'
    ].join(',');

    document.querySelectorAll(paperSelectors).forEach(function (list) {
      if (!isShown(list)) return;
      if (list.querySelector('yt-list-item-view-model')) return; // handled above
      const hasItems = list.querySelector(
        'ytd-menu-service-item-renderer, ytd-menu-navigation-item-renderer, tp-yt-paper-item, [role="menuitem"]'
      );
      if (!hasItems) return;
      menus.push({ type: 'paper', list: list });
    });

    // Always look for visible list items inside popup-ish containers too:
    // Shorts menus can be rendered outside the shapes matched above (for
    // example directly inside ytd-popup-container), and another menu left in
    // the DOM must not stop us from finding the one that is actually open.
    document.querySelectorAll('yt-list-item-view-model').forEach(function (sample) {
      if (!isShown(sample)) return;
      const host = sample.closest(
        'yt-menu-popup-view-model, yt-sheet-view-model, yt-contextual-sheet-layout, yt-list-view-model, tp-yt-iron-dropdown, ytd-popup-container, [role="menu"], [role="listbox"]'
      );
      if (host && isShown(host)) addListMenu(sample);
    });

    return menus;
  }

  function injectIntoOpenMenus(videoId, onInjected) {
    const action = actionFor(videoId);
    const menus = findOpenMenus();
    let injected = false;

    for (const menu of menus) {
      if (menu.type === 'paper') {
        let item = findOwnItem(menu.list);
        if (item && !item.querySelector('.ytdl-menu-label')) {
          item.remove();
          item = null;
        }
        if (!item) {
          item = buildPaperItem(videoId);
          menu.list.prepend(item);
          injected = true;
        } else {
          applyItemState(item, videoId, action);
        }
        continue;
      }

      // menu.type === 'list'
      let item = findOwnItem(menu.list);
      if (item && !item.querySelector('.ytdl-menu-label')) {
        item.remove();
        item = null;
      }
      if (!item) {
        const built = buildClonedItem(menu.sample, videoId);
        if (!built) continue;
        menu.list.prepend(built);
        item = built;
        injected = true;
      } else {
        applyItemState(item, videoId, action);
      }
    }

    if (injected && typeof onInjected === 'function') onInjected();
  }

  function startMenuWatch(videoId) {
    const pollId = ++activePollId;
    window.clearTimeout(pollTimer);
    pollTimer = 0;

    const deadline = Date.now() + POLL_DURATION_MS;
    let announced = false;

    function tick() {
      if (pollId !== activePollId) return;
      try {
        injectIntoOpenMenus(videoId, function () {
          if (announced) return;
          announced = true;
          console.debug(LOG, 'menu item added for video', videoId);
        });
      } catch (error) {
        console.warn(LOG, 'menu injection failed', error);
      }
      if (Date.now() < deadline) {
        pollTimer = window.setTimeout(tick, POLL_INTERVAL_MS);
      }
    }

    tick();
  }

  function closeOpenMenu(item) {
    const dropdown = item.closest('tp-yt-iron-dropdown');
    if (dropdown && typeof dropdown.close === 'function') {
      try {
        dropdown.close();
      } catch (_) {
        /* ignore */
      }
    }

    try {
      const focused = document.activeElement;
      const target = focused && typeof focused.dispatchEvent === 'function' ? focused : document.body;
      if (target) {
        target.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Escape',
            code: 'Escape',
            bubbles: true,
            cancelable: true
          })
        );
      }
    } catch (_) {
      /* ignore */
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Dislike animations                                                */
  /* ------------------------------------------------------------------ */

  const PREVIEW_SELECTORS = [
    'yt-thumbnail-view-model',
    'ytd-thumbnail',
    'a#thumbnail',
    '#thumbnail',
    '.yt-lockup-view-model__content-image',
    '.shortsLockupViewModelHostThumbnail',
    '[class*="shortsLockupViewModelHostThumbnail"]',
    'yt-image',
    'img',
    'video'
  ];

  function findPreviewElement(container) {
    if (!container || typeof container.querySelectorAll !== 'function') return null;
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    function visibleArea(rect) {
      if (!vw || !vh) return rect.width * rect.height;
      const w = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0));
      const h = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
      return w * h;
    }
    let best = null;
    let bestArea = 0;
    let fallbackBest = null;
    let fallbackArea = 0;
    for (const selector of PREVIEW_SELECTORS) {
      const nodes = container.querySelectorAll(selector);
      for (let i = 0; i < nodes.length; i += 1) {
        const node = nodes[i];
        if (!isShown(node)) continue;
        const rect = node.getBoundingClientRect();
        if (rect.width >= 60 && rect.height >= 40) {
          // Prefer the largest candidate that is actually on screen: Shorts
          // keep previous/next reels mounted off-screen, and their videos are
          // just as large as the active one.
          const area = visibleArea(rect);
          if (area > bestArea) {
            best = node;
            bestArea = area;
          }
          const fullArea = rect.width * rect.height;
          if (fullArea > fallbackArea) {
            fallbackBest = node;
            fallbackArea = fullArea;
          }
        }
      }
    }
    if (best && bestArea > 0) return best;
    if (fallbackBest) return fallbackBest;
    // Some Shorts layouts render the thumbnail as a CSS background on the
    // card itself: fall back to the card when it is large enough.
    if (isShown(container)) {
      const rect = container.getBoundingClientRect();
      if (rect.width >= 60 && rect.height >= 40) return container;
    }
    return null;
  }

  // Cards that already have a splatter in the current page view.
  let animatedCards = new WeakSet();
  // Teardown callbacks of all visible splatters (so navigation can wipe them).
  const activeAnimations = new Set();
  let navigationWatcherStarted = false;

  function clearAllAnimations() {
    const stops = Array.from(activeAnimations);
    activeAnimations.clear();
    animatedCards = new WeakSet();
    stops.forEach(function (stop) {
      try {
        stop();
      } catch (_) {
        /* ignore */
      }
    });
  }

  // YouTube is a single-page app: switching a tab (search, Watch later, chips,
  // channel pages, etc.) changes the URL without a page reload. Wipe every
  // splatter whenever that happens, so nothing stays stuck on the new screen.
  function watchNavigation() {
    if (navigationWatcherStarted) return;
    navigationWatcherStarted = true;
    let lastHref = location.href;
    function check() {
      if (location.href === lastHref) return;
      lastHref = location.href;
      clearAllAnimations();
    }
    window.addEventListener('yt-navigate-finish', clearAllAnimations);
    window.addEventListener('popstate', clearAllAnimations);
    window.addEventListener('hashchange', clearAllAnimations);
    window.setInterval(check, 300);
  }

  // Sticky/fixed YouTube bars that must stay ABOVE the splatter when a card
  // scrolls under them (masthead, search chips bar, section chips, ...).
  const TOP_BAR_SELECTORS = [
    '#masthead-container',
    'ytd-masthead',
    'ytd-feed-filter-chip-bar-renderer',
    'ytd-search-header-renderer',
    'yt-chip-cloud-renderer',
    '#chips-wrapper',
    '#chips'
  ];

  // The splatter should not sit in its own root-level layer (that drew it over
  // the masthead and the sticky chips bar). Attach it to the page's content
  // layer instead - the same stacking context the cards live in - so sticky
  // YouTube bars stay on top of it.
  function getOverlayLayer(container) {
    // On the Shorts player the whole page is a fullscreen stacked player: a
    // root-level fixed layer is the only place the effect cannot end up
    // behind the video.
    if (/^\/shorts\//.test(location.pathname)) return document.body;
    if (container && container.closest && container.closest('ytd-shorts')) return document.body;
    return (
      (container &&
        container.closest &&
        container.closest('ytd-search, ytd-browse, ytd-watch-flexy, ytd-page-manager, ytd-app')) ||
      document.body
    );
  }

  // Shorts players and Shorts shelf cards sit much higher in the stacking
  // order than ordinary feed cards, so the usual z-index: 10 hides the effect
  // behind the video. 1200 is still below the masthead/chips (~2000).
  function overlayZIndex(container) {
    if (/^\/shorts\//.test(location.pathname)) return 2010;
    if (
      container &&
      container.closest &&
      container.closest('ytd-shorts, ytd-reel-video-renderer, ytd-reel-item-renderer')
    ) {
      return 2010;
    }
    if (
      container &&
      container.closest &&
      container.closest(
        'ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2, yt-shorts-lockup-view-model, yt-shorts-lockup-view-model-v2'
      )
    ) {
      return 1200;
    }
    return 10;
  }

  // How far down (viewport px) do sticky top bars cover the given preview?
  // Returns the lowest bottom edge of a top bar that overlaps the preview.
  function topBarCoverBottom(previewRect, host) {
    let bottom = 0;
    for (let i = 0; i < TOP_BAR_SELECTORS.length; i += 1) {
      const nodes = document.querySelectorAll(TOP_BAR_SELECTORS[i]);
      for (let j = 0; j < nodes.length; j += 1) {
        const node = nodes[j];
        if (node === host || host.contains(node) || node.contains(host)) continue;
        const style = getComputedStyle(node);
        if (style.position !== 'fixed' && style.position !== 'sticky') continue;
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const r = node.getBoundingClientRect();
        if (r.width < 10 || r.height < 10) continue;
        // Must overlap the preview rectangle (then it hides that part of it).
        if (r.right <= previewRect.left || r.left >= previewRect.right) continue;
        if (r.bottom <= previewRect.top || r.top >= previewRect.bottom) continue;
        if (r.bottom > bottom) bottom = r.bottom;
      }
    }
    return bottom;
  }

  function playDislikeAnimation(container) {
    const id = getAnimationId();
    if (id === 'none') return;
    try {
      if (!container || animatedCards.has(container)) return;
      const preview = findPreviewElement(container);
      if (!preview) return;
      if (id === 'poop') playPoopAnimation(container, preview);
    } catch (error) {
      console.warn(LOG, 'dislike animation failed', error);
    }
  }

  // Shared lightweight overlay for the simple effects (splash): a fixed canvas
  // above the preview that follows it while scrolling, is clipped behind
  // sticky YouTube bars and is wiped on navigation — same behaviour as the
  // poop layer, but without the physics simulation.
  function createSimpleOverlay(container, previewEl, animationId) {
    const startHref = location.href;
    const rect = previewEl.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 30) return null;
    if (
      rect.bottom <= 0 ||
      rect.top >= window.innerHeight ||
      rect.right <= 0 ||
      rect.left >= window.innerWidth
    ) {
      return null;
    }
    animatedCards.add(container);

    const host = document.createElement('div');
    host.className = 'ytdl-anim-overlay';
    host.setAttribute('data-ytdl-animation', animationId);
    host.style.cssText =
      'position:fixed;left:0;top:0;overflow:hidden;pointer-events:none;z-index:' +
      overlayZIndex(container) +
      ';';
    const shadow = host.attachShadow({ mode: 'open' });

    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:100%;height:100%;';
    // Simple effects are short and light: no need for a full 2x DPR buffer.
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = rect.width;
    const h = rect.height;
    const pad = Math.round(Math.max(14, Math.min(w, h) * 0.2));
    const cw = w + pad * 2;
    const ch = h + pad * 2;
    host.style.width = cw + 'px';
    host.style.height = ch + 'px';
    canvas.width = Math.max(1, Math.round(cw * dpr));
    canvas.height = Math.max(1, Math.round(ch * dpr));
    shadow.appendChild(canvas);
    (getOverlayLayer(container) || document.body).appendChild(host);

    function resolvePreviewRect() {
      const candidate = findPreviewElement(container);
      if (candidate) {
        const r = candidate.getBoundingClientRect();
        if (r.width >= 20 && r.height >= 20) return r;
      }
      if (previewEl.isConnected) {
        const r2 = previewEl.getBoundingClientRect();
        if (r2.width >= 20 && r2.height >= 20) return r2;
      }
      return null;
    }

    function place() {
      if (!host.isConnected) return;
      if (location.href !== startHref) {
        clearAllAnimations();
        return;
      }
      if (!container.isConnected && !previewEl.isConnected) {
        teardown();
        return;
      }
      const r = resolvePreviewRect();
      if (!r) {
        host.style.visibility = 'hidden';
        return;
      }
      host.style.visibility = '';
      host.style.left = Math.round(r.left - pad) + 'px';
      host.style.top = Math.round(r.top - pad) + 'px';
      const hostTop = Math.round(r.top - pad);
      const cover = topBarCoverBottom(r, host);
      const clip = cover > hostTop ? Math.round(cover - hostTop) : 0;
      host.style.clipPath = clip > 0 ? 'inset(' + clip + 'px 0 0 0)' : '';
    }

    function teardown() {
      activeAnimations.delete(teardown);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      window.clearInterval(positionTimer);
      try {
        host.remove();
      } catch (_) {
        /* ignore */
      }
    }

    const positionTimer = window.setInterval(place, 400);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    activeAnimations.add(teardown);
    place();

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      teardown();
      return null;
    }
    ctx.scale(dpr, dpr);
    return {
      host: host,
      ctx: ctx,
      w: w,
      h: h,
      pad: pad,
      cw: cw,
      ch: ch
    };
  }

  /**
   * «Брызги» — a light effect: one quick splat in the middle of the preview and
   * ~12 droplets flying radially to nearby spots. Closed-form motion, ~0.5 s,
   * then the frame stays on the preview until reload.
   */
  function playSplashAnimation(container, previewEl) {
    if (!container || !previewEl) return;
    const o = createSimpleOverlay(container, previewEl, 'splash');
    if (!o) return;
    const host = o.host;
    const ctx = o.ctx;
    const w = o.w;
    const h = o.h;
    const pad = o.pad;
    const cw = o.cw;
    const ch = o.ch;
    const cx = pad + w / 2;
    const cy = pad + h / 2;
    const baseR = Math.max(10, Math.min(28, Math.min(w, h) * 0.085));

    const COUNT = 12;
    const drops = [];
    for (let i = 0; i < COUNT; i += 1) {
      const angle = (i / COUNT) * Math.PI * 2 + (Math.random() - 0.5) * 0.6;
      const reachX = (0.2 + Math.random() * 0.28) * w;
      const reachY = (0.2 + Math.random() * 0.28) * h;
      const r = 2.5 + Math.random() * Math.random() * 9;
      let tx = cx + Math.cos(angle) * reachX;
      let ty = cy + Math.sin(angle) * reachY;
      tx = Math.max(pad + r, Math.min(pad + w - r, tx));
      ty = Math.max(pad + r, Math.min(pad + h - r, ty));
      drops.push({
        tx: tx,
        ty: ty,
        r: r,
        delay: Math.random() * 0.05,
        dur: 0.22 + Math.random() * 0.16
      });
    }

    const DURATION = 0.5;
    let elapsed = 0;
    let last = performance.now();

    function paintDrop(x, y, r, alpha) {
      if (r <= 0.2) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      const fill = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r * 1.15);
      fill.addColorStop(0, '#e2a34c');
      fill.addColorStop(0.6, '#b9722b');
      fill.addColorStop(1, '#7a4416');
      ctx.fillStyle = fill;
      ctx.strokeStyle = 'rgba(66, 34, 8, 0.65)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 233, 190, 0.42)';
      ctx.beginPath();
      ctx.ellipse(
        x - r * 0.32,
        y - r * 0.35,
        r * 0.28,
        r * 0.15,
        -0.5,
        0,
        Math.PI * 2
      );
      ctx.fill();
      ctx.restore();
    }

    function draw() {
      ctx.clearRect(0, 0, cw, ch);

      // Central splat: grows quickly, then stays as a stain.
      const grow = Math.min(1, elapsed / 0.16);
      const easedGrow = 1 - Math.pow(1 - grow, 2);
      const splatR = baseR * (0.25 + 0.75 * easedGrow);
      paintDrop(cx, cy, splatR, 0.95);
      paintDrop(cx - splatR * 0.75, cy + splatR * 0.35, splatR * 0.42, 0.9);
      paintDrop(cx + splatR * 0.7, cy - splatR * 0.3, splatR * 0.36, 0.9);

      for (let i = 0; i < drops.length; i += 1) {
        const d = drops[i];
        const p = Math.min(1, Math.max(0, (elapsed - d.delay) / d.dur));
        if (p <= 0) continue;
        const ease = 1 - Math.pow(1 - p, 2);
        const x = cx + (d.tx - cx) * ease;
        const y = cy + (d.ty - cy) * ease;
        paintDrop(x, y, d.r * (0.3 + 0.7 * ease), 0.95);
      }
    }

    function frame(now) {
      if (!host.isConnected) return;
      elapsed += Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      draw();
      if (elapsed >= DURATION) return;
      window.requestAnimationFrame(frame);
    }

    draw();
    window.requestAnimationFrame(frame);
  }

  /**
   * «Моча» — a procedural translucent yellow stream.
   *
   * 1. Start: a few drops appear at the top edge of the preview.
   * 2. Stream: an irregular wobbling jet of varying thickness pours down.
   * 3. Impact: it hits the preview near the bottom and splashes into drops.
   * 4. Spread: a puddle grows there; its contour is a ring of damped springs
   *    (an organic, deformable outline) and thin trickles run down from it.
   * 5. Finish: the stream breaks off, a few residual drops fall, the puddle
   *    stays on the preview.
   *
   * The path, widths, palette, puddle outline, droplets, splats and trickles
   * are all random, so no two runs look the same. No anatomy and no visible
   * stream source are drawn: the liquid simply appears at the top edge.
   */
  function playPeeAnimation(container, previewEl) {
    if (!container || !previewEl) return;
    const o = createSimpleOverlay(container, previewEl, 'pee');
    if (!o) return;
    const host = o.host;
    const ctx = o.ctx;
    const w = o.w;
    const h = o.h;
    const pad = o.pad;
    const cw = o.cw;
    const ch = o.ch;
    const unit = Math.min(w, h);

    // Sound: mocha.mp3 is ~5.2 s and starts exactly when the stream starts
    // flowing (STREAM_START), not during the leading drops. content.js lives in
    // the MAIN world, so bridge.js (ISOLATED world) plays the bundled file.
    let mochaSoundPlayed = false;
    function playMochaSound() {
      if (mochaSoundPlayed) return;
      mochaSoundPlayed = true;
      try {
        window.dispatchEvent(new CustomEvent('ytdl-play-mocha-sound'));
      } catch (_) {
        /* sound is optional */
      }
    }

    function rnd(min, max) {
      return min + Math.random() * (max - min);
    }
    function clamp(v, min, max) {
      return v < min ? min : v > max ? max : v;
    }
    function smooth(p) {
      p = clamp(p, 0, 1);
      return p * p * (3 - 2 * p);
    }
    function easeOut(p) {
      p = clamp(p, 0, 1);
      return 1 - Math.pow(1 - p, 3);
    }

    /* ---------- Timeline (seconds) ---------- */
    const STREAM_START = 0.45;
    const STREAM_END = 3.0; // the tail starts to break off from the top
    const STREAM_TAIL = 0.55; // time for the rest of the stream to fall down
    const TOTAL = 6.0;

    /* ---------- Palette: pale straw / light yellow, slightly translucent ---------- */
    // Healthy urine ranges from pale yellow to light straw; hydration shifts the
    // palette between very pale and a slightly deeper straw tone.
    const hydration = rnd(0, 1);
    const hue = rnd(45, 54);
    const sat = 52 + hydration * 18;
    function liquid(lightness, alpha) {
      return (
        'hsla(' +
        hue.toFixed(1) +
        ', ' +
        sat.toFixed(0) +
        '%, ' +
        lightness +
        '%, ' +
        alpha +
        ')'
      );
    }
    const C = {
      light: liquid(84 - hydration * 5, 0.58),
      mid: liquid(73 - hydration * 6, 0.66),
      deep: liquid(59 - hydration * 8, 0.62),
      edge: liquid(45 - hydration * 6, 0.42),
      shadow: liquid(50 - hydration * 4, 0.2),
      wet: liquid(79 - hydration * 4, 0.22),
      wetMid: liquid(69 - hydration * 4, 0.28),
      wetEdge: liquid(56, 0.3),
      wetZero: liquid(77, 0),
      gloss: 'hsla(54, 80%, 98%, 0.78)',
      glossMid: 'hsla(54, 80%, 98%, 0.22)',
      glossZero: 'hsla(54, 80%, 98%, 0)'
    };

    /* ---------- Stream geometry ---------- */
    const startY = -Math.min(pad * 0.45, 12);
    // The stream pees straight down the middle of the preview.
    const centerX = w * 0.5;
    const baseX = centerX + w * rnd(-0.012, 0.012);
    const impactX = centerX + w * rnd(-0.012, 0.012);
    // The stream lands right in the middle of the preview.
    const impactY = h * rnd(0.46, 0.54);
    const streamWidth = clamp(unit * rnd(0.075, 0.1), 5, 22);
    const headTravel = impactY - startY;
    const headDur = rnd(0.3, 0.42);
    const impactTime = STREAM_START + headDur;
    const sway = [
      {
        amp: w * rnd(0.014, 0.028),
        freq: rnd(1.1, 2.1) * Math.PI,
        phase: rnd(0, Math.PI * 2),
        speed: rnd(1.6, 2.8)
      },
      {
        amp: w * rnd(0.004, 0.01),
        freq: rnd(3.4, 5.6) * Math.PI,
        phase: rnd(0, Math.PI * 2),
        speed: rnd(-3.4, -2.0)
      }
    ];
    const widthPhase = [rnd(0, Math.PI * 2), rnd(0, Math.PI * 2)];
    const beads = [
      { off: rnd(0, 1), speed: rnd(0.32, 0.5), amp: rnd(0.16, 0.3), width: rnd(0.05, 0.09) },
      { off: rnd(0, 1), speed: rnd(0.22, 0.42), amp: rnd(0.12, 0.24), width: rnd(0.04, 0.08) }
    ];

    function progressOf(y) {
      return clamp((y - startY) / headTravel, 0, 1);
    }

    function streamX(y, t) {
      const p = progressOf(y);
      let x = baseX + (impactX - baseX) * p;
      for (let i = 0; i < sway.length; i += 1) {
        const s = sway[i];
        x += Math.sin(p * s.freq + s.phase + t * s.speed) * s.amp * (0.25 + 0.75 * p);
      }
      return x;
    }

    function streamW(y, t) {
      const p = progressOf(y);
      let k =
        1 +
        0.2 * Math.sin(p * 9.4 + t * 6.2 + widthPhase[0]) +
        0.12 * Math.sin(p * 21 + t * 9.7 + widthPhase[1]);
      for (let i = 0; i < beads.length; i += 1) {
        const b = beads[i];
        let d = p - ((b.off + t * b.speed) % 1);
        if (d < -0.5) d += 1;
        if (d > 0.5) d -= 1;
        k += b.amp * Math.exp(-(d * d) / (b.width * b.width));
      }
      return streamWidth * k * (0.82 + 0.28 * p);
    }

    /* ---------- Puddle: deformable closed contour made of springs ---------- */
    const PUDDLE_FLATTEN = 0.62;
    const puddle = {
      cx: centerX + w * rnd(-0.012, 0.012),
      cy: clamp(impactY + h * 0.02, h * 0.45, h * 0.62),
      rmax: Math.min(w * rnd(0.3, 0.38), h * rnd(0.22, 0.28)),
      growDur: rnd(1.3, 1.9),
      nodes: []
    };
    const NODE_COUNT = 16;
    for (let i = 0; i < NODE_COUNT; i += 1) {
      const angle = (i / NODE_COUNT) * Math.PI * 2 + rnd(-0.08, 0.08);
      const shape =
        1 +
        0.15 * Math.cos(2 * angle + rnd(0, Math.PI * 2)) +
        0.09 * Math.sin(3 * angle + rnd(0, Math.PI * 2)) +
        0.05 * Math.sin(5 * angle + rnd(0, Math.PI * 2)) +
        rnd(-0.06, 0.06);
      puddle.nodes.push({
        angle: angle,
        shape: Math.max(0.62, shape),
        r: 0,
        v: 0,
        phase: rnd(0, Math.PI * 2),
        wobble: rnd(0.02, 0.06),
        wobbleSpeed: rnd(0.8, 1.8)
      });
    }

    function puddleTargetRadius(node, t) {
      const grow = easeOut((t - impactTime) / puddle.growDur);
      const wobble = 1 + node.wobble * Math.sin(t * node.wobbleSpeed + node.phase) * grow;
      return puddle.rmax * node.shape * grow * wobble;
    }

    function puddlePoints() {
      const pts = [];
      for (let i = 0; i < puddle.nodes.length; i += 1) {
        const n = puddle.nodes[i];
        pts.push({
          x: puddle.cx + Math.cos(n.angle) * n.r,
          y: puddle.cy + Math.sin(n.angle) * n.r * PUDDLE_FLATTEN
        });
      }
      return pts;
    }

    function puddleRadiusAt(angle) {
      let best = 0;
      let bestDist = Infinity;
      for (let i = 0; i < puddle.nodes.length; i += 1) {
        const n = puddle.nodes[i];
        let d = Math.abs(n.angle - angle);
        if (d > Math.PI) d = Math.PI * 2 - d;
        if (d < bestDist) {
          bestDist = d;
          best = n.r;
        }
      }
      return best;
    }

    function traceClosed(points) {
      const n = points.length;
      ctx.beginPath();
      const last = points[n - 1];
      const first = points[0];
      ctx.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);
      for (let i = 0; i < n; i += 1) {
        const cur = points[i];
        const next = points[(i + 1) % n];
        ctx.quadraticCurveTo(cur.x, cur.y, (cur.x + next.x) / 2, (cur.y + next.y) / 2);
      }
      ctx.closePath();
    }

    /* ---------- Wet area: an expanding soaked patch on the preview ---------- */
    // This is the area "where he peed": it spreads out from the impact, much
    // wider than the puddle, and has its own deformable (spring) contour.
    const WET_FLATTEN = 0.7;
    const wet = {
      cx: centerX + w * rnd(-0.02, 0.02),
      cy: clamp(impactY + h * 0.02, h * 0.42, h * 0.62),
      rmax: Math.min(w * rnd(0.42, 0.5), h * rnd(0.46, 0.56)),
      growDur: rnd(2.8, 3.6),
      nodes: []
    };
    const WET_NODES = 20;
    for (let i = 0; i < WET_NODES; i += 1) {
      const angle = (i / WET_NODES) * Math.PI * 2 + rnd(-0.06, 0.06);
      const shape =
        1 +
        0.16 * Math.cos(2 * angle + rnd(0, Math.PI * 2)) +
        0.1 * Math.sin(3 * angle + rnd(0, Math.PI * 2)) +
        0.06 * Math.cos(4 * angle + rnd(0, Math.PI * 2)) +
        rnd(-0.07, 0.07);
      wet.nodes.push({
        angle: angle,
        shape: Math.max(0.6, shape),
        r: 0,
        v: 0,
        phase: rnd(0, Math.PI * 2),
        wobble: rnd(0.02, 0.05),
        wobbleSpeed: rnd(0.5, 1.4)
      });
    }

    function wetTargetRadius(node, t) {
      const grow = easeOut((t - impactTime) / wet.growDur);
      const wobble = 1 + node.wobble * Math.sin(t * node.wobbleSpeed + node.phase) * grow;
      return wet.rmax * node.shape * grow * wobble;
    }

    function wetPoints() {
      const pts = [];
      for (let i = 0; i < wet.nodes.length; i += 1) {
        const n = wet.nodes[i];
        pts.push({
          x: wet.cx + Math.cos(n.angle) * n.r,
          y: wet.cy + Math.sin(n.angle) * n.r * WET_FLATTEN
        });
      }
      return pts;
    }

    /* ---------- Trickles running down from the puddle ---------- */
    const trickles = [];
    const trickleCount = 6 + Math.floor(Math.random() * 5);
    for (let i = 0; i < trickleCount; i += 1) {
      trickles.push({
        angle: Math.PI / 2 + rnd(-1.0, 1.0),
        delay: rnd(0.25, 1.6),
        dur: rnd(0.9, 1.8),
        width: rnd(1.5, 3.1),
        meander: rnd(0.5, 1.4),
        phase: rnd(0, Math.PI * 2),
        target: 0,
        x0: 0,
        y0: 0,
        spawnTime: 0,
        spawned: false
      });
    }

    function tricklePoint(tr, s, t) {
      const k = tr.target > 0 ? s / tr.target : 0;
      return {
        x: tr.x0 + Math.cos(tr.angle) * s + Math.sin(s * 0.1 + tr.phase + t * 0.7) * tr.meander * k,
        y: tr.y0 + Math.sin(tr.angle) * s
      };
    }

    /* ---------- Droplets: impact spray and residual drips ---------- */
    const drops = [];
    const gravity = unit * rnd(4.2, 5.0);
    let splashAcc = 0;
    const ripples = [];
    let rippleAcc = 0;
    let impactBurstDone = false;
    let breakupAcc = 0;

    function spawnRipple(x, y, maxR, ttl) {
      ripples.push({
        x: x,
        y: y,
        maxR: maxR,
        life: 0,
        ttl: ttl || 0.55
      });
    }

    function spawnSplash() {
      const side = Math.random() < 0.5 ? -1 : 1;
      const big = Math.random() < 0.28;
      drops.push({
        x: streamX(impactY, elapsed) + rnd(-streamWidth * 1.1, streamWidth * 1.1),
        y: impactY + rnd(-2, 3),
        vx: side * rnd(0.06, 0.5) * w + rnd(-25, 25),
        vy: -rnd(0.55, 1.45) * h * (big ? 1.15 : 1),
        r: big ? rnd(2.6, 4.4) : rnd(1.0, 3.2),
        life: 0,
        ttl: rnd(0.6, 1.35)
      });
      // Each splash knocks the puddle contour a little: the surface wobbles.
      if (puddle.nodes.length) {
        const node = puddle.nodes[Math.floor(Math.random() * puddle.nodes.length)];
        node.v += rnd(-1, 1) * unit * 0.35;
      }
    }

    function updateDrops(dt) {
      for (let i = drops.length - 1; i >= 0; i -= 1) {
        const d = drops[i];
        d.life += dt;
        d.vy += gravity * dt;
        d.vx *= Math.max(0, 1 - 0.55 * dt);
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        const landed = d.y > impactY + unit * 0.06;
        if (d.life >= d.ttl || landed) {
          if (landed && d.vy > 0 && d.x > 2 && d.x < w - 2 && splats.length < 110) {
            // A droplet that falls back onto the preview leaves a small stain,
            // so the wet area keeps growing even after the stream stops.
            splats.push({
              x: d.x,
              y: clamp(d.y, 2, h + pad * 0.45),
              r: rnd(0.8, Math.min(2.4, d.r * 0.9)),
              appear: elapsed,
              angle: rnd(0, Math.PI * 2),
              stretch: rnd(0.7, 1.4)
            });
            if (Math.random() < 0.35) spawnRipple(d.x, d.y, unit * rnd(0.05, 0.1), 0.45);
          }
          drops.splice(i, 1);
        }
      }
    }

    const residuals = [];
    const residualCount = 4 + Math.floor(Math.random() * 4);
    for (let i = 0; i < residualCount; i += 1) {
      residuals.push({
        time: STREAM_END + rnd(0, 0.9),
        x: clamp(baseX + rnd(-w * 0.06, w * 0.06), w * 0.1, w * 0.9),
        y: startY + rnd(0, 4),
        vy: rnd(h * 0.18, h * 0.5),
        r: rnd(1.7, 3.2),
        spawned: false
      });
    }

    /* ---------- Pre-drops at the top edge ---------- */
    const preDrops = [];
    const preCount = 4 + Math.floor(Math.random() * 4);
    for (let i = 0; i < preCount; i += 1) {
      preDrops.push({
        x: clamp(baseX + rnd(-w * 0.14, w * 0.14), w * 0.08, w * 0.92),
        y: startY + rnd(1, Math.max(3, pad * 0.2)),
        r: rnd(2.0, 4.0),
        delay: rnd(0, 0.38),
        fallDelay: rnd(0.14, 0.34),
        fallSpeed: rnd(26, 58),
        phase: rnd(0, Math.PI * 2)
      });
    }

    /* ---------- Small splat stains around the impact ---------- */
    const splats = [];
    const splatCount = 24 + Math.floor(Math.random() * 12);
    for (let i = 0; i < splatCount; i += 1) {
      const a = rnd(-Math.PI, 0);
      const dist = rnd(0.04, 0.26) * unit;
      const x = clamp(impactX + Math.cos(a) * dist * rnd(0.8, 1.3), 3, w - 3);
      const y = clamp(impactY + Math.sin(a) * dist, Math.max(2, impactY - h * 0.26), h + pad * 0.55);
      splats.push({
        x: x,
        y: y,
        r: rnd(1.0, 3.6),
        appear: impactTime + rnd(0, 1.9),
        angle: rnd(0, Math.PI * 2),
        stretch: rnd(0.7, 1.4)
      });
    }

    /* ---------- Drawing ---------- */
    function drawWetArea(t) {
      if (t < impactTime) return;
      let maxR = 0;
      for (let i = 0; i < wet.nodes.length; i += 1) {
        if (wet.nodes[i].r > maxR) maxR = wet.nodes[i].r;
      }
      if (maxR < 0.4) return;
      const pts = wetPoints();
      const R = wet.rmax;
      const cx = wet.cx;
      const cy = wet.cy;
      traceClosed(pts);
      const fill = ctx.createRadialGradient(cx, cy - R * 0.12, R * 0.08, cx, cy, R * 1.02);
      fill.addColorStop(0, C.wetMid);
      fill.addColorStop(0.62, C.wet);
      fill.addColorStop(1, C.wetZero);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = C.wetEdge;
      ctx.lineWidth = Math.max(0.7, unit * 0.005);
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.save();
      traceClosed(pts);
      ctx.clip();
      const sheen = ctx.createRadialGradient(
        cx - R * 0.2,
        cy - R * 0.35,
        0,
        cx - R * 0.2,
        cy - R * 0.35,
        R * 0.7
      );
      sheen.addColorStop(0, C.glossMid);
      sheen.addColorStop(1, C.glossZero);
      ctx.fillStyle = sheen;
      ctx.fillRect(cx - R * 1.3, cy - R * 1.2, R * 2.6, R * 2.4);
      ctx.restore();
    }

    function drawRipples() {
      for (let i = 0; i < ripples.length; i += 1) {
        const r = ripples[i];
        const p = clamp(r.life / r.ttl, 0, 1);
        const rad = r.maxR * easeOut(p);
        ctx.strokeStyle = 'hsla(54, 80%, 98%, ' + (0.55 * (1 - p)).toFixed(3) + ')';
        ctx.lineWidth = Math.max(0.8, unit * 0.006 * (1 - p * 0.6));
        ctx.beginPath();
        ctx.ellipse(r.x, r.y, rad, rad * PUDDLE_FLATTEN, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    function drawPuddle(t) {
      if (t < impactTime) return;
      let maxR = 0;
      for (let i = 0; i < puddle.nodes.length; i += 1) {
        if (puddle.nodes[i].r > maxR) maxR = puddle.nodes[i].r;
      }
      if (maxR < 0.3) return;
      const pts = puddlePoints();
      const R = puddle.rmax;
      const cx = puddle.cx;
      const cy = puddle.cy;

      const fill = ctx.createRadialGradient(cx - R * 0.28, cy - R * 0.26, R * 0.04, cx, cy, R * 1.08);
      fill.addColorStop(0, C.light);
      fill.addColorStop(0.55, C.mid);
      fill.addColorStop(1, C.deep);
      traceClosed(pts);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = C.edge;
      ctx.lineWidth = Math.max(0.8, unit * 0.007);
      ctx.lineJoin = 'round';
      ctx.stroke();

      // Glossy sheen and specular highlights, clipped to the puddle.
      ctx.save();
      traceClosed(pts);
      ctx.clip();
      const sheen = ctx.createRadialGradient(
        cx - R * 0.34,
        cy - R * 0.3,
        0,
        cx - R * 0.34,
        cy - R * 0.3,
        R * 0.85
      );
      sheen.addColorStop(0, C.gloss);
      sheen.addColorStop(0.45, C.glossMid);
      sheen.addColorStop(1, C.glossZero);
      ctx.fillStyle = sheen;
      ctx.fillRect(cx - R * 1.6, cy - R * 1.4, R * 3.2, R * 2.8);
      ctx.fillStyle = 'hsla(54, 80%, 98%, 0.6)';
      ctx.beginPath();
      ctx.ellipse(cx - R * 0.36, cy - R * 0.32, R * 0.16, R * 0.055, -0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(cx + R * 0.2, cy - R * 0.14, R * 0.07, R * 0.03, 0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'hsla(54, 80%, 95%, 0.42)';
      ctx.lineWidth = Math.max(1, unit * 0.008);
      ctx.lineCap = 'round';
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < pts.length; i += 1) {
        if (pts[i].y >= cy) continue;
        if (!started) {
          ctx.moveTo(pts[i].x, pts[i].y + unit * 0.03);
          started = true;
        } else {
          ctx.lineTo(pts[i].x, pts[i].y + unit * 0.03);
        }
      }
      ctx.stroke();
      drawRipples();
      ctx.restore();
    }

    function drawTrickles(t) {
      for (let i = 0; i < trickles.length; i += 1) {
        const tr = trickles[i];
        if (!tr.spawned) continue;
        const grow = easeOut((t - tr.spawnTime) / tr.dur);
        const len = tr.target * grow;
        if (len < 1.2) continue;
        const count = Math.max(4, Math.ceil(len / 3));
        const samples = [];
        for (let s = 0; s <= count; s += 1) {
          const ss = (len * s) / count;
          const pt = tricklePoint(tr, ss, t);
          const k = tr.target > 0 ? ss / tr.target : 0;
          samples.push({
            x: pt.x,
            y: pt.y,
            hw: Math.max(0.3, tr.width * 0.5 * (1 - 0.72 * k))
          });
        }
        const first = samples[0];
        const last = samples[samples.length - 1];
        ctx.beginPath();
        ctx.moveTo(first.x - first.hw, first.y);
        for (let s = 1; s < samples.length; s += 1) {
          ctx.lineTo(samples[s].x - samples[s].hw, samples[s].y);
        }
        ctx.lineTo(last.x + last.hw, last.y);
        for (let s = samples.length - 2; s >= 0; s -= 1) {
          ctx.lineTo(samples[s].x + samples[s].hw, samples[s].y);
        }
        ctx.closePath();
        const grad = ctx.createLinearGradient(first.x, first.y, last.x, last.y);
        grad.addColorStop(0, C.mid);
        grad.addColorStop(0.55, C.light);
        grad.addColorStop(1, C.mid);
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.strokeStyle = 'hsla(54, 80%, 95%, 0.5)';
        ctx.lineWidth = Math.max(0.6, tr.width * 0.22);
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (let s = 0; s < samples.length; s += 1) {
          const p = samples[s];
          const x = p.x - p.hw * 0.35;
          if (s === 0) ctx.moveTo(x, p.y);
          else ctx.lineTo(x, p.y);
        }
        ctx.stroke();
        if (len > 3) {
          const beadR = tr.width * 0.55;
          const bead = ctx.createRadialGradient(
            last.x - beadR * 0.3,
            last.y - beadR * 0.3,
            0,
            last.x,
            last.y,
            beadR
          );
          bead.addColorStop(0, C.gloss);
          bead.addColorStop(0.5, C.light);
          bead.addColorStop(1, C.deep);
          ctx.fillStyle = bead;
          ctx.beginPath();
          ctx.arc(last.x, last.y, beadR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    function drawSplats(t) {
      for (let i = 0; i < splats.length; i += 1) {
        const s = splats[i];
        const p = smooth((t - s.appear) / 0.25);
        if (p <= 0) continue;
        const r = s.r * (0.5 + 0.5 * p);
        ctx.save();
        ctx.globalAlpha = p;
        ctx.translate(s.x, s.y);
        ctx.rotate(s.angle);
        ctx.scale(s.stretch, 1);
        const g = ctx.createRadialGradient(-r * 0.3, -r * 0.3, 0, 0, 0, r * 1.05);
        g.addColorStop(0, C.light);
        g.addColorStop(0.7, C.mid);
        g.addColorStop(1, C.deep);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    function drawStream(t) {
      if (t < STREAM_START) return;
      const headP = clamp((t - STREAM_START) / headDur, 0, 1);
      const headY = startY + headP * headTravel;
      const tailP = clamp((t - STREAM_END) / STREAM_TAIL, 0, 1);
      const tailY = startY + tailP * headTravel;
      const top = Math.max(startY, tailY);
      const bottom = Math.min(impactY, headY);
      if (bottom - top < 1.5) return;

      function buildRow(y) {
        let hw = streamW(y, t) / 2;
        if (t > STREAM_END) {
          // The tail thins out into a point as it breaks away.
          hw *= smooth((y - top) / Math.max(1, streamWidth * 1.8));
        }
        if (headP < 1) {
          // A slightly bulbous falling head.
          const d = bottom - y;
          hw *= 0.72 + 0.28 * smooth(d / Math.max(1, streamWidth * 1.6));
          hw += streamWidth * 0.12 * Math.exp(-(d * d) / (streamWidth * streamWidth * 1.4));
        }
        return { y: y, x: streamX(y, t), hw: Math.max(0.15, hw) };
      }

      const rows = [];
      const step = Math.max(2, (bottom - top) / 30);
      for (let y = top; y < bottom; y += step) rows.push(buildRow(y));
      rows.push(buildRow(bottom));

      function ribbonPath(offset, widthScale) {
        const left = [];
        const right = [];
        for (let i = 0; i < rows.length; i += 1) {
          const r = rows[i];
          const hw = Math.max(0.1, r.hw * widthScale);
          const cx = r.x + offset;
          left.push(cx - hw);
          right.push(cx + hw);
        }
        ctx.beginPath();
        ctx.moveTo(left[0], rows[0].y);
        for (let i = 1; i < rows.length; i += 1) ctx.lineTo(left[i], rows[i].y);
        const lastRow = rows[rows.length - 1];
        const lastHw = Math.max(0.1, lastRow.hw * widthScale);
        const capCx = lastRow.x + offset;
        for (let k = 1; k <= 8; k += 1) {
          const a = Math.PI - (k / 8) * Math.PI;
          ctx.lineTo(capCx + Math.cos(a) * lastHw, lastRow.y + Math.sin(a) * lastHw);
        }
        for (let i = right.length - 2; i >= 0; i -= 1) ctx.lineTo(right[i], rows[i].y);
        ctx.closePath();
      }

      // Main body of the stream.
      const grad = ctx.createLinearGradient(0, top, 0, bottom);
      grad.addColorStop(0, C.light);
      grad.addColorStop(0.35, C.mid);
      grad.addColorStop(0.72, C.light);
      grad.addColorStop(1, C.mid);
      ribbonPath(0, 1);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = C.edge;
      ctx.lineWidth = Math.max(0.7, streamWidth * 0.06);
      ctx.lineJoin = 'round';
      ctx.stroke();

      // Darker shade along the right edge for volume.
      ribbonPath(streamWidth * 0.3, 0.34);
      ctx.fillStyle = C.shadow;
      ctx.fill();

      // Wet glossy highlight along the left side.
      const gloss = ctx.createLinearGradient(0, top, 0, bottom);
      gloss.addColorStop(0, 'hsla(54, 80%, 96%, 0.62)');
      gloss.addColorStop(0.5, 'hsla(54, 80%, 96%, 0.42)');
      gloss.addColorStop(1, 'hsla(54, 80%, 96%, 0.3)');
      ribbonPath(-streamWidth * 0.27, 0.24);
      ctx.fillStyle = gloss;
      ctx.fill();

      // Short bright glints sliding down with the flow.
      const span = bottom - top;
      if (span > streamWidth * 4) {
        for (let i = 0; i < 3; i += 1) {
          const y = top + ((i + 0.5) * span * 0.34 + t * 190) % (span * 0.86) + span * 0.07;
          if (y <= top + streamWidth || y >= bottom - streamWidth * 0.6) continue;
          const x = streamX(y, t) - streamW(y, t) * 0.23;
          const len = Math.max(2.5, streamW(y, t) * 0.5);
          ctx.strokeStyle = 'hsla(54, 80%, 98%, 0.65)';
          ctx.lineWidth = Math.max(1, streamWidth * 0.09);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(x, y - len * 0.5);
          ctx.lineTo(x + 0.4, y + len * 0.5);
          ctx.stroke();
        }
      }
    }

    function drawPreDrop(x, y, r, alpha) {
      if (alpha <= 0 || r <= 0.15) return;
      const grad = ctx.createRadialGradient(x - r * 0.3, y - r * 0.25, r * 0.05, x, y, r * 1.2);
      grad.addColorStop(0, C.light);
      grad.addColorStop(0.65, C.mid);
      grad.addColorStop(1, C.deep);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - r * 0.62, y - r * 0.35);
      ctx.quadraticCurveTo(x - r * 0.25, y - r * 1.3, x, y - r * 1.9);
      ctx.quadraticCurveTo(x + r * 0.25, y - r * 1.3, x + r * 0.62, y - r * 0.35);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'hsla(54, 80%, 97%, 0.7)';
      ctx.beginPath();
      ctx.ellipse(x - r * 0.3, y - r * 0.28, r * 0.3, r * 0.16, -0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    function drawPreDrops(t) {
      for (let i = 0; i < preDrops.length; i += 1) {
        const d = preDrops[i];
        if (t < d.delay) continue;
        const grow = smooth((t - d.delay) / 0.22);
        const fall = Math.max(0, t - d.delay - d.fallDelay);
        const fade = 1 - smooth((t - 0.72) / 0.34);
        if (fade <= 0) continue;
        const r = d.r * (0.25 + 0.75 * grow) * (1 + 0.12 * Math.sin(t * 9 + d.phase));
        const y = d.y + fall * d.fallSpeed + Math.sin(t * 6 + d.phase) * 0.6 * grow;
        const x = d.x + Math.sin(t * 2.4 + d.phase) * 0.8;
        drawPreDrop(x, y, r, fade * 0.95);
      }
    }

    function drawDrops() {
      for (let i = 0; i < drops.length; i += 1) {
        const d = drops[i];
        const fade = 1 - smooth((d.life - d.ttl * 0.7) / (d.ttl * 0.3));
        if (fade <= 0) continue;
        const speed = Math.sqrt(d.vx * d.vx + d.vy * d.vy);
        const stretch = 1 + Math.min(0.55, speed / (unit * 9));
        const angle = Math.atan2(d.vy, d.vx) - Math.PI / 2;
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.translate(d.x, d.y);
        ctx.rotate(angle);
        const g = ctx.createRadialGradient(-d.r * 0.35, -d.r * 0.4, d.r * 0.05, 0, 0, d.r * 1.25);
        g.addColorStop(0, C.light);
        g.addColorStop(0.62, C.mid);
        g.addColorStop(1, C.deep);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(0, 0, d.r, d.r * stretch, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'hsla(54, 80%, 98%, 0.6)';
        ctx.beginPath();
        ctx.ellipse(-d.r * 0.3, -d.r * 0.3, d.r * 0.28, d.r * 0.16, -0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    function update(dt) {
      const t = elapsed;
      // Deformable puddle contour: a damped spring per contour node.
      for (let i = 0; i < puddle.nodes.length; i += 1) {
        const node = puddle.nodes[i];
        const target = puddleTargetRadius(node, t);
        node.v += (target - node.r) * 26 * dt;
        node.v *= Math.exp(-7.5 * dt);
        node.r += node.v * dt;
        if (node.r < 0) {
          node.r = 0;
          node.v = 0;
        }
      }

      // Wet area contour: slower, gel-like springs so the soaked patch keeps
      // spreading organically around the impact.
      for (let i = 0; i < wet.nodes.length; i += 1) {
        const node = wet.nodes[i];
        const target = wetTargetRadius(node, t);
        node.v += (target - node.r) * 11 * dt;
        node.v *= Math.exp(-4.5 * dt);
        node.r += node.v * dt;
        if (node.r < 0) {
          node.r = 0;
          node.v = 0;
        }
      }

      // Impact spray while the stream is hitting the preview.
      if (t >= impactTime && t <= STREAM_END + 0.3) {
        if (!impactBurstDone) {
          impactBurstDone = true;
          for (let i = 0; i < 14; i += 1) spawnSplash();
          spawnRipple(streamX(impactY, t), impactY, unit * 0.12, 0.7);
          spawnRipple(streamX(impactY, t), impactY, unit * 0.08, 0.55);
        }
        splashAcc += dt * 62;
        while (splashAcc >= 1) {
          splashAcc -= 1;
          spawnSplash();
        }
        rippleAcc += dt;
        if (rippleAcc >= 0.14) {
          rippleAcc = 0;
          spawnRipple(streamX(impactY, t), impactY, unit * rnd(0.06, 0.11), rnd(0.45, 0.65));
        }
      }

      // The stream breaks into drops as its tail falls.
      if (t > STREAM_END && t < STREAM_END + STREAM_TAIL) {
        breakupAcc += dt * 55;
        const tp = clamp((t - STREAM_END) / STREAM_TAIL, 0, 1);
        const ty = startY + tp * headTravel;
        if (ty > startY + streamWidth) {
          while (breakupAcc >= 1) {
            breakupAcc -= 1;
            drops.push({
              x: streamX(ty, t) + rnd(-streamWidth * 0.35, streamWidth * 0.35),
              y: ty + rnd(-4, 4),
              vx: rnd(-14, 14),
              vy: rnd(h * 0.08, h * 0.35),
              r: rnd(1.2, 2.9),
              life: 0,
              ttl: 1.6
            });
          }
        } else {
          breakupAcc = 0;
        }
      }

      // Ripples fade out.
      for (let i = ripples.length - 1; i >= 0; i -= 1) {
        ripples[i].life += dt;
        if (ripples[i].life >= ripples[i].ttl) ripples.splice(i, 1);
      }

      // Residual drops after the stream has broken off.
      for (let i = 0; i < residuals.length; i += 1) {
        const r = residuals[i];
        if (r.spawned || t < r.time) continue;
        r.spawned = true;
        drops.push({
          x: r.x,
          y: r.y,
          vx: rnd(-10, 10),
          vy: r.vy,
          r: r.r,
          life: 0,
          ttl: 1.6
        });
      }

      // Trickles start once the puddle has grown under them.
      for (let i = 0; i < trickles.length; i += 1) {
        const tr = trickles[i];
        if (tr.spawned || t < impactTime + tr.delay) continue;
        tr.spawned = true;
        tr.spawnTime = t;
        const a = tr.angle;
        const rr = Math.max(0, puddleRadiusAt(a));
        tr.x0 = puddle.cx + Math.cos(a) * rr * 0.94;
        tr.y0 = puddle.cy + Math.sin(a) * rr * PUDDLE_FLATTEN * 0.94;
        const sinA = Math.max(0.25, Math.sin(a));
        const room = (h + pad * 0.5 - tr.y0) / sinA;
        tr.target = Math.max(6, Math.min(rnd(0.1, 0.28) * h, room));
      }

      updateDrops(dt);
    }

    const draw = function draw() {
      const t = elapsed;
      ctx.clearRect(0, 0, cw, ch);
      ctx.save();
      ctx.translate(pad, pad);
      drawWetArea(t);
      drawPuddle(t);
      drawTrickles(t);
      drawSplats(t);
      drawStream(t);
      drawPreDrops(t);
      drawDrops();
      ctx.restore();
    };

    let elapsed = 0;
    let last = performance.now();
    function frame(now) {
      if (!host.isConnected) return;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      elapsed += dt;
      if (elapsed >= STREAM_START) playMochaSound();
      update(dt);
      draw();
      if (elapsed < TOTAL) window.requestAnimationFrame(frame);
    }

    draw();
    window.requestAnimationFrame(frame);
  }

  /**
   *   POOP ENGINE 4K — the fecal matter simulation engine (v1.5.1)
   *   No emoji, no fonts, 100% procedural.
   *
   * The first animation: an elongated, lumpy fecal log (irregular contour,
   * fuller at the ends, thinner in the middle) falls onto the preview from
   * above (the preview is treated as a flat surface seen from above), lands
   * with a soft plop, throws out an even random spray of droplets and stays
   * there until the page is reloaded.
   *
   * Every run is different: the log's lumps, its rotation angle, the spin
   * while falling and the number/size/position of the droplets are random.
   *
   * The splatter is rendered on its own fixed layer attached to <body> and
   * positioned above the preview (with extra padding around it), NOT inside
   * the thumbnail. That way it stays visible when YouTube plays the hover
   * preview video over the thumbnail and does not disappear when YouTube
   * re-renders the thumbnail's contents. Droplets may land a little outside
   * the preview, inside the padded layer.
   *
   * Physics:
   *  - fall: the whole body rotates and its height z drops under gravity; the
   *    top-down perspective makes it shrink as it approaches the surface;
   *  - impact: blobs get a small outward velocity in the plane of the preview
   *    and the cohesion links let the body plump up slightly without losing
   *    its elongated shape;
   *  - plane friction slows everything down; droplets fly to stratified random
   *    targets spread evenly over the whole padded area;
   *  - there is no "floor line" at the bottom of the thumbnail.
   */
  function playPoopAnimation(container, previewEl) {
    // Powering up PoopEngine4K...
    if (!container || !previewEl) return;

    const startHref = location.href;
    const rect = previewEl.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 30) return;
    if (
      rect.bottom <= 0 ||
      rect.top >= window.innerHeight ||
      rect.right <= 0 ||
      rect.left >= window.innerWidth
    ) {
      return;
    }

    animatedCards.add(container);

    // Sound effect is played exactly at the moment the mass hits the preview
    // (see playPoopSound below), not while it is still falling.
    let soundPlayed = false;
    function playPoopSound() {
      if (soundPlayed) return;
      soundPlayed = true;
      // content.js lives in the MAIN world and cannot load chrome-extension://
      // resources, so bridge.js (ISOLATED world) listens for this DOM event
      // and plays the bundled poop.mp3.
      try {
        window.dispatchEvent(new CustomEvent('ytdl-play-poop-sound'));
      } catch (_) {
        /* sound is optional */
      }
    }

    const host = document.createElement('div');
    host.className = 'ytdl-anim-overlay';
    host.setAttribute('data-ytdl-animation', 'poop');
    host.style.cssText =
      'position:fixed;left:0;top:0;overflow:hidden;pointer-events:none;z-index:' +
      overlayZIndex(container) +
      ';';
    const shadow = host.attachShadow({ mode: 'open' });

    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:100%;height:100%;';
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = rect.width;
    const h = rect.height;
    // Small extra room around the preview so a few droplets can fly slightly
    // beyond it without reaching far into neighbouring UI.
    const pad = Math.round(Math.max(14, Math.min(w, h) * 0.2));
    const cw = w + pad * 2;
    const ch = h + pad * 2;
    host.style.width = cw + 'px';
    host.style.height = ch + 'px';
    canvas.width = Math.max(1, Math.round(cw * dpr));
    canvas.height = Math.max(1, Math.round(ch * dpr));
    shadow.appendChild(canvas);
    const overlayLayer = getOverlayLayer(container) || document.body;
    overlayLayer.appendChild(host);

    // Follow the preview: scroll, resize and YouTube's own layout changes.
    function resolvePreviewRect() {
      const candidate = findPreviewElement(container);
      if (candidate) {
        const r = candidate.getBoundingClientRect();
        if (r.width >= 20 && r.height >= 20) return r;
      }
      if (previewEl.isConnected) {
        const r2 = previewEl.getBoundingClientRect();
        if (r2.width >= 20 && r2.height >= 20) return r2;
      }
      return null;
    }

    function place() {
      if (!host.isConnected) return;
      // Any tab / URL change wipes all splatters (see watchNavigation).
      if (location.href !== startHref) {
        clearAllAnimations();
        return;
      }
      if (!container.isConnected && !previewEl.isConnected) {
        teardown();
        return;
      }
      const r = resolvePreviewRect();
      if (!r) {
        // The card is hidden or being re-rendered: never leave the layer at a
        // stale position over other UI (e.g. the chips row).
        host.style.visibility = 'hidden';
        return;
      }
      host.style.visibility = '';
      host.style.left = Math.round(r.left - pad) + 'px';
      host.style.top = Math.round(r.top - pad) + 'px';

      // When the card slides under the sticky masthead / chips bar, clip away
      // the part of the splatter that lies behind those bars, so it never
      // paints over the chips row.
      const hostTop = Math.round(r.top - pad);
      const cover = topBarCoverBottom(r, host);
      const clip = cover > hostTop ? Math.round(cover - hostTop) : 0;
      host.style.clipPath = clip > 0 ? 'inset(' + clip + 'px 0 0 0)' : '';
    }

    function teardown() {
      activeAnimations.delete(teardown);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      window.clearInterval(positionTimer);
      try {
        host.remove();
      } catch (_) {
        /* ignore */
      }
    }

    const positionTimer = window.setInterval(place, 400);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    activeAnimations.add(teardown);
    place();

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      teardown();
      return;
    }
    ctx.scale(dpr, dpr);

    /* -------------------------- simulation setup -------------------------- */

    // A fresh seed for every dislike: the shape, rotation and droplets differ
    // each time.
    let seed = (Math.random() * 0xffffffff) >>> 0;
    function rand() {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    }

    const size = Math.max(52, Math.min(150, Math.min(w * 0.42, h * 0.52)));
    // The preview occupies [pad, pad + w] x [pad, pad + h] inside the canvas.
    const cx = pad + w / 2;
    const cy = pad + h / 2;
    const FALL_Z = 1.05; // starting height above the preview, in units of `size`
    const PERSPECTIVE = 0.45; // how much bigger the mass looks while falling
    const GRAVITY_Z = 15; // gravity toward the preview surface
    const PLANE_FRICTION = 4.2; // friction of the mass against the preview
    const spin = (Math.random() < 0.5 ? -1 : 1) * (1.0 + Math.random() * 1.6); // rad/s

    // Elongated log built in local coordinates: [x, y, radius] in units of
    // `size` (y grows down). The radius is larger at both ends and pinched in
    // the middle, with random bumps along the sides so the contour is uneven.
    const LAYOUT = [];
    {
      const segments = 22;
      const bendDir = rand() < 0.5 ? -1 : 1;
      for (let i = 0; i < segments; i += 1) {
        const t = i / (segments - 1);
        const x = (t - 0.5) * 0.82;
        const waist = Math.exp(-Math.pow((t - 0.5) / 0.17, 2));
        const radius =
          0.2 + 0.04 * Math.cos((t - 0.5) * Math.PI * 2) - 0.035 * waist + (rand() - 0.5) * 0.03;
        const y = bendDir * Math.sin(t * Math.PI) * 0.06 + (rand() - 0.5) * 0.07;
        LAYOUT.push([x, y, radius]);
      }
      // Extra lumps stuck to the sides: makes the outline visibly irregular.
      for (let i = 0; i < 5; i += 1) {
        const t = 0.15 + rand() * 0.7;
        const side = rand() < 0.5 ? -1 : 1;
        LAYOUT.push([
          (t - 0.5) * 0.82,
          side * (0.08 + rand() * 0.07),
          0.08 + rand() * 0.045
        ]);
      }
    }

    const particles = LAYOUT.map(function (entry) {
      const ux = entry[0] + (rand() - 0.5) * 0.015;
      const uy = entry[1] + (rand() - 0.5) * 0.015;
      const r = entry[2] * size * (0.95 + rand() * 0.1);
      return {
        x: cx + ux * size,
        y: cy + uy * size,
        vx: 0,
        vy: 0,
        r: r
      };
    });

    function rotateRigid(delta) {
      const c = Math.cos(delta);
      const s = Math.sin(delta);
      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        const dx = p.x - cx;
        const dy = p.y - cy;
        p.x = cx + dx * c - dy * s;
        p.y = cy + dx * s + dy * c;
      }
    }
    // Random orientation for every dislike.
    rotateRigid(Math.random() * Math.PI * 2);

    // Cohesion: connect blobs that were neighbours in the initial shape. The
    // links only pull when stretched and let the mass plump up after impact.
    const constraints = [];
    for (let i = 0; i < particles.length; i += 1) {
      for (let j = i + 1; j < particles.length; j += 1) {
        const dx = particles[j].x - particles[i].x;
        const dy = particles[j].y - particles[i].y;
        const dist = Math.hypot(dx, dy);
        if (dist < size * 0.44) constraints.push({ a: i, b: j, rest: dist });
      }
    }

    // A few corn bits stuck in the mass: particle index, offsets and radius.
    const corn = [
      { part: 3, ox: -0.03 * size, oy: 0.05 * size, r: 0.022 * size, rot: 0.4 },
      { part: 12, ox: 0.05 * size, oy: -0.02 * size, r: 0.02 * size, rot: -0.7 },
      { part: 20, ox: -0.03 * size, oy: 0.04 * size, r: 0.017 * size, rot: 1.1 }
    ];

    // Surface texture: dark blotches and lighter/darker grains attached to
    // blobs, so the mass does not look like a smooth plastic puddle.
    const texture = [];
    for (let i = 0; i < 46; i += 1) {
      const large = i < 4;
      texture.push({
        part: Math.floor(rand() * particles.length),
        ox: (rand() - 0.5) * 0.2 * size,
        oy: (rand() - 0.5) * 0.2 * size,
        r: size * (large ? 0.035 + rand() * 0.035 : 0.01 + rand() * 0.02),
        dark: large ? true : rand() < 0.7
      });
    }

    const droplets = [];
    let z = FALL_Z;
    let vz = 0;
    let impacted = false;
    let impactTime = 0;
    let elapsed = 0;
    let lastMovement = 0;

    function spawnDroplets() {
      function addDroplet(tx, ty) {
        const big = Math.random() < 0.15;
        const r = size * (big ? 0.045 + Math.random() * 0.035 : 0.012 + Math.random() * 0.026);
        const source = particles[Math.floor(rand() * particles.length)];
        droplets.push({
          x0: source.x,
          y0: source.y,
          x: source.x,
          y: source.y,
          tx: tx,
          ty: ty,
          t: 0,
          dur: 0.26 + Math.random() * 0.34,
          r: r,
          rest: false,
          isDroplet: true
        });
      }

      // Most of the spray is concentrated on the preview itself: stratified
      // random targets over the preview rectangle, so the splashes are spread
      // evenly across the whole thumbnail.
      const cols = 7;
      const rows = 5;
      const cellW = w / cols;
      const cellH = h / rows;
      for (let gy = 0; gy < rows; gy += 1) {
        for (let gx = 0; gx < cols; gx += 1) {
          if (Math.random() < 0.18) continue;
          const tx = pad + (gx + 0.15 + Math.random() * 0.7) * cellW;
          const ty = pad + (gy + 0.15 + Math.random() * 0.7) * cellH;
          addDroplet(tx, ty);
        }
      }

      // A few random droplets escape beyond the preview. This is not a hard
      // boundary or a fixed count: anywhere from 1 to 4 droplets, random spots.
      const outsideCount = 1 + Math.floor(Math.random() * 4);
      let placed = 0;
      let attempts = 0;
      while (placed < outsideCount && attempts < 40) {
        attempts += 1;
        const tx = Math.random() * cw;
        const ty = Math.random() * ch;
        if (tx > pad && tx < pad + w && ty > pad && ty < pad + h) continue; // inside the preview
        addDroplet(tx, ty);
        placed += 1;
      }

      host.setAttribute('data-ytdl-droplets', String(droplets.length));
    }

    function splash() {
      // A small outward nudge makes the log plump up a little without losing
      // its elongated shape.
      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        const dx = p.x - cx;
        const dy = p.y - cy;
        const d = Math.hypot(dx, dy) || 1;
        const speed = size * (0.15 + rand() * 0.45);
        p.vx = (dx / d) * speed + (rand() - 0.5) * size * 0.22;
        p.vy = (dy / d) * speed + (rand() - 0.5) * size * 0.22;
      }
      spawnDroplets();
    }

    function solveConstraints() {
      const stiffness = 0.34;
      const maxRest = 1.12;
      for (let iteration = 0; iteration < 3; iteration += 1) {
        for (let k = 0; k < constraints.length; k += 1) {
          const link = constraints[k];
          const a = particles[link.a];
          const b = particles[link.b];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy) || 0.0001;
          const target = link.rest * maxRest;
          if (dist > target) {
            const diff = ((dist - target) / dist) * 0.5 * stiffness;
            a.x += dx * diff;
            a.y += dy * diff;
            b.x -= dx * diff;
            b.y -= dy * diff;
          } else if (dist < link.rest * 0.55) {
            const diff = ((link.rest * 0.55 - dist) / dist) * 0.5 * stiffness * 0.5;
            a.x -= dx * diff;
            a.y -= dy * diff;
            b.x += dx * diff;
            b.y += dy * diff;
          }
        }
      }
    }

    function step(dt) {
      if (!impacted) {
        // Falling: rotate the rigid body and drop its height under gravity.
        // The top-down perspective (scale in draw) makes it shrink toward the
        // preview as it gets closer to the surface.
        rotateRigid(spin * dt);
        vz -= GRAVITY_Z * dt;
        z += vz * dt;
        lastMovement = elapsed;
        if (z <= 0) {
          z = 0;
          impacted = true;
          impactTime = elapsed;
          playPoopSound();
          splash();
        }
        return;
      }

      let moveMax = 0;
      const damp = Math.exp(-PLANE_FRICTION * dt);

      // Integrate in the plane of the preview.
      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        p.vx *= damp;
        p.vy *= damp;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }

      solveConstraints();

      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        // The log itself stays inside the preview: bounce softly off its edges.
        const minX = pad + p.r * 0.3;
        const maxX = pad + w - p.r * 0.3;
        const minY = pad + p.r * 0.3;
        const maxY = pad + h - p.r * 0.3;
        if (p.x < minX) { p.x = minX; p.vx = Math.abs(p.vx) * 0.2; }
        if (p.x > maxX) { p.x = maxX; p.vx = -Math.abs(p.vx) * 0.2; }
        if (p.y < minY) { p.y = minY; p.vy = Math.abs(p.vy) * 0.2; }
        if (p.y > maxY) { p.y = maxY; p.vy = -Math.abs(p.vy) * 0.2; }
        const speed = Math.hypot(p.vx, p.vy);
        if (speed > moveMax) moveMax = speed;
      }

      // Droplets fly from the impact point to their own target with a
      // decelerating motion, then stay there as flat smudges.
      for (let i = 0; i < droplets.length; i += 1) {
        const d = droplets[i];
        if (d.rest) continue;
        d.t += dt;
        const u = Math.min(1, d.t / d.dur);
        const ease = 1 - (1 - u) * (1 - u);
        d.x = d.x0 + (d.tx - d.x0) * ease;
        d.y = d.y0 + (d.ty - d.y0) * ease;
        if (u >= 1) {
          d.x = d.tx;
          d.y = d.ty;
          d.rest = true;
        }
      }

      if (moveMax > 20) lastMovement = elapsed;
      else {
        for (let i = 0; i < droplets.length; i += 1) {
          if (!droplets[i].rest) {
            lastMovement = elapsed;
            break;
          }
        }
      }
    }

    function draw() {
      ctx.clearRect(0, 0, cw, ch);
      const all = particles.concat(droplets);
      const scale = impacted ? 1 : 1 + PERSPECTIVE * Math.max(0, z);

      // Top-down perspective: while falling the mass looks closer to the
      // viewer (bigger); on impact scale becomes 1.
      function sx(p) {
        return cx + (p.x - cx) * scale;
      }
      function sy(p) {
        return cy + (p.y - cy) * scale;
      }
      function sr(p) {
        return p.r * scale;
      }

      // Soft shadow on the preview surface (no floor line: the preview itself
      // is the surface the mass lies on).
      let spread = 0;
      for (let i = 0; i < particles.length; i += 1) {
        const dx = particles[i].x - cx;
        const dy = particles[i].y - cy;
        const d = Math.hypot(dx, dy);
        if (d > spread) spread = d;
      }
      const shadowRadius = impacted ? Math.max(size * 0.5, spread + size * 0.28) : size * 0.55;
      const shadowAlpha = impacted ? 0.34 : 0.16 + 0.16 * (1 - Math.min(1, z / FALL_Z));
      const contact = ctx.createRadialGradient(
        cx,
        cy + size * 0.05,
        2,
        cx,
        cy + size * 0.05,
        shadowRadius
      );
      contact.addColorStop(0, 'rgba(0, 0, 0, ' + shadowAlpha + ')');
      contact.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.save();
      ctx.fillStyle = contact;
      ctx.beginPath();
      ctx.ellipse(cx, cy + size * 0.05, shadowRadius, shadowRadius * 0.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (all.length === 0) return;

      function paintBlob(p, extra) {
        ctx.beginPath();
        if (p.isDroplet) {
          // A landed droplet is a flat smudge, not a ball.
          const rx = sr(p) * 1.3;
          const ry = sr(p) * 0.85;
          ctx.ellipse(sx(p), sy(p), rx + extra, ry + extra * 0.5, 0, 0, Math.PI * 2);
        } else {
          ctx.arc(sx(p), sy(p), sr(p) + extra, 0, Math.PI * 2);
        }
        ctx.fill();
      }

      // 1. Merged silhouette: dark rim, then flesh. A small blur melts the
      // individual circles into one smooth, continuous mass instead of a
      // bunch of separate balls.
      ctx.save();
      ctx.filter = 'blur(1.5px)';
      ctx.fillStyle = '#241206';
      for (let i = 0; i < all.length; i += 1) paintBlob(all[i], Math.max(1.1, sr(all[i]) * 0.11));
      ctx.filter = 'blur(0.35px)';
      ctx.fillStyle = '#4f2f16';
      for (let i = 0; i < all.length; i += 1) paintBlob(all[i], 0);
      ctx.restore();

      // 2. Everything below is painted only where the silhouette already is.
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';

      const bodyGradient = ctx.createLinearGradient(0, cy - size * 0.9, 0, cy + size * 0.95);
      bodyGradient.addColorStop(0, 'rgba(255, 214, 160, 0.16)');
      bodyGradient.addColorStop(0.4, 'rgba(255, 214, 160, 0)');
      bodyGradient.addColorStop(1, 'rgba(18, 7, 0, 0.45)');
      ctx.fillStyle = bodyGradient;
      ctx.fillRect(0, 0, cw, ch);

      // One shared key light from the top-left, so the whole mass reads as a
      // single object rather than a heap of individually lit balls.
      const keyLight = ctx.createRadialGradient(
        cx - size * 0.3,
        cy - size * 0.35,
        size * 0.05,
        cx - size * 0.3,
        cy - size * 0.35,
        size * 1.25
      );
      keyLight.addColorStop(0, 'rgba(208, 148, 86, 0.28)');
      keyLight.addColorStop(0.55, 'rgba(208, 148, 86, 0.06)');
      keyLight.addColorStop(1, 'rgba(208, 148, 86, 0)');
      ctx.fillStyle = keyLight;
      ctx.fillRect(0, 0, cw, ch);

      for (let i = 0; i < all.length; i += 1) {
        const p = all[i];
        const r = sr(p);
        const px = sx(p);
        const py = sy(p);
        const shade = ctx.createRadialGradient(
          px - r * 0.35,
          py - r * 0.4,
          r * 0.05,
          px,
          py,
          r * 1.05
        );
        shade.addColorStop(0, 'rgba(158, 104, 55, 0.42)');
        shade.addColorStop(0.5, 'rgba(120, 74, 34, 0.18)');
        shade.addColorStop(1, 'rgba(70, 40, 18, 0)');
        ctx.fillStyle = shade;
        ctx.beginPath();
        ctx.arc(px, py, r * 1.02, 0, Math.PI * 2);
        ctx.fill();
      }

      // Corn bits.
      for (let i = 0; i < corn.length; i += 1) {
        const bit = corn[i];
        const owner = particles[bit.part];
        if (!owner) continue;
        ctx.save();
        ctx.translate(sx(owner) + bit.ox * scale, sy(owner) + bit.oy * scale);
        ctx.rotate(bit.rot);
        ctx.fillStyle = '#d9b25a';
        ctx.strokeStyle = 'rgba(90, 62, 20, 0.85)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(0, 0, bit.r * scale * 1.35, bit.r * scale, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // Surface texture: soft dark blotches and grains, clipped to the body.
      for (let i = 0; i < texture.length; i += 1) {
        const mark = texture[i];
        const owner = particles[mark.part];
        if (!owner) continue;
        const tx = sx(owner) + mark.ox * scale;
        const ty = sy(owner) + mark.oy * scale;
        const radius = mark.r * scale * 2.2;
        const spot = ctx.createRadialGradient(tx, ty, 0, tx, ty, radius);
        if (mark.dark) {
          spot.addColorStop(0, 'rgba(26, 13, 5, 0.4)');
          spot.addColorStop(1, 'rgba(26, 13, 5, 0)');
        } else {
          spot.addColorStop(0, 'rgba(186, 132, 78, 0.3)');
          spot.addColorStop(1, 'rgba(186, 132, 78, 0)');
        }
        ctx.fillStyle = spot;
        ctx.beginPath();
        ctx.arc(tx, ty, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // A few restrained wet glints on some of the blobs.
      ctx.fillStyle = 'rgba(255, 238, 214, 0.28)';
      for (let i = 0; i < particles.length; i += 4) {
        const p = particles[i];
        const r = sr(p);
        ctx.beginPath();
        ctx.ellipse(
          sx(p) - r * 0.36,
          sy(p) - r * 0.42,
          r * 0.16,
          r * 0.075,
          -0.6,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }

      ctx.restore();
    }

    /* ------------------------------ main loop ----------------------------- */

    let lastTime = performance.now();
    let accumulator = 0;
    const SUBSTEP = 1 / 120;

    function frame(now) {
      if (!host.isConnected) return;
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;
      accumulator += dt;
      let steps = 0;
      while (accumulator >= SUBSTEP && steps < 6) {
        elapsed += SUBSTEP;
        step(SUBSTEP);
        accumulator -= SUBSTEP;
        steps += 1;
      }
      draw();

      const settled = impacted && elapsed - impactTime > 0.9 && elapsed - lastMovement > 0.45;
      if (settled || elapsed > 5) {
        // Stop the simulation but keep the canvas: the stain stays over the
        // preview until the page is reloaded.
        return;
      }
      window.requestAnimationFrame(frame);
    }

    draw();
    window.requestAnimationFrame(frame);
  }

  /* ------------------------------------------------------------------ */
  /*  Detecting the three-dot click                                     */
  /* ------------------------------------------------------------------ */

  function getButtonLabel(button) {
    const direct =
      button.getAttribute('aria-label') ||
      button.getAttribute('title') ||
      button.getAttribute('data-tooltip') ||
      '';
    if (direct) return direct;

    const holder = button.closest('[aria-label]');
    return holder ? holder.getAttribute('aria-label') || '' : '';
  }

  function findMenuClick(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    const elements = [];
    for (const node of path) {
      if (node instanceof Element) elements.push(node);
    }

    if (elements.length === 0) return null;

    // Clicks inside a popup (menu items, our own item, dialogs) never open a card menu.
    if (
      elements.some(function (el) {
        return el.matches(
          '[data-ytdl-item], ytd-popup-container, tp-yt-iron-dropdown, yt-menu-popup-view-model, yt-sheet-view-model'
        );
      })
    ) {
      return null;
    }

    const button = elements.find(function (el) {
      return el.matches('button, yt-icon-button, tp-yt-paper-icon-button, [role="button"]');
    });
    if (!button) return null;

    const inMenuUi = elements.some(function (el) {
      return el.matches(
        'ytd-menu-renderer, .ytLockupMetadataViewModelMenuButton, .yt-lockup-metadata-view-model__menu-button, [class*="MenuButton"], [class*="menu-button"], [class*="menuButton"], [aria-haspopup="menu"], [aria-haspopup="true"], #menu'
      );
    });

    const label = getButtonLabel(button);
    const looksLikeMore = MORE_LABEL_RE.test(label);

    if (!inMenuUi && !looksLikeMore) return null;
    if (!looksLikeMore && NON_MENU_LABEL_RE.test(label)) return null;

    let container = elements.find(function (el) {
      return el.matches(VIDEO_RENDERER_SELECTOR);
    });
    if (!container) return null;

    // If only the outer Shorts app matched, narrow it down to the active reel
    // so the preview/overlay are placed on the short that is on screen.
    if (container.matches('ytd-shorts')) {
      const activeReel =
        container.querySelector('ytd-reel-video-renderer[is-active]') ||
        container.querySelector('ytd-reel-video-renderer');
      if (activeReel) container = activeReel;
    }

    const isShortsPlayer =
      container.matches(
        'ytd-reel-video-renderer, ytd-reel-item-renderer, ytd-shorts, ytm-reel-video-renderer, ytm-shorts-video-renderer'
      ) && /^\/shorts\//.test(location.pathname);

    // On the Shorts player the URL is the authoritative current video: the
    // reel also contains links to other shorts (description, related cards).
    let videoId = isShortsPlayer ? Core.extractVideoIdFromHref(location.href) : '';
    if (!videoId) videoId = Core.extractVideoId(container);

    // The Shorts player has no link element for the current short.
    if (!videoId && isShortsPlayer) {
      videoId = Core.extractVideoIdFromHref(location.href);
    }

    if (!videoId) return null;

    return { videoId: videoId, button: button, container: container };
  }

  function onDocumentClick(event) {
    let context = null;
    try {
      context = findMenuClick(event);
    } catch (error) {
      console.warn(LOG, 'click analysis failed', error);
    }
    if (!context) return;
    lastCardContext = { videoId: context.videoId, container: context.container };
    startMenuWatch(context.videoId);
  }

  /* ------------------------------------------------------------------ */
  /*  InnerTube requests                                                */
  /* ------------------------------------------------------------------ */

  function apiUrl(config, path) {
    const query = new URLSearchParams();
    query.set('prettyPrint', 'false');
    if (config.apiKey) query.set('key', config.apiKey);
    return '/youtubei/v1/' + path + '?' + query.toString();
  }

  async function postJson(config, headers, path, body) {
    try {
      const response = await fetch(apiUrl(config, path), {
        method: 'POST',
        credentials: 'same-origin',
        headers: headers,
        body: JSON.stringify(body)
      });

      const text = await response.text();
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch (_) {
          data = null;
        }
      }
      return { ok: response.ok, status: response.status, data: data };
    } catch (error) {
      console.warn(LOG, 'network error for', path, error);
      return { ok: false, status: 0, data: null };
    }
  }

  async function sendRateRequest(config, headers, endpoint, videoId, params) {
    const body = {
      context: Core.buildContext(config),
      target: { videoId: videoId }
    };
    if (params) body.params = params;
    return postJson(config, headers, endpoint, body);
  }

  async function performRate(videoId, action, container) {
    const config = Core.getClientConfig(window.ytcfg);
    if (!config) {
      showToast(tr('toastNotReady'), 'error', 3500);
      return;
    }

    const sapisid = Core.findSapisid(document.cookie);
    if (!sapisid) {
      showToast(tr('toastLogin'), 'error', 4500);
      return;
    }

    const isRemove = action === 'remove';
    showToast(isRemove ? tr('toastUndislike') : tr('toastDislike'));

    // Start the animation ~0.5 s after the click, without waiting for the
    // requests. If the dislike succeeds earlier, play it immediately.
    let animationStarted = false;
    let animationTimer = 0;
    const animationContainer = container || findCardByVideoId(videoId);
    function startDislikeAnimation() {
      if (animationStarted || isRemove) return;
      animationStarted = true;
      if (animationTimer) {
        window.clearTimeout(animationTimer);
        animationTimer = 0;
      }
      playDislikeAnimation(animationContainer || findCardByVideoId(videoId));
    }
    function cancelPendingAnimation() {
      if (animationTimer) {
        window.clearTimeout(animationTimer);
        animationTimer = 0;
      }
    }
    if (!isRemove) {
      animationTimer = window.setTimeout(startDislikeAnimation, ANIMATION_START_DELAY_MS);
    }

    let authorization;
    try {
      authorization = await Core.buildAuthHeader(sapisid, Date.now(), location.origin || ORIGIN);
    } catch (error) {
      console.error(LOG, 'cannot build authorization header', error);
      cancelPendingAnimation();
      showToast(tr('toastAuthFailed'), 'error', 4000);
      return;
    }

    const headers = Core.buildHeaders(config, authorization);

    // YouTube now expects a video-specific `params` value for rating; the
    // watch-next response contains both the params and the current rating.
    const next = await postJson(config, headers, 'next', {
      context: Core.buildContext(config),
      videoId: videoId
    });
    if (!next.ok) console.debug(LOG, '/next returned HTTP', next.status);

    const info = Core.parseNextResponse(next.ok ? next.data : null);

    let endpoint;
    let params;
    if (isRemove) {
      endpoint = 'like/removelike';
      params = info.removeLikeParams || info.undislikeParams || '';
    } else {
      endpoint = 'like/dislike';
      params = info.dislikeParams || info.rawParams || '';
    }

    let result = await sendRateRequest(config, headers, endpoint, videoId, params);

    // Retry once without params: sometimes the params are missing or stale,
    // while YouTube still accepts the plain request for the video.
    if (!result.ok && params) {
      console.debug(LOG, 'retrying', endpoint, 'without params (HTTP', result.status + ')');
      result = await sendRateRequest(config, headers, endpoint, videoId, '');
    }

    const failed = !result.ok || Boolean(result.data && result.data.error);
    if (failed) {
      console.warn(LOG, 'rating request failed', result.status, result.data);
      if (result.status === 0) {
        showToast(tr('toastOffline'), 'error', 4000);
      } else if (result.status === 401 || result.status === 403) {
        showToast(tr('toastRejected'), 'error', 5000);
      } else {
        showToast(
          (isRemove ? tr('toastFailedRemove') : tr('toastFailedSet')) +
            (result.status ? ' (' + result.status + ').' : '. ' + tr('toastRetry')),
          'error',
          4500
        );
      }
      cancelPendingAnimation();
      return;
    }

    rememberRating(videoId, !isRemove);

    // If a menu with our item is somehow still visible, refresh its label.
    document
      .querySelectorAll('[data-ytdl-item][data-ytdl-video-id="' + videoId + '"]')
      .forEach(function (item) {
        applyItemState(item, videoId, isRemove ? 'set' : 'remove');
      });

    showToast(isRemove ? tr('toastRemoved') : tr('toastDisliked'), 'success', 2600);

    if (!isRemove) startDislikeAnimation();
  }

  /* ------------------------------------------------------------------ */
  /*  Boot                                                              */
  /* ------------------------------------------------------------------ */

  function boot() {
    updateLanguage();
    ensureStyle();
    watchNavigation();
    window.addEventListener('click', onDocumentClick, true);
    // bridge.js announces a change relayed from another tab.
    window.addEventListener('ytdl-language-changed', updateLanguage);
    console.debug(LOG, 'loaded');
  }

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', ensureStyle, { once: true });
  }

  boot();
})();
