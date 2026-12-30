'use strict';

/**
 * Integration test: drives headless Chrome over CDP against .test/page/index.html,
 * injects ytdl-core.js + content.js the same way the extension does (MAIN world)
 * and verifies the menu injection + InnerTube request flow.
 *
 * Run via:  node tests/browser/cdp-test.cjs
 * (Chrome must already be listening on 127.0.0.1:9333 and the test server on 8765;
 *  see README.md, section «Тесты».)
 */

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const CDP_BASE = 'http://127.0.0.1:9333';
const PAGE_URL = 'http://127.0.0.1:8765/';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const THUMB_DOWN =
  'M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2zm4 0v12h4V3h-4z';
const THUMB_DOWN_OUTLINE =
  'M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57l-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2m0 12l-4.34 4.34L12 14H3v-2l3-7h9zm4-12h4v12h-4z';

async function getPageTarget() {
  let lastError = null;
  for (let i = 0; i < 150; i += 1) {
    try {
      const response = await fetch(CDP_BASE + '/json/list');
      const list = await response.json();
      const page = list.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
      if (page) return page;
    } catch (error) {
      lastError = error;
    }
    await sleep(150);
  }
  throw new Error('Chrome CDP is not reachable: ' + (lastError && lastError.message));
}

function createClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 0;
    const pending = new Map();
    const listeners = new Map();

    ws.onerror = (error) => reject(new Error('websocket error: ' + (error && error.message)));
    ws.onopen = () => {
      const send = (method, params) =>
        new Promise((res, rej) => {
          const id = ++nextId;
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params: params || {} }));
        });

      ws.onmessage = (message) => {
        const data = JSON.parse(message.data);
        if (data.id && pending.has(data.id)) {
          const entry = pending.get(data.id);
          pending.delete(data.id);
          if (data.error) entry.rej(new Error(JSON.stringify(data.error)));
          else entry.res(data.result);
          return;
        }
        if (data.method && listeners.has(data.method)) {
          for (const fn of listeners.get(data.method)) fn(data.params);
        }
      };

      const on = (method, fn) => {
        if (!listeners.has(method)) listeners.set(method, []);
        listeners.get(method).push(fn);
      };

      const evaluate = async (expression, awaitPromise = false) => {
        const result = await send('Runtime.evaluate', {
          expression,
          awaitPromise,
          returnByValue: true
        });
        if (result.exceptionDetails) {
          throw new Error(
            'evaluate failed: ' +
              (result.exceptionDetails.exception && result.exceptionDetails.exception.description
                ? result.exceptionDetails.exception.description
                : JSON.stringify(result.exceptionDetails))
          );
        }
        return result.result.value;
      };

      resolve({ send, on, evaluate, close: () => ws.close() });
    };
  });
}

