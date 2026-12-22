import { app } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import net from 'net'
import path from 'path'
import { getDbPath } from './db'

const DEFAULT_PORT = 18473
let backendProcess: ChildProcess | null = null
let backendPort = DEFAULT_PORT
let backendUrl = `http://127.0.0.1:${DEFAULT_PORT}`

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.once('listening', () => {
      server.close(() => resolve(true))
    })
    server.listen(port, '127.0.0.1')
  })
}

async function pickPort(preferred: number): Promise<number> {
  if (await isPortFree(preferred)) return preferred
  return new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const chosen = typeof address === 'object' && address ? address.port : preferred
      server.close(() => resolve(chosen))
    })
  })
}

function resolveBackendDir(): string {
  if (app.isPackaged) {
    const packaged = path.join(process.resourcesPath, 'backend')
    if (fs.existsSync(packaged)) return packaged
  }
  return path.resolve(app.getAppPath(), 'backend')
}

function resolvePythonExecutable(backendDir: string): string {
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(backendDir, '.venv', 'Scripts', 'python.exe'),
          path.join(backendDir, 'venv', 'Scripts', 'python.exe'),
          'python'
        ]
      : [
          path.join(backendDir, '.venv', 'bin', 'python'),
          path.join(backendDir, 'venv', 'bin', 'python'),
          'python3',
          'python'
        ]

  for (const candidate of candidates) {
    if (!candidate.includes(path.sep) || fs.existsSync(candidate)) {
      return candidate
    }
  }
  return process.platform === 'win32' ? 'python' : 'python3'
}

export function getBackendUrl(): string {
  return backendUrl
}

export async function startPythonBackend(): Promise<string> {
  if (backendProcess && !backendProcess.killed) {
    return backendUrl
  }

  const backendDir = resolveBackendDir()
  const mainPy = path.join(backendDir, 'main.py')
  if (!fs.existsSync(mainPy)) {
    console.warn(`Python backend not found at ${mainPy}`)
    return backendUrl
  }

  backendPort = await pickPort(DEFAULT_PORT)
  backendUrl = `http://127.0.0.1:${backendPort}`
  const pythonExe = resolvePythonExecutable(backendDir)

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    SOUNDLEX_USER_DATA: app.getPath('userData'),
    SOUNDLEX_DB_PATH: getDbPath(),
    SOUNDLEX_PORT: String(backendPort),
    SOUNDWAVE_USER_DATA: app.getPath('userData'),
    SOUNDWAVE_DB_PATH: getDbPath(),
    SOUNDWAVE_PORT: String(backendPort)
  }

  backendProcess = spawn(
    pythonExe,
    ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', String(backendPort)],
    {
      cwd: backendDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    }
  )

  backendProcess.stdout?.on('data', (chunk) => {
    const text = String(chunk).trim()
    if (text) console.log(`[backend] ${text}`)
  })

  backendProcess.stderr?.on('data', (chunk) => {
    const text = String(chunk).trim()
    if (text) console.warn(`[backend] ${text}`)
  })

  backendProcess.once('exit', (code) => {
    console.log(`[backend] exited with code ${code ?? 'null'}`)
    backendProcess = null
  })

  backendProcess.once('error', (err) => {
    console.error('[backend] failed to start:', err)
    backendProcess = null
  })

  return backendUrl
}

export function stopPythonBackend(): void {
  const proc = backendProcess
  backendProcess = null
  if (!proc || !proc.pid) return

  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true
      })
    } catch {
      try {
        proc.kill()
      } catch {
        // Ignore
      }
    }
  } else {
    try {
      proc.kill('SIGTERM')
    } catch {
      // Ignore
    }
  }
}
