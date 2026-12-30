'use strict';

/**
 * Checks the popup localization without a browser: a tiny DOM stub is enough
 * because popup.js only uses createElement / querySelector(All) /
 * classList / setAttribute / addEventListener / textContent.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const popupHtml = fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');
const i18nSource = fs.readFileSync(path.join(ROOT, 'i18n.js'), 'utf8');
const popupSource = fs.readFileSync(path.join(ROOT, 'popup.js'), 'utf8');

class ClassList {
  constructor() { this.set = new Set(); }
  add(...names) { names.filter(Boolean).forEach((n) => this.set.add(n)); }
  remove(...names) { names.forEach((n) => this.set.delete(n)); }
  toggle(name, force) {
    const on = force === undefined ? !this.set.has(name) : Boolean(force);
    if (on) this.set.add(name); else this.set.delete(name);
    return on;
  }
  contains(name) { return this.set.has(name); }
}

class Node {
  constructor(tag, attrs) {
    this.tagName = String(tag).toUpperCase();
    this.attributes = attrs || {};
    this.children = [];
    this.parentNode = null;
    this._text = '';
    this.listeners = {};
    this.hidden = false;
    this._classList = null;
    if (this.attributes.class) {
      String(this.attributes.class).split(/\s+/).filter(Boolean).forEach((n) => this.classList.add(n));
    }
  }
  get id() { return this.attributes.id || ''; }
  get className() { return this.attributes.class || ''; }
  set className(value) { this.setAttribute('class', value); }
  get classList() {
    if (!this._classList) this._classList = new ClassList(this);
    return this._classList;
  }
  get textContent() {
    if (this.children.length === 0) return this._text;
    return this.children.map((c) => c.textContent).join('');
  }
  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }
  set innerHTML(value) { this._text = String(value); this.children = []; }
  get innerHTML() { return this._text; }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === 'class') {
      this._classList = new ClassList(this);
      String(value).split(/\s+/).filter(Boolean).forEach((n) => this.classList.add(n));
    }
  }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; }
  hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name); }
  removeAttribute(name) { delete this.attributes[name]; }
  appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
  prepend(child) { child.parentNode = this; this.children.unshift(child); return child; }
  replaceChildren(...children) { this.children = []; this._text = ''; children.forEach((c) => this.appendChild(c)); }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  dispatch(type, event) { (this.listeners[type] || []).forEach((fn) => fn.call(this, event || {})); }
  click() { this.dispatch('click'); }
  focus() { this.focused = true; }
  descendants() {
    const out = [];
    for (const c of this.children) { out.push(c, ...c.descendants()); }
    return out;
  }
  matches(selector) {
    return selector.split(',').some((part) => {
      part = part.trim();
      if (!part) return false;
      const tag = /^[a-zA-Z][\w-]*/.exec(part);
      let rest = part;
      if (tag) {
        if (this.tagName !== tag[0].toUpperCase()) return false;
        rest = part.slice(tag[0].length);
      }
      const id = /#([\w-]+)/.exec(rest);
      if (id && this.id !== id[1]) return false;
      rest = rest.replace(/#[\w-]+/g, '');
      const classes = [...rest.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
      for (const c of classes) if (!this.classList.contains(c)) return false;
      rest = rest.replace(/\.[\w-]+/g, '');
      const attrRe = /\[([\w-]+)(?:="([^"]*)")?\]/g;
      let m;
      while ((m = attrRe.exec(rest))) {
        if (!this.hasAttribute(m[1])) return false;
        if (m[2] !== undefined && this.getAttribute(m[1]) !== m[2]) return false;
      }
      return true;
    });
  }
  querySelectorAll(selector) {
    const out = [];
    for (const group of selector.split(',')) {
      const parts = group.trim().split(/\s+/).filter((p) => p && p !== '>');
      if (parts.length === 0) continue;
      let current = [this];
      for (const part of parts) {
        const next = [];
        for (const node of current) {
          for (const d of node.descendants()) {
            if (d.matches(part) && !next.includes(d)) next.push(d);
          }
        }
        current = next;
      }
      for (const n of current) if (!out.includes(n)) out.push(n);
    }
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function buildPopupDocument() {
  const html = new Node('html', { lang: 'ru' });
  const head = html.appendChild(new Node('head'));
  head.appendChild(new Node('title', { 'data-i18n': 'popupDocTitle' }));
  const body = html.appendChild(new Node('body'));
  const app = body.appendChild(new Node('div', { class: 'app' }));

  const header = app.appendChild(new Node('header', { class: 'header' }));
  const heading = header.appendChild(new Node('div', { class: 'heading' }));
  heading.appendChild(new Node('div', { class: 'subtitle', 'data-i18n': 'popupSubtitle' }));
  // Language picker in the top-right corner of the header.
  const picker = header.appendChild(new Node('div', { class: 'lang-picker', id: 'lang-picker' }));
  const langButton = picker.appendChild(new Node('button', {
    class: 'lang-button',
    id: 'lang-button',
    type: 'button',
    'aria-haspopup': 'listbox',
    'aria-expanded': 'false',
    'aria-controls': 'lang-menu'
  }));
  langButton.appendChild(new Node('span', { id: 'lang-current' })).textContent = 'AUTO';
  const langMenuNode = picker.appendChild(new Node('div', { class: 'lang-menu', id: 'lang-menu', role: 'listbox' }));
  langMenuNode.hidden = true;

  const tabs = app.appendChild(new Node('div', { class: 'tabs', role: 'tablist', 'data-i18n-aria': 'popupTabsLabel' }));
  const tabDefs = [
    ['effects', 'popupTabEffects', true],
    ['about', 'popupTabAbout', false]
  ];
  for (const [name, key, active] of tabDefs) {
    const tab = tabs.appendChild(new Node('button', {
      class: active ? 'tab tab--active' : 'tab',
      id: 'tab-' + name,
      role: 'tab',
      'aria-selected': active ? 'true' : 'false',
      'aria-controls': 'panel-' + name,
      'data-tab': name,
      type: 'button'
    }));
    tab.appendChild(new Node('span', { 'data-i18n': key }));
  }

  const main = app.appendChild(new Node('main'));
  const panels = {
    effects: main.appendChild(new Node('section', { class: 'panel', id: 'panel-effects', role: 'tabpanel' })),
    about: main.appendChild(new Node('section', { class: 'panel', id: 'panel-about', role: 'tabpanel' }))
  };
  panels.effects.appendChild(new Node('p', { class: 'section-desc', id: 'animations-label', 'data-i18n': 'popupEffectsDesc' }));
  panels.effects.appendChild(new Node('div', { class: 'options', id: 'options', role: 'radiogroup' }));
  const sound = panels.effects.appendChild(new Node('div', { class: 'sound', id: 'sound' }));
  sound.appendChild(new Node('span', { class: 'sound-label', id: 'sound-label', 'data-i18n': 'popupSoundLabel' }));
  sound.appendChild(new Node('span', { class: 'sound-value', id: 'sound-value' }));
  const soundToggle = sound.appendChild(new Node('button', {
    class: 'sound-toggle',
    id: 'sound-toggle',
    type: 'button',
    title: '',
    'aria-label': ''
  }));
  soundToggle.appendChild(new Node('svg', { class: 'sound-icon', id: 'sound-icon', 'data-level': '3' }));
  sound.appendChild(new Node('input', {
    class: 'sound-slider',
    id: 'sound-volume',
    type: 'range',
    min: '0',
    max: '100',
    step: '1',
    value: '50',
    'data-i18n-aria': 'popupSoundLabel'
  }));
  const about = panels.about;
  about.appendChild(new Node('div', { class: 'section-title', 'data-i18n': 'popupAboutTitle' }));
  about.appendChild(new Node('p', { class: 'about-text', 'data-i18n': 'popupAboutText' }));
  about.appendChild(new Node('span', { 'data-i18n': 'popupAboutItem1' }));
  about.appendChild(new Node('span', { 'data-i18n': 'popupAboutItem2' }));
  about.appendChild(new Node('span', { 'data-i18n': 'popupAboutItem3' }));
  about.appendChild(new Node('span', { 'data-i18n': 'popupAboutVersion' }));
  about.appendChild(new Node('strong', { id: 'version' }));
  about.appendChild(new Node('p', { class: 'about-note', 'data-i18n': 'popupAboutNote' }));
  return html;
}

function runPopup(options) {
  options = options || {};
  const html = buildPopupDocument();
  const storage = Object.assign({ animationId: 'poop' }, options.storage || {});
  const document = {
    documentElement: html,
    getElementById(id) { return html.querySelector('#' + id); },
    querySelector(sel) { return html.querySelector(sel); },
    querySelectorAll(sel) { return html.querySelectorAll(sel); },
    createElement(tag) { return new Node(tag); },
    readyState: 'complete'
  };
  const chrome = {
    runtime: { lastError: null, getManifest: () => ({ version: '1.11.0' }) },
    storage: {
      local: {
        get(defaults, cb) {
          const out = {};
          Object.keys(defaults || {}).forEach((k) => {
            out[k] = Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : defaults[k];
          });
          cb(out);
        },
        set(obj, cb) {
          Object.keys(obj || {}).forEach((k) => { storage[k] = obj[k]; });
          if (cb) cb();
        }
      },
      onChanged: { addListener() {} }
    }
  };
  const window = {
    chrome,
    navigator: options.languages ? { languages: options.languages, language: options.languages[0] } : undefined,
    document,
    Intl: null,
    setTimeout,
    clearTimeout
  };
  window.window = window;
  const context = vm.createContext(window);
  vm.runInContext(i18nSource, context, { filename: 'i18n.js' });
  vm.runInContext(popupSource, context, { filename: 'popup.js' });
  return { window, document, html, storage };
}

test('popup.html only uses the data-i18n keys that exist in i18n.js', () => {
  const keys = new Set();
  const re = /data-i18n(?:-aria)?="([^"]+)"/g;
  let m;
  while ((m = re.exec(popupHtml))) keys.add(m[1]);
  const I18n = require('../i18n.js');
  assert.ok(keys.size > 10, 'popup.html should carry translation keys');
  for (const key of keys) {
    assert.ok(Object.prototype.hasOwnProperty.call(I18n.STRINGS.ru, key), 'missing translation key: ' + key);
  }
});

