# Заметки по проекту «Дизлайк из меню YouTube»

## Важно: куда собирать изменения

Пользователь обновляет расширение кнопкой **«Обновить» (круговая стрелка)** на `chrome://extensions`, а Chrome загружает его из вложенной папки:

```
youtube-dislike-menu-1.0.0\youtube-dislike-menu
```

**Не только корень проекта!** Корневая папка — это исходники. После любых правок нужно:

1. Поднять версию в `manifest.json` (например, `1.5.4` → `1.6.0`).
2. Запустить из корня проекта: `powershell -NoProfile -ExecutionPolicy Bypass -File tools\build.ps1` (в этом окружении нет команды `pwsh`, есть Windows PowerShell) — скрипт сам копирует актуальные файлы (включая `poop.mp3`, `icons`, `README.md`) в загружаемую папку `youtube-dislike-menu-1.0.0\youtube-dislike-menu` и собирает `youtube-dislike-menu-<версия>.zip`.
3. Сообщить пользователю: нажать «Обновить» в `chrome://extensions` (там должна появиться новая версия) и обновить вкладку YouTube (F5).

Если поменять только корень, а вложенную папку не обновить, в браузере останется старая версия — именно так и случилось при переходе на 1.6.0 (в браузере была 1.5.4).

## Звук анимации

- `poop.mp3` лежит в корне и в загружаемой папке; в `manifest.json` объявлен в `web_accessible_resources` для `https://www.youtube.com/*`.
- `content.js` работает в MAIN world и не может обращаться к `chrome.*`, поэтому он шлёт DOM-событие `ytdl-play-poop-sound`, а `bridge.js` (ISOLATED world) по нему проигрывает `poop.mp3`.
- Звук запускается не в начале анимации, а в момент приземления: событие отправляется из `step()` в ветке `if (z <= 0)` (когда `impacted` становится `true`), через `playPoopSound()` ровно один раз.

## Проверки

- `node --check content.js bridge.js popup.js`
- `node tests/core.test.cjs`
- Браузерный тест: `tests/browser/server.cjs` + Chrome с `--remote-debugging-port=9333` + `node tests/browser/cdp-test.cjs` (в текущем окружении headless Chrome не поднял CDP-порт).
