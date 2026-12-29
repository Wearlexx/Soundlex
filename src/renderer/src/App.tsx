import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertCircle, CheckCircle2, Info, Radio, X } from 'lucide-react'
import { audioEngine } from '@renderer/audio/audioEngine'
import { TitleBar } from '@renderer/components/TitleBar'
import { DependencyBanner } from '@renderer/components/DependencyBanner'
import { UpdateBanner } from '@renderer/components/UpdateBanner'
import { Sidebar } from '@renderer/components/Sidebar'
import { MainContent } from '@renderer/components/MainContent'
import { PlayerBar } from '@renderer/components/PlayerBar'
import { QueueDrawer } from '@renderer/components/QueueDrawer'
import { DropZoneOverlay } from '@renderer/components/DropZoneOverlay'
import { ThemeStudioDrawer } from '@renderer/components/ThemeStudioDrawer'
import { CommandPalette } from '@renderer/components/CommandPalette'
import { EditTrackModal } from '@renderer/components/EditTrackModal'
import { ShareTrackModal } from '@renderer/components/ShareTrackModal'
import { OnboardingModal } from '@renderer/components/OnboardingModal'
import { useAppStore } from '@renderer/store/useAppStore'
import { useImportStore } from '@renderer/store/useImportStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { useRoomStore } from '@renderer/store/useRoomStore'
import { getThemePreset, useThemeStore } from '@renderer/store/useThemeStore'
import { useSocialStore } from '@renderer/store/useSocialStore'
import { getTrackContextLabel, toMediaUrl } from '@renderer/utils/format'