test('popup: two tabs, a corner language picker and no separate language tab', () => {
  const { document } = runPopup({ languages: ['ru-RU'] });
  assert.equal(document.querySelectorAll('.tab').length, 2, 'popup must have two tabs only');
  assert.equal(document.querySelectorAll('.lang').length, 0, 'no language picker in the popup');
  assert.equal(document.querySelector('#tab-language'), null, 'the language tab must be gone');
  assert.equal(document.querySelector('#panel-language'), null, 'the language panel must be gone');
  // The visible markup itself has not reintroduced them.
  assert.ok(!popupHtml.includes('tab-language'), 'popup.html still references the language tab');
  assert.ok(!popupHtml.includes('panel-language'), 'popup.html still references the language panel');
});

test('the popup language follows the browser and falls back to English', () => {
  const cases = [
    [['de-DE', 'en-US'], 'de'],
    [['es-ES'], 'es'],
    [['pt-BR'], 'pt'],
    [['fr-FR'], 'fr'],
    [['pl-PL'], 'pl'],
    [['uk-UA'], 'uk'],
    [['en-GB', 'ru'], 'en'],
    [['zh-CN', 'ja'], 'en'],
    [['ru-RU'], 'ru'],
    [['zh-CN', 'de'], 'de']
  ];
  for (const [languages, expected] of cases) {
    const { document } = runPopup({ languages });
    assert.equal(document.documentElement.lang, expected, 'browser ' + languages.join(','));
  }
});

