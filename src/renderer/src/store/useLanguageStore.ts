import { create } from 'zustand'

export type AppLang = 'ru' | 'en'

const LANG_KEY = 'soundlex.lang'

function readStoredLang(): AppLang {
  try {
    if (typeof localStorage === 'undefined') return 'ru'
    return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'ru'
  } catch {
    return 'ru'
  }
}

export const DESKTOP_I18N = {
  ru: {
    theme: 'Тема',
    searchOnline: 'Онлайн-поиск треков и плейлистов…',
    searchLocal: 'Поиск треков, исполнителей, альбомов...',
    clearSearch: 'Очистить поиск',
    navHome: 'Главная',
    navDiscover: 'Обзор и поиск',
    navFavorites: 'Избранное',
    navTracks: 'Все треки',
    navImportUrl: 'Импорт по ссылке',
    navRoom: 'Комната',
    navFriends: 'Друзья',
    navWrapped: 'Итоги',
    navSettings: 'Настройки',
    smartRecent: 'Недавно добавленные',
    smartMostPlayed: 'Часто слушаешь',
    smartForgotten: 'Забытые треки',
    smartSection: 'УМНЫЕ ПОДБОРКИ',
    playlistsSection: 'ПЛЕЙЛИСТЫ',
    filesBtn: 'Файлы',
    noActiveTrack: 'Нет активного трека',
    chooseTrack: 'Выберите трек из медиатеки',
    preview30s: 'Превью 30с',
    effects: 'Эффекты',
    equalizer: 'Эквалайзер',
    reset: 'Сбросить',
    speedPitch: 'Скорость / Тон',
    reverbDepth: 'Reverb',
    spatial8d: '8D Пространственный звук',
    on: 'Вкл',
    off: 'Выкл',
    languageTitle: 'Язык интерфейса',
    languageDesc: 'Переключение между русским (со сленгом Reverb / Slowed / EQ) и английским.'
  },
  en: {
    theme: 'Theme',
    searchOnline: 'Search online tracks and playlists…',
    searchLocal: 'Search tracks, artists, albums...',
    clearSearch: 'Clear search',
    navHome: 'Home',
    navDiscover: 'Discover',
    navFavorites: 'Favorites',
    navTracks: 'All tracks',
    navImportUrl: 'Import URL',
    navRoom: 'Room',
    navFriends: 'Friends',
    navWrapped: 'Wrapped',
    navSettings: 'Settings',
    smartRecent: 'Recently added',
    smartMostPlayed: 'Most played',
    smartForgotten: 'Forgotten tracks',
    smartSection: 'SMART MIXES',
    playlistsSection: 'PLAYLISTS',
    filesBtn: 'Files',
    noActiveTrack: 'No active track',
    chooseTrack: 'Pick a track from your library',
    preview30s: '30s Preview',
    effects: 'Effects',
    equalizer: 'Equalizer',
    reset: 'Reset',
    speedPitch: 'Speed / Pitch',
    reverbDepth: 'Reverb',
    spatial8d: '8D Spatial Audio',
    on: 'On',
    off: 'Off',
    languageTitle: 'Interface Language',
    languageDesc: 'Switch between Russian and English across Soundlex.'
  }
} as const

export type DesktopI18nKey = keyof typeof DESKTOP_I18N.ru

interface LanguageState {
  lang: AppLang
  setLang: (lang: AppLang) => void
  toggleLang: () => void
}

export const useLanguageStore = create<LanguageState>((set, get) => ({
  lang: readStoredLang(),
  setLang: (lang) => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LANG_KEY, lang)
      }
    } catch {
      // Ignore storage error
    }
    set({ lang })
  },
  toggleLang: () => {
    const next: AppLang = get().lang === 'ru' ? 'en' : 'ru'
    get().setLang(next)
  }
}))

export function useT(): (typeof DESKTOP_I18N)['ru'] | (typeof DESKTOP_I18N)['en'] {
  const lang = useLanguageStore((s) => s.lang)
  return DESKTOP_I18N[lang]
}
