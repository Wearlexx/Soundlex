import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Disc3, ImagePlus, Loader2, Search, Sparkles, X } from 'lucide-react'
import type { CoverSearchCandidate } from '@shared/types'
import { useAppStore } from '@renderer/store/useAppStore'
import { useImportStore } from '@renderer/store/useImportStore'
import { toMediaUrl } from '@renderer/utils/format'

export function EditTrackModal(): React.JSX.Element {
  const editingTrack = useAppStore((s) => s.editingTrack)
  const setEditingTrack = useAppStore((s) => s.setEditingTrack)
  const updateTrackMeta = useAppStore((s) => s.updateTrackMeta)
  const showToast = useAppStore((s) => s.showToast)
  const backendUrl = useImportStore((s) => s.backendUrl)
  const backendOnline = useImportStore((s) => s.backendOnline)

  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [album, setAlbum] = useState('')
  const [localCoverPath, setLocalCoverPath] = useState<string | null>(null)
  const [selectedCoverUrl, setSelectedCoverUrl] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [candidates, setCandidates] = useState<CoverSearchCandidate[]>([])
  const [isSearching, setIsSearching] = useState(false)
  const [isAiEnriching, setIsAiEnriching] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const refreshTracks = useAppStore((s) => s.refreshTracks)

  useEffect(() => {
    if (!editingTrack) return
    setTitle(editingTrack.title)
    setArtist(editingTrack.artist)
    setAlbum(editingTrack.album)
    setLocalCoverPath(null)
    setSelectedCoverUrl(null)
    setCandidates([])
    const artistPart =
      editingTrack.artist && editingTrack.artist !== 'Unknown Artist'
        ? `${editingTrack.artist} `
        : ''
    setSearchQuery(`${artistPart}${editingTrack.title}`.trim())
  }, [editingTrack])

  useEffect(() => {
    if (!editingTrack) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !isSaving) {
        setEditingTrack(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [editingTrack, isSaving, setEditingTrack])

  const previewUrl =
    selectedCoverUrl ||
    toMediaUrl(localCoverPath) ||
    toMediaUrl(editingTrack?.cover_path) ||
    editingTrack?.public_cover_url ||
    null

  const handlePickLocalCover = async (): Promise<void> => {
    const selected = await window.api.dialog.selectImage()
    if (!selected) return
    setLocalCoverPath(selected)
    setSelectedCoverUrl(null)
  }

  const handleSearchCovers = async (): Promise<void> => {
    const q = searchQuery.trim()
    if (!q) return
    if (!backendOnline) {
      showToast('Бэкенд недоступен — поиск обложек в iTunes невозможен', 'error')
      return
    }
    setIsSearching(true)
    try {
      const res = await fetch(
        `${backendUrl}/api/covers/search?q=${encodeURIComponent(q)}&limit=6`
      )
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`)
      }
      const data = (await res.json()) as { items?: CoverSearchCandidate[] }
      const list = Array.isArray(data.items) ? data.items : []
      setCandidates(list)
      if (list.length === 0) {
        showToast('Подходящих обложек не найдено', 'info')
      }
    } catch {
      showToast('Не удалось выполнить поиск обложек в iTunes', 'error')
    } finally {
      setIsSearching(false)
    }
  }

  const handleAiEnrich = async (): Promise<void> => {
    if (!editingTrack || isAiEnriching) return
    if (!backendOnline) {
      showToast('Бэкенд недоступен — AI-подбор невозможен', 'error')
      return
    }
    setIsAiEnriching(true)
    try {
      const res = await fetch(`${backendUrl}/api/tracks/${editingTrack.id}/ai-tags`, {
        method: 'POST'
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as {
        track?: { title: string; artist: string; album: string; public_cover_url?: string | null }
        genre?: string
        matched?: boolean
      }
      if (data.track) {
        setTitle(data.track.title)
        setArtist(data.track.artist)
        setAlbum(data.track.album)
        if (data.track.public_cover_url) setSelectedCoverUrl(data.track.public_cover_url)
        await refreshTracks()
        const genreNote = data.genre ? ` • Жанр: ${data.genre}` : ''
        showToast(
          data.matched
            ? `AI подобрал теги и обложку${genreNote}`
            : `Название очищено от мусора${genreNote}`,
          'success'
        )
      }
    } catch {
      showToast('Не удалось выполнить AI-подбор тегов', 'error')
    } finally {
      setIsAiEnriching(false)
    }
  }

  const handleSave = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!editingTrack || isSaving) return
    const cleanTitle = title.trim()
    if (!cleanTitle) {
      showToast('Название трека не может быть пустым', 'error')
      return
    }

    setIsSaving(true)
    try {
      await updateTrackMeta(editingTrack.id, {
        title: cleanTitle,
        artist: artist.trim() || 'Unknown Artist',
        album: album.trim() || 'Unknown Album',
        coverFilePath: localCoverPath,
        coverUrl: selectedCoverUrl
      })
      setEditingTrack(null)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Ошибка сохранения тегов', 'error')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <AnimatePresence>
      {editingTrack && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={() => {
            if (!isSaving) setEditingTrack(null)
          }}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
        >
          <motion.form
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            onSubmit={(e) => void handleSave(e)}
            onClick={(e) => e.stopPropagation()}
            className="glass-panel w-full max-w-xl overflow-hidden rounded-3xl border border-white/12 p-6 shadow-2xl"
          >
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-white">Редактирование тегов</h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  Изменения сохраняются в SQLite и записываются в ID3 / MP4 / FLAC теги файла.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTrack(null)}
                disabled={isSaving}
                aria-label="Закрыть"
                className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-col gap-5 sm:flex-row">
              {/* Cover preview & local picker */}
              <div className="flex shrink-0 flex-col items-center gap-2.5">
                <div className="relative h-32 w-32 overflow-hidden rounded-2xl border border-white/12 bg-zinc-900 shadow-lg">
                  {previewUrl ? (
                    <img
                      src={previewUrl}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-zinc-800 to-zinc-900">
                      <Disc3 className="h-10 w-10 text-zinc-500" />
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handlePickLocalCover()}
                  className="flex w-32 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.06] px-2.5 py-2 text-[11px] font-medium text-zinc-200 transition-colors hover:bg-white/[0.12]"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  <span>Своя обложка</span>
                </button>
                <button
                  type="button"
                  disabled={isAiEnriching}
                  onClick={() => void handleAiEnrich()}
                  className="flex w-32 items-center justify-center gap-1.5 rounded-xl border border-violet-400/35 bg-gradient-to-r from-violet-500/25 to-fuchsia-500/20 px-2.5 py-2 text-[11px] font-semibold text-violet-100 shadow-[0_0_14px_rgba(139,92,246,0.2)] transition-all hover:from-violet-500/35 hover:to-fuchsia-500/30 disabled:opacity-50"
                >
                  {isAiEnriching ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                  )}
                  <span>{isAiEnriching ? 'Подбор...' : 'AI в 1 клик'}</span>
                </button>
              </div>

              {/* Fields */}
              <div className="flex min-w-0 flex-1 flex-col gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-300">
                    Название трека
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Название"
                    className="w-full rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-white/30"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-300">
                    Исполнитель
                  </label>
                  <input
                    type="text"
                    value={artist}
                    onChange={(e) => setArtist(e.target.value)}
                    placeholder="Исполнитель"
                    className="w-full rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-white/30"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-300">
                    Альбом
                  </label>
                  <input
                    type="text"
                    value={album}
                    onChange={(e) => setAlbum(e.target.value)}
                    placeholder="Альбом"
                    className="w-full rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-white/30"
                  />
                </div>
              </div>
            </div>

            {/* iTunes cover search */}
            <div className="mt-5 rounded-2xl border border-white/[0.08] bg-black/25 p-3.5">
              <div className="mb-2 flex items-center gap-2">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void handleSearchCovers()
                    }
                  }}
                  placeholder="Поиск обложки в iTunes..."
                  className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-1.5 text-xs text-white placeholder-zinc-500 outline-none focus:border-white/30"
                />
                <button
                  type="button"
                  onClick={() => void handleSearchCovers()}
                  disabled={isSearching || !backendOnline}
                  className="flex shrink-0 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.08] px-3 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/[0.15] disabled:opacity-50"
                >
                  {isSearching ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Search className="h-3.5 w-3.5" />
                  )}
                  <span>Найти обложку</span>
                </button>
              </div>

              {candidates.length > 0 && (
                <div className="mt-2.5 grid grid-cols-6 gap-2">
                  {candidates.map((item) => {
                    const active = selectedCoverUrl === item.artworkUrl
                    return (
                      <button
                        key={item.artworkUrl}
                        type="button"
                        onClick={() => {
                          setSelectedCoverUrl(item.artworkUrl)
                          setLocalCoverPath(null)
                        }}
                        title={`${item.artist} — ${item.title}`}
                        className={`group relative aspect-square overflow-hidden rounded-lg border-2 transition-all ${
                          active
                            ? 'scale-[1.03] border-[#1DB954] shadow-[0_0_12px_rgba(29,185,84,0.45)]'
                            : 'border-white/10 hover:border-white/40'
                        }`}
                      >
                        <img
                          src={item.previewUrl || item.artworkUrl}
                          alt={item.title}
                          className="h-full w-full object-cover"
                        />
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingTrack(null)}
                disabled={isSaving}
                className="rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2 text-xs font-medium text-zinc-300 transition-colors hover:bg-white/[0.1] hover:text-white disabled:opacity-50"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="ambient-transition flex items-center gap-1.5 rounded-xl px-5 py-2 text-xs font-semibold text-black shadow-lg transition-transform hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
                style={{
                  backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                }}
              >
                {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{isSaving ? 'Сохранение...' : 'Сохранить'}</span>
              </button>
            </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
