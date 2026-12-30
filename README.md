# QDis

**English** | [Русский](README.ru.md)

**QDis v1.22.4** is a Chromium extension (Chrome, Edge, Brave, Opera, Chromium) that adds a **Dislike** item to the "⋮" menu of YouTube videos. No need to open the video: the dislike is sent to your YouTube account just like pressing the regular thumbs-down button under a video.

The extension popup (the icon at the top right of the browser) lets you choose an animation played over the video thumbnail when you dislike.

**Repository:** [github.com/Teker7/QDis](https://github.com/Teker7/QDis) · **Releases:** [github.com/Teker7/QDis/releases](https://github.com/Teker7/QDis/releases)

## Preview

![Dislike item in the YouTube video menu](docs/images/dislike-menu.png)

*The "Dislike" item at the top of the "⋮" menu — no need to open the video.*

**Extension settings:**

| Effects | About |
|:---:|:---:|
| ![Effects tab: Poop and No animation cards, sound volume slider](docs/images/popup-effects.png) | ![About tab: what QDis does and the version](docs/images/popup-about.png) |
| *Pick an effect and set the sound volume.* | *What QDis does and the current version.* |

![Animated demo: disliking a video from the YouTube feed](docs/images/demo.gif)

*Demo: disliking a video straight from the feed.*

## Features

- **Dislike without opening the video**: in the feed, search, recommendations, history, playlists and channel pages — "⋮" → **Dislike**.
- The item is inserted **first** in the menu, so you do not have to scroll long menus.
- The item reflects state: an outlined thumbs-down when not disliked; a filled thumbs-down and **Remove dislike** once disliked.
- Looks native: uses YouTube's own SVG and menu items, so size, color and hover highlight match the neighboring items. Supports both the classic menu (`ytd-menu-popup-renderer`) and the new one (`yt-menu-popup-view-model` / `yt-list-item-view-model`).
- **Extension popup** with two tabs: **Effects** and **About**. Effects has two cards — **Poop** and **No animation** (default) — plus a sound volume slider (0–100%) and a mute button.
  - **Poop** — a procedural soft-body "poop" drops onto the thumbnail, squashes, splashes and stays on it until the dislike is removed, the page is reloaded, or you navigate to another section. Removing the dislike wipes the stain with a blue mop (~0.65 s). The shape, rotation and splashes are randomized every time. The sound plays exactly at impact.
  - The animation is drawn on a fixed `pointer-events: none` layer above the thumbnails but below YouTube's sticky header and chip bar; it follows the thumbnail on scroll and resize and is clipped when the card goes under those panels.
  - Stains are cleared on any in-page navigation (`yt-navigate-finish`, `popstate`/`hashchange`, URL polling).
- The animation starts immediately on click (optimistically); the menu state is updated right away and rolled back if the request fails.
- **Languages**: English, Deutsch, Español, Português, Français, Polski, Українська, Русский. The language is detected automatically from the browser and falls back to English; it can be forced in the popup (AUTO, EN, DE, ES, PT, FR, PL, UK, RU).
- Choice of animation, language and volume are saved in `chrome.storage.local` and applied on all YouTube tabs without a reload.
- **Single permission**: `storage`. No background worker; network requests go only to `www.youtube.com`.

## Requirements

Chrome/Chromium **111+** (needed for `"world": "MAIN"` content scripts). Tested on Chrome 159.

## Installation

1. Download and unpack [QDis-1.22.4.zip](QDis-1.22.4.zip) or the latest release from the [Releases page](https://github.com/Teker7/QDis/releases) (or use the project folder containing `manifest.json`).
2. Open `chrome://extensions` (in Edge — `edge://extensions`).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the unpacked folder (`manifest.json` must be directly inside it).
5. Pin the extension to the toolbar (Puzzle icon → pin) so its popup is always at hand.
6. Refresh the YouTube tab (F5).

Older release archives are kept in `releases/archive/`.

## Usage

1. Sign in to YouTube — otherwise YouTube will not accept the rating.
2. Click the extension icon, choose **Poop** or **No animation**; the choice applies to all YouTube tabs immediately.
3. Hover a video card → click "⋮" → choose **Dislike** at the top of the menu.
4. The animation starts right after the click (unless *No animation* is selected); the "Disliked" toast appears after YouTube responds.
5. Open the menu again — it now shows **Remove dislike**. Removing the dislike runs the mop over the stain; afterwards the card can be disliked again.

## Limitations and honest warnings

- QDis dislikes the video in your account, but **YouTube has not shown dislike counts since 2021**, and this extension does not draw a counter (use extensions like Return YouTube Dislike for that).
- It uses YouTube's internal undocumented API (`/youtubei/v1/next`, `/youtubei/v1/like/dislike`, `/youtubei/v1/like/removelike`) with `params` from the `/next` response and `SAPISIDHASH` authorization (the `SAPISID` cookie). If YouTube changes its layout or API, the item may disappear or stop working until selectors/requests are updated.
- Desktop `www.youtube.com` only; `m.youtube.com` and the mobile layout are not supported.
- It only sets the rating and does not change recommendations ("Not interested" is not touched).
- The "already disliked" state of the menu label is kept in tab memory until the page reloads; repeating **Dislike** safely sets the dislike again rather than removing it.
- If the card is scrolled off-screen, the animation is skipped while the dislike is still sent.
- Not an official YouTube/Google product.

## How it works

- `content.js` (MAIN world) — intercepts the "⋮" click, waits for and finds the opened menu, inserts the item, sends API requests, shows toasts, and draws the animation/poop physics/mop on canvas.
- `ytdl-core.js` — pure logic: `SAPISIDHASH`, parsing the `/next` response (like/dislike state and `likeParams`/`dislikeParams`/`removeLikeParams`), `videoId` extraction, reading `ytcfg`.
- `i18n.js` — strings for all languages (ru — source, en — fallback) and language detection.
- `bridge.js` (ISOLATED world) — moves settings from `chrome.storage.local` to the page's `localStorage` (where `content.js` can read them) and plays `poop.mp3` on request.
- `popup.html` / `popup.css` / `popup.js` — the extension popup (animation, language, volume).
- `_locales/<lang>/messages.json` — localized name and description for `chrome://extensions`.
- `fonts/` — local Unbounded and Manrope (SIL OFL 1.1); no internet needed.
- `THIRD_PARTY_NOTICES.md` — sources and full license texts for third-party assets.
- `icons/` — 16/32/48/128 px icons and effect cards.

## Development

- Node tests (Node 18+): `npm test` (or `node tests/run-all.cjs`).
- Preflight: `npm run validate` (manifest, locales, Chrome limits, versions match).
- Build: `npm run build` — runs preflight, recreates the loadable folder `youtube-dislike-menu-1.0.0\youtube-dislike-menu` and builds `QDis-<version>.zip` (requires PowerShell on Windows or `pwsh`).
- Version release: bump the version in `manifest.json`, `popup.html` (fallback `#version`) and `package.json`, then run the build.
- Browser integration test (headless Chrome, 22 checks, Node 22+): start `node tests/browser/server.cjs`, launch Chrome with `--headless=new --remote-debugging-port=9333 --user-data-dir=<temp dir>`, then run `npm run test:browser`.

## License

Original QDis code, build scripts, tests and documentation are under the **MIT License** — see [LICENSE](LICENSE). Third-party assets keep their own licenses: Unbounded and Manrope fonts — SIL OFL 1.1, `poop.mp3` — CC0 1.0, `thumb_down` Material Design SVG paths — Apache 2.0. Full notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Raster graphics in `icons/` were created with ChatGPT ImageGen specifically for QDis and are not attributed to third parties; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
