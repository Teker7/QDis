# Заметки по проекту «Дизлайк из меню YouTube»

## Важно: куда собирать изменения

Пользователь обновляет расширение кнопкой **«Обновить» (круговая стрелка)** на `chrome://extensions`, а Chrome загружает его из вложенной папки:

```
youtube-dislike-menu-1.0.0\youtube-dislike-menu
```

**Не только корень проекта!** Корневая папка — это исходники; вложенная папка полностью генерируется сборкой. После любых правок нужно:

1. Поднять версию одновременно в `manifest.json`, `popup.html` (запасной `#version`) и `package.json` (например, `1.22.1` → `1.22.2`).
2. Запустить из корня проекта: `powershell -NoProfile -ExecutionPolicy Bypass -File tools\build.ps1` (в этом окружении нет команды `pwsh`, есть Windows PowerShell). Скрипт сначала запускает `node tools/validate.cjs`, затем полностью пересоздаёт загружаемую папку `youtube-dislike-menu-1.0.0\youtube-dislike-menu` (удаляя stale-файлы) и собирает `youtube-dislike-menu-<версия>.zip` с именами через `/`.
3. Сообщить пользователю: нажать «Обновить» в `chrome://extensions` (там должна появиться новая версия) и обновить вкладку YouTube (F5).

Если поменять только корень, а вложенную папку не обновить, в браузере останется старая версия. Историю старых ZIP не удалять: она лежит в `releases/archive/`.

## Звук анимации

- `poop.mp3` лежит в корне и в загружаемой папке; в `manifest.json` объявлен в `web_accessible_resources` для `https://www.youtube.com/*`.
- `content.js` работает в MAIN world и не может обращаться к `chrome.*`, поэтому он шлёт DOM-событие `ytdl-play-poop-sound`, а `bridge.js` (ISOLATED world) по нему проигрывает `poop.mp3`.
- Звук запускается не в начале анимации, а в момент приземления: событие отправляется из `step()` в ветке `if (z <= 0)` (когда `impacted` становится `true`), через `playPoopSound()` ровно один раз.

## Лицензии сторонних ресурсов

- Сведения об источниках и полные тексты лицензий лежат в `THIRD_PARTY_NOTICES.md`; копии OFL — в `fonts/OFL-Manrope.txt` и `fonts/OFL-Unbounded.txt`.
- `THIRD_PARTY_NOTICES.md` и `fonts/*` входят в загружаемую папку и ZIP; `npm run validate` проверяет их наличие и попадание уведомлений в список сборки.
- При замене шрифта или звука обновляйте `THIRD_PARTY_NOTICES.md` и соответствующие файлы лицензий.

## Проверки

- `node --check content.js bridge.js popup.js i18n.js ytdl-core.js`
- `npm run validate` (или `node tools/validate.cjs`) — манифест, локали, лимиты Chrome, версии.
- `npm test` (или `node tests/run-all.cjs`) — все Node-тесты, включая preflight и сборку во временной копии. Для `tests/build.test.cjs` нужен PowerShell.
- Браузерный тест: `node tests/browser/server.cjs`, затем Chrome с `--headless=new --remote-debugging-port=9333 --user-data-dir=<временная папка>`, затем `npm run test:browser` (21 проверка). Если Chrome в песочнице DSH падает с ошибкой crashpad/mojo, запускать его вне файловой песочницы (unconfined). Тест сам закрывает Chrome на порту 9333.