async function main() {
  const target = await getPageTarget();
  const client = await createClient(target.webSocketDebuggerUrl);
  const { send, evaluate } = client;

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable').catch(() => {});
  // Tall viewport so all fixture cards (and their previews) are on screen.
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 1800,
    deviceScaleFactor: 1,
    mobile: false
  });
  await send('Page.navigate', { url: PAGE_URL });

  // Wait for the fixture page.
  let ready = false;
  for (let i = 0; i < 100 && !ready; i += 1) {
    await sleep(100);
    ready = await evaluate(
      'document.readyState === "complete" && !!document.getElementById("kebab1")'
    ).catch(() => false);
  }
  assert.ok(ready, 'test page did not load');

  // Signed-in cookie. 127.0.0.1 is a secure context, so crypto.subtle works.
  await evaluate('document.cookie = "SAPISID=test_sapisid; path=/"');
  await evaluate('localStorage.removeItem("ytdl-dislike-animation"); localStorage.removeItem("ytdl-dislike-language")');

  const i18nSource = fs.readFileSync(path.join(__dirname, '..', '..', 'i18n.js'), 'utf8');
  const coreSource = fs.readFileSync(path.join(__dirname, '..', '..', 'ytdl-core.js'), 'utf8');
  const contentSource = fs.readFileSync(path.join(__dirname, '..', '..', 'content.js'), 'utf8');

  // The page has <html lang="ru"> and the test runs with a Russian locale, so
  // the auto language must resolve to Russian here.
  await evaluate(i18nSource);
  await evaluate(coreSource);
  await evaluate(contentSource);

  // Easter egg sanity check: the PoopEngine4K signature is shipped in content.js.
  assert.ok(contentSource.indexOf('POOP ENGINE 4K') !== -1, 'PoopEngine4K easter egg is missing from content.js');

  async function waitFor(expression, timeout = 3000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      const value = await evaluate(expression);
      if (value) return true;
      await sleep(50);
    }
    return false;
  }

  async function click(selector) {
    await evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
  }

  async function hover(selector) {
    const point = await evaluate(`(() => {
      const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
    await sleep(150);
  }

  const results = [];
  function pass(name) {
    results.push('PASS ' + name);
    console.log('PASS ' + name);
  }

  /* ------------------------------------------------------------------ */
  /* 1. Classic ytd-menu-popup-renderer menu                             */
  /* ------------------------------------------------------------------ */
  await click('#kebab1');
  assert.ok(
    await waitFor('!!document.querySelector("ytd-popup-container [data-ytdl-item]")'),
    'classic menu item was not injected'
  );

  const classic = await evaluate(`(() => {
    const el = document.querySelector('ytd-popup-container [data-ytdl-item]');
    return {
      tag: el.tagName,
      label: el.querySelector('.ytdl-menu-label') && el.querySelector('.ytdl-menu-label').textContent,
      allText: el.textContent.trim(),
      videoId: el.getAttribute('data-ytdl-video-id'),
      action: el.getAttribute('data-ytdl-action'),
      display: getComputedStyle(el).display,
      height: Math.round(el.getBoundingClientRect().height),
      svgPath: el.querySelector('svg.ytdl-menu-icon path') ? el.querySelector('svg.ytdl-menu-icon path').getAttribute('d') : '',
      parentId: el.parentElement.id,
      isFirstChild: el.parentElement.firstElementChild === el
    };
  })()`);

  assert.equal(classic.tag, 'TP-YT-PAPER-ITEM');
  assert.equal(classic.label, 'Дизлайк');
  assert.equal(classic.allText, 'Дизлайк');
  assert.equal(classic.videoId, 'dQw4w9WgXcQ');
  assert.equal(classic.action, 'set');
  assert.equal(classic.display, 'flex');
  assert.ok(classic.height >= 40, 'item height is ' + classic.height);
  assert.equal(classic.parentId, 'items');
  assert.equal(classic.isFirstChild, true, 'the menu item should be the first entry in the menu');
  assert.equal(classic.svgPath, THUMB_DOWN_OUTLINE, 'not-disliked state must use the outlined icon');

  await hover('ytd-popup-container [data-ytdl-item]');
  const classicHoverBg = await evaluate(
    'getComputedStyle(document.querySelector("ytd-popup-container [data-ytdl-item]")).backgroundColor'
  );
  assert.equal(classicHoverBg, 'rgba(255, 255, 255, 0.1)', 'hover fill is missing on the menu item');
  pass('classic menu: «Дизлайк» item injected (outlined icon) with correct video id, layout and hover fill');

  // 2. Clicking the item: /next + /like/dislike with params and auth header.
  await click('ytd-popup-container [data-ytdl-item]');
  assert.ok(
    await waitFor('window.__requests.some(r => r.url.includes("/like/dislike"))'),
    'dislike request was not sent'
  );
  await sleep(200);

  const requestsAfterDislike = await evaluate('window.__requests');
  const nextRequest = requestsAfterDislike.find((r) => r.url.includes('/youtubei/v1/next'));
  const dislikeRequest = requestsAfterDislike.find((r) => r.url.includes('/youtubei/v1/like/dislike'));

  assert.ok(nextRequest, '/next request missing');
  assert.ok(dislikeRequest, 'dislike request missing');
  assert.ok(nextRequest.url.includes('prettyPrint=false'), 'next url: ' + nextRequest.url);
  assert.ok(nextRequest.url.includes('key=TEST_KEY'), 'next url has no key: ' + nextRequest.url);
  assert.equal(nextRequest.body.videoId, 'dQw4w9WgXcQ');
  assert.equal(nextRequest.body.context.client.clientName, 'WEB');
  assert.equal(nextRequest.body.context.client.clientVersion, '2.20260101.00.00');

  assert.equal(dislikeRequest.body.target.videoId, 'dQw4w9WgXcQ');
  assert.equal(dislikeRequest.body.params, 'DISLIKE_P');
  assert.equal(dislikeRequest.body.context.client.hl, 'ru');
  assert.ok(
    dislikeRequest.headers.Authorization &&
      dislikeRequest.headers.Authorization.startsWith('SAPISIDHASH '),
    'Authorization header: ' + dislikeRequest.headers.Authorization
  );
  assert.equal(dislikeRequest.headers['X-Youtube-Client-Name'], '1');
  assert.equal(dislikeRequest.headers['X-Youtube-Client-Version'], '2.20260101.00.00');
  assert.equal(dislikeRequest.headers['X-Origin'], 'https://www.youtube.com');
  assert.equal(dislikeRequest.headers['X-Goog-AuthUser'], '0');

  const toastAfterDislike = await evaluate(
    'document.querySelector(".ytdl-toast") && document.querySelector(".ytdl-toast").textContent'
  );
  assert.equal(toastAfterDislike, 'Дизлайк поставлен.');
  pass('click item: /next is fetched, /like/dislike sent with params + SAPISIDHASH headers, success toast shown');

  // 3. Reopening the same menu shows the toggle label and removes the dislike.
  await click('#kebab1');
  assert.ok(
    await waitFor(
      'document.querySelector("ytd-popup-container [data-ytdl-item]") && document.querySelector("ytd-popup-container [data-ytdl-item]").getAttribute("data-ytdl-action") === "remove"'
    ),
    'menu item did not switch to «Убрать дизлайк»'
  );
  const removeLabel = await evaluate(
    'document.querySelector("ytd-popup-container .ytdl-menu-label").textContent'
  );
  assert.equal(removeLabel, 'Убрать дизлайк');
  const removeIcon = await evaluate(
    'document.querySelector("ytd-popup-container [data-ytdl-item] svg.ytdl-menu-icon path").getAttribute("d")'
  );
  assert.equal(
    removeIcon,
    THUMB_DOWN,
    'active dislike must use the filled thumb-down icon (no thumbs-up)'
  );

  await click('ytd-popup-container [data-ytdl-item]');
  assert.ok(
    await waitFor('window.__requests.some(r => r.url.includes("/like/removelike"))'),
    'remove-like request was not sent'
  );
  await sleep(200);

  const removeRequest = (await evaluate('window.__requests')).find((r) =>
    r.url.includes('/youtubei/v1/like/removelike')
  );
  assert.ok(removeRequest, 'removelike request missing');
  assert.equal(removeRequest.body.target.videoId, 'dQw4w9WgXcQ');
  assert.equal(removeRequest.body.params, 'REMOVE_P');

  const toastAfterRemove = await evaluate(
    'document.querySelector(".ytdl-toast") && document.querySelector(".ytdl-toast").textContent'
  );
  assert.equal(toastAfterRemove, 'Дизлайк убран.');
  pass('toggle: menu shows «Убрать дизлайк» and sends /like/removelike with removeLikeParams');

  /* ------------------------------------------------------------------ */
  /* 4. New list-item-view-model menu (yt-menu-popup-view-model)         */
  /* ------------------------------------------------------------------ */
  await sleep(100);
  await click('#kebab2');
  assert.ok(
    await waitFor(
      '!!document.querySelector("yt-menu-popup-view-model yt-list-view-model > [data-ytdl-item]")'
    ),
    'cloned item was not injected into the new-style menu'
  );

  const cloned = await evaluate(`(() => {
    const own = document.querySelectorAll('yt-menu-popup-view-model [data-ytdl-item]');
    const el = own[0];
    const list = document.querySelector('yt-menu-popup-view-model yt-list-view-model');
    const originals = Array.from(document.querySelectorAll('yt-menu-popup-view-model yt-list-item-view-model:not([data-ytdl-item])')).map(o => o.textContent.replace(/\\s+/g, ' ').trim());
    return {
      ownCount: own.length,
      tag: el.tagName,
      label: el.querySelector('.ytdl-menu-label') && el.querySelector('.ytdl-menu-label').textContent,
      allText: el.textContent.replace(/\\s+/g, ' ').trim(),
      videoId: el.getAttribute('data-ytdl-video-id'),
      action: el.getAttribute('data-ytdl-action'),
      hasOwnIcon: !!el.querySelector('svg.ytdl-menu-icon'),
      hasId: el.hasAttribute('id'),
      svgPath: el.querySelector('svg.ytdl-menu-icon path') ? el.querySelector('svg.ytdl-menu-icon path').getAttribute('d') : '',
      parentTag: el.parentElement.tagName,
      isFirstChild: list.firstElementChild === el,
      originals
    };
  })()`);

  assert.equal(cloned.ownCount, 1, 'the item must be injected exactly once (not into nested wrappers)');
  assert.equal(cloned.tag, 'YT-LIST-ITEM-VIEW-MODEL');
  assert.equal(cloned.label, 'Дизлайк');
  assert.equal(cloned.allText, 'Дизлайк');
  assert.equal(cloned.videoId, 'aaaaaaaaaaa');
  assert.equal(cloned.action, 'set');
  assert.equal(cloned.hasOwnIcon, true);
  assert.equal(cloned.hasId, false);
  assert.equal(cloned.svgPath, THUMB_DOWN_OUTLINE, 'new-style menu must start with the outlined icon');
  assert.equal(cloned.parentTag, 'YT-LIST-VIEW-MODEL');
  assert.equal(cloned.isFirstChild, true, 'the menu item should be the first entry in the menu');
  assert.deepEqual(cloned.originals, ['Не интересует', 'Скачать']);

  await hover('yt-menu-popup-view-model [data-ytdl-item]');
  const cloneHoverBg = await evaluate(
    'getComputedStyle(document.querySelector("yt-menu-popup-view-model [data-ytdl-item]")).backgroundColor'
  );
  assert.equal(cloneHoverBg, 'rgba(255, 255, 255, 0.1)', 'hover fill is missing on the cloned menu item');
  pass('new-style menu: existing yt-list-item-view-model cloned, label + icon replaced, original untouched');

  await click('yt-menu-popup-view-model [data-ytdl-item]');
  assert.ok(
    await waitFor(
      'window.__requests.some(r => r.url.includes("/like/dislike") && r.body && r.body.target.videoId === "aaaaaaaaaaa")'
    ),
    'dislike request for the new-style card was not sent'
  );
  await sleep(150);
  pass('new-style menu: dislike request sent for the correct video id');

  /* ------------------------------------------------------------------ */
  /* 5. Not signed in -> friendly error, no rating request              */
  /* ------------------------------------------------------------------ */
  const requestCountBefore = await evaluate('window.__requests.length');
  await evaluate('document.cookie = "SAPISID=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/"');
  await sleep(50);
  await click('#kebab1');
  assert.ok(
    await waitFor('!!document.querySelector("ytd-popup-container [data-ytdl-item]")'),
    'menu item missing in the signed-out check'
  );
  await click('ytd-popup-container [data-ytdl-item]');
  assert.ok(
    await waitFor(
      'document.querySelector(".ytdl-toast") && document.querySelector(".ytdl-toast").textContent.includes("Войдите в аккаунт")'
    ),
    'signed-out toast was not shown'
  );
  await sleep(200);
  const requestCountAfter = await evaluate('window.__requests.length');
  assert.equal(requestCountAfter, requestCountBefore, 'no network request should be made while signed out');
  pass('signed out: clear error toast, no rating request sent');

  /* ------------------------------------------------------------------ */
  /* 6. Default animation plays over the preview after a dislike         */
  /* ------------------------------------------------------------------ */
  const previewSelector = (kebab) =>
    `document.querySelector('#${kebab}').closest('ytd-rich-item-renderer').querySelector('ytd-thumbnail')`;
  // The overlay now lives on its own fixed layer over the page, so find it by
  // the preview it covers instead of by being a child of the preview.
  const overlayOn = (kebab) =>
    `Array.from(document.querySelectorAll('.ytdl-anim-overlay')).find(function (el) {
      const r = el.getBoundingClientRect();
      const p = (${previewSelector(kebab)}).getBoundingClientRect();
      const px = p.left + p.width / 2;
      const py = p.top + p.height / 2;
      return px >= r.left && px <= r.right && py >= r.top && py <= r.bottom;
    })`;

  await evaluate('document.cookie = "SAPISID=test_sapisid; path=/"');
  await evaluate('localStorage.removeItem("ytdl-dislike-animation")');
  assert.equal(
    await evaluate('!!(' + overlayOn('kebab3') + ')'),
    false,
    'card 3 must not be splattered before its dislike'
  );
  await click('#kebab3');
  assert.ok(
    await waitFor('!!document.querySelector("ytd-popup-container [data-ytdl-item]")'),
    'menu item missing for the animation card'
  );
  await click('ytd-popup-container [data-ytdl-item]');
  assert.ok(
    await waitFor(
      'window.__requests.some(r => r.url.includes("/like/dislike") && r.body && r.body.target.videoId === "bbbbbbbbbbb")'
    ),
    'dislike request for the animation card was not sent'
  );
  assert.ok(
    await waitFor('!!(' + overlayOn('kebab3') + ')'),
    'poop animation overlay did not appear over the preview after a successful dislike'
  );
  const animInfo = await evaluate(`(() => {
    const previewEl = ${previewSelector('kebab3')};
    const host = (${overlayOn('kebab3')});
    const root = host && host.shadowRoot;
    const canvas = root && root.querySelector('canvas');
    const box = host.getBoundingClientRect();
    const preview = previewEl.getBoundingClientRect();
    return {
      animation: host && host.getAttribute('data-ytdl-animation'),
      parentIsPageLayer: host.parentElement === document.querySelector('ytd-app') || host.parentElement === document.body,
      outsideCard: host.closest('ytd-thumbnail, ytd-rich-item-renderer, yt-lockup-view-model') === null,
      hostPosition: getComputedStyle(host).position,
      zIndex: getComputedStyle(host).zIndex,
      pointerEvents: getComputedStyle(host).pointerEvents,
      hasCanvas: !!canvas && canvas.width > 0 && canvas.height > 0,
      canvasWidth: canvas ? Math.round(canvas.getBoundingClientRect().width) : 0,
      previewWidth: Math.round(preview.width),
      coversPreview: box.left <= preview.left && box.top <= preview.top && box.right >= preview.right && box.bottom >= preview.bottom,
      extendsBeyond: box.left < preview.left && box.top < preview.top && box.right > preview.right && box.bottom > preview.bottom,
      box: { left: box.left, top: box.top, width: box.width, height: box.height },
      preview: { left: preview.left, top: preview.top, width: preview.width, height: preview.height }
    };
  })()`);
  assert.equal(animInfo.animation, 'poop');
  assert.equal(animInfo.parentIsPageLayer, true, 'the overlay must live in the page content layer, not in the root body layer');
  assert.equal(animInfo.outsideCard, true, 'the overlay must not be a child of the thumbnail/card');
  assert.equal(animInfo.hostPosition, 'fixed', 'the overlay layer must be fixed over the page');
  assert.ok(
    Number(animInfo.zIndex) >= 1 && Number(animInfo.zIndex) < 2020,
    'the overlay must be above card content but below the masthead/chips bars, z-index: ' + animInfo.zIndex
  );
  assert.equal(animInfo.pointerEvents, 'none', 'the overlay must not block clicks');
  assert.equal(animInfo.hasCanvas, true, 'the animation canvas is missing');
  assert.ok(animInfo.canvasWidth >= animInfo.previewWidth, 'the canvas must cover the whole preview');
  assert.equal(
    animInfo.coversPreview,
    true,
    'the overlay must cover the preview: ' + JSON.stringify({ box: animInfo.box, preview: animInfo.preview })
  );
  assert.equal(
    animInfo.extendsBeyond,
    true,
    'the overlay must have padding around the preview so droplets can go beyond it: ' + JSON.stringify({ box: animInfo.box, preview: animInfo.preview })
  );
  pass('animation: default «Какашка падает на превью» is drawn on a page-level layer above YouTube UI (canvas, padding around the preview, no emoji)');

  // Let the soft body land and settle. The log is rotated randomly and the
  // droplets cover the whole padded area, so inspect regions, not one pixel.
  await sleep(2600);
  const settledInfo = await evaluate(`(() => {
    const host = (${overlayOn('kebab3')});
    const previewEl = ${previewSelector('kebab3')};
    const canvas = host && host.shadowRoot.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    const img = ctx.getImageData(0, 0, W, H).data;
    const box = host.getBoundingClientRect();
    const preview = previewEl.getBoundingClientRect();
    const padLeft = Math.max(0, Math.round((preview.left - box.left) * (W / box.width)));
    const padTop = Math.max(0, Math.round((preview.top - box.top) * (H / box.height)));
    let brownCenter = 0;
    let outside = 0;
    let insidePreviewBrown = 0;
    const cells = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const i = (y * W + x) * 4;
        if (img[i + 3] > 120 && img[i] > img[i + 2] + 8) {
          if (x > W * 0.3 && x < W * 0.7 && y > H * 0.28 && y < H * 0.74) brownCenter += 1;
          const insidePreview =
            x >= padLeft && x < W - padLeft && y >= padTop && y < H - padTop;
          if (insidePreview) insidePreviewBrown += 1;
          else outside += 1;
          const cell = Math.min(2, Math.floor((y / H) * 3)) * 3 + Math.min(2, Math.floor((x / W) * 3));
          cells[cell] += 1;
        }
      }
    }
    return {
      stillThere: !!host && host.isConnected && W > 0 && H > 0,
      brownCenter: brownCenter,
      outside: outside,
      insidePreviewBrown: insidePreviewBrown,
      cellsCovered: cells.filter(function (c) { return c > 0; }).length,
      droplets: Number(host.getAttribute('data-ytdl-droplets') || 0)
    };
  })()`);
  assert.equal(settledInfo.stillThere, true, 'the animation overlay must stay over the preview');
  assert.ok(
    settledInfo.brownCenter > 400,
    'the landed log should be painted around the centre of the preview: ' + JSON.stringify(settledInfo)
  );
  assert.ok(
    settledInfo.droplets >= 20,
    'there should be plenty of droplets: ' + JSON.stringify(settledInfo)
  );
  assert.ok(
    settledInfo.cellsCovered >= 8,
    'the droplets should be spread evenly over the whole canvas (3x3 grid coverage): ' + JSON.stringify(settledInfo)
  );
  assert.ok(
    settledInfo.outside > 0,
    'a few droplets should land beyond the preview (in the padding): ' + JSON.stringify(settledInfo)
  );
  assert.ok(
    settledInfo.outside < settledInfo.insidePreviewBrown * 0.25,
    'the spray must be concentrated on the preview, with only a few droplets beyond it: ' + JSON.stringify(settledInfo)
  );
  pass('animation: the shaded brown log lands in the middle of the preview; many random droplets are spread evenly and also splash outside the preview');

  // The user asked for animations to stay until the page is reloaded.
  await sleep(700);
  const staysAfterFinish = await evaluate(`(() => {
    const host = (${overlayOn('kebab3')});
    const canvas = host && host.shadowRoot.querySelector('canvas');
    const ctx = canvas && canvas.getContext('2d');
    if (!ctx) return false;
    const region = ctx.getImageData(
      Math.round(canvas.width * 0.3),
      Math.round(canvas.height * 0.28),
      Math.round(canvas.width * 0.4),
      Math.round(canvas.height * 0.46)
    ).data;
    let brown = 0;
    for (let i = 0; i < region.length; i += 4) {
      if (region[i + 3] > 150 && region[i] > region[i + 2] + 10) brown += 1;
    }
    return !!host && host.isConnected && brown > 400;
  })()`);
  assert.equal(staysAfterFinish, true, 'the animation result must persist until the page is reloaded');
  pass('animation: the splatter stays over the preview (above YouTube UI) until the page is reloaded');

  // The overlay must remain aligned with the preview when the page scrolls.
  await evaluate('document.body.style.paddingBottom = "2000px"; window.scrollTo(0, 250)');
  await sleep(150);
  const afterScroll = await evaluate(`(() => {
    const host = (${overlayOn('kebab3')});
    const previewEl = ${previewSelector('kebab3')};
    if (!host) return false;
    const p = previewEl.getBoundingClientRect();
    const b = host.getBoundingClientRect();
    return Math.abs((b.left + b.width / 2) - (p.left + p.width / 2)) < 2 && Math.abs((b.top + b.height / 2) - (p.top + p.height / 2)) < 2;
  })()`);
  assert.equal(afterScroll, true, 'the overlay must follow the preview when the page scrolls');

  // A sticky/fixed top bar (like the YouTube masthead or chips row) that
  // overlaps the preview must hide the part of the splatter behind it.
  await evaluate(`(() => {
    const bar = document.createElement('div');
    bar.id = 'masthead-container';
    bar.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:80px;z-index:2020;background:#222;';
    document.body.appendChild(bar);
    window.scrollTo(0, 470);
  })()`);
  await sleep(600);
  const clipInfo = await evaluate(`(() => {
    const host = (${overlayOn('kebab3')});
    const previewEl = ${previewSelector('kebab3')};
    if (!host) return null;
    const p = previewEl.getBoundingClientRect();
    const match = /inset\\((\\d+)px/.exec(host.style.clipPath || '');
    return {
      previewTop: Math.round(p.top),
      clip: match ? Number(match[1]) : 0,
      hostTop: Math.round(host.getBoundingClientRect().top)
    };
  })()`);
  assert.ok(clipInfo && clipInfo.previewTop < 80, 'test setup: the preview should be under the fake top bar: ' + JSON.stringify(clipInfo));
  assert.ok(
    clipInfo && clipInfo.clip > 0 && clipInfo.hostTop + clipInfo.clip >= 79,
    'the part of the splatter behind a sticky top bar must be clipped: ' + JSON.stringify(clipInfo)
  );
  await evaluate('(() => { window.scrollTo(0, 0); document.body.style.paddingBottom = ""; const bar = document.getElementById("masthead-container"); if (bar) bar.remove(); })()');
  await sleep(600);
  const clipCleared = await evaluate(`(() => {
    const host = (${overlayOn('kebab3')});
    return host ? (host.style.clipPath || '') : null;
  })()`);
  assert.equal(clipCleared, '', 'the clip must be removed when no top bar overlaps the preview');
  pass('animation: the overlay follows the preview on scroll and is clipped behind sticky top bars (masthead/chips)');

  /* ------------------------------------------------------------------ */
  /* 7. "none" disables it; switching back re-enables on the next dislike */
  /* ------------------------------------------------------------------ */
  await evaluate('localStorage.setItem("ytdl-dislike-animation", "none")');
  await click('#kebab4');
  assert.ok(
    await waitFor('!!document.querySelector("ytd-popup-container [data-ytdl-item]")'),
    'menu item missing for the no-animation card'
  );
  await click('ytd-popup-container [data-ytdl-item]');
  assert.ok(
    await waitFor(
      'window.__requests.some(r => r.url.includes("/like/dislike") && r.body && r.body.target.videoId === "ccccccccccc")'
    ),
    'dislike request for the no-animation card was not sent'
  );
  await sleep(400);
  assert.equal(
    await evaluate('!!(' + overlayOn('kebab4') + ')'),
    false,
    'no animation should play when «none» is selected'
  );
  pass('animation: «Без анимации» disables the effect for the next dislike');

  await evaluate('localStorage.setItem("ytdl-dislike-animation", "poop")');
  // The card is disliked now: first remove the dislike (must not animate) ...
  await click('#kebab4');
  assert.ok(
    await waitFor('document.querySelector("ytd-popup-container [data-ytdl-item]") && document.querySelector("ytd-popup-container [data-ytdl-item]").getAttribute("data-ytdl-action") === "remove"'),
    'menu item did not switch to «Убрать дизлайк» on the no-animation card'
  );
  await click('ytd-popup-container [data-ytdl-item]');
  assert.ok(
    await waitFor(
      'window.__requests.some(r => r.url.includes("/like/removelike") && r.body && r.body.target.videoId === "ccccccccccc")'
    ),
    'removelike request was not sent'
  );
  await sleep(300);
  assert.equal(
    await evaluate('!!(' + overlayOn('kebab4') + ')'),
    false,
    'removing a dislike must not play the animation'
  );

  // ... then dislike again: the animation now plays, without reloading the page.
  await click('#kebab4');
  assert.ok(
    await waitFor('document.querySelector("ytd-popup-container [data-ytdl-item]") && document.querySelector("ytd-popup-container [data-ytdl-item]").getAttribute("data-ytdl-action") === "set"'),
    'menu item did not switch back to «Дизлайк»'
  );
  await click('ytd-popup-container [data-ytdl-item]');
  assert.ok(
    await waitFor('!!(' + overlayOn('kebab4') + ')'),
    'animation did not play after switching back to the poop animation'
  );
  pass('animation: switching back to «Какашка падает на превью» re-enables it on the next dislike; removing a dislike never animates');

  /* ------------------------------------------------------------------ */
  /* 7b. Any tab switch clears all splatters                            */
  /* ------------------------------------------------------------------ */
  assert.ok(
    await evaluate('document.querySelectorAll(".ytdl-anim-overlay").length > 0'),
    'splatters must exist before the navigation checks'
  );
  await evaluate('window.dispatchEvent(new Event("yt-navigate-finish"))');
  assert.ok(
    await waitFor('document.querySelectorAll(".ytdl-anim-overlay").length === 0', 1500),
    'yt-navigate-finish must clear every splatter immediately'
  );
  pass('navigation: all splatters are removed on yt-navigate-finish');

  // Make a fresh splatter (toggle card 3: remove, then dislike again) and
  // change the URL the way YouTube does when switching a tab or a chip.
  await click('#kebab3');
  assert.ok(
    await waitFor('document.querySelector("ytd-popup-container [data-ytdl-item]") && document.querySelector("ytd-popup-container [data-ytdl-item]").getAttribute("data-ytdl-action") === "remove"'),
    'menu item did not switch to «Убрать дизлайк» on card 3'
  );
  await click('ytd-popup-container [data-ytdl-item]');
  assert.ok(
    await waitFor(
      'window.__requests.some(r => r.url.includes("/like/removelike") && r.body && r.body.target.videoId === "bbbbbbbbbbb")'
    ),
    'removelike request for card 3 was not sent'
  );
  await click('#kebab3');
  assert.ok(
    await waitFor('document.querySelector("ytd-popup-container [data-ytdl-item]") && document.querySelector("ytd-popup-container [data-ytdl-item]").getAttribute("data-ytdl-action") === "set"'),
    'menu item did not switch back to «Дизлайк» on card 3'
  );
  await click('ytd-popup-container [data-ytdl-item]');
  assert.ok(
    await waitFor('!!(' + overlayOn('kebab3') + ')'),
    'splatter was not created before the URL-change check'
  );
  await evaluate('history.pushState({}, "", "/?sp=navcheck")');
  assert.ok(
    await waitFor('document.querySelectorAll(".ytdl-anim-overlay").length === 0', 2000),
    'changing the URL (SPA tab/chip switch) must clear every splatter'
  );
  await evaluate('history.replaceState({}, "", "/")');
  // Let the extension's URL watcher notice the restore before we create new
  // splatters (otherwise it wipes them as if the tab had just changed).
  await sleep(450);
  pass('navigation: changing the URL (tab/chip switch) clears all splatters');

  /* ------------------------------------------------------------------ */
  /* 7c. Lightweight extra effect: «Брызги»                              */
  /* ------------------------------------------------------------------ */
  const overlayAnimationIs = (kebab, id) =>
    `(() => {
      const host = (${overlayOn(kebab)});
      return !!host && host.getAttribute('data-ytdl-animation') === ${JSON.stringify(id)};
    })()`;

  async function checkSimpleEffect(kebab, id, videoId) {
    await evaluate(`localStorage.setItem("ytdl-dislike-animation", ${JSON.stringify(id)})`);
    assert.equal(
      await evaluate('!!(' + overlayOn(kebab) + ')'),
      false,
      kebab + ' must not be painted before its dislike'
    );
    await click('#' + kebab);
    assert.ok(
      await waitFor('!!document.querySelector("ytd-popup-container [data-ytdl-item]")'),
      'menu item missing for ' + kebab
    );
    await click('ytd-popup-container [data-ytdl-item]');
    assert.ok(
      await waitFor(
        'window.__requests.some(r => r.url.includes("/like/dislike") && r.body && r.body.target.videoId === ' +
          JSON.stringify(videoId) + ')'
      ),
      'dislike request for ' + kebab + ' was not sent'
    );
    assert.ok(
      await waitFor(overlayAnimationIs(kebab, id)),
      'overlay for «' + id + '» did not appear over the preview'
    );
    await sleep(1000);
    const info = await evaluate(`(() => {
      const host = (${overlayOn(kebab)});
      const canvas = host && host.shadowRoot.querySelector('canvas');
      if (!canvas) return null;
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let painted = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 40) painted += 1;
      return {
        animation: host.getAttribute('data-ytdl-animation'),
        painted: painted,
        stillThere: host.isConnected,
        pointerEvents: getComputedStyle(host).pointerEvents
      };
    })()`);
    assert.ok(info, 'overlay disappeared for ' + id);
    assert.equal(info.animation, id);
    assert.equal(info.stillThere, true, 'the effect must stay over the preview until reload');
    assert.equal(info.pointerEvents, 'none', 'the effect must not block clicks');
    assert.ok(info.painted > 80, 'the ' + id + ' effect should paint visible particles: ' + JSON.stringify(info));
  }

  /* ------------------------------------------------------------------ */
  /* 8. Extension popup menu (top-right corner of the browser)           */
  /* ------------------------------------------------------------------ */
  // The popup follows the browser language. Pin the locale and the browser's
  // language list to Russian so the assertions do not depend on the machine.
  await send('Emulation.setLocaleOverride', { locale: 'ru-RU' }).catch(() => {});
  await send('Emulation.setUserAgentOverride', {
    userAgent: navigator.userAgent,
    acceptLanguage: 'ru-RU,ru;q=0.9,en;q=0.8'
  }).catch(() => {});
  const mockStorageSource = `(() => {
    const KEY = '__mock_chrome_storage__';
    try {
      Object.defineProperty(Navigator.prototype, 'languages', {
        configurable: true,
        get: function () { return ['ru-RU', 'ru', 'en-US', 'en']; }
      });
      Object.defineProperty(Navigator.prototype, 'language', {
        configurable: true,
        get: function () { return 'ru-RU'; }
      });
    } catch (_) {}
    function read() {
      try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (_) { return {}; }
    }
    function write(data) { localStorage.setItem(KEY, JSON.stringify(data)); }
    window.chrome = {
      runtime: { lastError: null },
      storage: {
        local: {
          get: function (defaults, cb) {
            const stored = read();
            const out = {};
            Object.keys(defaults || {}).forEach(function (k) {
              out[k] = Object.prototype.hasOwnProperty.call(stored, k) ? stored[k] : defaults[k];
            });
            setTimeout(function () { cb(out); }, 0);
          },
          set: function (obj, cb) {
            const stored = read();
            Object.keys(obj || {}).forEach(function (k) { stored[k] = obj[k]; });
            write(stored);
            if (cb) setTimeout(cb, 0);
          }
        }
      }
    };
  })();`;
  await send('Page.addScriptToEvaluateOnNewDocument', { source: mockStorageSource });
  // The popup follows the browser language; pin it to Russian for the
  // expected labels regardless of the machine the test runs on.
  await send('Emulation.setLocaleOverride', { locale: 'ru-RU' });
  await send('Page.navigate', { url: 'http://127.0.0.1:8765/popup.html' });
  assert.ok(
    await waitFor(
      'document.readyState === "complete" && document.querySelectorAll(".option").length === 2'
    ),
    'popup page did not load'
  );

  const popupInitial = await evaluate(`(() => ({
    title: document.querySelector('.title') && document.querySelector('.title').textContent,
    options: Array.from(document.querySelectorAll('.option')).map(o => o.getAttribute('data-anim-id')),
    names: Array.from(document.querySelectorAll('.option .option-title')).map(o => o.textContent),
    checked: Array.from(document.querySelectorAll('.option[aria-checked="true"]')).map(o => o.getAttribute('data-anim-id')),
    iconCount: document.querySelectorAll('.option-icon svg, .option-icon img').length,
    hasFooter: !!document.querySelector('.footer'),
    hasSectionTitle: !!document.querySelector('#panel-effects .section-title'),
    cssLoaded: getComputedStyle(document.body).width === '400px'
  }))()`);
  assert.equal(popupInitial.title, 'YouTube QDis');
  assert.deepEqual(popupInitial.options, ['poop', 'none']);
  assert.deepEqual(popupInitial.names, ['Какашка', 'Без анимации']);
  assert.equal(popupInitial.iconCount, 2, 'every card must have an icon (SVG or image)');
  assert.deepEqual(popupInitial.checked, ['poop'], 'the first animation must be selected by default');
  assert.equal(popupInitial.hasFooter, false, 'the «Сейчас:» footer must be removed');
  assert.equal(popupInitial.hasSectionTitle, false, 'the effects panel must not repeat the «Анимация при дизлайке» heading');
  assert.equal(popupInitial.cssLoaded, true, 'popup.css did not apply');

  // Tabs: «Эффекты» is open by default, «О расширении» switches the panel.
  await evaluate(`document.getElementById('tab-about').click()`);
  const aboutState = await evaluate(`({
    effectsHidden: document.getElementById('panel-effects').hidden,
    aboutHidden: document.getElementById('panel-about').hidden,
    aboutSelected: document.getElementById('tab-about').getAttribute('aria-selected')
  })`);
  assert.equal(aboutState.effectsHidden, true, 'effects panel must hide on the about tab');
  assert.equal(aboutState.aboutHidden, false, 'about panel must be visible on the about tab');
  assert.equal(aboutState.aboutSelected, 'true');
  await evaluate(`document.getElementById('tab-effects').click()`);
  const effectsState = await evaluate(`({
    effectsHidden: document.getElementById('panel-effects').hidden,
    aboutHidden: document.getElementById('panel-about').hidden
  })`);
  assert.equal(effectsState.effectsHidden, false, 'effects panel must be visible again');
  assert.equal(effectsState.aboutHidden, true, 'about panel must hide on the effects tab');

  await evaluate(`document.querySelector('.option[data-anim-id="none"]').click()`);
  const popupAfterNone = await evaluate(`(() => ({
    stored: JSON.parse(localStorage.getItem('__mock_chrome_storage__') || '{}').animationId,
    checked: Array.from(document.querySelectorAll('.option[aria-checked="true"]')).map(o => o.getAttribute('data-anim-id'))
  }))()`);
  assert.equal(popupAfterNone.stored, 'none', 'popup did not save the choice to chrome.storage');
  assert.deepEqual(popupAfterNone.checked, ['none']);

  await send('Page.reload');
  assert.ok(
    await waitFor(
      'document.readyState === "complete" && document.querySelector(\'.option[data-anim-id="none"]\') && document.querySelector(\'.option[data-anim-id="none"]\').getAttribute("aria-checked") === "true"'
    ),
    'popup did not restore the saved animation after reopening'
  );
  const popupReopened = await evaluate(
    `Array.from(document.querySelectorAll('.option[aria-checked="true"]')).map(o => o.getAttribute('data-anim-id'))`
  );
  assert.deepEqual(popupReopened, ['none']);

  await evaluate(`document.querySelector('.option[data-anim-id="poop"]').click()`);
  assert.equal(
    await evaluate(`JSON.parse(localStorage.getItem('__mock_chrome_storage__') || '{}').animationId`),
    'poop',
    'selecting the poop animation in the popup was not saved'
  );
  pass('extension popup: lists animations, saves the choice to chrome.storage, restores it when reopened');

  /* ------------------------------------------------------------------ */
  /* 8b. Language picker in the extension popup                          */
  /* ------------------------------------------------------------------ */
  const langState = await evaluate(`(() => ({
    tabCount: document.querySelectorAll('.tab').length,
    langs: Array.from(document.querySelectorAll('.lang')).map(b => b.getAttribute('data-lang')),
    names: Array.from(document.querySelectorAll('.lang .lang-name')).map(n => n.textContent),
    selected: Array.from(document.querySelectorAll('.lang[aria-checked="true"]')).map(b => b.getAttribute('data-lang')),
    titleShown: document.getElementById('panel-language').hidden === false,
    htmlLang: document.documentElement.lang
  }))()`);
  assert.equal(langState.tabCount, 3, 'popup must have three tabs');
  assert.deepEqual(langState.langs, ['auto', 'en', 'de', 'es', 'pt', 'fr', 'pl', 'uk']);
  assert.equal(langState.names[0], 'Автоматически');
  assert.equal(langState.names[1], 'English');
  assert.deepEqual(langState.selected, ['auto'], 'auto must be selected by default');
  assert.equal(langState.htmlLang, 'ru', 'auto must resolve to Russian for a Russian browser');
  assert.equal(langState.titleShown, false, 'language panel must be hidden until its tab is opened');

  await evaluate(`document.getElementById('tab-language').click()`);
  const languagePanel = await evaluate(`(() => ({
    visible: !document.getElementById('panel-language').hidden,
    effectsHidden: document.getElementById('panel-effects').hidden,
    aboutHidden: document.getElementById('panel-about').hidden,
    selectedTab: document.querySelector('.tab[aria-selected="true"]').getAttribute('data-tab')
  }))()`);
  assert.equal(languagePanel.visible, true, 'language panel must open');
  assert.equal(languagePanel.effectsHidden, true);
  assert.equal(languagePanel.aboutHidden, true);
  assert.equal(languagePanel.selectedTab, 'language');

  // Choosing a language applies it at once and saves it.
  await evaluate(`document.querySelector('.lang[data-lang="de"]').click()`);
  const german = await evaluate(`(() => ({
    stored: JSON.parse(localStorage.getItem('__mock_chrome_storage__') || '{}').language,
    htmlLang: document.documentElement.lang,
    tabEffects: document.querySelector('#tab-effects span').textContent,
    card: document.querySelector('.option[data-anim-id="poop"] .option-title').textContent,
    selected: Array.from(document.querySelectorAll('.lang[aria-checked="true"]')).map(b => b.getAttribute('data-lang'))
  }))()`);
  assert.equal(german.stored, 'de');
  assert.equal(german.htmlLang, 'de');
  assert.equal(german.tabEffects, 'Effekte');
  assert.equal(german.card, 'Kacke');
  assert.deepEqual(german.selected, ['de']);

  // Reopening the popup restores the explicit language (not the browser one).
  await send('Page.reload');
  assert.ok(
    await waitFor('document.readyState === "complete" && document.querySelector(".lang[data-lang=\'de\']") && document.querySelector(".lang[data-lang=\'de\']").getAttribute("aria-checked") === "true"'),
    'popup did not restore the saved language after reopening'
  );
  assert.equal(await evaluate('document.documentElement.lang'), 'de');

  // Back to automatic: the Russian locale override makes it Russian again.
  await evaluate(`document.querySelector('.lang[data-lang="auto"]').click()`);
  assert.equal(
    await evaluate('JSON.parse(localStorage.getItem("__mock_chrome_storage__") || "{}").language'),
    'auto'
  );
  assert.equal(await evaluate('document.documentElement.lang'), 'ru');
  pass('language tab: auto + 7 languages listed, choice applied and saved, restored after reopening');

  /* ------------------------------------------------------------------ */
  /* 9. bridge.js mirrors the popup choice into youtube.com localStorage  */
  /* ------------------------------------------------------------------ */
  await send('Page.navigate', { url: PAGE_URL });
  assert.ok(
    await waitFor('document.readyState === "complete" && !!document.getElementById("kebab1")'),
    'bridge test page did not load'
  );
  await evaluate('localStorage.removeItem("ytdl-dislike-language"); localStorage.removeItem("ytdl-dislike-animation")');
  const bridgeInfo = await evaluate(`(() => {
    let stored = null;
    const listeners = [];
    const events = [];
    window.__bridgeEvents = events;
    ['ytdl-language-changed', 'ytdl-language-hint'].forEach(function (name) {
      window.addEventListener(name, function () { events.push(name); });
    });
    window.chrome = {
      storage: {
        local: {
          get: function (defaults, cb) { cb({ animationId: 'none', language: 'uk' }); },
          set: function () {}
        },
        onChanged: { addListener: function (fn) { listeners.push(fn); } }
      }
    };
    window.__bridgeListeners = listeners;
    return true;
  })()`);
  assert.equal(bridgeInfo, true);
  await evaluate(fs.readFileSync(path.join(__dirname, '..', '..', 'bridge.js'), 'utf8'));
  assert.equal(
    await evaluate('localStorage.getItem("ytdl-dislike-animation")'),
    'none',
    'bridge.js did not mirror the stored popup choice into localStorage'
  );
  await evaluate(`window.__bridgeListeners.forEach(fn => fn({ animationId: { newValue: 'poop' } }, 'local'))`);
  assert.equal(
    await evaluate('localStorage.getItem("ytdl-dislike-animation")'),
    'poop',
    'bridge.js did not react to chrome.storage.onChanged'
  );
  await evaluate(`window.__bridgeListeners.forEach(fn => fn({ animationId: { newValue: 'bogus' } }, 'local'))`);
  assert.equal(
    await evaluate('localStorage.getItem("ytdl-dislike-animation")'),
    'poop',
    'bridge.js must fall back to the default for unknown animation ids'
  );
  assert.equal(
    await evaluate('localStorage.getItem("ytdl-dislike-language")'),
    'uk',
    'bridge.js did not mirror the explicit language into localStorage'
  );
  // An explicit choice wins over the browser language; "auto" resolves it.
  await evaluate(`window.__bridgeListeners.forEach(fn => fn({ language: { newValue: 'auto' } }, 'local'))`);
  const autoLanguage = await evaluate('localStorage.getItem("ytdl-dislike-language")');
  assert.ok(
    ['ru', 'en', 'de', 'es', 'pt', 'fr', 'pl', 'uk'].indexOf(autoLanguage) !== -1,
    'auto language must resolve to a concrete code, got ' + autoLanguage
  );
  assert.ok(
    (await evaluate('window.__bridgeEvents')).indexOf('ytdl-language-changed') !== -1,
    'bridge.js must announce a language change to content.js'
  );
  pass('bridge.js: mirrors the popup choice to localStorage, reacts to changes and validates unknown ids');

  /* ------------------------------------------------------------------ */
  /* 10. content.js follows the language mirrored by bridge.js           */
  /* ------------------------------------------------------------------ */
  // content.js is already running on this page (it was injected before the
  // navigation); switch the language the way the popup does through bridge.js.
  await evaluate(`window.__bridgeListeners.forEach(fn => fn({ language: { newValue: 'en' } }, 'local'))`);
  await sleep(50);
  await evaluate(`localStorage.setItem("ytdl-dislike-animation", "none")`);
  await click('#kebab6');
  assert.ok(
    await waitFor('!!document.querySelector("ytd-popup-container [data-ytdl-item]")'),
    'menu item missing in English'
  );
  assert.equal(
    await evaluate('document.querySelector("ytd-popup-container .ytdl-menu-label").textContent'),
    'Dislike',
    'the menu item must be localized to English'
  );
  await evaluate(`window.__bridgeListeners.forEach(fn => fn({ language: { newValue: 'de' } }, 'local'))`);
  await sleep(50);
  assert.equal(
    await evaluate('document.querySelector("ytd-popup-container .ytdl-menu-label").textContent'),
    'Mag ich nicht',
    'an already-injected menu item must switch to German without reopening the menu'
  );
  // The English click flow: the toast text is localized as well.
  await evaluate(`window.__bridgeListeners.forEach(fn => fn({ language: { newValue: 'en' } }, 'local'))`);
  await sleep(50);
  await click('ytd-popup-container [data-ytdl-item]');
  assert.ok(
    await waitFor('document.querySelector(".ytdl-toast") && document.querySelector(".ytdl-toast").textContent === "Disliked."'),
    'success toast was not shown in English: ' +
      (await evaluate('document.querySelector(".ytdl-toast") && document.querySelector(".ytdl-toast").textContent'))
  );
  // Back to automatic (Russian browser locale -> Russian).
  await evaluate(`window.__bridgeListeners.forEach(fn => fn({ language: { newValue: 'auto' } }, 'local'))`);
  await sleep(50);
  assert.equal(
    await evaluate('document.querySelector("ytd-popup-container .ytdl-menu-label").textContent'),
    'Убрать дизлайк',
    'auto language must return to Russian'
  );
  pass('language: menu label and toasts follow the language chosen in the popup (en, de, auto)');

  console.log('\nAll ' + results.length + ' browser checks passed.');
  console.log('REQUESTS ' + JSON.stringify(await evaluate('window.__requests')));
  client.close();

  // Close only the browser instance we launched for this test.
  try {
    const version = await (await fetch(CDP_BASE + '/json/version')).json();
    const browser = await createClient(version.webSocketDebuggerUrl);
    await browser.send('Browser.close');
    browser.close();
  } catch (_) {
    /* the launcher will stop it */
  }
}

main().catch((error) => {
  console.error('BROWSER TEST FAILED:', error && error.stack ? error.stack : error);
  // Exit explicitly: an open CDP websocket would otherwise keep Node alive.
  process.exit(1);
});
