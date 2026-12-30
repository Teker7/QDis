/*
 * QDis — content script (MAIN world).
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

  const LOG = '[QDis]';
  const ORIGIN = 'https://www.youtube.com';
  const CACHE_TTL_MS = 15 * 60 * 1000;
  const CACHE_MAX_ENTRIES = 200;
  const REQUEST_TIMEOUT_MS = 15000;
  const POLL_INTERVAL_MS = 60;
  const POLL_DURATION_MS = 2000;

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
  const DEFAULT_ANIMATION_ID = 'none';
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
  // One rating request per video at a time: a second click must not race the
  // first one and leave YouTube in an unexpected state.
  const inFlightVideos = new Set();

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
    // Re-inserting keeps the Map ordered by the latest update.
    ratingCache.delete(videoId);
    ratingCache.set(videoId, { disliked: Boolean(disliked), ts: Date.now() });
    if (ratingCache.size > CACHE_MAX_ENTRIES) {
      const now = Date.now();
      for (const [id, entry] of ratingCache) {
        if (now - entry.ts > CACHE_TTL_MS) ratingCache.delete(id);
      }
      while (ratingCache.size > CACHE_MAX_ENTRIES) {
        ratingCache.delete(ratingCache.keys().next().value);
      }
    }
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
    // A cloned YouTube row may still carry the original accessible name
    // ("Download", "Share", ...). Keep it in sync with the visible label.
    if (item.getAttribute('aria-label') !== label) item.setAttribute('aria-label', label);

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
    if (!item) return;

    const videoId = item.getAttribute('data-ytdl-video-id') || '';
    const action = item.getAttribute('data-ytdl-action') === 'remove' ? 'remove' : 'set';

    if (inFlightVideos.has(videoId)) return;
    closeOpenMenu(item);

    if (!Core.isVideoId(videoId)) {
      showToast(tr('toastNoVideo'), 'error', 3500);
      return;
    }
    const container =
      lastCardContext && lastCardContext.videoId === videoId
        ? lastCardContext.container
        : findCardByVideoId(videoId);

    inFlightVideos.add(videoId);
    void performRate(videoId, action, container)
      .catch(function (error) {
        console.error(LOG, 'rating flow failed', error);
      })
      .finally(function () {
        inFlightVideos.delete(videoId);
      });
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
    // These come from the item we cloned and describe the old action.
    clone.removeAttribute('aria-label');
    clone.removeAttribute('aria-description');
    clone.removeAttribute('title');
    clone.removeAttribute('aria-checked');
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

  function stopMenuWatch() {
    activePollId += 1;
    if (pollTimer) {
      window.clearTimeout(pollTimer);
      pollTimer = 0;
    }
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
  // The visible splatters themselves: lets the mop find the splatter that has
  // to be cleaned up when the user removes the dislike.
  const activeSplatters = new Set();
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

  function clearNavigationState() {
    lastCardContext = null;
    stopMenuWatch();
    clearAllAnimations();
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
      clearNavigationState();
    }
    window.addEventListener('yt-navigate-finish', clearNavigationState);
    window.addEventListener('popstate', clearNavigationState);
    window.addEventListener('hashchange', clearNavigationState);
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

  // Removing a dislike cleans up the splatter with a mop. If the card was
  // re-rendered while the splatter was still on screen, fall back to the
  // splatter whose overlay currently covers the card's preview.
  function playCleanupAnimation(container) {
    if (!container) return;
    try {
      let found = null;
      activeSplatters.forEach(function (record) {
        if (!found && record.container === container) found = record;
      });
      if (!found) {
        const preview = findPreviewElement(container);
        const previewRect = preview ? preview.getBoundingClientRect() : null;
        if (previewRect) {
          activeSplatters.forEach(function (record) {
            if (found) return;
            const rect = record.hostRect();
            if (
              rect &&
              previewRect.left + previewRect.width / 2 >= rect.left &&
              previewRect.left + previewRect.width / 2 <= rect.right &&
              previewRect.top + previewRect.height / 2 >= rect.top &&
              previewRect.top + previewRect.height / 2 <= rect.bottom
            ) {
              found = record;
            }
          });
        }
      }
      if (found) found.startMop();
    } catch (error) {
      console.warn(LOG, 'cleanup animation failed', error);
    }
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
   * The splatter is rendered on its own fixed layer in the page content layer
   * (or <body> on Shorts / as fallback), positioned above the preview (with
   * extra padding around it), NOT inside the thumbnail. That way it stays
   * visible when YouTube plays the hover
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
    const splatterRecord = {
      container: container,
      hostRect: function () {
        return host.isConnected ? host.getBoundingClientRect() : null;
      },
      startMop: function () {}
    };
    let frameId = 0;
    let mopFrameId = 0;
    let simulationStopped = false;
    let mopping = false;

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
      if (!host.isConnected) {
        // The page removed our layer (for example during a YouTube re-render):
        // do not leave the interval and window listeners behind.
        teardown();
        return;
      }
      // Any tab / URL change wipes all splatters (see watchNavigation).
      if (location.href !== startHref) {
        clearNavigationState();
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
      activeSplatters.delete(splatterRecord);
      animatedCards.delete(container);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      window.clearInterval(positionTimer);
      if (frameId) {
        window.cancelAnimationFrame(frameId);
        frameId = 0;
      }
      if (mopFrameId) {
        window.cancelAnimationFrame(mopFrameId);
        mopFrameId = 0;
      }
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

    /* ------------------------------ mop engine ---------------------------- */
    // Removing the dislike sweeps the splatter away: a blue mop runs over the
    // whole canvas in three quick passes, erasing the paint under its head.

    function startMop() {
      if (mopping || !host.isConnected) return;
      mopping = true;
      simulationStopped = true;
      if (frameId) {
        window.cancelAnimationFrame(frameId);
        frameId = 0;
      }
      host.setAttribute('data-ytdl-mopping', '1');

      const MOP_DURATION = 650;
      const MOP_LANES = 3;
      const headRx = Math.max(26, cw * 0.14);
      const headRy = Math.max(22, ch * 0.19);

      // Keep the remaining paint on its own canvas: every frame we erase a
      // little more and redraw it under a fresh mop, so the mop leaves no trail.
      const stainCanvas = document.createElement('canvas');
      stainCanvas.width = canvas.width;
      stainCanvas.height = canvas.height;
      const stainCtx = stainCanvas.getContext('2d');
      if (!stainCtx) {
        teardown();
        return;
      }
      stainCtx.scale(dpr, dpr);
      stainCtx.drawImage(canvas, 0, 0, cw, ch);

      let mopStart = 0;
      let prevX = null;
      let prevY = null;

      function eraseAt(x, y) {
        stainCtx.save();
        stainCtx.globalCompositeOperation = 'destination-out';
        stainCtx.fillStyle = '#000';
        stainCtx.beginPath();
        stainCtx.ellipse(x, y, headRx, headRy, 0, 0, Math.PI * 2);
        stainCtx.fill();
        stainCtx.restore();
      }

      function roundRectPath(x, y, width, height, radius) {
        const r = Math.min(radius, width / 2, height / 2);
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + width - r, y);
        ctx.quadraticCurveTo(x + width, y, x + width, y + r);
        ctx.lineTo(x + width, y + height - r);
        ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
        ctx.lineTo(x + r, y + height);
        ctx.quadraticCurveTo(x, y + height, x, y + height - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
      }

      function drawMop(x, y, phase) {
        const unit = Math.max(0.65, Math.min(1.35, Math.min(cw, ch) / 220));
        const headW = Math.max(26, 30 * unit);
        const headH = Math.max(9, 11 * unit);
        const handleLen = Math.max(58, 86 * unit);
        const angle = -0.72;
        const hx = x + Math.cos(angle) * handleLen;
        const hy = y + Math.sin(angle) * handleLen;

        ctx.save();
        ctx.lineCap = 'round';
        // Wooden handle: dark outline, wood fill and a light highlight.
        ctx.strokeStyle = 'rgba(40, 22, 8, 0.75)';
        ctx.lineWidth = Math.max(6, 8 * unit);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        ctx.strokeStyle = '#b5762f';
        ctx.lineWidth = Math.max(3.5, 5 * unit);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        ctx.strokeStyle = '#e2a85c';
        ctx.lineWidth = Math.max(1.2, 1.8 * unit);
        ctx.beginPath();
        ctx.moveTo(x - 1, y - 1);
        ctx.lineTo(hx - 1, hy - 1);
        ctx.stroke();

        ctx.translate(x, y);
        ctx.rotate(0.36 + Math.sin(phase * Math.PI * 6) * 0.08);
        // Soft shadow under the head.
        ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
        ctx.beginPath();
        ctx.ellipse(0, headH * 0.7, headW * 1.05, headH * 0.9, 0, 0, Math.PI * 2);
        ctx.fill();
        // Blue mop strands.
        const strands = 9;
        const wiggle = Math.sin(phase * Math.PI * 10);
        for (let i = 0; i < strands; i += 1) {
          const t = strands === 1 ? 0 : i / (strands - 1) - 0.5;
          const sx = t * headW * 1.7;
          const len = headH * (1.5 + 0.35 * Math.abs(Math.sin(i * 1.7 + wiggle)));
          ctx.strokeStyle = i % 2 === 0 ? '#3f9cc4' : '#2f7da4';
          ctx.lineWidth = Math.max(2.4, 3.6 * unit);
          ctx.beginPath();
          ctx.moveTo(sx, -headH * 0.15);
          ctx.quadraticCurveTo(sx + t * headH * 0.4, len * 0.5, sx + t * headH * 0.3, len);
          ctx.stroke();
        }
        // Base bar of the mop.
        const barGradient = ctx.createLinearGradient(0, -headH * 1.5, 0, headH * 0.4);
        barGradient.addColorStop(0, '#7fd0ee');
        barGradient.addColorStop(1, '#2c6f92');
        ctx.fillStyle = barGradient;
        ctx.strokeStyle = 'rgba(16, 52, 72, 0.85)';
        ctx.lineWidth = Math.max(1.2, 1.8 * unit);
        roundRectPath(-headW, -headH * 1.5, headW * 2, headH * 1.9, headH * 0.9);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      function mopStep(now) {
        if (!host.isConnected) {
          teardown();
          return;
        }
        if (!mopStart) mopStart = now;
        const t = Math.min(1, Math.max(0, (now - mopStart) / MOP_DURATION));
        const total = t * MOP_LANES;
        const lane = Math.min(MOP_LANES - 1, Math.floor(total));
        const local = Math.min(1, Math.max(0, total - lane));
        const x = lane % 2 === 0 ? cw * local : cw * (1 - local);
        const y =
          (ch * (lane + 0.5)) / MOP_LANES + Math.sin(total * Math.PI * 5) * ch * 0.01;

        // Erase along the whole segment since the last frame so even a missed
        // frame does not leave a streak of paint behind.
        if (prevX !== null) {
          const steps = Math.max(
            1,
            Math.ceil(Math.hypot(x - prevX, y - prevY) / Math.max(6, headRx * 0.4))
          );
          for (let s = 1; s < steps; s += 1) {
            const k = s / steps;
            eraseAt(prevX + (x - prevX) * k, prevY + (y - prevY) * k);
          }
        }
        eraseAt(x, y);
        prevX = x;
        prevY = y;

        // Repaint the remaining splatter, then the mop on top of it.
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(stainCanvas, 0, 0);
        ctx.restore();
        drawMop(x, y, t);

        if (t >= 1) {
          teardown();
          return;
        }
        mopFrameId = window.requestAnimationFrame(mopStep);
      }

      mopFrameId = window.requestAnimationFrame(mopStep);
    }

    splatterRecord.startMop = startMop;
    activeSplatters.add(splatterRecord);

    /* ------------------------------ main loop ----------------------------- */

    let lastTime = performance.now();
    let accumulator = 0;
    const SUBSTEP = 1 / 120;

    function frame(now) {
      if (simulationStopped) return;
      if (!host.isConnected) {
        teardown();
        return;
      }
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
        frameId = 0;
        return;
      }
      frameId = window.requestAnimationFrame(frame);
    }

    draw();
    frameId = window.requestAnimationFrame(frame);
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
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timeoutId = controller
      ? window.setTimeout(function () {
          controller.abort();
        }, REQUEST_TIMEOUT_MS)
      : 0;
    try {
      const options = {
        method: 'POST',
        credentials: 'same-origin',
        headers: headers,
        body: JSON.stringify(body)
      };
      if (controller) options.signal = controller.signal;
      const response = await fetch(apiUrl(config, path), options);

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
      if (controller && controller.signal.aborted) {
        console.warn(LOG, 'request timed out for', path);
      } else {
        console.warn(LOG, 'network error for', path, error);
      }
      return { ok: false, status: 0, data: null };
    } finally {
      if (timeoutId) window.clearTimeout(timeoutId);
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

    const animationContainer = container || findCardByVideoId(videoId);

    function refreshInjectedState(stateAction) {
      document
        .querySelectorAll('[data-ytdl-item][data-ytdl-video-id="' + videoId + '"]')
        .forEach(function (item) {
          applyItemState(item, videoId, stateAction);
        });
    }

    // Apply the new rating immediately (optimistically): the poop animation
    // or the mop starts at once, and the menu shows the new state right away
    // instead of waiting for the InnerTube requests. Reverted if they fail.
    rememberRating(videoId, !isRemove);
    refreshInjectedState(isRemove ? 'set' : 'remove');
    if (isRemove) playCleanupAnimation(animationContainer);
    else playDislikeAnimation(animationContainer);

    function revertOptimisticState() {
      rememberRating(videoId, isRemove);
      refreshInjectedState(action);
    }

    let authorization;
    try {
      authorization = await Core.buildAuthHeader(sapisid, Date.now(), location.origin || ORIGIN);
    } catch (error) {
      console.error(LOG, 'cannot build authorization header', error);
      revertOptimisticState();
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
      revertOptimisticState();
      return;
    }

    rememberRating(videoId, !isRemove);

    // If a menu with our item is somehow still visible, refresh its label.
    refreshInjectedState(isRemove ? 'set' : 'remove');

    showToast(isRemove ? tr('toastRemoved') : tr('toastDisliked'), 'success', 2600);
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
