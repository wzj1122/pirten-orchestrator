import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type { MirrorProbeResult, MirrorSpeedTestResult } from '@shared/types'

const execFileAsync = promisify(execFile)

export interface MirrorEntry {
  id: string
  name: string
  url: string
}

export const NPM_REGISTRY_MIRRORS: MirrorEntry[] = [
  { id: 'npmmirror', name: 'npmmirror（国内镜像）', url: 'https://registry.npmmirror.com' },
  { id: 'tencent', name: '腾讯云镜像', url: 'https://mirrors.cloud.tencent.com/npm' },
  { id: 'huawei', name: '华为云镜像', url: 'https://repo.huaweicloud.com/repository/npm' },
  { id: 'official', name: 'npm 官方源', url: 'https://registry.npmjs.org' }
]

export const NODE_DIST_MIRRORS: MirrorEntry[] = [
  { id: 'npmmirror', name: 'npmmirror 国内镜像', url: 'https://npmmirror.com/mirrors/node' },
  { id: 'tuna', name: '清华 TUNA 镜像', url: 'https://mirrors.tuna.tsinghua.edu.cn/nodejs-release' },
  { id: 'ustc', name: '中科大 USTC 镜像', url: 'https://mirrors.ustc.edu.cn/node' },
  { id: 'official', name: 'Node.js 官方源', url: 'https://nodejs.org/dist' }
]

const FALLBACK_NODE_24_VERSION = 'v24.22.3'

let managedRuntimeRoot = path.join(os.homedir(), '.pirten-orchestrator', 'runtime')

export function setManagedRuntimeRoot(dir: string): void {
  managedRuntimeRoot = path.resolve(dir)
}

export function getManagedRuntimeRoot(): string {
  return managedRuntimeRoot
}

export function getManagedNodeDir(): string {
  return path.join(managedRuntimeRoot, 'node', 'current')
}

export function getManagedNpmPrefix(): string {
  return path.join(managedRuntimeRoot, 'npm-global')
}

export function getManagedNodeExecutable(): string {
  return process.platform === 'win32'
    ? path.join(getManagedNodeDir(), 'node.exe')
    : path.join(getManagedNodeDir(), 'bin', 'node')
}

export function getManagedNpmExecutable(): string {
  return process.platform === 'win32'
    ? path.join(getManagedNodeDir(), 'npm.cmd')
    : path.join(getManagedNodeDir(), 'bin', 'npm')
}

/**
 * Returns existing bin directories for the app-managed portable Node.js 24 runtime
 * and its isolated global npm prefix.
 */
export function getManagedRuntimeBinDirs(): string[] {
  const candidates =
    process.platform === 'win32'
      ? [getManagedNodeDir(), getManagedNpmPrefix()]
      : [
          path.join(getManagedNodeDir(), 'bin'),
          path.join(getManagedNpmPrefix(), 'bin')
        ]
  return candidates.filter((d) => fs.existsSync(d))
}

/**
 * Prepends managed runtime bin dirs to `process.env.PATH` (idempotent).
 */
export function prependManagedRuntimeToProcessPath(): void {
  const dirs = getManagedRuntimeBinDirs()
  if (dirs.length === 0) return
  const sep = process.platform === 'win32' ? ';' : ':'
  const existing = (process.env.PATH ?? '').split(sep).filter(Boolean)
  const merged = Array.from(new Set([...dirs, ...existing]))
  process.env.PATH = merged.join(sep)
}

export function sortMirrorResults(results: MirrorProbeResult[]): MirrorProbeResult[] {
  return [...results].sort((a, b) => {
    if (a.ok !== b.ok) return a.ok ? -1 : 1
    if (a.latencyMs === null && b.latencyMs === null) return 0
    if (a.latencyMs === null) return 1
    if (b.latencyMs === null) return -1
    return a.latencyMs - b.latencyMs
  })
}

