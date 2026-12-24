# Soundlex

Десктопный музыкальный плеер на базе **Electron + React + TypeScript + Tailwind CSS + SQLite** с локальным **Python FastAPI** бэкендом.

*A modern desktop music player powered by Electron, React, TypeScript, Tailwind CSS, SQLite, and a Python FastAPI backend.*

## Скачать / Download

Готовый установщик для Windows (`Soundlex-Setup-0.6.0.exe`) доступен на странице релизов — Python-бэкенд уже встроен внутрь (устанавливать Python вручную не нужно). Начиная с `v0.2.0`, поддерживается встроенное автообновление прямо внутри приложения через GitHub Releases.

- [Последний релиз / Latest Release (GitHub Releases)](https://github.com/Wearlexx/Soundlex/releases/latest)

## Возможности / Features

- **Обзор и поиск (онлайн-музыка, чарты и «Моя волна»):**
  - Мгновенный поиск по **Яндекс Музыке**, **SoundCloud**, **YouTube** и **iTunes**, топ-чарты РФ и Мира, персональная лента **«Моя волна»** с подборками настроений.
  - Онлайн-прослушивание через локальный прокси с поддержкой Slowed + Reverb, EQ и фоновой предзагрузки следующего трека, плюс сохранение в медиатеку в 1 клик.
- **Локальная медиатека (Local Library):**
  - Drag & Drop импорт файлов и папок (`MP3`, `FLAC`, `WAV`, `M4A`) с чтением тегов и обложек.
  - Локальная база данных SQLite, плейлисты, избранное (`Favorites`), очередь воспроизведения.
  - Командная палитра (`Ctrl+K`), редактор ID3/MP4/FLAC-тегов и обложек (локальный файл или поиск в iTunes), страницы исполнителей/альбомов и умные подборки («Недавно добавленные», «Часто слушаешь», «Забытые треки»).
  - Виртуализация длинных списков (`@tanstack/react-virtual`).
- **Мультиплатформенный импорт и синхронизация плейлистов:**
  - **YouTube / YouTube Music**, **SoundCloud**, **Spotify**, **Apple Music**, **VK Музыка**, **Яндекс Музыка**.
  - Публичные **Telegram-каналы и посты** без авторизации (`t.me/s/...`) с выбором количества последних треков.
  - Автоматическая конвертация в MP3 320 kbps через `ffmpeg`, квадратные обложки 1:1 и фоновая синхронизация плейлистов.
- **Двухдековый аудиодвижок (Dual-Deck Web Audio API):**
  - Режимы **Normal**, **Slowed + Reverb** и **Nightcore** с тонкой настройкой скорости/тона и глубины реверберации + экспорт версии в MP3.
  - 5-полосный графический эквалайзер, **8D Spatial Audio**, **A-B Looper**, плавный **Crossfade**, нормализация громкости **-14 LUFS** и таймер сна.
  - Интерактивная волна прогресса в стиле SoundCloud и живой анализатор спектра.
- **Интеграция с Windows и системный трей:**
  - Компактная капсула на панели задач Windows 11 с раскрывающейся карточкой управления и настроек эффектов.
  - Автозапуск с Windows (`--hidden`), системный трей, глобальные игровые горячие клавиши (`Ctrl+Alt+Space / ← / → / L / R`, `Alt+S`, системные медиа-клавиши) и **Discord Rich Presence**.
  - **OBS-виджет «Сейчас играет»** (`/overlay` с темами `glass`, `minimal`, `compact` и живыми WebSocket-обновлениями).
- **Полноэкранный Ambient Screensaver:**
  - Круговая 3D-карусель обложек, динамическая подсветка с реакцией на басы.
  - Фоновый клип из YouTube (Music Video) и синхронизированный **текст песни** (LRCLIB / `.lrc`).
- **Совместное прослушивание (Listen Together) и обмен треками:**
  - Комнаты по коду/ссылке через Cloudflare Quick Tunnel: синхронное воспроизведение Soundlex ↔ Soundlex и веб-плеер для гостей без установки (`/room/{code}`), добавление целых **плейлистов** в общую очередь (в том числе стартового плейлиста при создании комнаты), чат и реакции.
  - Обмен треками по ссылке (`/share/{token}`) с предпрослушиванием (Normal / Slowed / Nightcore), скачиванием MP3 и сохранением в медиатеку в 1 клик.
- **Профили и друзья по `@username`:**
  - Вход и привязка через **Telegram-бота** (`@Soundlex_bot`), **Google**, **Яндекс ID**, **VK ID** и **Discord** (Supabase Auth + бесплатная Edge Function).
  - Онлайн-статус, смена `@username`, живой трек друзей «Сейчас слушает», быстрый вход в комнату друга, **приглашения друзей в комнату** (всплывающий баннер), **чат между друзьями в реальном времени** (текст, эмодзи, карточки треков и комнат).
- **Кастомизация и аналитика:**
  - **Theme Studio**: пользовательские обои, акценты и оформление glassmorphism.
  - Раздел **«Итоги»** (в стиле Wrapped): статистика прослушиваний, топ треков/исполнителей, любимый режим и часы активности.

## Быстрый старт / Quick Start

### Требования / Prerequisites
- **Node.js** 18+
- **Python** 3.10+
- **ffmpeg** (должен быть доступен в `PATH`)

### Установка и запуск / Setup & Run

```powershell
# 1. Установка зависимостей фронтенда и Electron
npm install

# 2. Создание виртуального окружения Python и установка зависимостей бэкенда
python -m venv backend/.venv
backend\.venv\Scripts\pip install -r backend/requirements.txt

# 3. Запуск в режиме разработки
npm run dev
```

### Сборка приложения / Build

```powershell
# Проверка типов
npm run typecheck

# Сборка Windows-приложения (.exe)
npm run dist
```

## Стек технологий / Tech Stack

- **Desktop:** Electron, electron-vite, electron-builder, better-sqlite3, discord-rpc
- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Zustand, Framer Motion, Lucide Icons, `@tanstack/react-virtual`
- **Backend:** Python, FastAPI, yt-dlp, spotdl, vkpymusic, httpx, BeautifulSoup4, Pillow, mutagen, ffmpeg