export function App(): React.JSX.Element {
  const initialize = useAppStore((s) => s.initialize)
  const activeView = useAppStore((s) => s.activeView)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const setIsMaximized = useAppStore((s) => s.setIsMaximized)
  const importDroppedPaths = useAppStore((s) => s.importDroppedPaths)
  const toasts = useAppStore((s) => s.toasts)
  const dismissToast = useAppStore((s) => s.dismissToast)
  const showToast = useAppStore((s) => s.showToast)
  const pendingRoomInvite = useSocialStore((s) => s.pendingRoomInvite)
  const dismissRoomInvite = useSocialStore((s) => s.dismissRoomInvite)
  const joinRoom = useRoomStore((s) => s.joinRoom)

  const initBackend = useImportStore((s) => s.initBackend)
  const queueItems = useImportStore((s) => s.items)
  const channelProgress = useImportStore((s) => s.channelProgress)
  const activeDownloads = queueItems.filter(
    (i) => i.status === 'queued' || i.status === 'inspecting' || i.status === 'downloading' || i.status === 'converting'
  )

  const ambientGlowEnabled = usePlayerStore((s) => s.ambientGlowEnabled)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const togglePlay = usePlayerStore((s) => s.togglePlay)

  const themeConfig = useThemeStore((s) => s.config)
  const initTheme = useThemeStore((s) => s.initTheme)
  const themePreset = getThemePreset(themeConfig.presetId)
  const wallpaperUrl = toMediaUrl(themeConfig.wallpaperPath)

  const [isDragging, setIsDragging] = useState(false)
  const [screensaverOpen, setScreensaverOpen] = useState(false)
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false)
  const [queueDrawerOpen, setQueueDrawerOpen] = useState(false)
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const dragDepthRef = useRef(0)

  // First-run onboarding modal & replay trigger from Settings
  useEffect(() => {
    try {
      if (localStorage.getItem('soundlex.perfMode') === '1') {
        document.documentElement.dataset.perf = 'true'
      }
    } catch {
      // Ignore
    }
    const isSecondary =
      typeof window !== 'undefined' &&
      (window.location.search.includes('mode=widget') ||
        window.location.search.includes('mode=screensaver'))
    if (!isSecondary) {
      try {
        if (localStorage.getItem('soundlex.onboardingDone') !== '1') {
          setOnboardingOpen(true)
        }
      } catch {
        // Ignore storage error
      }
    }
    const handleOpen = (): void => setOnboardingOpen(true)
    window.addEventListener('soundlex:open-onboarding', handleOpen)
    return () => window.removeEventListener('soundlex:open-onboarding', handleOpen)
  }, [])

  // Initialize Theme Studio config & live cross-window listener
  useEffect(() => {
    let cleanup: (() => void) | undefined
    void initTheme().then((unsub) => {
      cleanup = unsub
    })
    return () => {
      cleanup?.()
    }
  }, [initTheme])

  // Track Ambient Screensaver open state so bass analyser loop runs ONLY while open
  useEffect(() => {
    let active = true
    void window.api.screensaver.isOpen().then((open) => {
      if (active) setScreensaverOpen(open)
    })
    const unsub = window.api.screensaver.onOpenStateChange((open) => {
      setScreensaverOpen(open)
    })
    return () => {
      active = false
      unsub()
    }
  }, [])

  // Stream bass energy (20-120 Hz) via rAF ONLY while Ambient Screensaver is open & playing
  useEffect(() => {
    if (!screensaverOpen) return
    if (!isPlaying) {
      window.api.screensaver.publishBassLevel(0)
      return
    }

    let rafId = 0
    let smooth = 0
    let lastSentAt = 0
    let lastSentVal = -1

    const tick = (now: number): void => {
      const raw = audioEngine.getBassEnergy()
      const factor = raw > smooth ? 0.38 : 0.16
      smooth += (raw - smooth) * factor
      if (smooth < 0.002 && raw < 0.002) smooth = 0

      if (now - lastSentAt >= 20 || Math.abs(smooth - lastSentVal) > 0.015) {
        lastSentAt = now
        lastSentVal = smooth
        window.api.screensaver.publishBassLevel(smooth)
      }
      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    return () => {
      window.cancelAnimationFrame(rafId)
      window.api.screensaver.publishBassLevel(0)
    }
  }, [screensaverOpen, isPlaying])

  useEffect(() => {
    void initialize()
    void initBackend()
    void useSocialStore.getState().init()
    const unsubscribe = window.api.window.onMaximizedChange((maximized) => {
      setIsMaximized(maximized)
    })
    return unsubscribe
  }, [initialize, initBackend, setIsMaximized])

  // Real-time player state sync to floating widget, screensaver & system tray
  useEffect(() => {
    let lastTimeSentAt = 0

    const publish = (): void => {
      const s = usePlayerStore.getState()
      const libraryTracks = useAppStore.getState().tracks
      const queue = s.queue.length > 0 ? s.queue : libraryTracks

      window.api.playerSync.publishState({
        track: s.currentTrack,
        queue,
        isPlaying: s.isPlaying,
        currentTime: s.currentTime,
        duration: s.duration,
        volume: s.volume,
        isMuted: s.isMuted,
        shuffle: s.shuffle,
        repeat: s.repeat,
        ambientColor: s.ambientColor,
        sourceLabel: getTrackContextLabel(s.currentTrack, s.queueLabel),
        audioEffect: s.audioEffect,
        eqBands: s.eqBands,
        eqPreset: s.eqPreset,
        spatial8D: s.spatial8D,
        vocalRemoval: s.vocalRemoval,
        karaokeMode: s.karaokeMode
      })
    }

    publish()

    const unsubStore = usePlayerStore.subscribe((next, prev) => {
      if (next.lastError && next.lastError !== prev.lastError) {
        showToast(next.lastError, 'error')
      }

      const importantChanged =
        next.currentTrack?.id !== prev.currentTrack?.id ||
        next.currentTrack?.waveform_json !== prev.currentTrack?.waveform_json ||
        next.queue !== prev.queue ||
        next.queueLabel !== prev.queueLabel ||
        next.isPlaying !== prev.isPlaying ||
        next.volume !== prev.volume ||
        next.isMuted !== prev.isMuted ||
        next.shuffle !== prev.shuffle ||
        next.repeat !== prev.repeat ||
        next.ambientColor !== prev.ambientColor ||
        next.duration !== prev.duration ||
        next.audioEffect !== prev.audioEffect ||
        next.eqBands !== prev.eqBands ||
        next.eqPreset !== prev.eqPreset ||
        next.spatial8D !== prev.spatial8D ||
        next.vocalRemoval !== prev.vocalRemoval ||
        next.karaokeMode !== prev.karaokeMode

      if (importantChanged) {
        lastTimeSentAt = Date.now()
        publish()
        return
      }

      const jumped = Math.abs(next.currentTime - prev.currentTime) > 1.0
      if (next.currentTime !== prev.currentTime && (jumped || Date.now() - lastTimeSentAt >= 250)) {
        lastTimeSentAt = Date.now()
        publish()
      }
    })

    const unsubApp = useAppStore.subscribe((next, prev) => {
      if (next.tracks !== prev.tracks) {
        publish()
      }
    })

    const unsubCmd = window.api.playerSync.onCommand((cmd) => {
      const player = usePlayerStore.getState()
      const libraryTracks = useAppStore.getState().tracks
      const ensureQueue = (): void => {
        if (player.queue.length === 0 && libraryTracks.length > 0) {
          player.playQueue(libraryTracks, 0)
        }
      }

      switch (cmd.type) {
        case 'togglePlay':
          if (!player.currentTrack && player.queue.length === 0 && libraryTracks.length > 0) {
            ensureQueue()
          } else {
            player.togglePlay()
          }
          break
        case 'play':
          if (!player.currentTrack && player.queue.length === 0 && libraryTracks.length > 0) {
            ensureQueue()
          } else {
            player.play()
          }
          break
        case 'pause':
          player.pause()
          break
        case 'next':
          if (player.queue.length === 0 && libraryTracks.length > 0) {
            ensureQueue()
          } else {
            player.nextTrack(false)
          }
          break
        case 'prev':
          if (player.queue.length === 0 && libraryTracks.length > 0) {
            ensureQueue()
          } else {
            player.prevTrack()
          }
          break
        case 'playTrackById': {
          const pool = player.queue.length > 0 ? player.queue : libraryTracks
          const target = pool.find((t) => t.id === cmd.trackId)
          if (target) player.playTrack(target, pool)
          break
        }
        case 'toggleShuffle':
          player.toggleShuffle()
          break
        case 'cycleRepeat':
          player.cycleRepeat()
          break
        case 'setVolume':
          player.setVolume(cmd.volume)
          break
        case 'toggleMute':
          player.toggleMute()
          break
        case 'seek':
          player.seek(cmd.time)
          break
        case 'setEffectPreset':
          player.setEffectPreset(cmd.preset)
          break
        case 'setEffectParams':
          player.setEffectParams({ speed: cmd.speed, reverb: cmd.reverb })
          break
        case 'resetEffect':
          player.resetEffect()
          break
        case 'setEqBand':
          player.setEqBand(cmd.index, cmd.db)
          break
        case 'setEqPreset':
          player.setEqPreset(cmd.presetId)
          break
        case 'resetEq':
          player.resetEq()
          break
        case 'toggleSpatial8D':
          player.toggleSpatial8D()
          break
        case 'setVocalRemoval':
          player.setVocalRemoval(cmd.amount)
          break
        case 'toggleKaraokeMinus':
          void player.toggleKaraokeMinus()
          break
        case 'toggleFavorite':
          void useAppStore.getState().toggleTrackFavorite(cmd.trackId)
          break
        case 'toggleFavoriteCurrent':
          if (player.currentTrack) {
            void useAppStore.getState().toggleTrackFavorite(player.currentTrack.id)
          }
          break
        case 'toggleSlowed': {
          const nextPreset = player.audioEffect.preset === 'slowed' ? 'normal' : 'slowed'
          player.setEffectPreset(nextPreset)
          showToast(
            nextPreset === 'slowed' ? 'Режим Slowed + Reverb включён' : 'Режим Normal включён',
            'info'
          )
          break
        }
        case 'openScreensaver':
          void window.api.screensaver.open()
          break
        case 'openScreensaverWithVideo':
          void window.api.screensaver.openWithVideo()
          break
        case 'openScreensaverWithKaraoke':
          void window.api.screensaver.openWithKaraoke()
          break
        case 'toggleScreensaver':
          void window.api.screensaver.toggle()
          break
        default:
          break
      }
    })

    return () => {
      unsubStore()
      unsubApp()
      unsubCmd()
    }
  }, [showToast])

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null
      const isEditable =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable

      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K' || e.key === 'л' || e.key === 'Л')) {
        e.preventDefault()
        setCommandPaletteOpen((prev) => !prev)
        return
      }

      if (e.code === 'Space' && !isEditable) {
        e.preventDefault()
        togglePlay()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [togglePlay])

  // Global Drag & Drop for files and folders
  useEffect(() => {
    const hasFiles = (e: DragEvent): boolean =>
      Boolean(e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files'))

    const onDragEnter = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragDepthRef.current += 1
      if (dragDepthRef.current === 1) {
        setIsDragging(true)
      }
    }

    const onDragOver = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy'
      }
    }

    const onDragLeave = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
      if (dragDepthRef.current === 0) {
        setIsDragging(false)
      }
    }

    const onDrop = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragDepthRef.current = 0
      setIsDragging(false)

      const files = e.dataTransfer?.files
      if (!files || files.length === 0) return

      const paths: string[] = []
      for (const file of Array.from(files)) {
        try {
          const filePath = window.api.files.getPathForFile(file)
          if (filePath) paths.push(filePath)
        } catch {
          // Ignore entries without a filesystem path
        }
      }

      if (paths.length > 0) {
        void importDroppedPaths(paths)
      }
    }

    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)

    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [importDroppedPaths])

  return (
    <div
      className="relative flex h-screen w-screen flex-col overflow-hidden rounded-none border-0 bg-[#07080d] text-zinc-100"
      style={{
        background: wallpaperUrl ? '#07080d' : themePreset.gradient
      }}
    >
      {/* Custom Wallpaper layer (PNG / JPG / WEBP / animated GIF) */}
      {wallpaperUrl && (
        <>
          <img
            src={wallpaperUrl}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="pointer-events-none fixed inset-0 z-0 h-full w-full scale-105 object-cover"
            style={{
              filter: `blur(${themeConfig.wallpaperBlur}px) saturate(1.15)`
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-0"
            style={{
              backgroundColor: `rgba(7, 8, 14, ${themeConfig.wallpaperDim / 100})`
            }}
          />
        </>
      )}

      {/* Optional background pattern texture */}
      {themeConfig.bgPattern && themeConfig.bgPattern !== 'none' && (
        <div
          aria-hidden="true"
          className={`pointer-events-none fixed inset-0 z-0 opacity-60 ${
            themeConfig.bgPattern === 'dots'
              ? 'bg-pattern-dots'
              : themeConfig.bgPattern === 'grid'
                ? 'bg-pattern-grid'
                : 'bg-pattern-noise'
          }`}
        />
      )}

      {/* Animated Aurora Mesh backdrop orbs */}
      {themeConfig.auroraMesh && themeConfig.glowIntensity > 0 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
          style={{ opacity: themeConfig.glowIntensity / 100 }}
        >
          <div
            className="aurora-orb-a absolute -top-[20%] -left-[10%] h-[58vw] w-[58vw] rounded-full blur-[110px]"
            style={{ background: themePreset.auroraColors[0] }}
          />
          <div
            className="aurora-orb-b absolute -right-[12%] -bottom-[22%] h-[54vw] w-[54vw] rounded-full blur-[115px]"
            style={{ background: themePreset.auroraColors[1] }}
          />
        </div>
      )}

      {/* Dynamic Ambient Glow backdrop */}
      {ambientGlowEnabled && themeConfig.glowIntensity > 0 && (
        <div
          aria-hidden="true"
          className="ambient-transition pointer-events-none fixed inset-0 z-0"
          style={{
            opacity: themeConfig.glowIntensity / 100,
            background: [
              'radial-gradient(ellipse 60% 45% at 20% 0%, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.22), transparent 65%)',
              'radial-gradient(ellipse 45% 40% at 90% 10%, rgba(255, 85, 0, 0.08), transparent 60%)',
              'radial-gradient(ellipse 55% 35% at 50% 100%, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.14), transparent 70%)'
            ].join(', ')
          }}
        />
      )}

      <TitleBar onOpenCommandPalette={() => setCommandPaletteOpen(true)} />
      <DependencyBanner />
      <UpdateBanner />
      <div className="relative z-10 flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        <MainContent />
      </div>
      <PlayerBar
        queueOpen={queueDrawerOpen}
        onToggleQueue={() => setQueueDrawerOpen((prev) => !prev)}
      />

      <ThemeStudioDrawer />
      <EditTrackModal />
      <ShareTrackModal />
      <QueueDrawer open={queueDrawerOpen} onClose={() => setQueueDrawerOpen(false)} />
      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onOpenQueue={() => setQueueDrawerOpen(true)}
      />

      <DropZoneOverlay visible={isDragging} />

      {/* Compact floating active queue badge when user is on another tab */}
      <AnimatePresence>
        {activeDownloads.length > 0 && activeView !== 'import-url' && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            onClick={() => setActiveView('import-url')}
            className="glass-panel fixed bottom-[104px] left-[272px] z-40 flex items-center gap-2 rounded-full px-3.5 py-2 text-[11px] font-medium text-zinc-100 shadow-xl hover:bg-white/10"
          >
            <span
              className="h-2 w-2 animate-pulse rounded-full"
              style={{ backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }}
            />
            <span>
              {channelProgress
                ? channelProgress.message
                : `Загрузка: ${activeDownloads.length} трек(ов) • ${Math.round(activeDownloads[0]?.progress ?? 0)}%`}
            </span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* Floating Incoming Room Invite Banner */}
      <AnimatePresence>
        {pendingRoomInvite && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            className="glass-panel fixed top-12 right-5 z-50 w-80 overflow-hidden rounded-2xl border border-violet-400/40 bg-[#111322]/95 p-4 shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-violet-400/40 bg-violet-500/25 text-xs font-bold text-white">
                {pendingRoomInvite.sender?.avatar_url ? (
                  <img
                    src={pendingRoomInvite.sender.avatar_url}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Radio className="h-4 w-4 text-violet-200" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[10px] font-semibold tracking-wider text-violet-300 uppercase">
                  Приглашение в комнату
                </div>
                <div className="truncate text-xs font-bold text-white">
                  {pendingRoomInvite.sender?.display_name || 'Друг'} зовёт в «{pendingRoomInvite.roomName}»
                </div>
                {pendingRoomInvite.trackTitle && (
                  <div className="mt-0.5 truncate text-[11px] text-zinc-400">
                    Сейчас играет: {pendingRoomInvite.trackTitle}
                  </div>
                )}
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const url = pendingRoomInvite.roomUrl
                  dismissRoomInvite()
                  if (url) {
                    void joinRoom(url).then((ok) => {
                      if (ok) setActiveView('room')
                    })
                  }
                }}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-violet-500 py-1.5 text-xs font-semibold text-white hover:bg-violet-400"
              >
                <Radio className="h-3.5 w-3.5" />
                <span>Зайти</span>
              </button>
              <button
                type="button"
                onClick={dismissRoomInvite}
                className="rounded-xl border border-white/12 bg-white/[0.06] px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.12]"
              >
                Позже
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <OnboardingModal open={onboardingOpen} onClose={() => setOnboardingOpen(false)} />

      {/* Stacked Toast Notifications */}
      <div className="pointer-events-none fixed right-5 bottom-[104px] z-50 flex flex-col items-end gap-2">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.96 }}
              transition={{ duration: 0.2 }}
              className={`glass-panel pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-xl px-4 py-2.5 text-xs font-medium text-zinc-100 shadow-2xl ${
                t.type === 'error' ? 'border-red-500/35 bg-red-950/60' : ''
              }`}
            >
              {t.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#1DB954]" />
              ) : t.type === 'error' ? (
                <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
              ) : (
                <Info className="h-4 w-4 shrink-0 text-zinc-300" />
              )}
              <span className="leading-snug">{t.message}</span>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                aria-label="Закрыть уведомление"
                className="ml-1 shrink-0 rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  )
}

export default App
