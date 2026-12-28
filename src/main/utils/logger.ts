import fs from 'node:fs'
import path from 'node:path'

export type LogLevel = 'INFO' | 'WARN' | 'ERROR'

const MAX_LOG_BYTES = 5 * 1024 * 1024

let logsDir = ''
let logFilePath = ''
let initialized = false

/**
 * Redacts API keys, bearer tokens, GitHub tokens, and JSON credential fields
 * before anything is written to disk.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/\bsk-[A-Za-z0-9_-]{12,}/g, 'sk-[REDACTED]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{16,}/g, 'gh*_[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]{12,}/gi, 'Bearer [REDACTED]')
    .replace(
      /"(apiKey|api_key|token|authToken|refreshToken|password|secret)"\s*:\s*"[^"]+"/gi,
      '"$1":"[REDACTED]"'
    )
}

function formatArgs(args: unknown[]): string {
  return args
    .map((a) => {
      if (a instanceof Error) return a.stack || a.message
      if (typeof a === 'string') return a
      try {
        return JSON.stringify(a)
      } catch {
        return String(a)
      }
    })
    .join(' ')
}

function rotateIfNeeded(targetPath: string, maxBytes: number): void {
  try {
    const stat = fs.statSync(targetPath)
    if (stat.size >= maxBytes) {
      const backup = `${targetPath}.1`
      if (fs.existsSync(backup)) fs.rmSync(backup, { force: true })
      fs.renameSync(targetPath, backup)
    }
  } catch {
    // file does not exist yet or cannot be stat'd
  }
}

export function getLogsDir(): string {
  return logsDir
}

export function getLogFilePath(): string {
  return logFilePath
}

export function appLog(
  level: LogLevel,
  scope: string,
  message: string,
  opts?: { filePath?: string; maxBytes?: number }
): void {
  const target = opts?.filePath ?? logFilePath
  if (!target) return
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    rotateIfNeeded(target, opts?.maxBytes ?? MAX_LOG_BYTES)
    const line = `[${new Date().toISOString()}] [${level}] [${scope}] ${redactSecrets(message)}\n`
    fs.appendFileSync(target, line, 'utf8')
  } catch {
    // never crash the app due to logging errors
  }
}

export function initAppLogger(
  userDataDir: string,
  meta?: { appVersion?: string }
): string {
  logsDir = path.join(userDataDir, 'logs')
  logFilePath = path.join(logsDir, 'app.log')
  try {
    fs.mkdirSync(logsDir, { recursive: true })
  } catch {
    // ignore
  }

  appLog(
    'INFO',
    'startup',
    `version=${meta?.appVersion ?? 'unknown'} platform=${process.platform} arch=${process.arch} electron=${process.versions.electron ?? 'n/a'} node=${process.version} userData=${userDataDir}`
  )

  if (!initialized) {
    initialized = true
    const origWarn = console.warn.bind(console)
    const origError = console.error.bind(console)

    console.warn = (...args: unknown[]) => {
      appLog('WARN', 'console', formatArgs(args))
      origWarn(...args)
    }
    console.error = (...args: unknown[]) => {
      appLog('ERROR', 'console', formatArgs(args))
      origError(...args)
    }

    process.on('uncaughtException', (err) => {
      appLog('ERROR', 'uncaughtException', err.stack || err.message)
    })
    process.on('unhandledRejection', (reason) => {
      const msg = reason instanceof Error ? reason.stack || reason.message : String(reason)
      appLog('ERROR', 'unhandledRejection', msg)
    })
  }

  return logsDir
}