test('the whole popup is localized from the browser language', () => {
  const { document } = runPopup({ languages: ['fr-FR'] });
  assert.equal(document.querySelector('#tab-effects span').textContent, 'Effets');
  assert.equal(document.querySelector('#tab-about span').textContent, 'À propos');
  assert.equal(document.querySelector('.tabs').getAttribute('aria-label'), 'Sections de l’extension');
  assert.equal(document.querySelector('.subtitle').textContent, 'Extension pour YouTube');
  assert.equal(document.querySelector('.option[data-anim-id="poop"] .option-title').textContent, 'Caca');
  assert.equal(document.querySelector('.option[data-anim-id="none"] .option-title').textContent, 'Sans animation');
});

test('the popup follows the language detected on the YouTube page (stored by bridge.js)', () => {
  // The popup's own navigator.languages may report only the browser UI
  // language (Russian here), while the page detected English because the
  // browser's preferred language is unsupported (e.g. Chinese).
  const { document } = runPopup({
    languages: ['ru-RU', 'ru'],
    storage: { detectedLanguage: 'en' }
  });
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(document.querySelector('#tab-effects span').textContent, 'Effects');
  assert.equal(document.querySelector('.option[data-anim-id="poop"] .option-title').textContent, 'Poop');
  // An explicit page language in storage wins over the popup's own one.
  const german = runPopup({
    languages: ['ru-RU'],
    storage: { detectedLanguage: 'de' }
  });
  assert.equal(german.document.documentElement.lang, 'de');
  // A bogus stored value is ignored: the popup falls back to its own navigator.
  const bogus = runPopup({
    languages: ['fr-FR'],
    storage: { detectedLanguage: 'zz' }
  });
  assert.equal(bogus.document.documentElement.lang, 'fr');
});

