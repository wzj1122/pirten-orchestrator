import fs from 'node:fs'
import path from 'node:path'
import { app, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { AppUpdateInfo, AppUpdateProgress } from '@shared/types'
import { appLog } from '../utils/logger'

const REPO = 'wzj1122/pirten-orchestrator'
const RELEASES_URL = `https://github.com/${REPO}/releases`

let autoUpdaterInitialized = false

/** 开发模式下 Electron 的 app.getVersion() 会返回 Electron 自身版本号，因此优先读取项目 package.json。 */
export function getAppVersion(): string {
  if (app.isPackaged) {
    return app.getVersion()
  }
  const candidates = [
    path.resolve(__dirname, '../../package.json'),
    path.join(app.getAppPath(), 'package.json')
  ]
  for (const pkgPath of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: unknown }
      if (typeof parsed.version === 'string' && parsed.version.trim()) {
        return parsed.version.trim()
      }
    } catch {
      // try next candidate
    }
  }
  return app.getVersion()
}

/** 仅打包后的 Windows Setup（非 portable）与 Linux AppImage 支持应用内增量更新。 */
export function canUseAutoUpdater(): boolean {
  if (!app.isPackaged) return false
  if (process.platform === 'win32') return !process.env.PORTABLE_EXECUTABLE_DIR
  if (process.platform === 'linux') return Boolean(process.env.APPIMAGE)
  return false
}

/** 未显式配置时，当前为测试版（带 `-`）默认接收 Beta，正式版默认仅接收正式版。 */
export function resolveAllowPrerelease(setting?: boolean): boolean {
  return typeof setting === 'boolean' ? setting : getAppVersion().includes('-')
}

export function setAutoUpdaterPrerelease(allow: boolean): void {
  if (!autoUpdaterInitialized && !canUseAutoUpdater()) return
  autoUpdater.allowPrerelease = allow
}

export function initAutoUpdater(onProgress: (progress: AppUpdateProgress) => void): void {
  if (autoUpdaterInitialized || !canUseAutoUpdater()) return
  autoUpdaterInitialized = true

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = getAppVersion().includes('-')

  autoUpdater.on('checking-for-update', () => {
    onProgress({ phase: 'checking' })
  })
  autoUpdater.on('update-available', (info) => {
    appLog('INFO', 'updater', `update available: ${info.version}`)
    onProgress({ phase: 'available', version: info.version })
  })
  autoUpdater.on('update-not-available', (info) => {
    onProgress({ phase: 'not-available', version: info.version })
  })
  autoUpdater.on('download-progress', (p) => {
    onProgress({
      phase: 'downloading',
      percent: Math.round(p.percent),
      bytesPerSecond: p.bytesPerSecond,
      transferred: p.transferred,
      total: p.total
    })
  })
  autoUpdater.on('update-downloaded', (info) => {
    appLog('INFO', 'updater', `update downloaded: ${info.version}`)
    onProgress({ phase: 'downloaded', version: info.version, percent: 100 })
  })
  autoUpdater.on('error', (err) => {
    const msg = err instanceof Error ? err.message : String(err)
    appLog('ERROR', 'updater', msg)
    onProgress({ phase: 'error', message: msg })
  })
}

export async function downloadAppUpdate(options?: {
  allowPrerelease?: boolean
}): Promise<{ ok: boolean; error?: string }> {
  if (!canUseAutoUpdater()) {
    return {
      ok: false,
      error: '当前运行形态不支持应用内增量更新，请通过浏览器下载安装包。'
    }
  }
  try {
    autoUpdater.allowPrerelease = resolveAllowPrerelease(options?.allowPrerelease)
    await autoUpdater.checkForUpdates()
    await autoUpdater.downloadUpdate()
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    appLog('ERROR', 'updater', `downloadAppUpdate failed: ${msg}`)
    return { ok: false, error: msg }
  }
}

export function installAppUpdate(): void {
  if (!canUseAutoUpdater()) return
  autoUpdater.quitAndInstall(false, true)
}