async function probeSingleNpmRegistry(
  mirror: MirrorEntry,
  timeoutMs: number
): Promise<MirrorProbeResult> {
  const targetUrl = `${mirror.url.replace(/\/+$/, '')}/@openai%2fcodex`
  const start = Date.now()
  try {
    const res = await fetch(targetUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.npm.install-v1+json',
        'User-Agent': 'pirten-orchestrator-probe/1.0'
      },
      signal: AbortSignal.timeout(timeoutMs)
    })
    // Consume/abort body immediately so socket is freed quickly
    void res.body?.cancel().catch(() => {})
    if (!res.ok) {
      return {
        id: mirror.id,
        name: mirror.name,
        url: mirror.url,
        ok: false,
        latencyMs: null,
        error: `HTTP ${res.status}`
      }
    }
    return {
      id: mirror.id,
      name: mirror.name,
      url: mirror.url,
      ok: true,
      latencyMs: Date.now() - start
    }
  } catch (err) {
    return {
      id: mirror.id,
      name: mirror.name,
      url: mirror.url,
      ok: false,
      latencyMs: null,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

async function probeSingleNodeMirror(
  mirror: MirrorEntry,
  timeoutMs: number
): Promise<MirrorProbeResult> {
  const targetUrl = `${mirror.url.replace(/\/+$/, '')}/index.json`
  const start = Date.now()
  try {
    let res = await fetch(targetUrl, {
      method: 'HEAD',
      signal: AbortSignal.timeout(timeoutMs)
    })
    if (res.status === 405 || res.status === 403) {
      res = await fetch(targetUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs)
      })
      void res.body?.cancel().catch(() => {})
    }
    if (!res.ok) {
      return {
        id: mirror.id,
        name: mirror.name,
        url: mirror.url,
        ok: false,
        latencyMs: null,
        error: `HTTP ${res.status}`
      }
    }
    return {
      id: mirror.id,
      name: mirror.name,
      url: mirror.url,
      ok: true,
      latencyMs: Date.now() - start
    }
  } catch (err) {
    return {
      id: mirror.id,
      name: mirror.name,
      url: mirror.url,
      ok: false,
      latencyMs: null,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function probeNpmRegistries(timeoutMs = 4500): Promise<MirrorProbeResult[]> {
  const results = await Promise.all(
    NPM_REGISTRY_MIRRORS.map((m) => probeSingleNpmRegistry(m, timeoutMs))
  )
  return sortMirrorResults(results)
}

export async function probeNodeMirrors(timeoutMs = 4500): Promise<MirrorProbeResult[]> {
  const results = await Promise.all(
    NODE_DIST_MIRRORS.map((m) => probeSingleNodeMirror(m, timeoutMs))
  )
  return sortMirrorResults(results)
}

export async function probeAllMirrors(timeoutMs = 4500): Promise<MirrorSpeedTestResult> {
  const [npmRegistries, nodeMirrors] = await Promise.all([
    probeNpmRegistries(timeoutMs),
    probeNodeMirrors(timeoutMs)
  ])
  return {
    npmRegistries,
    nodeMirrors,
    recommendedNpmRegistry: npmRegistries.find((m) => m.ok)?.url ?? null,
    recommendedNodeMirror: nodeMirrors.find((m) => m.ok)?.url ?? null,
    testedAt: Date.now()
  }
}

export function buildNodeArchiveName(
  version: string,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): { fileName: string; ext: 'tar.gz' | 'zip' } {
  const normalizedVersion = version.startsWith('v') ? version : `v${version}`
  const nodeArch = arch === 'arm64' ? 'arm64' : 'x64'
  if (platform === 'win32') {
    return {
      fileName: `node-${normalizedVersion}-win-${nodeArch}.zip`,
      ext: 'zip'
    }
  }
  const osPart = platform === 'darwin' ? 'darwin' : 'linux'
  return {
    fileName: `node-${normalizedVersion}-${osPart}-${nodeArch}.tar.gz`,
    ext: 'tar.gz'
  }
}

async function resolveLatestNode24Version(mirrorBaseUrl: string): Promise<string> {
  try {
    const res = await fetch(`${mirrorBaseUrl.replace(/\/+$/, '')}/index.json`, {
      signal: AbortSignal.timeout(8_000)
    })
    if (!res.ok) return FALLBACK_NODE_24_VERSION
    const list = (await res.json()) as Array<{ version?: string; lts?: string | false }>
    if (!Array.isArray(list)) return FALLBACK_NODE_24_VERSION
    const v24Lts = list.find((item) => item.version?.startsWith('v24.') && item.lts)
    if (v24Lts?.version) return v24Lts.version
    const v24Any = list.find((item) => item.version?.startsWith('v24.'))
    if (v24Any?.version) return v24Any.version
    return FALLBACK_NODE_24_VERSION
  } catch {
    return FALLBACK_NODE_24_VERSION
  }
}

async function downloadFileWithProgress(
  url: string,
  destPath: string,
  onLog: (chunk: string) => void
): Promise<void> {
  const res = await fetch(url, { signal: AbortSignal.timeout(180_000) })
  if (!res.ok || !res.body) {
    throw new Error(`下载失败：HTTP ${res.status} (${url})`)
  }
  const totalBytes = Number(res.headers.get('content-length') ?? 0)
  const fileStream = fs.createWriteStream(destPath)
  const reader = res.body.getReader()
  let receivedBytes = 0
  let lastReportAt = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        receivedBytes += value.byteLength
        if (!fileStream.write(value)) {
          await new Promise<void>((resolve) => fileStream.once('drain', () => resolve()))
        }
        const now = Date.now()
        if (now - lastReportAt >= 900) {
          lastReportAt = now
          const mb = (receivedBytes / 1024 / 1024).toFixed(1)
          if (totalBytes > 0) {
            const pct = Math.min(100, Math.round((receivedBytes / totalBytes) * 100))
            const totalMb = (totalBytes / 1024 / 1024).toFixed(1)
            onLog(`  正在下载 Node.js：${mb} / ${totalMb} MB (${pct}%)\n`)
          } else {
            onLog(`  正在下载 Node.js：${mb} MB\n`)
          }
        }
      }
    }
    await new Promise<void>((resolve, reject) => {
      fileStream.end(() => resolve())
      fileStream.on('error', reject)
    })
  } catch (err) {
    fileStream.destroy()
    fs.rmSync(destPath, { force: true })
    throw err
  }
}