test('language picker in the corner: AUTO by default plus 7 two-letter codes and 01', () => {
  const { document, storage } = runPopup({ languages: ['ru-RU'] });
  const options = document.querySelectorAll('.lang-option').map((o) => ({
    value: o.getAttribute('data-lang'),
    text: o.textContent
  }));
  assert.deepEqual(
    options.map((o) => o.value),
    ['auto', 'en', 'de', 'es', 'pt', 'fr', 'pl', 'uk', '01']
  );
  assert.deepEqual(
    options.map((o) => o.text),
    ['AUTO', 'EN', 'DE', 'ES', 'PT', 'FR', 'PL', 'UK', '01']
  );
  assert.equal(document.getElementById('lang-current').textContent, 'AUTO');
  assert.equal(document.getElementById('lang-menu').hidden, true, 'the dropdown is closed initially');
  assert.equal(document.getElementById('lang-button').getAttribute('aria-expanded'), 'false');
  assert.equal(storage.language, undefined, 'nothing is stored until the user picks a language');
});

test('01 is shown by its code only, saves, restores and turns the popup text binary', () => {
  const binaryOf = (text) =>
    Array.from(Buffer.from(text, 'utf8'))
      .map((byte) => byte.toString(2).padStart(8, '0'))
      .join(' ');
  const { document, storage } = runPopup({ languages: ['ru-RU'] });
  const option = document.querySelector('.lang-option[data-lang="01"]');
  assert.equal(option.textContent, '01');
  assert.equal(option.getAttribute('title'), '01');
  assert.equal(option.getAttribute('aria-label'), '01');
  option.click();
  assert.equal(storage.language, '01');
  assert.equal(document.documentElement.lang, '01');
  assert.equal(document.getElementById('lang-current').textContent, '01');
  assert.equal(document.querySelector('.lang-option[data-lang="01"]').textContent, '01');
  assert.equal(document.querySelector('#tab-effects span').textContent, binaryOf('Effects'));
  assert.equal(
    document.querySelector('.option[data-anim-id="poop"] .option-title').textContent,
    binaryOf('Poop')
  );
  const reopened = runPopup({ languages: ['ru-RU'], storage: { language: '01' } });
  assert.equal(reopened.document.documentElement.lang, '01');
  assert.equal(reopened.document.getElementById('lang-current').textContent, '01');
  assert.equal(reopened.document.querySelector('#tab-about span').textContent, binaryOf('About'));
});

test('choosing a language in the corner picker saves it and relabels the menu at once', () => {
  const { document, storage } = runPopup({ languages: ['ru-RU'] });
  document.getElementById('lang-button').click();
  assert.equal(document.getElementById('lang-menu').hidden, false);
  assert.equal(document.getElementById('lang-button').getAttribute('aria-expanded'), 'true');
  document.querySelector('.lang-option[data-lang="de"]').click();
  assert.equal(storage.language, 'de');
  assert.equal(document.getElementById('lang-menu').hidden, true, 'picking closes the dropdown');
  assert.equal(document.getElementById('lang-current').textContent, 'DE');
  assert.equal(document.querySelector('#tab-effects span').textContent, 'Effekte');
  assert.equal(document.querySelector('.option[data-anim-id="poop"] .option-title').textContent, 'Kacke');
  assert.deepEqual(
    document.querySelectorAll('.lang-option--selected').map((o) => o.getAttribute('data-lang')),
    ['de']
  );
});

