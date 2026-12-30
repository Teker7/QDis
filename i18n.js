/*
 * YouTube QDis — localization strings.
 *
 * Supported languages: English, Deutsch, Español, Português, Français, Polski,
 * Українська and Russian (the source language of the project). When the browser
 * reports a language that is not supported, English is used by default.
 *
 * The language is automatic by default (follows the browser's preferred
 * languages, navigator.languages); the extension menu has a small picker in
 * the corner to force one of the supported languages. popup.js, bridge.js and
 * content.js all use this file: popup.js directly, content.js in the page's
 * MAIN world (loaded before content.js), and bridge.js in the isolated world
 * (i18n.js is listed before bridge.js in the manifest). It also works as a
 * CommonJS module for the unit tests.
 */
(function (root, factory) {
  'use strict';

  const api = factory();
  root.__ytdlI18n = api;

  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  // Language used when the browser's languages are not supported.
  const FALLBACK = 'en';
  const AUTO = 'auto';

  // Supported languages, in the documented order.
  const SUPPORTED = ['en', 'de', 'es', 'pt', 'fr', 'pl', 'uk'];
  // Russian is supported too, but is not offered as a default.
  const SOURCE_LANGUAGE = 'ru';
  const ALL_LANGUAGES = SUPPORTED.concat([SOURCE_LANGUAGE]);

  // Native names (tooltips in the language picker) and the short 2-letter
  // codes shown in the picker itself.
  const LANGUAGE_NAMES = {
    en: 'English',
    de: 'Deutsch',
    es: 'Español',
    pt: 'Português',
    fr: 'Français',
    pl: 'Polski',
    uk: 'Українська'
  };
  const LANGUAGE_CODES = {
    en: 'EN',
    de: 'DE',
    es: 'ES',
    pt: 'PT',
    fr: 'FR',
    pl: 'PL',
    uk: 'UK'
  };

  const STRINGS = {
    ru: {
      menuDislike: 'Дизлайк',
      menuRemove: 'Убрать дизлайк',
      toastUndislike: 'Убираю дизлайк…',
      toastDislike: 'Ставлю дизлайк…',
      toastDisliked: 'Дизлайк поставлен.',
      toastRemoved: 'Дизлайк убран.',
      toastNoVideo: 'Не удалось определить видео. Попробуйте ещё раз.',
      toastNotReady: 'YouTube ещё загружается. Попробуйте ещё раз через пару секунд.',
      toastLogin: 'Войдите в аккаунт YouTube, чтобы ставить дизлайки.',
      toastAuthFailed: 'Не удалось подготовить запрос к YouTube.',
      toastOffline: 'Нет связи с YouTube. Проверьте подключение к интернету.',
      toastRejected: 'YouTube отклонил запрос. Проверьте, что вы вошли в аккаунт, и попробуйте ещё раз.',
      toastFailedSet: 'Не удалось поставить дизлайк',
      toastFailedRemove: 'Не удалось убрать дизлайк',
      toastRetry: 'Попробуйте ещё раз.',
      popupDocTitle: 'Дизлайк из меню YouTube',
      popupSubtitle: 'Расширение для YouTube',
      popupTabsLabel: 'Разделы расширения',
      popupTabEffects: 'Эффекты',
      popupTabAbout: 'О расширении',
      popupTabLanguage: 'Язык',
      popupEffectsDesc: 'Выберите эффект, который будет проигрываться при нажатии на дизлайк.',
      popupEffectsHint:
        'Выбор применяется на всех вкладках YouTube. Сам пункт «Дизлайк» по-прежнему находится в меню «⋮» у видео.',
      popupAboutTitle: 'О расширении',
      popupAboutText:
        '«YouTube QDis» добавляет пункт «Дизлайк» в меню «⋮» у видео — в ленте, поиске, рекомендациях и на страницах каналов. Открывать ролик не нужно.',
      popupAboutItem1: 'Повторное нажатие в меню убирает дизлайк.',
      popupAboutItem2: 'Выбранный эффект применяется на всех вкладках YouTube сразу.',
      popupAboutItem3: 'Единственное разрешение — «storage». Фонового процесса и лишних запросов нет.',
      popupAboutVersion: 'Версия расширения',
      popupAboutNote: 'Не является официальным продуктом YouTube / Google.',
      popupLanguageDesc: 'Язык меню расширения и пункта «Дизлайк» в меню YouTube.',
      popupLangAuto: 'Автоматически',
      popupLangAutoHint: 'По языку браузера',
      popupLanguageHint:
      '«Автоматически» выбирает язык по языку браузера: если он не поддерживается, используется английский.',
      popupNamePoop: 'Какашка',
      popupNameNone: 'Без анимации',
      popupTitlePoop: 'Какашка падает на превью',
      popupTitleNone: 'Без анимации',
      popupSoundLabel: 'Громкость звуков',
      popupSoundMute: 'Выключить звук',
      popupSoundUnmute: 'Включить звук'
    },
    en: {
      menuDislike: 'Dislike',
      menuRemove: 'Remove dislike',
      toastUndislike: 'Removing dislike…',
      toastDislike: 'Disliking…',
      toastDisliked: 'Disliked.',
      toastRemoved: 'Dislike removed.',
      toastNoVideo: "Couldn't identify the video. Please try again.",
      toastNotReady: 'YouTube is still loading. Please try again in a couple of seconds.',
      toastLogin: 'Sign in to your YouTube account to dislike videos.',
      toastAuthFailed: "Couldn't prepare the request to YouTube.",
      toastOffline: 'No connection to YouTube. Check your internet connection.',
      toastRejected: 'YouTube rejected the request. Make sure you are signed in and try again.',
      toastFailedSet: "Couldn't dislike the video",
      toastFailedRemove: "Couldn't remove the dislike",
      toastRetry: 'Please try again.',
      popupDocTitle: 'Dislike from YouTube menu',
      popupSubtitle: 'Extension for YouTube',
      popupTabsLabel: 'Extension sections',
      popupTabEffects: 'Effects',
      popupTabAbout: 'About',
      popupTabLanguage: 'Language',
      popupEffectsDesc: 'Choose the effect that plays when you dislike a video.',
      popupEffectsHint:
        'The choice applies to all YouTube tabs. The “Dislike” item is still in the “⋮” menu next to each video.',
      popupAboutTitle: 'About',
      popupAboutText:
        '“YouTube QDis” adds a “Dislike” item to the “⋮” menu of videos — in the feed, search, recommendations and on channel pages. No need to open the video.',
      popupAboutItem1: 'Clicking it again removes the dislike.',
      popupAboutItem2: 'The chosen effect applies to all YouTube tabs at once.',
      popupAboutItem3: 'The only permission is “storage”. No background process and no extra requests.',
      popupAboutVersion: 'Extension version',
      popupAboutNote: 'Not an official YouTube / Google product.',
      popupLanguageDesc: 'The language of the extension menu and of the “Dislike” item in the YouTube menu.',
      popupLangAuto: 'Automatic',
      popupLangAutoHint: 'Browser language',
      popupLanguageHint:
      '“Automatic” picks the language from your browser; unsupported languages fall back to English.',
      popupNamePoop: 'Poop',
      popupNameNone: 'No animation',
      popupTitlePoop: 'Poop drops onto the preview',
      popupTitleNone: 'No animation',
      popupSoundLabel: 'Sound volume',
      popupSoundMute: 'Mute sound',
      popupSoundUnmute: 'Unmute sound'
    },
    de: {
      menuDislike: 'Mag ich nicht',
      menuRemove: 'Dislike entfernen',
      toastUndislike: 'Dislike wird entfernt…',
      toastDislike: 'Dislike wird gesetzt…',
      toastDisliked: 'Dislike gesetzt.',
      toastRemoved: 'Dislike entfernt.',
      toastNoVideo: 'Das Video konnte nicht ermittelt werden. Bitte versuche es erneut.',
      toastNotReady: 'YouTube wird noch geladen. Bitte versuche es gleich noch einmal.',
      toastLogin: 'Melde dich bei YouTube an, um Videos zu disliken.',
      toastAuthFailed: 'Die Anfrage an YouTube konnte nicht vorbereitet werden.',
      toastOffline: 'Keine Verbindung zu YouTube. Prüfe deine Internetverbindung.',
      toastRejected: 'YouTube hat die Anfrage abgelehnt. Prüfe, ob du angemeldet bist, und versuche es erneut.',
      toastFailedSet: 'Dislike konnte nicht gesetzt werden',
      toastFailedRemove: 'Dislike konnte nicht entfernt werden',
      toastRetry: 'Bitte versuche es erneut.',
      popupDocTitle: 'Dislike aus dem YouTube-Menü',
      popupSubtitle: 'Erweiterung für YouTube',
      popupTabsLabel: 'Bereiche der Erweiterung',
      popupTabEffects: 'Effekte',
      popupTabAbout: 'Über',
      popupTabLanguage: 'Sprache',
      popupEffectsDesc: 'Wähle den Effekt, der beim Dislike abgespielt wird.',
      popupEffectsHint:
        'Die Auswahl gilt für alle YouTube-Tabs. Der Eintrag „Mag ich nicht“ bleibt im Menü „⋮“ beim Video.',
      popupAboutTitle: 'Über die Erweiterung',
      popupAboutText:
        '„YouTube QDis“ fügt einen Eintrag „Mag ich nicht“ ins Menü „⋮“ von Videos ein – im Feed, in der Suche, in Empfehlungen und auf Kanalseiten. Das Video muss nicht geöffnet werden.',
      popupAboutItem1: 'Ein weiterer Klick im Menü entfernt das Dislike wieder.',
      popupAboutItem2: 'Der gewählte Effekt gilt sofort in allen YouTube-Tabs.',
      popupAboutItem3: 'Einzige Berechtigung ist „storage“. Kein Hintergrundprozess und keine unnötigen Anfragen.',
      popupAboutVersion: 'Version der Erweiterung',
      popupAboutNote: 'Kein offizielles Produkt von YouTube / Google.',
      popupLanguageDesc: 'Sprache des Erweiterungsmenüs und des Eintrags „Mag ich nicht“ im YouTube-Menü.',
      popupLangAuto: 'Automatisch',
      popupLangAutoHint: 'Browsersprache',
      popupLanguageHint:
      '„Automatisch“ wählt die Sprache der Browsersprache; nicht unterstützte Sprachen fallen auf Englisch zurück.',
      popupNamePoop: 'Kacke',
      popupNameNone: 'Keine Animation',
      popupTitlePoop: 'Kacke fällt auf das Vorschaubild',
      popupTitleNone: 'Keine Animation',
      popupSoundLabel: 'Lautstärke',
      popupSoundMute: 'Ton stummschalten',
      popupSoundUnmute: 'Ton einschalten'
    },
    es: {
      menuDislike: 'No me gusta',
      menuRemove: 'Quitar «No me gusta»',
      toastUndislike: 'Quitando «No me gusta»…',
      toastDislike: 'Marcando «No me gusta»…',
      toastDisliked: 'Marcado como «No me gusta».',
      toastRemoved: '«No me gusta» quitado.',
      toastNoVideo: 'No se pudo identificar el vídeo. Inténtalo de nuevo.',
      toastNotReady: 'YouTube aún se está cargando. Inténtalo de nuevo en unos segundos.',
      toastLogin: 'Inicia sesión en tu cuenta de YouTube para marcar «No me gusta».',
      toastAuthFailed: 'No se pudo preparar la solicitud a YouTube.',
      toastOffline: 'Sin conexión con YouTube. Comprueba tu conexión a internet.',
      toastRejected: 'YouTube rechazó la solicitud. Comprueba que has iniciado sesión e inténtalo de nuevo.',
      toastFailedSet: 'No se pudo marcar «No me gusta»',
      toastFailedRemove: 'No se pudo quitar «No me gusta»',
      toastRetry: 'Inténtalo de nuevo.',
      popupDocTitle: 'No me gusta desde el menú de YouTube',
      popupSubtitle: 'Extensión para YouTube',
      popupTabsLabel: 'Secciones de la extensión',
      popupTabEffects: 'Efectos',
      popupTabAbout: 'Acerca de',
      popupTabLanguage: 'Idioma',
      popupEffectsDesc: 'Elige el efecto que se reproduce al marcar «No me gusta».',
      popupEffectsHint:
        'La elección se aplica a todas las pestañas de YouTube. La opción «No me gusta» sigue en el menú «⋮» de cada vídeo.',
      popupAboutTitle: 'Acerca de la extensión',
      popupAboutText:
        '«YouTube QDis» añade la opción «No me gusta» al menú «⋮» de los vídeos: en el inicio, la búsqueda, las recomendaciones y las páginas de canales. No hace falta abrir el vídeo.',
      popupAboutItem1: 'Pulsar de nuevo en el menú quita el «No me gusta».',
      popupAboutItem2: 'El efecto elegido se aplica al instante en todas las pestañas de YouTube.',
      popupAboutItem3: 'El único permiso es «storage». Sin proceso en segundo plano ni solicitudes innecesarias.',
      popupAboutVersion: 'Versión de la extensión',
      popupAboutNote: 'No es un producto oficial de YouTube / Google.',
      popupLanguageDesc: 'Idioma del menú de la extensión y de la opción «No me gusta» en el menú de YouTube.',
      popupLangAuto: 'Automático',
      popupLangAutoHint: 'Idioma del navegador',
      popupLanguageHint:
      '«Automático» elige el idioma según el navegador; los idiomas no admitidos usan el inglés.',
      popupNamePoop: 'Caca',
      popupNameNone: 'Sin animación',
      popupTitlePoop: 'Caca que cae sobre la vista previa',
      popupTitleNone: 'Sin animación',
      popupSoundLabel: 'Volumen del sonido',
      popupSoundMute: 'Silenciar sonido',
      popupSoundUnmute: 'Activar sonido'
    },
    pt: {
      menuDislike: 'Não gostei',
      menuRemove: 'Remover «Não gostei»',
      toastUndislike: 'Removendo «Não gostei»…',
      toastDislike: 'Marcando «Não gostei»…',
      toastDisliked: 'Marcado como «Não gostei».',
      toastRemoved: '«Não gostei» removido.',
      toastNoVideo: 'Não foi possível identificar o vídeo. Tente novamente.',
      toastNotReady: 'O YouTube ainda está carregando. Tente novamente em alguns segundos.',
      toastLogin: 'Faça login na sua conta do YouTube para marcar «Não gostei».',
      toastAuthFailed: 'Não foi possível preparar a solicitação ao YouTube.',
      toastOffline: 'Sem conexão com o YouTube. Verifique sua conexão com a internet.',
      toastRejected: 'O YouTube rejeitou a solicitação. Verifique se você está logado e tente novamente.',
      toastFailedSet: 'Não foi possível marcar «Não gostei»',
      toastFailedRemove: 'Não foi possível remover «Não gostei»',
      toastRetry: 'Tente novamente.',
      popupDocTitle: 'Não gostei pelo menu do YouTube',
      popupSubtitle: 'Extensão para o YouTube',
      popupTabsLabel: 'Seções da extensão',
      popupTabEffects: 'Efeitos',
      popupTabAbout: 'Sobre',
      popupTabLanguage: 'Idioma',
      popupEffectsDesc: 'Escolha o efeito que é reproduzido ao marcar «Não gostei».',
      popupEffectsHint:
        'A escolha vale para todas as abas do YouTube. O item «Não gostei» continua no menu «⋮» de cada vídeo.',
      popupAboutTitle: 'Sobre a extensão',
      popupAboutText:
        'O «YouTube QDis» adiciona o item «Não gostei» ao menu «⋮» dos vídeos — no feed, na busca, nas recomendações e nas páginas de canais. Não é preciso abrir o vídeo.',
      popupAboutItem1: 'Clicar de novo no menu remove o «Não gostei».',
      popupAboutItem2: 'O efeito escolhido é aplicado na hora em todas as abas do YouTube.',
      popupAboutItem3: 'A única permissão é «storage». Sem processo em segundo plano e sem solicitações extras.',
      popupAboutVersion: 'Versão da extensão',
      popupAboutNote: 'Não é um produto oficial do YouTube / Google.',
      popupLanguageDesc: 'Idioma do menu da extensão e do item «Não gostei» no menu do YouTube.',
      popupLangAuto: 'Automático',
      popupLangAutoHint: 'Idioma do navegador',
      popupLanguageHint:
      '«Automático» escolhe o idioma pelo navegador; idiomas não suportados usam o inglês.',
      popupNamePoop: 'Cocô',
      popupNameNone: 'Sem animação',
      popupTitlePoop: 'Cocô caindo na miniatura',
      popupTitleNone: 'Sem animação',
      popupSoundLabel: 'Volume dos sons',
      popupSoundMute: 'Silenciar som',
      popupSoundUnmute: 'Ativar som'
    },
    fr: {
      menuDislike: 'Je n’aime pas',
      menuRemove: 'Retirer « Je n’aime pas »',
      toastUndislike: 'Retrait du « Je n’aime pas »…',
      toastDislike: 'Ajout du « Je n’aime pas »…',
      toastDisliked: '« Je n’aime pas » ajouté.',
      toastRemoved: '« Je n’aime pas » retiré.',
      toastNoVideo: 'Impossible d’identifier la vidéo. Réessayez.',
      toastNotReady: 'YouTube est encore en cours de chargement. Réessayez dans quelques secondes.',
      toastLogin: 'Connectez-vous à votre compte YouTube pour ajouter un « Je n’aime pas ».',
      toastAuthFailed: 'Impossible de préparer la requête vers YouTube.',
      toastOffline: 'Pas de connexion à YouTube. Vérifiez votre connexion Internet.',
      toastRejected: 'YouTube a refusé la requête. Vérifiez que vous êtes connecté et réessayez.',
      toastFailedSet: 'Impossible d’ajouter « Je n’aime pas »',
      toastFailedRemove: 'Impossible de retirer « Je n’aime pas »',
      toastRetry: 'Réessayez.',
      popupDocTitle: 'Je n’aime pas depuis le menu YouTube',
      popupSubtitle: 'Extension pour YouTube',
      popupTabsLabel: 'Sections de l’extension',
      popupTabEffects: 'Effets',
      popupTabAbout: 'À propos',
      popupTabLanguage: 'Langue',
      popupEffectsDesc: 'Choisissez l’effet joué lorsque vous mettez « Je n’aime pas ».',
      popupEffectsHint:
        'Le choix s’applique à tous les onglets YouTube. L’élément « Je n’aime pas » reste dans le menu « ⋮ » des vidéos.',
      popupAboutTitle: 'À propos de l’extension',
      popupAboutText:
        '« YouTube QDis » ajoute l’élément « Je n’aime pas » au menu « ⋮ » des vidéos — dans le flux, la recherche, les recommandations et les pages de chaîne. Inutile d’ouvrir la vidéo.',
      popupAboutItem1: 'Un second clic dans le menu retire le « Je n’aime pas ».',
      popupAboutItem2: 'L’effet choisi s’applique immédiatement à tous les onglets YouTube.',
      popupAboutItem3: 'Seule autorisation : « storage ». Pas de processus de fond ni de requêtes inutiles.',
      popupAboutVersion: 'Version de l’extension',
      popupAboutNote: 'N’est pas un produit officiel de YouTube / Google.',
      popupLanguageDesc: 'Langue du menu de l’extension et de l’élément « Je n’aime pas » dans le menu YouTube.',
      popupLangAuto: 'Automatique',
      popupLangAutoHint: 'Langue du navigateur',
      popupLanguageHint:
      '« Automatique » choisit la langue selon le navigateur ; les langues non prises en charge utilisent l’anglais.',
      popupNamePoop: 'Caca',
      popupNameNone: 'Sans animation',
      popupTitlePoop: 'Caca qui tombe sur la miniature',
      popupTitleNone: 'Sans animation',
      popupSoundLabel: 'Volume des sons',
      popupSoundMute: 'Couper le son',
      popupSoundUnmute: 'Rétablir le son'
    },
    pl: {
      menuDislike: 'Nie podoba mi się',
      menuRemove: 'Usuń „Nie podoba mi się”',
      toastUndislike: 'Usuwanie „Nie podoba mi się”…',
      toastDislike: 'Oznaczanie „Nie podoba mi się”…',
      toastDisliked: 'Oznaczono „Nie podoba mi się”.',
      toastRemoved: 'Usunięto „Nie podoba mi się”.',
      toastNoVideo: 'Nie udało się ustalić filmu. Spróbuj ponownie.',
      toastNotReady: 'YouTube jeszcze się ładuje. Spróbuj ponownie za kilka sekund.',
      toastLogin: 'Zaloguj się na konto YouTube, aby oznaczać filmy jako „Nie podoba mi się”.',
      toastAuthFailed: 'Nie udało się przygotować zapytania do YouTube.',
      toastOffline: 'Brak połączenia z YouTube. Sprawdź połączenie z internetem.',
      toastRejected: 'YouTube odrzucił zapytanie. Sprawdź, czy jesteś zalogowany, i spróbuj ponownie.',
      toastFailedSet: 'Nie udało się oznaczyć „Nie podoba mi się”',
      toastFailedRemove: 'Nie udało się usunąć „Nie podoba mi się”',
      toastRetry: 'Spróbuj ponownie.',
      popupDocTitle: 'Nie podoba mi się z menu YouTube',
      popupSubtitle: 'Rozszerzenie do YouTube',
      popupTabsLabel: 'Sekcje rozszerzenia',
      popupTabEffects: 'Efekty',
      popupTabAbout: 'O rozszerzeniu',
      popupTabLanguage: 'Język',
      popupEffectsDesc: 'Wybierz efekt odtwarzany po oznaczeniu „Nie podoba mi się”.',
      popupEffectsHint:
        'Wybór obowiązuje na wszystkich kartach YouTube. Pozycja „Nie podoba mi się” nadal znajduje się w menu „⋮” przy filmie.',
      popupAboutTitle: 'O rozszerzeniu',
      popupAboutText:
        '„YouTube QDis” dodaje pozycję „Nie podoba mi się” do menu „⋮” przy filmach — na stronie głównej, w wyszukiwaniu, w polecanych i na stronach kanałów. Nie trzeba otwierać filmu.',
      popupAboutItem1: 'Ponowne kliknięcie w menu usuwa oznaczenie „Nie podoba mi się”.',
      popupAboutItem2: 'Wybrany efekt od razu działa we wszystkich kartach YouTube.',
      popupAboutItem3: 'Jedyne uprawnienie to „storage”. Brak procesu w tle i zbędnych zapytań.',
      popupAboutVersion: 'Wersja rozszerzenia',
      popupAboutNote: 'Nie jest to oficjalny produkt YouTube / Google.',
      popupLanguageDesc: 'Język menu rozszerzenia i pozycji „Nie podoba mi się” w menu YouTube.',
      popupLangAuto: 'Automatycznie',
      popupLangAutoHint: 'Język przeglądarki',
      popupLanguageHint:
      '„Automatycznie” wybiera język według przeglądarki; nieobsługiwane języki używają angielskiego.',
      popupNamePoop: 'Kupka',
      popupNameNone: 'Bez animacji',
      popupTitlePoop: 'Kupka spadająca na miniaturę',
      popupTitleNone: 'Bez animacji',
      popupSoundLabel: 'Głośność dźwięków',
      popupSoundMute: 'Wycisz dźwięk',
      popupSoundUnmute: 'Włącz dźwięk'
    },
    uk: {
      menuDislike: 'Не подобається',
      menuRemove: 'Прибрати позначку',
      toastUndislike: 'Знімаю позначку…',
      toastDislike: 'Ставлю позначку…',
      toastDisliked: 'Позначку поставлено.',
      toastRemoved: 'Позначку прибрано.',
      toastNoVideo: 'Не вдалося визначити відео. Спробуйте ще раз.',
      toastNotReady: 'YouTube ще завантажується. Спробуйте ще раз за пару секунд.',
      toastLogin: 'Увійдіть у свій акаунт YouTube, щоб ставити позначку «Не подобається».',
      toastAuthFailed: 'Не вдалося підготувати запит до YouTube.',
      toastOffline: 'Немає зв’язку з YouTube. Перевірте підключення до інтернету.',
      toastRejected: 'YouTube відхилив запит. Перевірте, що ви увійшли в акаунт, і спробуйте ще раз.',
      toastFailedSet: 'Не вдалося поставити позначку',
      toastFailedRemove: 'Не вдалося прибрати позначку',
      toastRetry: 'Спробуйте ще раз.',
      popupDocTitle: 'Позначка «Не подобається» з меню YouTube',
      popupSubtitle: 'Розширення для YouTube',
      popupTabsLabel: 'Розділи розширення',
      popupTabEffects: 'Ефекти',
      popupTabAbout: 'Про розширення',
      popupTabLanguage: 'Мова',
      popupEffectsDesc: 'Виберіть ефект, який відтворюватиметься під час натискання на «Не подобається».',
      popupEffectsHint:
        'Вибір застосовується на всіх вкладках YouTube. Сам пункт «Не подобається» і далі в меню «⋮» біля відео.',
      popupAboutTitle: 'Про розширення',
      popupAboutText:
        '«YouTube QDis» додає пункт «Не подобається» в меню «⋮» біля відео — у стрічці, пошуку, рекомендаціях і на сторінках каналів. Відкривати ролик не потрібно.',
      popupAboutItem1: 'Повторне натискання в меню прибирає позначку.',
      popupAboutItem2: 'Вибраний ефект одразу застосовується на всіх вкладках YouTube.',
      popupAboutItem3: 'Єдиний дозвіл — «storage». Фонового процесу й зайвих запитів немає.',
      popupAboutVersion: 'Версія розширення',
      popupAboutNote: 'Не є офіційним продуктом YouTube / Google.',
      popupLanguageDesc: 'Мова меню розширення та пункту «Не подобається» в меню YouTube.',
      popupLangAuto: 'Автоматично',
      popupLangAutoHint: 'Мова браузера',
      popupLanguageHint:
      '«Автоматично» вибирає мову за мовою браузера; якщо вона не підтримується, використовується англійська.',
      popupNamePoop: 'Какашка',
      popupNameNone: 'Без анімації',
      popupTitlePoop: 'Какашка падає на превʼю',
      popupTitleNone: 'Без анімації',
      popupSoundLabel: 'Гучність звуків',
      popupSoundMute: 'Вимкнути звук',
      popupSoundUnmute: 'Увімкнути звук'
    }
  };

  /**
   * Turns a BCP 47 tag ("uk-UA", "pt_BR", "de-AT") into a supported code,
   * or "" when the language is not supported.
   *
   * @param {unknown} tag
   * @returns {string}
   */
  function normalizeLanguage(tag) {
    if (typeof tag !== 'string') return '';
    const base = tag.toLowerCase().replace('_', '-').split('-')[0];
    if (ALL_LANGUAGES.indexOf(base) !== -1) return base;
    return '';
  }

  /**
   * Picks the language from the browser's preferred languages (navigator.languages
   * or a single navigator.language). The first supported language wins; when
   * none is supported, English is returned.
   *
   * @param {readonly string[]|string|undefined} languages
   * @returns {string}
   */
  function detectLanguage(languages) {
    let list = languages;
    if (typeof list === 'string') list = [list];
    if (!list || typeof list.length !== 'number') return FALLBACK;
    for (let i = 0; i < list.length; i += 1) {
      const code = normalizeLanguage(list[i]);
      if (code) return code;
    }
    return FALLBACK;
  }

  /**
   * Resolves the stored preference ("auto" or a language code) into the
   * language that should actually be used.
   *
   * @param {unknown} setting
   * @param {readonly string[]|string|undefined} [browserLanguages]
   * @returns {string}
   */
  function resolveLanguage(setting, browserLanguages) {
    if (setting === AUTO) return detectLanguage(browserLanguages);
    const explicit = normalizeLanguage(setting);
    return explicit || FALLBACK;
  }

  /**
   * @param {string} lang
   * @param {string} key
   * @returns {string}
   */
  function translate(lang, key) {
    const code = normalizeLanguage(lang) || FALLBACK;
    if (Object.prototype.hasOwnProperty.call(STRINGS[code], key)) return STRINGS[code][key];
    return STRINGS[FALLBACK][key] || key;
  }

  /**
   * Picks the language for the YouTube page from the browser's preferred
   * languages; anything unsupported falls back to English.
   *
   * @param {readonly string[]|string|undefined} languages navigator.languages
   * @returns {string} a supported language code, or FALLBACK
   */
  function detectYouTubeLanguage(languages) {
    return detectLanguage(languages);
  }

  /**
   * Picks the language from an Accept-Language style header value
   * ("uk-UA,uk;q=0.9,en;q=0.8"). Needed by background.js, because Chrome made
   * navigator.languages report only the UI locale there, while the network
   * header still carries the user's full language preference list. Entries
   * with q=0 are skipped and the rest are ordered by q (stable for ties).
   *
   * @param {unknown} header
   * @returns {string} a supported language code, or "" when none matched
   */
  function detectLanguageFromHeader(header) {
    if (typeof header !== 'string' || !header) return '';
    const entries = [];
    header.split(',').forEach(function (part, index) {
      const pieces = part.trim().split(';');
      const tag = pieces[0] ? pieces[0].trim() : '';
      if (!tag || tag === '*') return;
      let q = 1;
      for (let i = 1; i < pieces.length; i += 1) {
        const match = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(pieces[i]);
        if (match) {
          const parsed = parseFloat(match[1]);
          if (!isNaN(parsed)) q = parsed;
        }
      }
      if (q <= 0) return;
      entries.push({ tag: tag, q: q, index: index });
    });
    entries.sort(function (a, b) {
      return b.q - a.q || a.index - b.index;
    });
    for (let i = 0; i < entries.length; i += 1) {
      const code = normalizeLanguage(entries[i].tag);
      if (code) return code;
    }
    return '';
  }

  return {
    FALLBACK: FALLBACK,
    AUTO: AUTO,
    SUPPORTED: SUPPORTED,
    LANGUAGE_NAMES: LANGUAGE_NAMES,
    LANGUAGE_CODES: LANGUAGE_CODES,
    STRINGS: STRINGS,
    normalizeLanguage: normalizeLanguage,
    detectLanguage: detectLanguage,
    detectYouTubeLanguage: detectYouTubeLanguage,
    detectLanguageFromHeader: detectLanguageFromHeader,
    resolveLanguage: resolveLanguage,
    translate: translate
  };
});
