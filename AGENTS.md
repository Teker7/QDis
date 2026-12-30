# QDis Project Notes

## Important: Where to Build Changes

The user updates the extension with the **Reload (circular arrow)** button on `chrome://extensions`, and Chrome loads it from the nested folder:

```
youtube-dislike-menu-1.0.0\youtube-dislike-menu
```

**Not only the project root!** The root folder holds the sources; the nested folder is generated entirely by the build. After any edits, you must:

1. Bump the version simultaneously in `manifest.json`, `popup.html` (fallback `#version`), and `package.json` (increment the patch version by one, e.g. `X.Y.Z` → `X.Y.(Z+1)`).
2. Run from the project root: `powershell -NoProfile -ExecutionPolicy Bypass -File tools\build.ps1` (this environment has no `pwsh` command; it has Windows PowerShell). The script first runs `node tools/validate.cjs`, then completely recreates the loadable folder `youtube-dislike-menu-1.0.0\youtube-dislike-menu` (removing stale files) and builds `QDis-<версия>.zip` with `/`-separated entry names.
3. Tell the user to click "Reload" in `chrome://extensions` (the new version should appear there) and refresh the YouTube tab (F5).

If you change only the root and do not update the nested folder, the browser keeps the old version. Do not delete the history of old ZIPs: it is stored in `releases/archive/`.

## Animation Sound

- `poop.mp3` is in the root and in the loadable folder; in `manifest.json` it is declared in `web_accessible_resources` for `https://www.youtube.com/*`.
- `content.js` runs in the MAIN world and cannot access `chrome.*`, so it sends the DOM event `ytdl-play-poop-sound`, and `bridge.js` (ISOLATED world) plays `poop.mp3` in response.
- The sound starts not at the beginning of the animation but at the moment of impact: the event is sent from `step()` in the `if (z <= 0)` branch (when `impacted` becomes `true`), via `playPoopSound()` exactly once.

## Third-Party Licenses

- Sources and full license texts are in `THIRD_PARTY_NOTICES.md`; OFL copies are in `fonts/OFL-Manrope.txt` and `fonts/OFL-Unbounded.txt`.
- `THIRD_PARTY_NOTICES.md` and `fonts/*` are included in the loadable folder and ZIP; `npm run validate` checks that they are present and that the notices are included in the build file list.
- When replacing a font or sound, update `THIRD_PARTY_NOTICES.md` and the corresponding license files.

## Checks

- `node --check content.js bridge.js popup.js i18n.js ytdl-core.js`
- `npm run validate` (or `node tools/validate.cjs`) — manifest, locales, Chrome limits, versions.
- `npm test` (or `node tests/run-all.cjs`) — all Node tests, including preflight and a build in a temporary copy. PowerShell is required for `tests/build.test.cjs`.
- Browser test: `node tests/browser/server.cjs`, then Chrome with `--headless=new --remote-debugging-port=9333 --user-data-dir=<временная папка>`, then `npm run test:browser` (22 checks). If Chrome in the DSH sandbox crashes with a crashpad/mojo error, run it outside the file sandbox (unconfined). The test closes the Chrome instance on port 9333 itself.
