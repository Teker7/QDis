'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const Core = require('../ytdl-core.js');

test('isVideoId accepts real ids only', () => {
  assert.equal(Core.isVideoId('dQw4w9WgXcQ'), true);
  assert.equal(Core.isVideoId('a-b_cD12345'), true);
  assert.equal(Core.isVideoId('short'), false);
  assert.equal(Core.isVideoId('dQw4w9WgXcQextra'), false);
  assert.equal(Core.isVideoId(''), false);
  assert.equal(Core.isVideoId(null), false);
});

test('extractVideoIdFromHref understands all common YouTube links', () => {
  assert.equal(Core.extractVideoIdFromHref('/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(
    Core.extractVideoIdFromHref('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&list=PL123'),
    'dQw4w9WgXcQ'
  );
  assert.equal(Core.extractVideoIdFromHref('https://youtu.be/dQw4w9WgXcQ?si=abc'), 'dQw4w9WgXcQ');
  assert.equal(Core.extractVideoIdFromHref('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(Core.extractVideoIdFromHref('https://www.youtube.com/live/dQw4w9WgXcQ?feature=share'), 'dQw4w9WgXcQ');
  assert.equal(Core.extractVideoIdFromHref('https://www.youtube.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(Core.extractVideoIdFromHref('https://www.youtube.com/playlist?list=PL123'), '');
  assert.equal(Core.extractVideoIdFromHref('https://example.com/watch?v=dQw4w9WgXcQ'), '');
  assert.equal(Core.extractVideoIdFromHref(''), '');
});

test('findSapisid prefers SAPISID and handles cookie strings', () => {
  assert.equal(Core.findSapisid('SAPISID=abc123; PREF=x'), 'abc123');
  assert.equal(Core.findSapisid('PREF=x; SAPISID=abc123; SAPISID=later'), 'abc123');
  assert.equal(Core.findSapisid('__Secure-3PAPISID=secure3; SAPISID='), 'secure3');
  assert.equal(Core.findSapisid('__Secure-1PAPISID=secure1'), 'secure1');
  assert.equal(Core.findSapisid(''), '');
  assert.equal(Core.findSapisid('SAPISID='), '');
});

test('buildAuthHeader matches the SAPISIDHASH scheme', async () => {
  const sapisid = 'abc123';
  const timestampMs = 1700000000000;
  const origin = 'https://www.youtube.com';
  const expectedTs = 1700000000;
  const expectedHash = crypto
    .createHash('sha1')
    .update(`${expectedTs} ${sapisid} ${origin}`)
    .digest('hex');

  const header = await Core.buildAuthHeader(sapisid, timestampMs, origin);
  assert.equal(header, `SAPISIDHASH ${expectedTs}_${expectedHash}`);
});

test('getClientConfig reads ytcfg keys and tolerates a missing context', () => {
  const values = {
    INNERTUBE_CONTEXT: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'ru', gl: 'RU' } },
    INNERTUBE_API_KEY: 'key123',
    INNERTUBE_CONTEXT_CLIENT_VERSION: '2.20250101.00.00',
    INNERTUBE_CONTEXT_CLIENT_NAME: 1,
    SESSION_INDEX: '0',
    DELEGATED_SESSION_ID: 'delegated'
  };
  const config = Core.getClientConfig({ get: (key) => values[key] });

  assert.equal(config.apiKey, 'key123');
  assert.equal(config.clientVersion, '2.20250101.00.00');
  assert.equal(config.clientNameNumber, 1);
  assert.equal(config.hl, 'ru');
  assert.equal(config.gl, 'RU');
  assert.equal(config.sessionIndex, '0');
  assert.equal(config.delegatedSessionId, 'delegated');
  assert.deepEqual(Core.buildContext(config), {
    client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'ru', gl: 'RU' }
  });

  const headers = Core.buildHeaders(config, 'SAPISIDHASH 1_abc');
  assert.equal(headers.Authorization, 'SAPISIDHASH 1_abc');
  assert.equal(headers['X-Youtube-Client-Name'], '1');
  assert.equal(headers['X-Goog-AuthUser'], '0');
  assert.equal(headers['X-Goog-PageId'], 'delegated');

  assert.equal(Core.getClientConfig(null), null);
  assert.equal(Core.getClientConfig({ get: () => undefined }), null);
});

function toggleContainer(defaultEndpoint, toggledEndpoint, isToggled) {
  return {
    toggleButtonViewModel: {
      toggleButtonViewModel: {
        defaultButtonViewModel: {
          buttonViewModel: {
            onTap: {
              serialCommand: {
                commands: [{ innertubeCommand: { likeEndpoint: defaultEndpoint } }]
              }
            }
          }
        },
        toggledButtonViewModel: {
          buttonViewModel: {
            onTap: {
              serialCommand: {
                commands: [{ innertubeCommand: { likeEndpoint: toggledEndpoint } }]
              }
            }
          }
        },
        isToggled
      }
    }
  };
}

test('parseNextResponse reads state and params from the watch-next layout', () => {
  const fixture = {
    contents: {
      twoColumnWatchNextResults: {
        results: {
          results: {
            contents: [
              {
                videoPrimaryInfoRenderer: {
                  videoActions: {
                    menuRenderer: {
                      topLevelButtons: [
                        {
                          segmentedLikeDislikeButtonViewModel: {
                            likeButtonViewModel: {
                              likeButtonViewModel: toggleContainer(
                                { status: 'LIKE', likeParams: 'LIKE_P', removeLikeParams: 'REMOVE_P' },
                                { status: 'INDIFFERENT', removeLikeParams: 'REMOVE_P' },
                                false
                              )
                            },
                            dislikeButtonViewModel: {
                              dislikeButtonViewModel: toggleContainer(
                                {
                                  status: 'DISLIKE',
                                  dislikeParams: 'DISLIKE_P',
                                  removeLikeParams: 'REMOVE_P'
                                },
                                { status: 'INDIFFERENT', removeLikeParams: 'REMOVE_P' },
                                true
                              )
                            }
                          }
                        }
                      ]
                    }
                  }
                }
              }
            ]
          }
        }
      }
    }
  };

  const parsed = Core.parseNextResponse(fixture);
  assert.equal(parsed.liked, false);
  assert.equal(parsed.disliked, true);
  assert.equal(parsed.likeParams, 'LIKE_P');
  assert.equal(parsed.dislikeParams, 'DISLIKE_P');
  assert.equal(parsed.removeLikeParams, 'REMOVE_P');
});

test('parseNextResponse reads state and params from fullscreen quick actions', () => {
  const fixture = {
    playerOverlays: {
      playerOverlayRenderer: {
        fullscreenQuickActionsBar: {
          quickActionsViewModel: {
            quickActionButtons: [
              {
                likeButtonViewModel: toggleContainer(
                  { status: 'LIKE', likeParams: 'L2' },
                  { status: 'INDIFFERENT', removeLikeParams: 'R2' },
                  false
                ),
                dislikeButtonViewModel: toggleContainer(
                  { status: 'DISLIKE', dislikeParams: 'D2', removeLikeParams: 'R2' },
                  { status: 'INDIFFERENT', removeLikeParams: 'R2' },
                  false
                )
              }
            ]
          }
        }
      }
    }
  };

  const parsed = Core.parseNextResponse(fixture);
  assert.equal(parsed.liked, false);
  assert.equal(parsed.disliked, false);
  assert.equal(parsed.likeParams, 'L2');
  assert.equal(parsed.dislikeParams, 'D2');
  assert.equal(parsed.removeLikeParams, 'R2');
});

test('parseNextResponse falls back to a deep search for params', () => {
  const fixture = {
    some: {
      nested: {
        thing: {
          defaultServiceEndpoint: {
            commandExecutorCommand: {
              commands: [
                { likeEndpoint: { status: 'INDIFFERENT', dislikeParams: 'DEEP_D', removeLikeParams: 'DEEP_R' } }
              ]
            }
          }
        }
      }
    }
  };

  const parsed = Core.parseNextResponse(fixture);
  assert.equal(parsed.disliked, undefined);
  assert.equal(parsed.dislikeParams, 'DEEP_D');
  assert.equal(parsed.removeLikeParams, 'DEEP_R');
});

test('parseNextResponse tolerates empty and malformed input', () => {
  for (const value of [null, undefined, {}, 'string', 42, []]) {
    const parsed = Core.parseNextResponse(value);
    assert.equal(parsed.liked, undefined);
    assert.equal(parsed.disliked, undefined);
    assert.equal(parsed.dislikeParams, '');
  }
});
