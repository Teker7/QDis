'use strict';

/**
 * Language without a browser: content.js (MAIN world) detects it from
 * navigator.languages and posts it to bridge.js (ISOLATED world), which stores
 * the code in localStorage and relays it. The stored value is only a cache:
 * the browser is the source of truth in every context.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const i18nSource = fs.readFileSync(path.join(ROOT, 'i18n.js'), 'utf8');
const bridgeSource = fs.readFileSync(path.join(ROOT, 'bridge.js'), 'utf8');
const contentSource = fs.readFileSync(path.join(ROOT, 'content.js'), 'utf8');

function makeStorage() {
  const values = new Map();
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); }
  };
}

// Minimal DOM for content.js: it only needs to build menu parts and run boot.
function makeDocument(baseLang) {
  const documentElement = { lang: baseLang || '' };
  const el = (tag) => ({
    tagName: tag.toUpperCase(),
    attributes: {},
    children: [],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] || null; },
    hasAttribute(name) { return name in this.attributes; },
    appendChild(child) { this.children.push(child); return child; },
    prepend(child) { this.children.unshift(child); return child; },
    remove() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    getBoundingClientRect() { return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }; },
    closest() { return null; },
    isConnected: false
  });
  return {
    documentElement,
    head: { appendChild() {}, replaceChildren() {} },
    body: { appendChild() {}, replaceChildren() {} },
    readyState: 'loading',
    cookie: '',
    createElement: (tag) => el(tag),
    createElementNS: (_ns, tag) => el(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: text }),
    createTreeWalker: () => ({ nextNode: () => false, currentNode: null }),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    dispatchEvent() {},
    get activeElement() { return null; }
  };
}

// Two vm contexts sharing one storage and one message bus, like the two
// worlds of one youtube.com page.
function makePage(languages, baseLang, options) {
  options = options || {};
  const localStorage = makeStorage();
  const listeners = {};
  const doc = makeDocument(baseLang);
  const addListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
  const dispatchEvent = (event) => {
    (listeners[event.type] || []).forEach((fn) => fn(event));
    return true;
  };
  const base = {
    localStorage,
    document: doc,
    location: { href: 'https://www.youtube.com/', pathname: '/', origin: 'https://www.youtube.com' },
    innerHeight: 800,
    innerWidth: 1200,
    devicePixelRatio: 1,
    console: { debug() {}, log() {}, warn() {}, error() {} },
    performance: { now: () => 0 },
    requestAnimationFrame: () => 0,
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: () => 0,
    clearInterval() {},
    addEventListener: addListener,
    removeEventListener() {},
    dispatchEvent,
    Event: function (type) { this.type = type; },
    CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
    KeyboardEvent: function (type) { this.type = type; },
    NodeFilter: { SHOW_TEXT: 4 },
    Element: function () {},
    URL,
    URLSearchParams,
    // Defined after mainWindow below: a real page delivers window.postMessage
    // as a task; the harness does the same with a zero timeout.
  };

  // MAIN world: i18n + core + content.js with a probe for the language strings.
  const mainWindow = Object.assign({}, base, {
    navigator: languages ? { languages, language: languages[0] } : undefined
  });
  mainWindow.window = mainWindow;
  base.window = mainWindow;
  // content.js's window is the MAIN-world view with navigator.languages;
  // listeners live on `base`, shared with the bridge.
  const mainContext = vm.createContext(Object.assign(mainWindow, Object.create(base)));
  vm.runInContext(i18nSource, mainContext, { filename: 'i18n.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'ytdl-core.js'), 'utf8'), mainContext, { filename: 'ytdl-core.js' });
  const bootPattern = /\r?\n  boot\(\);\r?\n\}\)\(\);\s*$/;
  assert.ok(bootPattern.test(contentSource), 'language test probe: content.js boot marker changed');
  const probe = contentSource.replace(
    bootPattern,
    '\n  boot();\n  window.__probe = {\n    label: () => tr("menuDislike"),\n    removeLabel: () => tr("menuRemove"),\n    toast: () => tr("toastDisliked"),\n    update: updateLanguage,\n    animationId: getAnimationId\n  };\n})();\n'
  );
  vm.runInContext(probe, mainContext, { filename: 'content.js' });

  // ISOLATED world: bridge.js + a fake chrome.*
  const sentToWorker = [];
  const storedInChrome = {};
  const storageListeners = [];
  const bridge = Object.assign({}, base, {
    // NOTE: bridge.js reads chrome.storage/runtime at its top level, i.e. when
    // it starts below, so this object must already be complete here.
    chrome: null,
    // Both worlds of a page share the same navigator object.
    navigator: languages ? { languages, language: languages[0] } : undefined
  });
  bridge.chrome = {
    runtime: {
      lastError: null,
      getURL: (p) => 'chrome-extension://x/' + p,
      sendMessage(message, cb) {
        sentToWorker.push(message);
        if (cb) cb(undefined);
      },
      onMessage: { addListener() {} }
    },
    storage: {
      local: {
        get(defaults, cb) {
          const result = Object.assign({}, defaults, { language: options.language || 'auto' });
          if (options.animationId) result.animationId = options.animationId;
          cb(result);
        },
        set(obj, cb) {
          Object.keys(obj || {}).forEach(function (key) { storedInChrome[key] = obj[key]; });
          if (cb) cb();
        }
      },
      onChanged: { addListener(fn) { storageListeners.push(fn); } }
    },
    // The bridge is loaded through the isolated world; it sees shared events.
    __testHook: null
  };
  // The bridge sees the shared page window (window.postMessage, window
  // .localStorage, window.addEventListener) but has its own `chrome`.
  const bridgeContext = vm.createContext(bridge);
  // Manifest order: i18n.js is loaded into the isolated world before bridge.js.
  vm.runInContext(i18nSource, bridgeContext, { filename: 'i18n.js' });
  vm.runInContext(bridgeSource, bridgeContext, { filename: 'bridge.js' });
  // In reality the MAIN and ISOLATED worlds share one Window, so
  // `event.source === window` holds for the bridge. In the harness each vm
  // context gets its own global proxy: `window` inside bridge.js is the
  // bridge context's global, NOT the `bridge` object. Tell content.js's
  // postMessage to use that global as `source` (they are one Window in a real
  // page, so this keeps the check honest).
  const bridgeGlobal = vm.runInContext('window', bridgeContext);
  mainWindow.postMessage = function (data) {
    setTimeout(function () {
      dispatchEvent({ type: 'message', source: bridgeGlobal, data: data });
    }, 0);
  };
  // content.js's setTimeout is the no-op stub above, so its own timers never
  // run in the harness; fire one tick of the content script's pending work
  // (boot runs via a real timer set by the probe patch below).

  return {
    mainWindow,
    base,
    localStorage,
    sentToWorker,
    storedInChrome,
    // Simulate the popup changing the language setting in chrome.storage.
    setLanguage(value) {
      storedInChrome.language = value;
      storageListeners.forEach(function (fn) {
        fn({ language: { newValue: value } }, 'local');
      });
    },
    probe: mainWindow.__probe,
    // A real page delivers window.postMessage as a task. The harness does the
    // same via a zero timeout, so this awaits the loop so the listener has run.
    flush() {
      return new Promise((resolve) => setTimeout(resolve, 10));
    },
    // simulate another tab detecting a language and the worker relaying it
    workerRelay(lang) {
      localStorage.setItem('ytdl-dislike-language', lang);
      dispatchEvent({ type: 'ytdl-language-changed', detail: lang });
      mainWindow.__probe.update();
    }
  };
}

test('content.js detects the language from the browser and bridge mirrors it', async () => {
  const page = makePage(['de-DE', 'en-US'], 'en');
  await page.flush();
  // content.js gets its language from the page; the bridge only stores the
  // code content.js posts (wait for the message to be delivered).
  assert.equal(page.probe.label(), 'Mag ich nicht');
  assert.equal(page.probe.removeLabel(), 'Dislike entfernen');
  assert.equal(page.probe.toast(), 'Dislike gesetzt.');
  page.probe.update(); // content.js has posted the language message
  await page.flush();
  assert.equal(page.probe.label(), 'Mag ich nicht');
  assert.equal(page.localStorage.getItem('ytdl-dislike-language'), 'auto', 'the setting stays auto');
  assert.equal(
    page.storedInChrome.detectedLanguage,
    'de',
    'bridge must store the detected language in chrome.storage for the popup'
  );
  const relayed = page.sentToWorker.filter((m) => m.type === 'ytdl-detect-language').map((m) => m.language);
  assert.deepEqual(relayed, [], 'no background worker is used any more');
});

test('an unsupported browser language falls back to English', async () => {
  const page = makePage(['zh-CN', 'ja-JP'], 'zh');
  await page.flush();
  page.probe.update();
  await page.flush();
  assert.equal(page.probe.label(), 'Dislike');
  assert.equal(page.localStorage.getItem('ytdl-dislike-language'), 'auto');
  assert.equal(page.storedInChrome.detectedLanguage, 'en');
});

test('the browser list decides; the page <html lang> never overrides it', async () => {
  // Browser says Chinese (unsupported), the page is Russian -> English anyway.
  const first = makePage(['zh-CN'], 'ru');
  await first.flush();
  first.probe.update();
  await first.flush();
  assert.equal(first.probe.label(), 'Dislike');
  // Browser says English (supported) even if the page is German (YouTube's
  // "other" language) -> the browser wins.
  const second = makePage(['en-US', 'ru'], 'de');
  await second.flush();
  second.probe.update();
  await second.flush();
  assert.equal(second.probe.label(), 'Dislike');
  // Browser says Russian -> Russian, even if the page is English.
  const third = makePage(['ru-RU'], 'en');
  await third.flush();
  third.probe.update();
  await third.flush();
  assert.equal(third.probe.label(), 'Дизлайк');
});

test('an explicit language from the popup is mirrored and used without a reload', async () => {
  const page = makePage(['ru-RU'], 'ru');
  await page.flush();
  assert.equal(page.probe.label(), 'Дизлайк');
  page.setLanguage('de');
  assert.equal(page.localStorage.getItem('ytdl-dislike-language'), 'de');
  assert.equal(page.probe.label(), 'Mag ich nicht', 'the YouTube item switches at once');
  assert.equal(page.probe.toast(), 'Dislike gesetzt.');
  assert.equal(page.storedInChrome.detectedLanguage, 'de');
  // Back to auto: the browser language (Russian) is used again.
  page.setLanguage('auto');
  assert.equal(page.probe.label(), 'Дизлайк');
  assert.equal(page.storedInChrome.detectedLanguage, 'ru');
});

test('a saved explicit language is applied when the page loads', async () => {
  const page = makePage(['ru-RU'], 'ru', { language: 'pl' });
  await page.flush();
  assert.equal(page.localStorage.getItem('ytdl-dislike-language'), 'pl');
  assert.equal(page.probe.label(), 'Nie podoba mi się');
  assert.equal(page.probe.removeLabel(), 'Usuń „Nie podoba mi się”');
  // A bogus stored value falls back to auto (browser language).
  const bogus = makePage(['ru-RU'], 'ru', { language: 'xx' });
  await bogus.flush();
  assert.equal(bogus.localStorage.getItem('ytdl-dislike-language'), 'auto');
  assert.equal(bogus.probe.label(), 'Дизлайк');
});

test('an explicit 01 language is mirrored, applied and survives a reload', async () => {
  const binaryOf = (text) =>
    Array.from(Buffer.from(text, 'utf8'))
      .map((byte) => byte.toString(2).padStart(8, '0'))
      .join(' ');
  const page = makePage(['ru-RU'], 'ru');
  await page.flush();
  page.setLanguage('01');
  assert.equal(page.localStorage.getItem('ytdl-dislike-language'), '01');
  assert.equal(page.probe.label(), binaryOf('Dislike'));
  assert.equal(page.probe.removeLabel(), binaryOf('Remove dislike'));
  assert.equal(page.probe.toast(), binaryOf('Disliked.'));
  assert.equal(page.storedInChrome.detectedLanguage, '01');
  const reloaded = makePage(['ru-RU'], 'ru', { language: '01' });
  await reloaded.flush();
  assert.equal(reloaded.localStorage.getItem('ytdl-dislike-language'), '01');
  assert.equal(reloaded.probe.label(), binaryOf('Dislike'));
});

test('none of the seven languages keeps the Russian label', async () => {
  const expected = {
    en: 'Dislike',
    de: 'Mag ich nicht',
    es: 'No me gusta',
    pt: 'Não gostei',
    fr: 'Je n’aime pas',
    pl: 'Nie podoba mi się',
    uk: 'Не подобається'
  };
  for (const [lang, probe] of Object.entries(expected)) {
    const page = makePage([lang + '-XX'], 'ru');
    await page.flush();
    page.probe.update();
    await page.flush();
    assert.equal(page.probe.label(), probe, lang);
  }
});

test('with no saved animation both bridge and content default to no animation', async () => {
  const page = makePage(['ru-RU'], 'ru');
  await page.flush();
  assert.equal(page.localStorage.getItem('ytdl-dislike-animation'), 'none');
  assert.equal(page.probe.animationId(), 'none');
  page.localStorage.setItem('ytdl-dislike-animation', 'poop');
  assert.equal(page.probe.animationId(), 'poop');
  page.localStorage.setItem('ytdl-dislike-animation', 'bogus');
  assert.equal(page.probe.animationId(), 'none');
});

test('a saved animation choice is not overwritten on load', async () => {
  const page = makePage(['ru-RU'], 'ru', { animationId: 'poop' });
  await page.flush();
  assert.equal(page.localStorage.getItem('ytdl-dislike-animation'), 'poop');
  assert.equal(page.probe.animationId(), 'poop');
});
