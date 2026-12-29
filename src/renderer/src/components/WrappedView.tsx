import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  BarChart3,
  Clock,
  Copy,
  Disc3,
  Download,
  Flame,
  Music2,
  Play,
  Repeat,
  Share2,
  Sparkles,
  User2,
  X
} from 'lucide-react'
import type {
  AnalyticsEffectMode,
  AnalyticsPeriod,
  WrappedStats
} from '@shared/types'
import { useAppStore } from '@renderer/store/useAppStore'
import {
  flushCurrentListeningSession,
  usePlayerStore
} from '@renderer/store/usePlayerStore'
import { formatDuration, toMediaUrl } from '@renderer/utils/format'
import { SoundlexStreakBadge } from './StreakBadge'

const PERIOD_OPTIONS: Array<{ id: AnalyticsPeriod; label: string }> = [
  { id: 'today', label: 'Сегодня' },
  { id: 'week', label: 'За неделю' },
  { id: 'month', label: 'За месяц' },
  { id: 'year', label: 'За год' },
  { id: 'all', label: 'За всё время' }
]

const VIBE_STYLES: Record<
  AnalyticsEffectMode,
  { barClass: string; badgeClass: string; dotColor: string; shortLabel: string }
> = {
  Normal: {
    barClass: 'from-sky-400 to-cyan-300',
    badgeClass: 'border-sky-400/35 bg-sky-500/15 text-sky-200',
    dotColor: '#38bdf8',
    shortLabel: 'Normal'
  },
  'Slowed + Reverb': {
    barClass: 'from-violet-500 to-fuchsia-400',
    badgeClass: 'border-violet-400/35 bg-violet-500/15 text-violet-200',
    dotColor: '#a78bfa',
    shortLabel: 'Slowed + Reverb'
  },
  Nightcore: {
    barClass: 'from-pink-500 to-orange-400',
    badgeClass: 'border-pink-400/35 bg-pink-500/15 text-pink-200',
    dotColor: '#f472b6',
    shortLabel: 'Nightcore'
  }
}

function formatListeningDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const hours = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hours > 0) {
    return `${hours} ч ${mins} мин`
  }
  if (mins > 0) {
    return `${mins} мин`
  }
  return `${secs} сек`
}

function formatShortMinutes(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  if (total < 60) return `${total}с`
  const hours = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  return hours > 0 ? `${hours}ч ${mins}м` : `${mins}м`
}