test('saved language is restored on reopen; AUTO goes back to the browser language', () => {
  const { document, storage } = runPopup({ languages: ['ru-RU'], storage: { language: 'uk' } });
  assert.equal(document.documentElement.lang, 'uk');
  assert.equal(document.getElementById('lang-current').textContent, 'UK');
  document.querySelector('.lang-option[data-lang="auto"]').click();
  assert.equal(storage.language, 'auto');
  assert.equal(document.documentElement.lang, 'ru', 'auto on a Russian browser gives Russian');
  assert.equal(document.getElementById('lang-current').textContent, 'AUTO');
});

test('nothing is persisted for the language: only the animation choice is stored', () => {
  const { document, storage } = runPopup({ languages: ['uk-UA'] });
  document.querySelector('.option[data-anim-id="none"]').click();
  assert.equal(storage.animationId, 'none');
  assert.equal(storage.language, undefined, 'the language must not be stored');
  assert.equal(document.documentElement.lang, 'uk');
});

test('first run defaults to «Без анимации» and does not persist the default', () => {
  const { document, storage } = runPopup({
    languages: ['ru-RU'],
    storage: { animationId: undefined }
  });
  const selected = document
    .querySelectorAll('.option[aria-checked="true"]')
    .map((o) => o.getAttribute('data-anim-id'));
  assert.deepEqual(selected, ['none']);
  assert.equal(storage.animationId, undefined, 'the default must not be written until the user chooses');
});

test('saved animation choice is preserved and an unknown value falls back to no animation', () => {
  const selectedOf = (result) =>
    result.document
      .querySelectorAll('.option[aria-checked="true"]')
      .map((o) => o.getAttribute('data-anim-id'));
  assert.deepEqual(selectedOf(runPopup({ languages: ['ru-RU'], storage: { animationId: 'poop' } })), ['poop']);
  assert.deepEqual(selectedOf(runPopup({ languages: ['ru-RU'], storage: { animationId: 'none' } })), ['none']);
  assert.deepEqual(selectedOf(runPopup({ languages: ['ru-RU'], storage: { animationId: 'bogus' } })), ['none']);
});

test('sound volume defaults to 50% and is rendered in the popup', () => {
  const { document } = runPopup({ languages: ['ru-RU'] });
  assert.equal(document.getElementById('sound-volume').value, '50');
  assert.equal(document.getElementById('sound-value').textContent, '50%');
  assert.equal(document.getElementById('sound-icon').getAttribute('data-level'), '2');
});

test('the sound toggle mutes to zero, remembers the volume and saves it', () => {
  const { document, storage } = runPopup({ languages: ['ru-RU'] });
  const toggle = document.getElementById('sound-toggle');
  const slider = document.getElementById('sound-volume');
  const icon = document.getElementById('sound-icon');
  toggle.click();
  assert.equal(slider.value, '0');
  assert.equal(document.getElementById('sound-value').textContent, '0%');
  assert.equal(icon.getAttribute('data-level'), '0');
  assert.equal(storage.soundVolume, 0);
  assert.equal(storage.soundLastVolume, 50);
  toggle.click();
  assert.equal(slider.value, '50');
  assert.equal(storage.soundVolume, 50);
  assert.equal(icon.getAttribute('data-level'), '2');
});

test('dragging the volume slider updates the icon level and persists the value', () => {
  const { document, storage } = runPopup({ languages: ['ru-RU'] });
  const slider = document.getElementById('sound-volume');
  const icon = document.getElementById('sound-icon');
  for (const [value, level] of [['20', '1'], ['50', '2'], ['90', '3'], ['0', '0']]) {
    slider.value = value;
    slider.dispatch('input');
    assert.equal(icon.getAttribute('data-level'), level, 'volume ' + value);
    assert.equal(storage.soundVolume, Number(value));
  }
  assert.equal(storage.soundLastVolume, 90, 'muting keeps the previous non-zero volume');
});

test('saved volume and mute state are restored on reopen', () => {
  const { document } = runPopup({
    languages: ['ru-RU'],
    storage: { soundVolume: 0, soundLastVolume: 40 }
  });
  const slider = document.getElementById('sound-volume');
  assert.equal(slider.value, '0');
  assert.equal(document.getElementById('sound-icon').getAttribute('data-level'), '0');
  document.getElementById('sound-toggle').click();
  assert.equal(slider.value, '40');
});
