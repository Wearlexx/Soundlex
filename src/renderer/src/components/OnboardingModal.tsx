import { useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Check,
  Cloud,
  FolderOpen,
  Loader2,
  Palette,
  RefreshCw,
  Sparkles,
  X
} from 'lucide-react'
import { THEME_PRESETS, useThemeStore } from '@renderer/store/useThemeStore'
import { useImportStore } from '@renderer/store/useImportStore'
import { useAppStore } from '@renderer/store/useAppStore'
import {
  checkCloudHealth,
  isCloudApiEnabled,
  setCloudApiEnabled,
  type CloudHealthStatus
} from '@renderer/services/cloudApi'

const ONBOARDING_KEY = 'soundlex.onboardingDone'

export function OnboardingModal({
  open,
  onClose
}: {
  open: boolean
  onClose: () => void
}): React.JSX.Element {
  const [step, setStep] = useState<1 | 2>(1)
  const [cloudOn, setCloudOn] = useState<boolean>(() => isCloudApiEnabled())
  const [cloudStatus, setCloudStatus] = useState<CloudHealthStatus | null>(null)
  const [checkingCloud, setCheckingCloud] = useState(false)

  const themeConfig = useThemeStore((s) => s.config)
  const applyPreset = useThemeStore((s) => s.applyPreset)
  const settings = useImportStore((s) => s.settings)
  const saveSettings = useImportStore((s) => s.saveSettings)
  const showToast = useAppStore((s) => s.showToast)

  const runCloudCheck = async (): Promise<void> => {
    setCheckingCloud(true)
    try {
      const res = await checkCloudHealth(true)
      setCloudStatus(res)
    } catch {
      setCloudStatus({ online: false, region: 'DE', checkedAt: Date.now() })
    } finally {
      setCheckingCloud(false)
    }
  }

  useEffect(() => {
    if (open) {
      setStep(1)
      setCloudOn(isCloudApiEnabled())
      void runCloudCheck()
    }
  }, [open])

  const handlePickMusicDir = async (): Promise<void> => {
    try {
      const picked = await window.api.dialog.selectDirectory()
      if (!picked) return
      await saveSettings({ music_dir: picked })
      showToast('Папка для музыки обновлена', 'success')
    } catch {
      showToast('Не удалось выбрать папку', 'error')
    }
  }

  const handleToggleCloud = (): void => {
    const next = !cloudOn
    setCloudOn(next)
    setCloudApiEnabled(next)
    if (next) void runCloudCheck()
  }

  const handleFinish = (): void => {
    try {
      localStorage.setItem(ONBOARDING_KEY, '1')
    } catch {
      // Ignore storage error
    }
    onClose()
  }

  const featuredPresets = THEME_PRESETS.slice(0, 6)

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.22 }}
            className="glass-panel relative w-full max-w-xl overflow-hidden rounded-3xl border border-white/15 bg-[#0b0d14]/95 p-6 shadow-2xl"
          >
            <button
              type="button"
              onClick={handleFinish}
              aria-label="Закрыть мастер"
              className="absolute top-4 right-4 rounded-xl p-1.5 text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="mb-5 flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500/35 to-emerald-500/25 border border-white/15">
                <Sparkles className="h-5 w-5 text-white" />
              </div>
              <div>
                <h2 className="text-lg font-bold tracking-tight text-white">
                  Добро пожаловать в Soundlex 1.0
                </h2>
                <p className="text-xs text-zinc-400">
                  Быстрая настройка • Шаг {step} из 2
                </p>
              </div>
            </div>

            {step === 1 ? (
              <div className="space-y-5">
                <div>
                  <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-zinc-200">
                    <Palette className="h-3.5 w-3.5 text-violet-300" />
                    <span>Выберите тему оформления</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {featuredPresets.map((preset) => {
                      const active = themeConfig.presetId === preset.id
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => void applyPreset(preset.id)}
                          className={`group relative overflow-hidden rounded-2xl border p-2.5 text-left transition-all ${
                            active
                              ? 'border-white/50 bg-white/[0.12] ring-1 ring-white/25'
                              : 'border-white/10 bg-white/[0.04] hover:border-white/25 hover:bg-white/[0.08]'
                          }`}
                        >
                          <div
                            className="mb-2 h-11 w-full rounded-xl"
                            style={{ background: preset.previewGradient }}
                          />
                          <div className="flex items-center justify-between gap-1">
                            <span className="truncate text-xs font-semibold text-white">
                              {preset.name}
                            </span>
                            {active && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
                          </div>
                          <div className="truncate text-[10px] text-zinc-400">
                            {preset.description}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                  <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-zinc-200">
                    <FolderOpen className="h-3.5 w-3.5 text-emerald-300" />
                    <span>Папка для сохранённой музыки</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1 truncate rounded-xl border border-white/10 bg-black/40 px-3 py-2 font-mono text-[11px] text-zinc-300">
                      {settings.music_dir || 'По умолчанию (Music/Soundlex)'}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handlePickMusicDir()}
                      className="shrink-0 rounded-xl border border-white/15 bg-white/[0.08] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/[0.16]"
                    >
                      Выбрать
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-sm font-semibold text-white">
                        <Cloud className="h-4 w-4 text-emerald-300" />
                        <span>Cloud DE • Без VPN</span>
                      </div>
                      <p className="text-xs leading-relaxed text-zinc-400">
                        Онлайн-поиск, миксы, комнаты «Слушаем вместе» и ссылки на треки работают напрямую через постоянный сервер в Германии.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={cloudOn}
                      onClick={handleToggleCloud}
                      className={`relative mt-1 h-5 w-9 shrink-0 rounded-full transition-colors ${
                        cloudOn ? 'bg-emerald-500' : 'bg-white/20'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                          cloudOn ? 'translate-x-4' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-black/35 px-3.5 py-2.5 text-xs">
                    <div className="flex items-center gap-2">
                      {checkingCloud ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-300" />
                          <span className="text-zinc-300">Проверяем соединение с Cloud DE…</span>
                        </>
                      ) : cloudStatus?.online ? (
                        <>
                          <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
                          <span className="font-semibold text-emerald-300">
                            Сервер доступен
                            {cloudStatus.latencyMs !== null ? ` • ${cloudStatus.latencyMs} мс` : ''}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="h-2 w-2 rounded-full bg-amber-400" />
                          <span className="text-amber-200">
                            Cloud DE сейчас недоступен — будет использован локальный режим
                          </span>
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={checkingCloud}
                      onClick={() => void runCloudCheck()}
                      className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-white/20 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${checkingCloud ? 'animate-spin' : ''}`} />
                      <span>Проверить</span>
                    </button>
                  </div>
                </div>

                <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3.5 text-xs text-zinc-400">
                  Позже этот мастер можно снова открыть в разделе{' '}
                  <span className="font-semibold text-zinc-200">Настройки → Диагностика и поддержка</span>.
                </div>
              </div>
            )}

            <div className="mt-6 flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <span
                  className={`h-1.5 rounded-full transition-all ${
                    step === 1 ? 'w-6 bg-white' : 'w-1.5 bg-white/25'
                  }`}
                />
                <span
                  className={`h-1.5 rounded-full transition-all ${
                    step === 2 ? 'w-6 bg-white' : 'w-1.5 bg-white/25'
                  }`}
                />
              </div>

              <div className="flex items-center gap-2">
                {step === 2 && (
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="rounded-full border border-white/15 bg-white/[0.05] px-4 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/[0.12]"
                  >
                    Назад
                  </button>
                )}
                {step === 1 ? (
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="rounded-full bg-white px-5 py-2 text-xs font-bold text-black transition-transform hover:scale-[1.02]"
                  >
                    Далее
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleFinish}
                    className="rounded-full bg-gradient-to-r from-violet-400 to-emerald-400 px-5 py-2 text-xs font-bold text-black shadow-lg transition-transform hover:scale-[1.02]"
                  >
                    Начать слушать
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