async function extractArchive(
  archivePath: string,
  ext: 'tar.gz' | 'zip',
  extractDir: string
): Promise<void> {
  fs.mkdirSync(extractDir, { recursive: true })
  if (ext === 'tar.gz') {
    await execFileAsync('tar', ['-xzf', archivePath, '-C', extractDir], {
      windowsHide: true,
      timeout: 120_000
    })
  } else {
    const script = `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`
    await execFileAsync('powershell.exe', ['-NoProfile', '-Command', script], {
      windowsHide: true,
      timeout: 120_000
    })
  }
}

export interface ManagedNodeResult {
  ok: boolean
  nodePath: string | null
  npmPath: string | null
  version: string | null
  mirrorUsed: string | null
  error?: string
}

/**
 * Automatically downloads and sets up a self-contained portable Node.js 24 LTS runtime
 * inside `<userData>/runtime/node/current` using the fastest reachable mirror.
 */
export async function ensureManagedNodeRuntime(
  onLog: (chunk: string) => void,
  preferredNodeMirror?: string
): Promise<ManagedNodeResult> {
  const existingNode = getManagedNodeExecutable()
  if (fs.existsSync(existingNode)) {
    try {
      const { stdout } = await execFileAsync(existingNode, ['--version'], {
        timeout: 8_000,
        windowsHide: true
      })
      const ver = stdout.toString().trim()
      if (ver) {
        prependManagedRuntimeToProcessPath()
        return {
          ok: true,
          nodePath: existingNode,
          npmPath: getManagedNpmExecutable(),
          version: ver,
          mirrorUsed: null
        }
      }
    } catch {
      // Corrupted managed runtime, fall through to re-download
    }
  }

  onLog('[INFO] 未检测到可用的 Node.js 24+ / npm，正在测速并自动下载内置便携版 Node.js 24 LTS…\n')
  const probed = await probeNodeMirrors()
  for (const m of probed) {
    onLog(`  测速 ${m.name}：${m.ok ? `${m.latencyMs}ms` : `不可达 (${m.error ?? 'error'})`}\n`)
  }

  const orderedUrls: string[] = []
  if (preferredNodeMirror?.trim()) {
    orderedUrls.push(preferredNodeMirror.trim().replace(/\/+$/, ''))
  }
  for (const m of probed) {
    const clean = m.url.replace(/\/+$/, '')
    if (m.ok && !orderedUrls.includes(clean)) orderedUrls.push(clean)
  }
  // Ensure official source is always last resort
  const officialClean = 'https://nodejs.org/dist'
  if (!orderedUrls.includes(officialClean)) orderedUrls.push(officialClean)

  const downloadsDir = path.join(managedRuntimeRoot, 'downloads')
  const extractBase = path.join(managedRuntimeRoot, 'node')
  fs.mkdirSync(downloadsDir, { recursive: true })
  fs.mkdirSync(extractBase, { recursive: true })

  let lastError = '所有 Node.js 镜像源均下载失败'

  for (const mirrorUrl of orderedUrls) {
    let archivePath: string | null = null
    let tempExtractDir: string | null = null
    try {
      const version = await resolveLatestNode24Version(mirrorUrl)
      const { fileName, ext } = buildNodeArchiveName(version)
      const downloadUrl = `${mirrorUrl}/${version}/${fileName}`
      archivePath = path.join(downloadsDir, fileName)
      tempExtractDir = path.join(extractBase, `.tmp-${Date.now()}`)

      onLog(`\n> 尝试从 ${mirrorUrl} 下载 Node.js ${version} (${fileName})…\n`)
      await downloadFileWithProgress(downloadUrl, archivePath, onLog)

      onLog('  正在解压便携版 Node.js…\n')
      await extractArchive(archivePath, ext, tempExtractDir)

      const entries = fs.readdirSync(tempExtractDir)
      const topFolder = entries.find((e) =>
        fs.statSync(path.join(tempExtractDir!, e)).isDirectory()
      )
      if (!topFolder) {
        throw new Error('解压目录结构异常，未找到 Node.js 主目录')
      }

      const extractedRoot = path.join(tempExtractDir, topFolder)
      const targetCurrent = getManagedNodeDir()
      fs.rmSync(targetCurrent, { recursive: true, force: true })
      fs.renameSync(extractedRoot, targetCurrent)

      fs.rmSync(tempExtractDir, { recursive: true, force: true })
      fs.rmSync(archivePath, { force: true })

      // Ensure isolated npm global prefix exists
      const npmPrefix = getManagedNpmPrefix()
      fs.mkdirSync(
        process.platform === 'win32' ? npmPrefix : path.join(npmPrefix, 'bin'),
        { recursive: true }
      )

      prependManagedRuntimeToProcessPath()
      const finalNode = getManagedNodeExecutable()
      const { stdout } = await execFileAsync(finalNode, ['--version'], {
        timeout: 8_000,
        windowsHide: true
      })
      const finalVer = stdout.toString().trim()
      onLog(`[OK] 便携版 Node.js ${finalVer} 已就绪（${targetCurrent}）。\n`)
      return {
        ok: true,
        nodePath: finalNode,
        npmPath: getManagedNpmExecutable(),
        version: finalVer,
        mirrorUsed: mirrorUrl
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
      onLog(`[WARN] 镜像源 ${mirrorUrl} 失败：${lastError}\n`)
      if (archivePath) fs.rmSync(archivePath, { force: true })
      if (tempExtractDir) fs.rmSync(tempExtractDir, { recursive: true, force: true })
    }
  }

  return {
    ok: false,
    nodePath: null,
    npmPath: null,
    version: null,
    mirrorUsed: null,
    error: lastError
  }
}
