/*
 * YouTube Dislike Menu — core helpers.
 *
 * This file is loaded by the content script into the page's MAIN world before
 * content.js and exposes its API as window.__ytdlMenuCore.
 *
 * It also works as a CommonJS module, which is how the unit tests use it.
 */
(function (root, factory) {
  'use strict';

  const api = factory();
  root.__ytdlMenuCore = api;

  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const YT_ORIGIN = 'https://www.youtube.com';
  const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

  /**
   * @param {unknown} value
   * @returns {boolean}
   */
  function isVideoId(value) {
    return typeof value === 'string' && VIDEO_ID_RE.test(value);
  }

  /**
   * Extracts an 11-character YouTube video id from a URL or a relative href.
   *
   * @param {string} href
   * @returns {string} video id or an empty string
   */
  function extractVideoIdFromHref(href) {
    if (!href || typeof href !== 'string') return '';

    let url;
    try {
      url = new URL(href, YT_ORIGIN);
    } catch (_) {
      return '';
    }

    const host = url.hostname.replace(/^www\./, '');

    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0] || '';
      return isVideoId(id) ? id : '';
    }

    if (host !== 'youtube.com' && host !== 'm.youtube.com' && host !== 'music.youtube.com') {
      return '';
    }

    const fromQuery = url.searchParams.get('v');
    if (isVideoId(fromQuery)) return fromQuery;

    const match = url.pathname.match(/^\/(?:shorts|live|embed|v)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/);
    if (match && isVideoId(match[1])) return match[1];

    return '';
  }

  /**
   * Finds the video id inside a video renderer/card element.
   * Works with the old (ytd-*) and newer (yt-lockup-view-model) layouts.
   *
   * @param {Element} element
   * @returns {string}
   */
  function extractVideoId(element) {
    if (!element || typeof element.querySelectorAll !== 'function') return '';

    const links = element.querySelectorAll('a[href]');
    for (const link of links) {
      const href = link.getAttribute('href') || '';
      if (!/(\/watch\?|\/shorts\/|\/live\/|youtu\.be\/)/.test(href)) continue;
      const id = extractVideoIdFromHref(href);
      if (id) return id;
    }

    const dataNodes = element.querySelectorAll('[data-video-id]');
    for (const node of dataNodes) {
      const id = node.getAttribute('data-video-id');
      if (isVideoId(id)) return id;
    }

    const ownId = element.getAttribute && element.getAttribute('data-video-id');
    if (isVideoId(ownId)) return ownId;

    return '';
  }

  /**
   * Reads the SAPISID cookie (or its __Secure-* variants) from a document.cookie
   * string. SAPISID is not HttpOnly, which is what the SAPISIDHASH scheme relies on.
   *
   * @param {string} cookieString
   * @returns {string}
   */
  function findSapisid(cookieString) {
    const wanted = ['SAPISID', '__Secure-3PAPISID', '__Secure-1PAPISID'];
    const values = Object.create(null);

    String(cookieString || '').split(';').forEach(function (part) {
      const index = part.indexOf('=');
      if (index < 0) return;
      const name = part.slice(0, index).trim();
      if (name && !(name in values)) {
        values[name] = part.slice(index + 1).trim();
      }
    });

    for (const name of wanted) {
      if (values[name]) return values[name];
    }
    return '';
  }

  /**
   * @param {Uint8Array} bytes
   * @returns {string}
   */
  function bytesToHex(bytes) {
    let hex = '';
    for (let i = 0; i < bytes.length; i += 1) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  /**
   * Builds the Google SAPISIDHASH Authorization header value.
   *
   * @param {string} sapisid
   * @param {number} [timestampMs]
   * @param {string} [origin]
   * @returns {Promise<string>}
   */
  async function buildAuthHeader(sapisid, timestampMs, origin) {
    if (!sapisid) throw new Error('SAPISID is empty');

    const seconds = Math.floor((typeof timestampMs === 'number' ? timestampMs : Date.now()) / 1000);
    const text = seconds + ' ' + sapisid + ' ' + (origin || YT_ORIGIN);

    const subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle) throw new Error('WebCrypto is unavailable');

    const digest = await subtle.digest('SHA-1', new TextEncoder().encode(text));
    return 'SAPISIDHASH ' + seconds + '_' + bytesToHex(new Uint8Array(digest));
  }

  /**
   * Reads everything needed for InnerTube requests from the page's ytcfg.
   *
   * @param {{get: (key: string) => unknown}} ytcfg
   * @returns {object|null}
   */
  function getClientConfig(ytcfg) {
    if (!ytcfg || typeof ytcfg.get !== 'function') return null;

    let context = null;
    let apiKey = '';
    let clientVersion = '';
    let clientNameNumber = 1;
    let sessionIndex = '';
    let delegatedSessionId = '';

    try {
      context = ytcfg.get('INNERTUBE_CONTEXT');
      apiKey = ytcfg.get('INNERTUBE_API_KEY') || '';
      clientVersion =
        ytcfg.get('INNERTUBE_CONTEXT_CLIENT_VERSION') ||
        (context && context.client && context.client.clientVersion) ||
        '';
      clientNameNumber = ytcfg.get('INNERTUBE_CONTEXT_CLIENT_NAME') || 1;
      sessionIndex = ytcfg.get('SESSION_INDEX') || '';
      delegatedSessionId = ytcfg.get('DELEGATED_SESSION_ID') || '';
    } catch (_) {
      return null;
    }

    if (!clientVersion) return null;

    const client = (context && context.client) || {};

    return {
      apiKey: typeof apiKey === 'string' ? apiKey : '',
      clientName: client.clientName || 'WEB',
      clientVersion: String(clientVersion),
      clientNameNumber: Number(clientNameNumber) || 1,
      hl: client.hl || '',
      gl: client.gl || '',
      sessionIndex: sessionIndex ? String(sessionIndex) : '',
      delegatedSessionId: delegatedSessionId ? String(delegatedSessionId) : ''
    };
  }

  /**
   * @param {object} config
   * @returns {{client: object}}
   */
  function buildContext(config) {
    const client = {
      clientName: config.clientName,
      clientVersion: config.clientVersion
    };
    if (config.hl) client.hl = config.hl;
    if (config.gl) client.gl = config.gl;
    return { client: client };
  }

  /**
   * Headers the web client sends for InnerTube rate requests.
   *
   * @param {object} config
   * @param {string} authorization
   * @returns {Record<string, string>}
   */
  function buildHeaders(config, authorization) {
    const headers = {
      Authorization: authorization,
      'Content-Type': 'application/json',
      'X-Origin': YT_ORIGIN,
      'X-Youtube-Client-Name': String(config.clientNameNumber),
      'X-Youtube-Client-Version': config.clientVersion
    };
    if (config.sessionIndex) headers['X-Goog-AuthUser'] = config.sessionIndex;
    if (config.delegatedSessionId) headers['X-Goog-PageId'] = config.delegatedSessionId;
    return headers;
  }

  /**
   * Extracts rating params and the current like/dislike state from a
   * /youtubei/v1/next response (or any watch-next-shaped data).
   *
   * @param {unknown} root
   * @returns {{liked: boolean|undefined, disliked: boolean|undefined, likeParams: string, dislikeParams: string, removeLikeParams: string, undislikeParams: string, rawParams: string, status: string}}
   */
  function parseNextResponse(root) {
    const result = {
      liked: undefined,
      disliked: undefined,
      likeParams: '',
      dislikeParams: '',
      removeLikeParams: '',
      undislikeParams: '',
      rawParams: '',
      status: ''
    };

    if (!root || typeof root !== 'object') return result;

    function addEndpoint(endpoint) {
      if (!endpoint || typeof endpoint !== 'object') return;
      if (!result.likeParams && typeof endpoint.likeParams === 'string' && endpoint.likeParams) {
        result.likeParams = endpoint.likeParams;
      }
      if (!result.dislikeParams && typeof endpoint.dislikeParams === 'string' && endpoint.dislikeParams) {
        result.dislikeParams = endpoint.dislikeParams;
      }
      if (!result.removeLikeParams && typeof endpoint.removeLikeParams === 'string' && endpoint.removeLikeParams) {
        result.removeLikeParams = endpoint.removeLikeParams;
      }
      if (!result.undislikeParams && typeof endpoint.undislikeParams === 'string' && endpoint.undislikeParams) {
        result.undislikeParams = endpoint.undislikeParams;
      }
      if (!result.rawParams && typeof endpoint.params === 'string' && endpoint.params) {
        result.rawParams = endpoint.params;
      }
      if (!result.status && typeof endpoint.status === 'string' && endpoint.status) {
        result.status = endpoint.status;
      }
    }

    function kindForPath(path) {
      for (let i = path.length - 1; i >= 0; i -= 1) {
        const key = path[i];
        if (/dislikeButtonViewModel/i.test(key)) return 'dislike';
        if (/likeButtonViewModel/i.test(key)) return 'like';
      }
      return '';
    }

    const MAX_NODES = 40000;
    let visited = 0;

    function walk(node, path, depth) {
      if (!node || typeof node !== 'object') return;
      if (visited > MAX_NODES || depth > 40) return;
      visited += 1;

      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i += 1) {
          walk(node[i], path, depth + 1);
        }
        return;
      }

      if (node.likeEndpoint && typeof node.likeEndpoint === 'object') {
        addEndpoint(node.likeEndpoint);
      }

      if (
        typeof node.isToggled === 'boolean' &&
        (node.defaultButtonViewModel || node.toggledButtonViewModel)
      ) {
        const kind = kindForPath(path);
        if (kind === 'dislike' && result.disliked === undefined) {
          result.disliked = node.isToggled;
        } else if (kind === 'like' && result.liked === undefined) {
          result.liked = node.isToggled;
        }
      }

      const keys = Object.keys(node);
      for (const key of keys) {
        const value = node[key];
        if (typeof value === 'string') {
          if (key === 'dislikeParams' && !result.dislikeParams && value) {
            result.dislikeParams = value;
          } else if (key === 'likeParams' && !result.likeParams && value) {
            result.likeParams = value;
          } else if (key === 'removeLikeParams' && !result.removeLikeParams && value) {
            result.removeLikeParams = value;
          } else if (key === 'undislikeParams' && !result.undislikeParams && value) {
            result.undislikeParams = value;
          }
        } else if (value && typeof value === 'object') {
          walk(value, path.concat(key), depth + 1);
        }
      }
    }

    walk(root, [], 0);
    return result;
  }

  return {
    YT_ORIGIN: YT_ORIGIN,
    isVideoId: isVideoId,
    extractVideoIdFromHref: extractVideoIdFromHref,
    extractVideoId: extractVideoId,
    findSapisid: findSapisid,
    buildAuthHeader: buildAuthHeader,
    getClientConfig: getClientConfig,
    buildContext: buildContext,
    buildHeaders: buildHeaders,
    parseNextResponse: parseNextResponse
  };
});
