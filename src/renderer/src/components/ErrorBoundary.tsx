import React from 'react'

interface ErrorBoundaryState {
  error: Error | null
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[Soundlex] UI crashed:', error, info.componentStack)
  }

  private buildReport(): string {
    const { error } = this.state
    return [
      `Soundlex UI error`,
      `Message: ${error?.message ?? 'unknown'}`,
      `Stack: ${error?.stack ?? 'n/a'}`,
      `UserAgent: ${navigator.userAgent}`,
      `Screen: ${window.screen.width}x${window.screen.height} @${window.devicePixelRatio}x`
    ].join('\n')
  }

  render(): React.ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center gap-4 bg-[#07080d] p-8 text-center text-zinc-100">
        <div className="text-lg font-bold">Что-то пошло не так в интерфейсе</div>
        <div className="max-w-xl rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 font-mono text-xs break-words text-red-200">
          {this.state.error.message}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-full bg-white px-5 py-2 text-xs font-bold text-black hover:scale-[1.03]"
          >
            Перезагрузить интерфейс
          </button>
          <button
            type="button"
            onClick={() => void navigator.clipboard.writeText(this.buildReport())}
            className="rounded-full border border-white/20 bg-white/10 px-5 py-2 text-xs font-semibold text-white hover:bg-white/20"
          >
            Скопировать ошибку
          </button>
        </div>
      </div>
    )
  }
}
