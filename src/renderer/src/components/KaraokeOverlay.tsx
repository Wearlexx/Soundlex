import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Loader2, Mic2, Minus, Plus, RefreshCw, Search, X } from 'lucide-react'
import type { LyricsResult } from '@shared/types'
import { rgbToCss } from '@renderer/utils/colorExtractor'
import { usePlayerStore } from '@renderer/store/usePlayerStore'

interface KaraokeOverlayProps {
  lyrics: LyricsResult | null
  loading: boolean
  error: string | null
  currentTime: number
  duration: number
  speed: number
  isPlaying: boolean
  ambientColor: { r: number; g: number; b: number }
  hasVideoBackground: boolean
  syncOffset: number
  onSyncOffsetChange: (next: number) => void
  onNextVariant: () => void
  onManualSearch?: (artist: string, title: string) => void
  defaultArtist?: string
  defaultTitle?: string
  onSeek: (time: number) => void
  onClose: () => void
  vocalRemoval?: number
  onVocalRemovalChange?: (amount: number) => void
  karaokeMode?: 'off' | 'loading' | 'instrumental' | 'dsp'
  onToggleKaraokeMinus?: () => void
}

export function KaraokeOverlay({
  lyrics,
  loading,
  error,
  currentTime,
  duration,
  speed,
  isPlaying,
  ambientColor,
  hasVideoBackground,
  syncOffset,
  onSyncOffsetChange,
  onNextVariant,
  onManualSearch,
  defaultArtist = '',
  defaultTitle = '',
  onSeek,
  onClose,
  vocalRemoval: vocalRemovalProp,
  onVocalRemovalChange,
  karaokeMode: karaokeModeProp,
  onToggleKaraokeMinus
}: KaraokeOverlayProps): React.JSX.Element {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const lineRefs = useRef<Map<number, HTMLButtonElement>>(new Map())
  const storeVocalRemoval = usePlayerStore((s) => s.vocalRemoval)
  const storeSetVocalRemoval = usePlayerStore((s) => s.setVocalRemoval)
  const storeKaraokeMode = usePlayerStore((s) => s.karaokeMode)
  const storeToggleKaraokeMinus = usePlayerStore((s) => s.toggleKaraokeMinus)
  const vocalRemoval = vocalRemovalProp ?? storeVocalRemoval
  const setVocalRemoval = onVocalRemovalChange ?? storeSetVocalRemoval
  const karaokeMode = karaokeModeProp ?? storeKaraokeMode
  const toggleKaraokeMinus = onToggleKaraokeMinus ?? storeToggleKaraokeMinus

  const anchorTimeRef = useRef(currentTime)
  const anchorWallRef = useRef(performance.now())
  const [liveTime, setLiveTime] = useState(currentTime + syncOffset)
  const [searchOpen, setSearchOpen] = useState(false)
  const [queryArtist, setQueryArtist] = useState(defaultArtist)
  const [queryTitle, setQueryTitle] = useState(defaultTitle)

  useEffect(() => {
    setQueryArtist(defaultArtist)
    setQueryTitle(defaultTitle)
  }, [defaultArtist, defaultTitle])

  const submitManualSearch = (e: React.FormEvent): void => {
    e.preventDefault()
    if (!onManualSearch) return
    const t = queryTitle.trim()
    if (!t) return
    onManualSearch(queryArtist.trim(), t)
    setSearchOpen(false)
  }

  // Re-anchor smoothly whenever IPC pushes a new currentTime
  useEffect(() => {
    anchorTimeRef.current = currentTime
    anchorWallRef.current = performance.now()
    setLiveTime(currentTime + syncOffset)
  }, [currentTime, syncOffset])

  // 60 FPS interpolated playhead so karaoke sweep flows smoothly in real time (and respects Slowed/Nightcore speed!)
  useEffect(() => {
    if (!isPlaying) return
    let rafId = 0
    const tick = (): void => {
      const elapsedSec = (performance.now() - anchorWallRef.current) / 1000
      const est = anchorTimeRef.current + elapsedSec * speed + syncOffset
      setLiveTime(Math.max(0, est))
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [isPlaying, speed, syncOffset])

  const syncedLines = useMemo(
    () => (lyrics?.synced && Array.isArray(lyrics.lines) ? lyrics.lines : []),
    [lyrics]
  )

  const plainLines = useMemo(() => {
    if (!lyrics?.found || lyrics.synced || !lyrics.plain_lyrics) return []
    return lyrics.plain_lyrics
      .split(/\r?\n/)
      .map((l) => l.trim())
  }, [lyrics])

  // Active synced line index + smooth progress within the active line
  const { activeIndex, lineProgress, showIntroDots } = useMemo(() => {
    if (syncedLines.length === 0) {
      return { activeIndex: -1, lineProgress: 0, showIntroDots: false }
    }
    let idx = -1
    for (let i = 0; i < syncedLines.length; i++) {
      if (syncedLines[i].time <= liveTime) {
        idx = i
      } else {
        break
      }
    }

    if (idx === -1) {
      const firstTime = syncedLines[0].time
      return {
        activeIndex: -1,
        lineProgress: 0,
        showIntroDots: firstTime > 2.5 && liveTime >= 0
      }
    }

    const start = syncedLines[idx].time
    const nextTime =
      idx + 1 < syncedLines.length
        ? syncedLines[idx + 1].time
        : duration > start
          ? duration
          : start + 5
    const span = Math.max(0.6, nextTime - start)
    // Complete visual fill slightly before the end of long gaps so it feels natural
    const vocalSpan = Math.min(span, 7.5)
    const prog = Math.max(0, Math.min(1, (liveTime - start) / vocalSpan))
    const isGap = !syncedLines[idx].text.trim()
    return { activeIndex: idx, lineProgress: prog, showIntroDots: isGap }
  }, [syncedLines, liveTime, duration])

  // Auto-center active line in scroll container
  useEffect(() => {
    if (activeIndex < 0) return
    const container = scrollContainerRef.current
    const el = lineRefs.current.get(activeIndex)
    if (!container || !el) return
    const targetScrollTop =
      el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2
    container.scrollTo({
      top: Math.max(0, targetScrollTop),
      behavior: 'smooth'
    })
  }, [activeIndex])

  // Gentle proportional scroll for plain (non-synced) lyrics
  useEffect(() => {
    if (syncedLines.length > 0 || plainLines.length === 0 || duration <= 0) return
    const container = scrollContainerRef.current
    if (!container) return
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight)
    const frac = Math.max(0, Math.min(1, currentTime / duration))
    container.scrollTo({ top: maxScroll * frac, behavior: 'smooth' })
  }, [syncedLines.length, plainLines.length, currentTime, duration])

  const formattedOffset = `${syncOffset > 0 ? '+' : ''}${syncOffset.toFixed(1)}с`
  const sweepPct = Math.round(lineProgress * 1000) / 10

  return (
    <div
      className="pointer-events-auto relative flex h-full w-full flex-col items-center justify-center px-6"
      style={
        hasVideoBackground
          ? {
              background:
                'radial-gradient(ellipse 72% 72% at 50% 50%, rgba(5,6,12,0.52), rgba(5,6,12,0.22) 70%, transparent)'
            }
          : undefined
      }
    >
      {/* Compact floating Karaoke control bar */}
      <div className="mb-3 flex flex-wrap items-center justify-center gap-2 rounded-full border border-white/[0.14] bg-[rgba(12,14,22,0.68)] px-3 py-1.5 shadow-xl backdrop-blur-xl">
        <span className="flex items-center gap-1.5 pr-1 text-[11px] font-medium text-white/85">
          <Mic2
            className="h-3.5 w-3.5"
            style={{ color: rgbToCss(ambientColor, 1) }}
          />
          <span>
            {lyrics?.synced
              ? lyrics.source === 'local-lrc'
                ? 'Синхр. (.lrc)'
                : 'Синхр. текст'
              : lyrics?.found
                ? 'Без таймкодов'
                : 'Текст песни'}
          </span>
        </span>

        {lyrics?.synced && (
          <>
            <div className="h-4 w-px bg-white/15" />
            <div className="flex items-center gap-1" title="Подстроить синхронизацию текста">
              <button
                type="button"
                onClick={() => onSyncOffsetChange(Math.round((syncOffset - 0.5) * 10) / 10)}
                aria-label="Сдвинуть текст раньше"
                className="flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.08] text-white/80 transition-colors hover:bg-white/[0.18] hover:text-white"
              >
                <Minus className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => onSyncOffsetChange(0)}
                title="Сбросить смещение синхронизации"
                className="min-w-[48px] rounded-full px-1.5 py-0.5 font-mono text-[10px] text-white/85 transition-colors hover:bg-white/[0.1]"
              >
                {formattedOffset}
              </button>
              <button
                type="button"
                onClick={() => onSyncOffsetChange(Math.round((syncOffset + 0.5) * 10) / 10)}
                aria-label="Сдвинуть текст позже"
                className="flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.08] text-white/80 transition-colors hover:bg-white/[0.18] hover:text-white"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          </>
        )}

        <div className="h-4 w-px bg-white/15" />
        <button
          type="button"
          disabled={karaokeMode === 'loading'}
          onClick={() => void toggleKaraokeMinus()}
          title="Включить настоящий инструментал (без слов) или DSP-подавление вокала"
          className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition-all disabled:opacity-60 ${
            karaokeMode === 'instrumental'
              ? 'border-emerald-400/55 bg-emerald-500/25 text-emerald-100 shadow-[0_0_12px_rgba(52,211,153,0.3)]'
              : karaokeMode === 'dsp' || vocalRemoval > 0.1
                ? 'border-fuchsia-400/55 bg-fuchsia-500/25 text-fuchsia-100 shadow-[0_0_12px_rgba(217,70,239,0.3)]'
                : 'border-transparent bg-white/[0.08] text-white/85 hover:bg-white/[0.18] hover:text-white'
          }`}
        >
          {karaokeMode === 'loading' ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <Mic2 className="h-3 w-3" />
          )}
          <span>
            {karaokeMode === 'loading'
              ? 'AI разделяет...'
              : karaokeMode === 'instrumental'
                ? 'AI Минус'
                : karaokeMode === 'dsp'
                  ? 'Минус (DSP)'
                  : 'AI Минус'}
          </span>
        </button>
        {karaokeMode === 'dsp' && (
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(vocalRemoval * 100)}
            onChange={(e) => setVocalRemoval(Number(e.target.value) / 100)}
            title="Сила подавления вокала (DSP)"
            className="h-1 w-16 cursor-pointer accent-fuchsia-400"
          />
        )}

        <div className="h-4 w-px bg-white/15" />
        <button
          type="button"
          disabled={loading}
          onClick={onNextVariant}
          title="Поискать другой вариант текста"
          className="flex items-center gap-1 rounded-full bg-white/[0.08] px-2.5 py-1 text-[10px] font-medium text-white/85 transition-colors hover:bg-white/[0.18] hover:text-white disabled:opacity-45"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          <span>Другой текст</span>
        </button>

        {onManualSearch && (
          <button
            type="button"
            disabled={loading}
            onClick={() => setSearchOpen((v) => !v)}
            title="Уточнить поиск текста"
            aria-label="Уточнить поиск текста"
            className={`flex h-6 w-6 items-center justify-center rounded-full transition-colors ${
              searchOpen
                ? 'bg-white/25 text-white'
                : 'bg-white/[0.08] text-white/80 hover:bg-white/[0.18] hover:text-white'
            }`}
          >
            <Search className="h-3 w-3" />
          </button>
        )}

        <button
          type="button"
          onClick={onClose}
          title="Скрыть текст песни (L)"
          aria-label="Закрыть текст песни"
          className="flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.08] text-white/80 transition-colors hover:bg-red-500/70 hover:text-white"
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      {/* Inline manual lyrics search bar */}
      {searchOpen && onManualSearch && (
        <form
          onSubmit={submitManualSearch}
          className="mb-3 flex w-full max-w-2xl flex-wrap items-center justify-center gap-2 rounded-2xl border border-white/15 bg-black/55 px-3 py-2 backdrop-blur-2xl"
        >
          <input
            type="text"
            value={queryArtist}
            onChange={(e) => setQueryArtist(e.target.value)}
            placeholder="Исполнитель"
            className="min-w-[140px] flex-1 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-1.5 text-xs text-white placeholder-white/40 outline-none focus:border-white/30"
          />
          <input
            type="text"
            value={queryTitle}
            onChange={(e) => setQueryTitle(e.target.value)}
            placeholder="Название трека"
            className="min-w-[160px] flex-1 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-1.5 text-xs text-white placeholder-white/40 outline-none focus:border-white/30"
          />
          <button
            type="submit"
            disabled={loading || !queryTitle.trim()}
            className="rounded-xl bg-white px-3.5 py-1.5 text-xs font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            Найти
          </button>
        </form>
      )}

      {/* Main lyrics viewport */}
      <div className="relative flex h-[56vh] w-full max-w-4xl items-center justify-center">
        {loading ? (
          <div className="flex flex-col items-center gap-3 text-center">
            <Loader2
              className="h-8 w-8 animate-spin"
              style={{ color: rgbToCss(ambientColor, 0.95) }}
            />
            <div className="text-sm font-medium text-white/80">
              Ищу синхронный текст песни...
            </div>
          </div>
        ) : !lyrics?.found ? (
          <div className="rounded-3xl border border-dashed border-white/20 bg-black/40 px-8 py-8 text-center backdrop-blur-xl">
            <Mic2 className="mx-auto mb-2.5 h-8 w-8 text-white/45" />
            <div className="text-sm font-semibold text-white">
              {error ?? lyrics?.message ?? 'Текст песни не найден'}
            </div>
            <p className="mt-1 text-xs text-white/55">
              Попробуйте кнопку «Другой текст», уточните запрос или положите файл .lrc рядом с треком.
            </p>
            {onManualSearch && (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/25"
              >
                <Search className="h-3.5 w-3.5" />
                <span>Уточнить запрос</span>
              </button>
            )}
          </div>
        ) : syncedLines.length > 0 ? (
          <div
            ref={scrollContainerRef}
            className="h-full w-full overflow-y-auto px-4 py-[22vh] text-center [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            style={{
              maskImage:
                'linear-gradient(to bottom, transparent 0%, black 18%, black 82%, transparent 100%)',
              WebkitMaskImage:
                'linear-gradient(to bottom, transparent 0%, black 18%, black 82%, transparent 100%)'
            }}
          >
            {/* Pre-intro animated dots */}
            {showIntroDots && activeIndex === -1 && (
              <div className="mb-6 flex items-center justify-center gap-2.5">
                {[0, 0.18, 0.36].map((delay, i) => (
                  <motion.span
                    key={i}
                    animate={isPlaying ? { opacity: [0.28, 1, 0.28], scale: [0.85, 1.25, 0.85] } : { opacity: 0.45 }}
                    transition={{ duration: 1.15, repeat: Infinity, delay, ease: 'easeInOut' }}
                    className="h-3 w-3 rounded-full"
                    style={{
                      backgroundColor: rgbToCss(ambientColor, 0.95),
                      boxShadow: `0 0 14px ${rgbToCss(ambientColor, 0.7)}`
                    }}
                  />
                ))}
              </div>
            )}

            <div className="flex flex-col items-center gap-5">
              {syncedLines.map((line, idx) => {
                const isActive = idx === activeIndex
                const isPast = idx < activeIndex
                const dist = Math.abs(idx - activeIndex)
                const isEmpty = !line.text.trim()

                if (isEmpty) {
                  return isActive ? (
                    <div
                      key={`${idx}-${line.time}`}
                      ref={(node) => {
                        if (node) lineRefs.current.set(idx, node as unknown as HTMLButtonElement)
                      }}
                      className="flex h-10 items-center justify-center gap-2.5 py-2"
                    >
                      {[0, 0.18, 0.36].map((delay, dotIdx) => (
                        <motion.span
                          key={dotIdx}
                          animate={isPlaying ? { opacity: [0.28, 1, 0.28], scale: [0.85, 1.25, 0.85] } : { opacity: 0.45 }}
                          transition={{ duration: 1.15, repeat: Infinity, delay, ease: 'easeInOut' }}
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: rgbToCss(ambientColor, 0.9) }}
                        />
                      ))}
                    </div>
                  ) : (
                    <div key={`${idx}-${line.time}`} className="h-4" />
                  )
                }

                const opacityClass = isActive
                  ? 'opacity-100'
                  : dist === 1
                    ? 'opacity-55 hover:opacity-85'
                    : dist === 2
                      ? 'opacity-35 hover:opacity-75'
                      : 'opacity-20 hover:opacity-65'

                return (
                  <button
                    key={`${idx}-${line.time}`}
                    ref={(node) => {
                      if (node) lineRefs.current.set(idx, node)
                      else lineRefs.current.delete(idx)
                    }}
                    type="button"
                    onClick={() => onSeek(Math.max(0, line.time - syncOffset))}
                    className={`max-w-3xl cursor-pointer px-4 py-1 text-center font-bold tracking-tight transition-all duration-300 ${opacityClass} ${
                      isActive
                        ? 'scale-[1.06] text-3xl leading-snug sm:text-4xl md:text-[2.65rem]'
                        : isPast
                          ? 'text-xl leading-snug text-white/75 sm:text-2xl'
                          : 'text-xl leading-snug text-white/70 sm:text-2xl'
                    }`}
                  >
                    {isActive ? (
                      <span
                        className="bg-clip-text text-transparent"
                        style={{
                          backgroundImage: `linear-gradient(90deg, #ffffff 0%, #ffffff ${sweepPct}%, ${rgbToCss(ambientColor, 0.72)} ${Math.min(100, sweepPct + 4)}%, rgba(255,255,255,0.34) ${Math.min(100, sweepPct + 12)}%)`,
                          filter: `drop-shadow(0 0 22px ${rgbToCss(ambientColor, 0.48)}) drop-shadow(0 4px 14px rgba(0,0,0,0.65))`
                        }}
                      >
                        {line.text}
                      </span>
                    ) : (
                      <span className="drop-shadow-[0_2px_10px_rgba(0,0,0,0.6)]">
                        {line.text}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        ) : (
          /* Plain lyrics fallback */
          <div
            ref={scrollContainerRef}
            className="h-full w-full overflow-y-auto px-6 py-10 text-center [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            style={{
              maskImage:
                'linear-gradient(to bottom, transparent 0%, black 12%, black 88%, transparent 100%)',
              WebkitMaskImage:
                'linear-gradient(to bottom, transparent 0%, black 12%, black 88%, transparent 100%)'
            }}
          >
            <div className="mx-auto flex max-w-2xl flex-col gap-3">
              {plainLines.map((line, i) => (
                <p
                  key={i}
                  className={
                    line
                      ? 'text-lg leading-relaxed font-medium text-white/85 drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)] sm:text-xl'
                      : 'h-3'
                  }
                >
                  {line}
                </p>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
