import { useEffect, useState } from 'react'
import {
  Check,
  Compass,
  Disc3,
  Download,
  Flame,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  X
} from 'lucide-react'
import type { DiscoverSource, DiscoverTrack } from '@shared/types'
import { DISCOVER_MOODS, useDiscoverStore } from '@renderer/store/useDiscoverStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { formatDuration } from '@renderer/utils/format'

const SOURCES: Array<{ id: DiscoverSource; label: string }> = [
  { id: 'yandex', label: 'Яндекс Музыка' },
  { id: 'soundcloud', label: 'SoundCloud' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'itunes', label: 'iTunes' }
]

function DiscoverTrackRow({
  item,
  index,
  showRank,
  contextList,
  contextLabel
}: {
  item: DiscoverTrack
  index: number
  showRank?: boolean
  contextList: DiscoverTrack[]
  contextLabel: string
}): React.JSX.Element {
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const resolvingKey = useDiscoverStore((s) => s.resolvingKey)
  const downloadingKeys = useDiscoverStore((s) => s.downloadingKeys)
  const playDiscoverTrack = useDiscoverStore((s) => s.playDiscoverTrack)
  const downloadDiscoverTrack = useDiscoverStore((s) => s.downloadDiscoverTrack)
  const setResolvingKey = useDiscoverStore((s) => s.setResolvingKey)

  const isCurrent =
    currentTrack !== null &&
    currentTrack.title.toLowerCase() === item.title.toLowerCase() &&
    currentTrack.artist.toLowerCase() === item.artist.toLowerCase()
  const isResolving = resolvingKey === item.key && isCurrent && currentTrack?.source_url?.startsWith('discover://')
  const isDownloading = Boolean(downloadingKeys[item.key])

  useEffect(() => {
    if (resolvingKey === item.key && isCurrent && !currentTrack?.source_url?.startsWith('discover://')) {
      setResolvingKey(null)
    }
  }, [resolvingKey, item.key, isCurrent, currentTrack?.source_url, setResolvingKey])

  return (
    <div
      className={`group flex items-center gap-3 rounded-2xl border px-3 py-2 transition-all ${
        isCurrent
          ? 'border-violet-400/35 bg-violet-500/[0.12]'
          : 'border-transparent bg-white/[0.03] hover:border-white/[0.08] hover:bg-white/[0.07]'
      }`}
    >
      {showRank && (
        <span className="w-6 shrink-0 text-center font-mono text-xs font-bold text-zinc-500">
          {index + 1}
        </span>
      )}

      <button
        type="button"
        onClick={() => playDiscoverTrack(item, contextList, contextLabel)}
        className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-zinc-900"
      >
        {item.cover_url ? (
          <img src={item.cover_url} alt="" className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-600/35 to-emerald-500/20">
            <Disc3 className="h-5 w-5 text-zinc-300" />
          </div>
        )}
        <div
          className={`absolute inset-0 flex items-center justify-center bg-black/50 transition-opacity ${
            isCurrent || isResolving ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {isResolving ? (
            <Loader2 className="h-4 w-4 animate-spin text-white" />
          ) : isCurrent && isPlaying ? (
            <Pause className="h-4 w-4 fill-white text-white" />
          ) : (
            <Play className="h-4 w-4 fill-white text-white" />
          )}
        </div>
      </button>

      <div
        className="min-w-0 flex-1 cursor-pointer"
        onClick={() => playDiscoverTrack(item, contextList, contextLabel)}
      >
        <div className={`truncate text-xs font-semibold ${isCurrent ? 'text-violet-200' : 'text-white'}`}>
          {item.title}
        </div>
        <div className="truncate text-[11px] text-zinc-400">
          {item.artist}
          {item.album ? ` • ${item.album}` : ''}
        </div>
      </div>

      <span className="hidden shrink-0 font-mono text-[11px] text-zinc-500 sm:inline">
        {item.duration > 0 ? formatDuration(item.duration) : '—'}
      </span>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => playDiscoverTrack(item, contextList, contextLabel)}
          title="Слушать онлайн"
          className="flex h-8 items-center gap-1 rounded-xl border border-white/10 bg-white/[0.06] px-2.5 text-[11px] font-medium text-zinc-100 transition-colors hover:bg-white/[0.14]"
        >
          {isResolving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : isCurrent && isPlaying ? (
            <Pause className="h-3 w-3 fill-current" />
          ) : (
            <Play className="h-3 w-3 fill-current" />
          )}
          <span className="hidden md:inline">{isCurrent && isPlaying ? 'Пауза' : 'Слушать'}</span>
        </button>

        {item.in_library ? (
          <span
            title="Уже в вашей медиатеке"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-emerald-400/25 bg-emerald-500/12 text-emerald-300"
          >
            <Check className="h-3.5 w-3.5" />
          </span>
        ) : (
          <button
            type="button"
            disabled={isDownloading}
            onClick={() => void downloadDiscoverTrack(item)}
            title="Скачать в медиатеку (MP3 320 kbps)"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-zinc-300 transition-colors hover:border-emerald-400/35 hover:bg-emerald-500/15 hover:text-emerald-200 disabled:opacity-50"
          >
            {isDownloading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
          </button>
        )}
      </div>
    </div>
  )
}

export function DiscoverView(): React.JSX.Element {
  const query = useDiscoverStore((s) => s.query)
  const source = useDiscoverStore((s) => s.source)
  const searchResults = useDiscoverStore((s) => s.searchResults)
  const searching = useDiscoverStore((s) => s.searching)
  const searchError = useDiscoverStore((s) => s.searchError)

  const chartRegion = useDiscoverStore((s) => s.chartRegion)
  const charts = useDiscoverStore((s) => s.charts)
  const chartsLoading = useDiscoverStore((s) => s.chartsLoading)

  const waveTracks = useDiscoverStore((s) => s.waveTracks)
  const waveMood = useDiscoverStore((s) => s.waveMood)
  const waveBasedOn = useDiscoverStore((s) => s.waveBasedOn)
  const waveLoading = useDiscoverStore((s) => s.waveLoading)

  const setQuery = useDiscoverStore((s) => s.setQuery)
  const setSource = useDiscoverStore((s) => s.setSource)
  const search = useDiscoverStore((s) => s.search)
  const loadCharts = useDiscoverStore((s) => s.loadCharts)
  const loadWave = useDiscoverStore((s) => s.loadWave)
  const playDiscoverTrack = useDiscoverStore((s) => s.playDiscoverTrack)

  const [sectionTab, setSectionTab] = useState<'wave' | 'charts'>('wave')

  useEffect(() => {
    if (charts.length === 0) void loadCharts('ru')
    if (waveTracks.length === 0) void loadWave('personal')
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) return
    const timer = setTimeout(() => {
      void search(q, source)
    }, 360)
    return () => clearTimeout(timer)
  }, [query, source, search])

  const hasQuery = query.trim().length >= 2

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-6">
      {/* Header + Search Bar */}
      <div className="space-y-3">
        <div>
          <div className="mb-1 inline-flex items-center gap-1.5 rounded-full border border-violet-400/30 bg-violet-500/15 px-2.5 py-0.5 text-[10px] font-medium tracking-wide text-violet-200 uppercase">
            <Compass className="h-3 w-3" />
            Онлайн-музыка
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Обзор и поиск</h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            Ищите и слушайте треки сразу онлайн (работают Slowed + Reverb, EQ и текст песни) или сохраняйте в медиатеку в 1 клик.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            void search(query, source)
          }}
          className="glass-card flex items-center gap-3 rounded-2xl px-4 py-3"
        >
          <Search className="h-4 w-4 shrink-0 text-zinc-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск трека, исполнителя или ремикса…"
            className="w-full bg-transparent text-sm text-white placeholder-zinc-500 outline-none"
          />
          {searching && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-violet-300" />}
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="rounded-lg p-1 text-zinc-500 hover:bg-white/10 hover:text-zinc-200"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </form>

        <div className="flex flex-wrap items-center gap-1.5">
          {SOURCES.map((src) => (
            <button
              key={src.id}
              type="button"
              onClick={() => setSource(src.id)}
              className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
                source === src.id
                  ? 'border-white/25 bg-white/[0.14] text-white'
                  : 'border-white/[0.07] bg-white/[0.03] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
              }`}
            >
              {src.label}
            </button>
          ))}
        </div>
      </div>

      {/* SEARCH RESULTS */}
      {hasQuery ? (
        <div className="glass-card rounded-3xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-white">
              Результаты по запросу «{query.trim()}»
              {searchResults.length > 0 && (
                <span className="ml-2 font-mono text-xs font-normal text-zinc-400">
                  {searchResults.length}
                </span>
              )}
            </h2>
          </div>

          {searchError && (
            <div className="mb-3 rounded-xl border border-red-500/30 bg-red-500/12 px-3 py-2 text-xs text-red-200">
              {searchError}
            </div>
          )}

          {searching && searchResults.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-violet-300" />
              <span>Ищем треки…</span>
            </div>
          ) : searchResults.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              Ничего не найдено — попробуйте другой запрос или источник.
            </div>
          ) : (
            <div className="space-y-1.5">
              {searchResults.map((item, idx) => (
                <DiscoverTrackRow
                  key={item.key}
                  item={item}
                  index={idx}
                  contextList={searchResults}
                  contextLabel={`Поиск: ${query.trim()}`}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* «Моя волна» Hero Card */}
          <div
            className="glass-card relative overflow-hidden rounded-3xl p-6"
            style={{
              backgroundImage:
                'radial-gradient(ellipse 75% 110% at 12% 10%, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.32), transparent 60%), radial-gradient(ellipse 55% 90% at 90% 90%, rgba(124,92,255,0.22), transparent 65%)'
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="mb-1 inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-violet-200 uppercase">
                  <Sparkles className="h-3.5 w-3.5" />
                  Персональная лента
                </div>
                <h2 className="text-2xl font-bold text-white">Моя волна</h2>
                <p className="mt-1 max-w-lg text-xs text-zinc-300/85">
                  {waveBasedOn.length > 0
                    ? `На основе: ${waveBasedOn.join(' • ')}`
                    : 'Подбираем треки по вашей истории и избранному'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={waveLoading}
                  onClick={() => void loadWave(waveMood)}
                  title="Обновить подборку"
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/30 text-zinc-200 hover:bg-black/50 disabled:opacity-50"
                >
                  <RefreshCw className={`h-4 w-4 ${waveLoading ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  disabled={waveTracks.length === 0}
                  onClick={() => {
                    if (waveTracks[0]) playDiscoverTrack(waveTracks[0], waveTracks, 'Моя волна')
                  }}
                  className="ambient-transition flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-bold text-black shadow-lg transition-transform hover:scale-[1.03] active:scale-[0.98] disabled:opacity-50"
                  style={{
                    backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                  }}
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Запустить волну</span>
                </button>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-1.5">
              {DISCOVER_MOODS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setSectionTab('wave')
                    void loadWave(m.id)
                  }}
                  className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
                    waveMood === m.id && sectionTab === 'wave'
                      ? 'border-white/30 bg-white text-black'
                      : 'border-white/12 bg-black/25 text-zinc-200 hover:bg-white/[0.12]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* Section Switcher: Wave vs Charts */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSectionTab('wave')}
                className={`flex items-center gap-1.5 rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors ${
                  sectionTab === 'wave'
                    ? 'border-white/25 bg-white/[0.12] text-white'
                    : 'border-white/[0.07] bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Рекомендации</span>
              </button>
              <button
                type="button"
                onClick={() => setSectionTab('charts')}
                className={`flex items-center gap-1.5 rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors ${
                  sectionTab === 'charts'
                    ? 'border-white/25 bg-white/[0.12] text-white'
                    : 'border-white/[0.07] bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Flame className="h-3.5 w-3.5 text-orange-400" />
                <span>Топ чарты</span>
              </button>
            </div>

            {sectionTab === 'charts' && (
              <div className="flex items-center gap-1 rounded-full border border-white/10 bg-black/30 p-0.5">
                <button
                  type="button"
                  onClick={() => void loadCharts('ru')}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                    chartRegion === 'ru' ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Топ РФ
                </button>
                <button
                  type="button"
                  onClick={() => void loadCharts('global')}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                    chartRegion === 'global' ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Топ Мир
                </button>
              </div>
            )}
          </div>

          <div className="glass-card rounded-3xl p-4">
            {sectionTab === 'wave' ? (
              waveLoading && waveTracks.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
                  <Loader2 className="h-4 w-4 animate-spin text-violet-300" />
                  <span>Собираем «Мою волну»…</span>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {waveTracks.map((item, idx) => (
                    <DiscoverTrackRow
                      key={item.key}
                      item={item}
                      index={idx}
                      contextList={waveTracks}
                      contextLabel="Моя волна"
                    />
                  ))}
                </div>
              )
            ) : chartsLoading && charts.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin text-orange-300" />
                <span>Загружаем чарт…</span>
              </div>
            ) : (
              <div className="space-y-1.5">
                {charts.map((item, idx) => (
                  <DiscoverTrackRow
                    key={item.key}
                    item={item}
                    index={idx}
                    showRank
                    contextList={charts}
                    contextLabel={chartRegion === 'ru' ? 'Топ чарт РФ' : 'Топ чарт Мир'}
                  />
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