export function WrappedView(): React.JSX.Element {
  const [period, setPeriod] = useState<AnalyticsPeriod>('week')
  const [stats, setStats] = useState<WrappedStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [hoveredHour, setHoveredHour] = useState<number | null>(null)
  const [storyOpen, setStoryOpen] = useState(false)
  const storyCanvasRef = useRef<HTMLCanvasElement | null>(null)

  const tracks = useAppStore((s) => s.tracks)
  const showToast = useAppStore((s) => s.showToast)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const playTrack = usePlayerStore((s) => s.playTrack)
  const playQueue = usePlayerStore((s) => s.playQueue)

  useEffect(() => {
    let active = true
    setLoading(true)
    void (async () => {
      await flushCurrentListeningSession()
      try {
        const result = await window.api.analytics.getWrapped(period)
        if (active) setStats(result)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [period])

  const topTracksQueue = stats ? stats.topTracks.map((item) => item.track) : []
  const maxHourSec = stats
    ? Math.max(1, ...stats.hourlyActivity.map((h) => h.seconds))
    : 1
  const dominantVibe =
    stats && stats.totalSeconds > 0
      ? stats.vibeDistribution.reduce((best, cur) =>
          cur.seconds > best.seconds ? cur : best
        )
      : null

  const activeHourInfo =
    hoveredHour !== null && stats
      ? stats.hourlyActivity.find((h) => h.hour === hoveredHour) ?? null
      : null

  useEffect(() => {
    if (!storyOpen || !stats || !storyCanvasRef.current) return
    const canvas = storyCanvasRef.current
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const W = 1080
    const H = 1920
    canvas.width = W
    canvas.height = H

    // Background gradient
    const bg = ctx.createLinearGradient(0, 0, W, H)
    bg.addColorStop(0, '#090a14')
    bg.addColorStop(0.45, '#191032')
    bg.addColorStop(1, '#071411')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, W, H)

    // Soft neon orbs
    const orb1 = ctx.createRadialGradient(220, 320, 40, 220, 320, 520)
    orb1.addColorStop(0, 'rgba(139,92,246,0.45)')
    orb1.addColorStop(1, 'rgba(139,92,246,0)')
    ctx.fillStyle = orb1
    ctx.fillRect(0, 0, W, H)

    const orb2 = ctx.createRadialGradient(880, 1420, 40, 880, 1420, 520)
    orb2.addColorStop(0, 'rgba(29,185,84,0.32)')
    orb2.addColorStop(1, 'rgba(29,185,84,0)')
    ctx.fillStyle = orb2
    ctx.fillRect(0, 0, W, H)

    // Header
    ctx.fillStyle = '#a78bfa'
    ctx.font = '700 34px "Segoe UI", sans-serif'
    const periodLabel = PERIOD_OPTIONS.find((p) => p.id === period)?.label ?? period
    ctx.fillText(`SOUNDLEX WRAPPED • ${periodLabel.toUpperCase()}`, 84, 150)

    ctx.fillStyle = '#ffffff'
    ctx.font = '800 92px "Segoe UI", sans-serif'
    ctx.fillText('Мои итоги', 84, 265)

    // Streak pill
    if (stats.streakDays > 0) {
      ctx.fillStyle = 'rgba(251,146,60,0.2)'
      ctx.strokeStyle = 'rgba(251,146,60,0.6)'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.roundRect(84, 320, 410, 74, 37)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = '#fed7aa'
      ctx.font = '700 34px "Segoe UI", sans-serif'
      ctx.fillText(`🔥 Серия: ${stats.streakDays} дн. подряд`, 122, 369)
    }

    // Main listening stat card
    ctx.fillStyle = 'rgba(255,255,255,0.06)'
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.roundRect(84, 450, W - 168, 300, 42)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#a1a1aa'
    ctx.font = '600 30px "Segoe UI", sans-serif'
    ctx.fillText('ВРЕМЯ ПРОСЛУШИВАНИЯ', 132, 526)
    ctx.fillStyle = '#ffffff'
    ctx.font = '800 108px "Segoe UI", sans-serif'
    ctx.fillText(formatListeningDuration(stats.totalSeconds), 132, 650)
    const vibeLabel = dominantVibe ? `${dominantVibe.mode} (${dominantVibe.percent}%)` : 'Normal'
    ctx.fillStyle = '#34d399'
    ctx.font = '700 32px "Segoe UI", sans-serif'
    ctx.fillText(`Главный вайб: ${vibeLabel}`, 132, 712)

    // Top 3 tracks
    ctx.fillStyle = '#c4b5fd'
    ctx.font = '700 30px "Segoe UI", sans-serif'
    ctx.fillText('ТОП-3 ТРЕКА', 84, 860)
    stats.topTracks.slice(0, 3).forEach((item, i) => {
      const y = 920 + i * 150
      ctx.fillStyle = 'rgba(255,255,255,0.055)'
      ctx.beginPath()
      ctx.roundRect(84, y, W - 168, 126, 28)
      ctx.fill()
      ctx.fillStyle = '#a78bfa'
      ctx.font = '800 48px "Segoe UI", sans-serif'
      ctx.fillText(`${i + 1}`, 124, y + 80)
      ctx.fillStyle = '#ffffff'
      ctx.font = '700 38px "Segoe UI", sans-serif'
      ctx.fillText(item.track.title.slice(0, 28), 196, y + 58)
      ctx.fillStyle = '#a1a1aa'
      ctx.font = '500 28px "Segoe UI", sans-serif'
      ctx.fillText(`${item.track.artist.slice(0, 30)} • ${item.playCount} просл.`, 196, y + 98)
    })

    // Top 3 artists
    ctx.fillStyle = '#6ee7b7'
    ctx.font = '700 30px "Segoe UI", sans-serif'
    ctx.fillText('ТОП-3 ИСПОЛНИТЕЛЯ', 84, 1435)
    stats.topArtists.slice(0, 3).forEach((a, i) => {
      const y = 1495 + i * 92
      ctx.fillStyle = '#ffffff'
      ctx.font = '700 40px "Segoe UI", sans-serif'
      ctx.fillText(`${i + 1}. ${a.artist.slice(0, 26)}`, 96, y + 40)
      ctx.fillStyle = '#9ca3af'
      ctx.font = '600 30px "Segoe UI", sans-serif'
      ctx.fillText(formatShortMinutes(a.totalSeconds), W - 220, y + 40)
    })

    // Footer watermark
    ctx.fillStyle = 'rgba(255,255,255,0.45)'
    ctx.font = '700 30px "Segoe UI", sans-serif'
    ctx.fillText('Soundlex • Музыка без границ', 84, H - 72)
  }, [storyOpen, stats, period, dominantVibe])

  const handleDownloadStory = (): void => {
    const canvas = storyCanvasRef.current
    if (!canvas) return
    const a = document.createElement('a')
    a.download = `soundlex-wrapped-${period}.png`
    a.href = canvas.toDataURL('image/png')
    a.click()
    showToast('Постер 9:16 сохранён', 'success')
  }

  const handleCopyStory = async (): Promise<void> => {
    const canvas = storyCanvasRef.current
    if (!canvas) return
    canvas.toBlob(async (blob) => {
      if (!blob) return
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        showToast('Карточка скопирована в буфер обмена', 'success')
      } catch {
        showToast('Не удалось скопировать — нажмите «Скачать PNG»', 'error')
      }
    }, 'image/png')
  }

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 pb-8">
      {/* Header + Period Filter Pills */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.05] px-2.5 py-0.5 text-[10px] font-semibold tracking-wider text-zinc-300 uppercase">
            <Sparkles className="h-3 w-3 text-amber-300" />
            <span>Личная аналитика</span>
          </div>
          <h1 className="flex items-center gap-3 text-3xl font-bold tracking-tight text-white">
            <span>Итоги</span>
            {stats && stats.streakDays > 0 && (
              <SoundlexStreakBadge
                days={stats.streakDays}
                bestDays={stats.bestStreakDays}
                labelPrefix="Личная серия"
              />
            )}
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Твоя музыкальная статистика, любимые режимы звучания и часы активности.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {stats && stats.totalPlays > 0 && (
            <button
              type="button"
              onClick={() => setStoryOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-violet-400/35 bg-gradient-to-r from-violet-500/25 to-emerald-500/20 px-3.5 py-2 text-xs font-semibold text-white shadow-[0_0_14px_rgba(139,92,246,0.22)] transition-all hover:from-violet-500/35 hover:to-emerald-500/30"
            >
              <Share2 className="h-3.5 w-3.5 text-violet-200" />
              <span>Сторис 9:16</span>
            </button>
          )}
          <div className="flex flex-wrap items-center gap-1 rounded-full border border-white/[0.08] bg-black/35 p-1 backdrop-blur-xl">
          {PERIOD_OPTIONS.map((opt) => {
            const isActive = period === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriod(opt.id)}
                className={`relative rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  isActive ? 'text-black' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {isActive && (
                  <motion.div
                    layoutId="wrappedPeriodPill"
                    transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                    className="ambient-transition absolute inset-0 rounded-full shadow-lg"
                    style={{
                      backgroundColor:
                        'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                    }}
                  />
                )}
                <span className="relative z-10">{opt.label}</span>
              </button>
            )
          })}
          </div>
        </div>
      </div>

      {storyOpen && stats && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
          onClick={() => setStoryOpen(false)}
        >
          <div
            className="glass-panel flex max-h-[92vh] flex-col items-center gap-3 rounded-3xl border border-white/15 p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex w-full items-center justify-between">
              <span className="text-sm font-bold text-white">Карточка-сторис (9:16)</span>
              <button
                type="button"
                onClick={() => setStoryOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <canvas
              ref={storyCanvasRef}
              className="max-h-[68vh] w-auto rounded-2xl border border-white/10 shadow-2xl"
            />
            <div className="flex w-full items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleDownloadStory}
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-bold text-black hover:bg-zinc-200"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Скачать PNG</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopyStory()}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-4 py-2 text-xs font-semibold text-white hover:bg-white/[0.14]"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>Копировать</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {loading && !stats ? (
        <div className="glass-card flex h-52 items-center justify-center rounded-3xl text-xs text-zinc-400">
          Считаем твою статистику...
        </div>
      ) : !stats || stats.totalPlays === 0 ? (
        <div className="glass-card flex flex-col items-center justify-center rounded-3xl border-dashed px-6 py-16 text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500/25 via-sky-500/20 to-[#FF5500]/20 ring-1 ring-white/10">
            <BarChart3 className="h-8 w-8 text-zinc-200" />
          </div>
          <h2 className="text-base font-semibold text-white">
            За выбранный период пока нет прослушиваний
          </h2>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-zinc-400">
            Послушай любой трек дольше 20 секунд — и здесь появятся твои главные цифры, топ артистов, любимый вайб и часы активности.
          </p>
          <button
            type="button"
            onClick={() => setActiveView('tracks')}
            className="ambient-transition mt-5 flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-black shadow-lg transition-transform hover:scale-[1.03] active:scale-[0.98]"
            style={{
              backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
            }}
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>Перейти к трекам</span>
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Hero KPI Cards */}
          <div className="grid gap-4 sm:grid-cols-3">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="glass-card ambient-transition relative overflow-hidden rounded-3xl p-5"
              style={{
                background:
                  'linear-gradient(135deg, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.2), rgba(16, 16, 24, 0.72) 70%)'
              }}
            >
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Время прослушивания</span>
                <Clock className="h-4 w-4 text-zinc-300" />
              </div>
              <div className="mt-3 text-3xl font-bold tracking-tight text-white tabular-nums">
                {formatListeningDuration(stats.totalSeconds)}
              </div>
              <div className="mt-1 text-[11px] text-zinc-400">
                Без учёта пауз и перемоток
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, delay: 0.05 }}
              className="glass-card relative overflow-hidden rounded-3xl p-5"
              style={{
                background:
                  'linear-gradient(135deg, rgba(139, 92, 246, 0.18), rgba(16, 16, 24, 0.72) 70%)'
              }}
            >
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Прослушано треков</span>
                <Music2 className="h-4 w-4 text-violet-300" />
              </div>
              <div className="mt-3 text-3xl font-bold tracking-tight text-white tabular-nums">
                {stats.totalPlays}
              </div>
              <div className="mt-1 text-[11px] text-zinc-400">
                Засчитанных сессий прослушивания
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, delay: 0.1 }}
              className="glass-card relative overflow-hidden rounded-3xl p-5"
              style={{
                background:
                  'linear-gradient(135deg, rgba(56, 189, 248, 0.16), rgba(16, 16, 24, 0.72) 70%)'
              }}
            >
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Средняя сессия</span>
                <Flame className="h-4 w-4 text-sky-300" />
              </div>
              <div className="mt-3 text-3xl font-bold tracking-tight text-white tabular-nums">
                {formatDuration(stats.avgSessionSeconds)}
              </div>
              <div className="mt-1 text-[11px] text-zinc-400">
                {stats.peakHour !== null
                  ? `Пик активности: ${String(stats.peakHour).padStart(2, '0')}:00`
                  : 'На основе всех сессий'}
              </div>
            </motion.div>
          </div>

          {/* Top 5 Tracks & Top 5 Artists */}
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Top 5 Tracks */}
            <section className="glass-card rounded-3xl p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">Топ-5 треков</h2>
                <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  Клик для запуска
                </span>
              </div>
              <div className="space-y-2">
                {stats.topTracks.map((item, idx) => {
                  const coverUrl = toMediaUrl(item.track.cover_path)
                  return (
                    <button
                      key={item.track.id}
                      type="button"
                      onClick={() =>
                        playTrack(item.track, topTracksQueue, 'Итоги • Топ треков')
                      }
                      className="group flex w-full items-center gap-3 rounded-2xl border border-white/[0.04] bg-white/[0.025] p-2 text-left transition-all hover:border-white/[0.14] hover:bg-white/[0.07]"
                    >
                      <span
                        className="w-5 shrink-0 text-center font-mono text-xs font-bold tabular-nums"
                        style={{
                          color:
                            idx === 0
                              ? 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                              : '#a1a1aa'
                        }}
                      >
                        {idx + 1}
                      </span>
                      <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-zinc-900 ring-1 ring-white/10">
                        {coverUrl ? (
                          <img
                            src={coverUrl}
                            alt={item.track.title}
                            className="h-full w-full object-cover"
                            draggable={false}
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-sky-500/20 to-indigo-800/30">
                            <Disc3 className="h-4 w-4 text-zinc-400" />
                          </div>
                        )}
                        <div className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100">
                          <Play className="ml-0.5 h-4 w-4 fill-white text-white" />
                        </div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-white">
                          {item.track.title}
                        </div>
                        <div className="truncate text-[11px] text-zinc-400">
                          {item.track.artist}
                        </div>
                      </div>
                      <div className="shrink-0 pr-1 text-right">
                        <div className="font-mono text-[11px] font-medium text-zinc-200 tabular-nums">
                          {formatShortMinutes(item.totalSeconds)}
                        </div>
                        <div className="text-[10px] text-zinc-500 tabular-nums">
                          {item.playCount} зап.
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            </section>

            {/* Top 5 Artists */}
            <section className="glass-card rounded-3xl p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">Топ-5 исполнителей</h2>
                <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  По времени
                </span>
              </div>
              <div className="space-y-2">
                {stats.topArtists.map((artist, idx) => {
                  const coverUrl = toMediaUrl(artist.coverPath)
                  const handlePlayArtist = (): void => {
                    const idSet = new Set(artist.trackIds)
                    const matched = tracks.filter(
                      (t) =>
                        idSet.has(t.id) ||
                        t.artist.trim().toLowerCase() === artist.artist.trim().toLowerCase()
                    )
                    if (matched.length > 0) {
                      playQueue(matched, 0, artist.artist)
                    }
                  }
                  return (
                    <button
                      key={artist.artist}
                      type="button"
                      onClick={handlePlayArtist}
                      className="group flex w-full items-center gap-3 rounded-2xl border border-white/[0.04] bg-white/[0.025] p-2 text-left transition-all hover:border-white/[0.14] hover:bg-white/[0.07]"
                    >
                      <span
                        className="w-5 shrink-0 text-center font-mono text-xs font-bold tabular-nums"
                        style={{
                          color: idx === 0 ? '#a78bfa' : '#a1a1aa'
                        }}
                      >
                        {idx + 1}
                      </span>
                      <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-full bg-zinc-900 ring-1 ring-white/10">
                        {coverUrl ? (
                          <img
                            src={coverUrl}
                            alt={artist.artist}
                            className="h-full w-full object-cover"
                            draggable={false}
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-500/20 to-fuchsia-800/30">
                            <User2 className="h-4 w-4 text-zinc-400" />
                          </div>
                        )}
                        <div className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100">
                          <Play className="ml-0.5 h-4 w-4 fill-white text-white" />
                        </div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-white">
                          {artist.artist}
                        </div>
                        <div className="truncate text-[11px] text-zinc-400">
                          {artist.trackIds.length} трек(ов)
                        </div>
                      </div>
                      <div className="shrink-0 pr-1 text-right">
                        <div className="font-mono text-[11px] font-medium text-zinc-200 tabular-nums">
                          {formatShortMinutes(artist.totalSeconds)}
                        </div>
                        <div className="text-[10px] text-zinc-500 tabular-nums">
                          {artist.playCount} зап.
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            </section>
          </div>

          {/* Favorite Vibe & On Repeat Spotlight */}
          <div className="grid gap-4 lg:grid-cols-5">
            {/* Favorite Vibe Distribution */}
            <section className="glass-card rounded-3xl p-5 lg:col-span-3">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-white">Любимый вайб</h2>
                  <p className="mt-0.5 text-[11px] text-zinc-400">
                    Распределение времени по режимам звучания
                  </p>
                </div>
                {dominantVibe && (
                  <span
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                      VIBE_STYLES[dominantVibe.mode].badgeClass
                    }`}
                  >
                    {VIBE_STYLES[dominantVibe.mode].shortLabel} • {dominantVibe.percent}%
                  </span>
                )}
              </div>

              {/* Segmented distribution bar */}
              <div className="flex h-5 w-full overflow-hidden rounded-full bg-white/[0.06] p-0.5 ring-1 ring-white/[0.06]">
                {stats.vibeDistribution.map((vibe) =>
                  vibe.percent > 0 ? (
                    <motion.div
                      key={vibe.mode}
                      initial={{ width: 0 }}
                      animate={{ width: `${vibe.percent}%` }}
                      transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
                      title={`${vibe.mode}: ${vibe.percent}% (${formatListeningDuration(vibe.seconds)})`}
                      className={`h-full bg-gradient-to-r first:rounded-l-full last:rounded-r-full ${VIBE_STYLES[vibe.mode].barClass}`}
                    />
                  ) : null
                )}
              </div>

              <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
                {stats.vibeDistribution.map((vibe) => {
                  const style = VIBE_STYLES[vibe.mode]
                  return (
                    <div
                      key={vibe.mode}
                      className="rounded-2xl border border-white/[0.05] bg-white/[0.025] px-3.5 py-2.5"
                    >
                      <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: style.dotColor }}
                        />
                        <span className="truncate">{style.shortLabel}</span>
                      </div>
                      <div className="mt-1 flex items-baseline justify-between gap-2">
                        <span className="text-lg font-bold text-white tabular-nums">
                          {vibe.percent}%
                        </span>
                        <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
                          {formatShortMinutes(vibe.seconds)}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>

            {/* On Repeat Spotlight Card */}
            <section
              className="glass-card relative flex flex-col justify-between overflow-hidden rounded-3xl p-5 lg:col-span-2"
              style={{
                background:
                  'linear-gradient(145deg, rgba(255, 85, 0, 0.16), rgba(16, 16, 24, 0.78) 65%)'
              }}
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Repeat className="h-4 w-4 text-orange-300" />
                  <h2 className="text-sm font-semibold text-white">На репите</h2>
                </div>
                {stats.onRepeatTrack && (
                  <span className="rounded-full border border-orange-400/35 bg-orange-500/20 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-orange-200 tabular-nums">
                    ×{stats.onRepeatTrack.repeatCount}
                  </span>
                )}
              </div>

              {stats.onRepeatTrack ? (
                <div className="flex items-center gap-3.5">
                  <button
                    type="button"
                    onClick={() =>
                      playTrack(
                        stats.onRepeatTrack!.track,
                        [stats.onRepeatTrack!.track, ...topTracksQueue.filter((t) => t.id !== stats.onRepeatTrack!.track.id)],
                        'На репите'
                      )
                    }
                    className="group relative h-20 w-20 shrink-0 overflow-hidden rounded-2xl bg-zinc-900 shadow-xl ring-1 ring-white/15 transition-transform hover:scale-[1.03]"
                  >
                    {toMediaUrl(stats.onRepeatTrack.track.cover_path) ? (
                      <img
                        src={toMediaUrl(stats.onRepeatTrack.track.cover_path)!}
                        alt={stats.onRepeatTrack.track.title}
                        className="h-full w-full object-cover"
                        draggable={false}
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-orange-500/30 to-rose-800/35">
                        <Disc3 className="h-8 w-8 text-orange-200/80" />
                      </div>
                    )}
                    <div className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100">
                      <Play className="ml-0.5 h-6 w-6 fill-white text-white" />
                    </div>
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-base font-bold text-white">
                      {stats.onRepeatTrack.track.title}
                    </div>
                    <div className="truncate text-xs text-zinc-300">
                      {stats.onRepeatTrack.track.artist}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                      <span>Повторов: {stats.onRepeatTrack.repeatCount}</span>
                      <span>•</span>
                      <span>{formatShortMinutes(stats.onRepeatTrack.totalSeconds)}</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-black/20 px-4 py-5 text-center text-xs text-zinc-400">
                  Включи повтор трека (<code className="mx-1 text-zinc-200">Repeat 1</code>) или перезапусти любимый трек — он появится здесь.
                </div>
              )}
            </section>
          </div>

          {/* Hourly Activity Chart (00:00 - 23:00) */}
          <section className="glass-card rounded-3xl p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-white">Часы активности</h2>
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  Когда ты чаще всего слушаешь музыку (00:00–23:00)
                </p>
              </div>
              <div className="rounded-full border border-white/[0.08] bg-black/35 px-3 py-1 font-mono text-[11px] text-zinc-300 tabular-nums">
                {activeHourInfo
                  ? `${String(activeHourInfo.hour).padStart(2, '0')}:00–${String(activeHourInfo.hour).padStart(2, '0')}:59 • ${formatShortMinutes(activeHourInfo.seconds)} (${activeHourInfo.plays} зап.)`
                  : stats.peakHour !== null
                    ? `Пик: ${String(stats.peakHour).padStart(2, '0')}:00`
                    : '—'}
              </div>
            </div>

            <div className="flex h-36 items-end gap-1 pt-2 sm:gap-1.5">
              {stats.hourlyActivity.map((bucket) => {
                const ratio = bucket.seconds / maxHourSec
                const heightPct = bucket.seconds > 0 ? Math.max(8, Math.round(ratio * 100)) : 4
                const isPeak = stats.peakHour === bucket.hour && bucket.seconds > 0
                const isHovered = hoveredHour === bucket.hour
                return (
                  <div
                    key={bucket.hour}
                    onMouseEnter={() => setHoveredHour(bucket.hour)}
                    onMouseLeave={() => setHoveredHour(null)}
                    className="flex h-full flex-1 flex-col items-center justify-end gap-1.5"
                  >
                    <div className="flex h-full w-full items-end">
                      <motion.div
                        initial={{ height: 0 }}
                        animate={{ height: `${heightPct}%` }}
                        transition={{ duration: 0.45, delay: bucket.hour * 0.012 }}
                        className="w-full rounded-t-md transition-opacity"
                        style={{
                          background: isPeak
                            ? 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                            : bucket.seconds > 0
                              ? isHovered
                                ? 'rgba(255, 255, 255, 0.72)'
                                : 'rgba(255, 255, 255, 0.28)'
                              : 'rgba(255, 255, 255, 0.06)',
                          boxShadow: isPeak
                            ? '0 0 16px rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.5)'
                            : undefined
                        }}
                      />
                    </div>
                    <span className="font-mono text-[9px] text-zinc-500 tabular-nums">
                      {bucket.hour % 3 === 0 ? String(bucket.hour).padStart(2, '0') : ''}
                    </span>
                  </div>
                )
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