interface Parsed {
  core: number[]
  pre: string[]
}

function parseVersion(v: string): Parsed {
  const m = v.trim().replace(/^v/i, '').split('+')[0]
  const [core, ...rest] = m.split('-')
  const pre = rest.join('-')
  return {
    core: core.split('.').map((n) => parseInt(n, 10) || 0),
    // 允许 beta.1 / beta1 / beta_1 几种写法
    pre: pre ? pre.split(/[._]|(?<=[a-z])(?=\d)/i).filter(Boolean) : []
  }
}

/** 返回 >0 表示 a 比 b 新（遵循 semver：正式版 > 预发布版）。 */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  for (let i = 0; i < 3; i++) {
    const d = (pa.core[i] ?? 0) - (pb.core[i] ?? 0)
    if (d !== 0) return d
  }
  if (!pa.pre.length && !pb.pre.length) return 0
  if (!pa.pre.length) return 1
  if (!pb.pre.length) return -1
  const n = Math.max(pa.pre.length, pb.pre.length)
  for (let i = 0; i < n; i++) {
    const x = pa.pre[i]
    const y = pb.pre[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const nx = /^\d+$/.test(x)
    const ny = /^\d+$/.test(y)
    if (nx && ny) {
      const d = parseInt(x, 10) - parseInt(y, 10)
      if (d !== 0) return d
    } else if (nx !== ny) {
      return nx ? -1 : 1
    } else if (x !== y) {
      return x < y ? -1 : 1
    }
  }
  return 0
}

interface GithubAsset {
  name: string
  browser_download_url: string
}
interface GithubRelease {
  tag_name: string
  name: string | null
  body: string | null
  html_url: string
  draft: boolean
  prerelease: boolean
  published_at: string | null
  assets: GithubAsset[]
}

function pickAsset(assets: GithubAsset[]): string | null {
  const find = (re: RegExp): string | null => assets.find((a) => re.test(a.name))?.browser_download_url ?? null
  if (process.platform === 'win32') return find(/Setup\.exe$/i) ?? find(/\.exe$/i)
  if (process.platform === 'linux') return find(/\.AppImage$/i)
  return null
}

export async function checkAppUpdate(options?: {
  allowPrerelease?: boolean
}): Promise<AppUpdateInfo> {
  const current = getAppVersion()
  const allowPrerelease = resolveAllowPrerelease(options?.allowPrerelease)
  const base: AppUpdateInfo = {
    currentVersion: current,
    latestVersion: null,
    hasUpdate: false,
    prerelease: false,
    releaseUrl: RELEASES_URL,
    downloadUrl: null,
    notes: '',
    error: null,
    canAutoUpdate: canUseAutoUpdater()
  }
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=10`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'pirten-orchestrator' },
      signal: AbortSignal.timeout(10_000)
    })
    if (res.status === 404) {
      return { ...base, error: '未找到发布信息（仓库可能尚未公开）' }
    }
    if (!res.ok) return { ...base, error: `GitHub 返回 HTTP ${res.status}` }
    const releases = ((await res.json()) as GithubRelease[]).filter(
      (r) => !r.draft && (allowPrerelease || !r.prerelease)
    )
    if (!releases.length) return base
    const latest = releases.reduce((best, r) => (compareVersions(r.tag_name, best.tag_name) > 0 ? r : best))
    return {
      ...base,
      latestVersion: latest.tag_name.replace(/^v/i, ''),
      hasUpdate: compareVersions(latest.tag_name, current) > 0,
      prerelease: latest.prerelease,
      releaseUrl: latest.html_url,
      downloadUrl: pickAsset(latest.assets),
      notes: (latest.body ?? '').slice(0, 2000)
    }
  } catch (err) {
    return { ...base, error: err instanceof Error ? err.message : String(err) }
  }
}

/** 仅允许打开本项目 GitHub 仓库下的链接。 */
export async function openReleaseUrl(url: string): Promise<boolean> {
  if (!url.startsWith(`https://github.com/${REPO}/`)) return false
  await shell.openExternal(url)
  return true
}
