import http, { type Server } from 'http'
import { shell, type BrowserWindow } from 'electron'
import type { OAuthCallbackResult } from '@shared/types'

export const OAUTH_CALLBACK_PORT = 49321
export const OAUTH_REDIRECT_URL = `http://127.0.0.1:${OAUTH_CALLBACK_PORT}/auth/callback`
const OAUTH_TIMEOUT_MS = 5 * 60 * 1000

let activeServer: Server | null = null
let activeTimer: ReturnType<typeof setTimeout> | null = null
let activeFinish: ((result: OAuthCallbackResult) => void) | null = null

function focusMainWindow(getWindow: () => BrowserWindow | null): void {
  const win = getWindow()
  if (!win || win.isDestroyed()) return
  if (!win.isVisible()) win.show()
  if (win.isMinimized()) win.restore()
  win.focus()
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function renderCallbackPage(options: { ok: boolean; title: string; subtitle: string; script?: string }): string {
  const accent = options.ok ? '#34d399' : '#f87171'
  const icon = options.ok ? '✓' : '!'
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Soundlex — Авторизация</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: radial-gradient(circle at 20% 20%, rgba(124,92,255,0.22), transparent 55%),
                  radial-gradient(circle at 80% 80%, rgba(29,185,84,0.16), transparent 55%),
                  #090b10;
      color: #f4f4f5;
      padding: 20px;
    }
    .card {
      width: 100%;
      max-width: 420px;
      background: rgba(20, 22, 32, 0.85);
      backdrop-filter: blur(20px);
      border: 1px solid rgba(255,255,255,0.12);
      border-radius: 24px;
      padding: 36px 28px;
      text-align: center;
      box-shadow: 0 24px 80px rgba(0,0,0,0.55);
    }
    .badge {
      width: 58px;
      height: 58px;
      margin: 0 auto 18px;
      border-radius: 18px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 28px;
      font-weight: 700;
      color: ${accent};
      background: ${options.ok ? 'rgba(52,211,153,0.14)' : 'rgba(248,113,113,0.14)'};
      border: 1px solid ${options.ok ? 'rgba(52,211,153,0.35)' : 'rgba(248,113,113,0.35)'};
    }
    h1 { margin: 0 0 8px; font-size: 20px; font-weight: 700; }
    p { margin: 0; font-size: 13px; color: #a1a1aa; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${icon}</div>
    <h1 id="t">${escapeHtml(options.title)}</h1>
    <p id="s">${escapeHtml(options.subtitle)}</p>
  </div>
  ${options.script ? `<script>${options.script}</script>` : ''}
</body>
</html>`
}

export function cancelOAuthLoopback(): void {
  if (activeTimer) {
    clearTimeout(activeTimer)
    activeTimer = null
  }
  const finish = activeFinish
  activeFinish = null
  const server = activeServer
  activeServer = null
  if (server) {
    try {
      server.close()
    } catch {
      // Ignore
    }
  }
  if (finish) {
    finish({ ok: false, cancelled: true })
  }
}

export function startOAuthLoopback(
  authUrl: string,
  getWindow: () => BrowserWindow | null
): Promise<OAuthCallbackResult> {
  // Validate protocol before opening external browser
  try {
    const parsed = new URL(authUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return Promise.resolve({ ok: false, error: 'Недопустимая ссылка авторизации' })
    }
  } catch {
    return Promise.resolve({ ok: false, error: 'Некорректная ссылка авторизации' })
  }

  cancelOAuthLoopback()

  return new Promise<OAuthCallbackResult>((resolve) => {
    let settled = false

    const finish = (result: OAuthCallbackResult): void => {
      if (settled) return
      settled = true
      if (activeTimer) {
        clearTimeout(activeTimer)
        activeTimer = null
      }
      if (activeFinish === finish) activeFinish = null
      if (activeServer) {
        const srv = activeServer
        activeServer = null
        setTimeout(() => {
          try {
            srv.close()
          } catch {
            // Ignore
          }
        }, 250)
      }
      resolve(result)
    }

    activeFinish = finish

    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url ?? '/', `http://127.0.0.1:${OAUTH_CALLBACK_PORT}`)

      if (req.method === 'POST' && reqUrl.pathname === '/auth/fragment') {
        let body = ''
        req.on('data', (chunk) => {
          body += chunk
          if (body.length > 32768) req.destroy()
        })
        req.on('end', () => {
          try {
            const payload = JSON.parse(body || '{}') as {
              access_token?: string
              refresh_token?: string
              error?: string
              error_description?: string
            }
            const err = payload.error_description || payload.error
            if (err) {
              res.writeHead(200, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ ok: false }))
              focusMainWindow(getWindow)
              finish({ ok: false, error: err })
              return
            }
            if (payload.access_token) {
              res.writeHead(200, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ ok: true }))
              focusMainWindow(getWindow)
              finish({
                ok: true,
                accessToken: payload.access_token,
                refreshToken: payload.refresh_token
              })
              return
            }
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ ok: false }))
            finish({ ok: false, error: 'Ответ авторизации не содержит токен' })
          } catch {
            res.writeHead(400, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ ok: false }))
          }
        })
        return
      }

      if (req.method === 'GET' && reqUrl.pathname === '/auth/callback') {
        const sp = reqUrl.searchParams
        const code = sp.get('code') ?? undefined
        const tokenHash = sp.get('token_hash') ?? undefined
        const linked = sp.get('linked') === '1'
        const provider = sp.get('provider') ?? undefined
        const mode = sp.get('mode') === 'link' ? 'link' : sp.get('mode') === 'login' ? 'login' : undefined
        const label = sp.get('label') ?? undefined
        const errMsg = sp.get('error_description') || sp.get('error') || undefined

        if (errMsg) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(
            renderCallbackPage({
              ok: false,
              title: 'Не удалось выполнить вход',
              subtitle: errMsg
            })
          )
          focusMainWindow(getWindow)
          finish({ ok: false, provider, mode, error: errMsg })
          return
        }

        if (code || tokenHash || linked) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(
            renderCallbackPage({
              ok: true,
              title: linked ? 'Аккаунт привязан!' : 'Готово! Вход выполнен',
              subtitle: 'Можно закрыть эту вкладку и вернуться в Soundlex.',
              script: 'setTimeout(function(){ try { window.close(); } catch(e){} }, 1200);'
            })
          )
          focusMainWindow(getWindow)
          finish({ ok: true, provider, mode, code, tokenHash, linked, label })
          return
        }

        // Implicit flow fallback: read hash fragment in browser and POST to /auth/fragment
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(
          renderCallbackPage({
            ok: true,
            title: 'Завершаем вход...',
            subtitle: 'Передаём сессию обратно в Soundlex.',
            script: `
              (async function () {
                const h = new URLSearchParams(window.location.hash.replace(/^#/, ''));
                const payload = {
                  access_token: h.get('access_token'),
                  refresh_token: h.get('refresh_token'),
                  error: h.get('error'),
                  error_description: h.get('error_description')
                };
                try {
                  await fetch('/auth/fragment', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                  });
                } catch (e) {}
                if (payload.error || payload.error_description) {
                  document.getElementById('t').textContent = 'Не удалось выполнить вход';
                  document.getElementById('s').textContent = payload.error_description || payload.error;
                } else {
                  document.getElementById('t').textContent = 'Готово! Вход выполнен';
                  document.getElementById('s').textContent = 'Можно закрыть эту вкладку и вернуться в Soundlex.';
                  setTimeout(function(){ try { window.close(); } catch(e){} }, 1000);
                }
              })();
            `
          })
        )
        return
      }

      res.writeHead(404)
      res.end('Not found')
    })

    server.on('error', (err) => {
      finish({
        ok: false,
        error: `Не удалось открыть локальный порт ${OAUTH_CALLBACK_PORT}: ${err.message}`
      })
    })

    activeServer = server

    server.listen(OAUTH_CALLBACK_PORT, '127.0.0.1', () => {
      activeTimer = setTimeout(() => {
        finish({ ok: false, error: 'Время ожидания авторизации истекло (5 минут)' })
      }, OAUTH_TIMEOUT_MS)

      shell.openExternal(authUrl).catch((err) => {
        finish({
          ok: false,
          error: `Не удалось открыть браузер: ${err instanceof Error ? err.message : String(err)}`
        })
      })
    })
  })
}
