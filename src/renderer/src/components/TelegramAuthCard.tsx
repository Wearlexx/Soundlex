import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { CheckCircle2, Loader2, LogOut, Send, ShieldCheck } from 'lucide-react'
import { useAppStore } from '@renderer/store/useAppStore'
import { useImportStore } from '@renderer/store/useImportStore'

export function TelegramAuthCard(): React.JSX.Element {
  const backendOnline = useImportStore((s) => s.backendOnline)
  const settings = useImportStore((s) => s.settings)
  const telegramStatus = useImportStore((s) => s.telegramStatus)
  const fetchTelegramStatus = useImportStore((s) => s.fetchTelegramStatus)
  const sendTelegramCode = useImportStore((s) => s.sendTelegramCode)
  const verifyTelegramCode = useImportStore((s) => s.verifyTelegramCode)
  const logoutTelegram = useImportStore((s) => s.logoutTelegram)
  const showToast = useAppStore((s) => s.showToast)

  const [apiId, setApiId] = useState(settings.telegram_api_id || '')
  const [apiHash, setApiHash] = useState(settings.telegram_api_hash || '')
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [phoneCodeHash, setPhoneCodeHash] = useState<string | null>(null)
  const [step, setStep] = useState<'creds' | 'code' | '2fa'>('creds')
  const [busy, setBusy] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (backendOnline) {
      void fetchTelegramStatus()
    }
  }, [backendOnline, fetchTelegramStatus])

  useEffect(() => {
    if (!apiId && settings.telegram_api_id) setApiId(settings.telegram_api_id)
    if (!apiHash && settings.telegram_api_hash) setApiHash(settings.telegram_api_hash)
  }, [settings.telegram_api_id, settings.telegram_api_hash, apiId, apiHash])

  const handleSendCode = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const res = await sendTelegramCode(apiId, apiHash, phone)
      if (res.authorized) {
        showToast('Telegram-аккаунт уже подключён!', 'success')
        setStep('creds')
        return
      }
      if (res.phone_code_hash) {
        setPhoneCodeHash(res.phone_code_hash)
        setStep('code')
        showToast('Код подтверждения отправлен в Telegram', 'info')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить код')
    } finally {
      setBusy(false)
    }
  }

  const handleVerify = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!phoneCodeHash) return
    setError(null)
    setBusy(true)
    try {
      const res = await verifyTelegramCode(phone, code, phoneCodeHash, step === '2fa' ? password : undefined)
      if (res.status === '2fa_required') {
        setStep('2fa')
        showToast('Введите облачный пароль (2FA) Telegram', 'info')
        return
      }
      if (res.authorized) {
        showToast('Telegram-аккаунт успешно подключён!', 'success')
        setCode('')
        setPassword('')
        setPhoneCodeHash(null)
        setStep('creds')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Неверный код подтверждения')
    } finally {
      setBusy(false)
    }
  }

  const handleLogout = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await logoutTelegram()
      setStep('creds')
      setPhoneCodeHash(null)
      setCode('')
      setPassword('')
    } finally {
      setBusy(false)
    }
  }

  const user = telegramStatus.user
  const userLabel = user
    ? [user.first_name, user.last_name].filter(Boolean).join(' ') +
      (user.username ? ` (@${user.username})` : '')
    : ''

  return (
    <div className="glass-card rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15">
            <Send className="h-5 w-5 text-cyan-400" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-white">Telegram аккаунт (Telethon)</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  !telegramStatus.telethon_available
                    ? 'bg-red-500/15 text-red-300'
                    : telegramStatus.authorized
                      ? 'bg-[#1DB954]/15 text-[#4ae07f]'
                      : 'bg-amber-500/15 text-amber-300'
                }`}
              >
                {!telegramStatus.telethon_available
                  ? 'telethon не установлен'
                  : telegramStatus.authorized
                    ? 'Подключено'
                    : 'Не подключено'}
              </span>
            </div>
            <div className="mt-0.5 text-xs text-zinc-400">
              Необходимо для скачивания всей музыки из Telegram-каналов и групп в виде плейлистов с автообновлением.
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowHelp((v) => !v)}
          className="text-[11px] font-medium text-cyan-400 hover:underline"
        >
          {showHelp ? 'Скрыть инструкцию' : 'Где взять API ID / Hash?'}
        </button>
      </div>

      <AnimatePresence>
        {showHelp && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="mt-3 overflow-hidden rounded-xl border border-cyan-500/20 bg-cyan-500/10 p-3 text-[11px] leading-relaxed text-cyan-100/90"
          >
            <ol className="list-decimal space-y-1 pl-4">
              <li>Откройте <code>https://my.telegram.org</code> и войдите по номеру телефона.</li>
              <li>Перейдите в раздел <b>API development tools</b> и создайте приложение.</li>
              <li>Скопируйте <b>App api_id</b> и <b>App api_hash</b> в поля ниже. Сессия хранится локально в <code>userData/telegram.session</code>.</li>
            </ol>
          </motion.div>
        )}
      </AnimatePresence>

      {telegramStatus.authorized ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4ae07f]" />
            <div className="text-xs text-zinc-100">
              <div className="font-semibold">{userLabel || 'Аккаунт Telegram подключён'}</div>
              <div className="text-[11px] text-zinc-400">
                Теперь можно вставлять ссылки <code>t.me/username</code> и инвайты <code>t.me/+...</code> во вкладке «Импорт по ссылке».
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleLogout()}
            className="flex items-center gap-1.5 rounded-full border border-red-400/30 bg-red-500/15 px-3 py-1.5 text-[11px] font-medium text-red-200 transition-colors hover:bg-red-500/25 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}
            <span>Выйти</span>
          </button>
        </div>
      ) : step === 'creds' ? (
        <form onSubmit={(e) => void handleSendCode(e)} className="mt-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              type="text"
              value={apiId}
              onChange={(e) => setApiId(e.target.value)}
              placeholder="API ID (число)"
              className="w-full rounded-xl border border-white/10 bg-black/35 px-3.5 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-cyan-400/40"
            />
            <input
              type="password"
              value={apiHash}
              onChange={(e) => setApiHash(e.target.value)}
              placeholder="API Hash"
              className="w-full rounded-xl border border-white/10 bg-black/35 px-3.5 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-cyan-400/40"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+7 999 123 45 67"
              className="min-w-[200px] flex-1 rounded-xl border border-white/10 bg-black/35 px-3.5 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-cyan-400/40"
            />
            <button
              type="submit"
              disabled={busy || !backendOnline || !telegramStatus.telethon_available}
              className="flex items-center gap-1.5 rounded-xl border border-cyan-400/40 bg-cyan-500/20 px-4 py-2 text-xs font-semibold text-cyan-100 transition-colors hover:bg-cyan-500/30 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              <span>Отправить код</span>
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={(e) => void handleVerify(e)} className="mt-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Код из Telegram"
              className="min-w-[160px] flex-1 rounded-xl border border-white/10 bg-black/35 px-3.5 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-cyan-400/40"
            />
            {step === '2fa' && (
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Облачный пароль (2FA)"
                className="min-w-[180px] flex-1 rounded-xl border border-white/10 bg-black/35 px-3.5 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-cyan-400/40"
              />
            )}
            <button
              type="submit"
              disabled={busy || !backendOnline}
              className="flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/20 px-4 py-2 text-xs font-semibold text-emerald-100 transition-colors hover:bg-emerald-500/30 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
              <span>Подтвердить</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setStep('creds')
                setError(null)
              }}
              className="rounded-xl border border-white/10 bg-white/[0.05] px-3 py-2 text-xs text-zinc-300 hover:bg-white/[0.1]"
            >
              Назад
            </button>
          </div>
        </form>
      )}

      {error && (
        <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}
    </div>
  )
}
