import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type {
  CliInstallResult,
  CliType,
  CliUpdateInfo,
  InstallOptions,
  InstallTarget,
  MirrorProbeResult
} from '@shared/types'
import {
  ensureManagedNodeRuntime,
  getManagedNodeDir,
  getManagedNpmPrefix,
  getManagedRuntimeBinDirs,
  probeNpmRegistries
} from './runtime-bootstrap'
import { pickWindowsExecutableFromWhere, resolveWinSpawnSpec } from '../utils/win-spawn'

const execFileAsync = promisify(execFile)

export const DSH_PACKAGE = {
  npmPackage: '@deepseek-ai/dsh',
  installSpec: '@deepseek-ai/dsh@latest',
  defaultBin: 'dsh',
  displayName: 'DSH (DeepSeek Harness)'
}

export const CLI_PACKAGES: Record<CliType, { npmPackage: string; defaultBin: string; displayName: string }> = {
  codex: {
    npmPackage: '@openai/codex',
    defaultBin: 'codex',
    displayName: 'Codex CLI'
  },
  opencode: {
    npmPackage: 'opencode-ai',
    defaultBin: 'opencode',
    displayName: 'OpenCode'
  },
  'gemini-cli': {
    npmPackage: '@google/gemini-cli',
    defaultBin: 'gemini',
    displayName: 'Gemini CLI'
  }
}

function getCandidateBinDirs(): string[] {
  const dirs: string[] = [...getManagedRuntimeBinDirs()]
  const home = os.homedir()

  if (process.platform === 'win32') {
    const appData = process.env.APPDATA
    const localAppData = process.env.LOCALAPPDATA
    if (appData) dirs.push(path.join(appData, 'npm'))
    if (localAppData) {
      dirs.push(path.join(localAppData, 'Programs'))
      dirs.push(path.join(localAppData, 'pnpm'))
    }
    dirs.push(path.join(home, '.local', 'bin'))
    dirs.push(path.join(home, '.npm-global', 'bin'))
    return dirs
  }

  // POSIX / Linux / macOS common global CLI locations (handles GUI launches with stripped PATH)
  dirs.push(path.join(home, '.npm-global', 'bin'))
  dirs.push(path.join(home, '.local', 'bin'))
  dirs.push('/mnt/common/rea/.npm-global/bin')
  dirs.push('/usr/local/bin')
  dirs.push('/usr/bin')

  const nvmVersionsDir = path.join(home, '.nvm', 'versions', 'node')
  if (fs.existsSync(nvmVersionsDir)) {
    try {
      const versions = fs.readdirSync(nvmVersionsDir).sort().reverse()
      for (const ver of versions) {
        dirs.push(path.join(nvmVersionsDir, ver, 'bin'))
      }
    } catch {
      // Ignore unreadable nvm directory
    }
  }
  return dirs
}

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile()) return false
    if (process.platform !== 'win32') {
      fs.accessSync(filePath, fs.constants.X_OK)
    }
    return true
  } catch {
    return false
  }
}

function getCandidateFileNames(binName: string): string[] {
  if (process.platform === 'win32' && !/\.(exe|cmd|bat|ps1)$/i.test(binName)) {
    return [`${binName}.cmd`, `${binName}.exe`, `${binName}.bat`, binName]
  }
  return [binName]
}

/**
 * Resolves a CLI binary path across explicit custom paths, system PATH,
 * and common user npm/nvm directories (essential for GUI desktop launches).
 */
export async function resolveCliBinary(
  cliType: CliType,
  configuredPath?: string
): Promise<string | null> {
  const defaultBin = CLI_PACKAGES[cliType].defaultBin
  const raw = (configuredPath ?? '').trim() || defaultBin

  // Explicit path containing directory separator
  if (path.isAbsolute(raw) || raw.includes('/') || raw.includes('\\')) {
    return isExecutableFile(raw) ? raw : null
  }

  // Try system PATH lookup first
  try {
    const lookupCmd = process.platform === 'win32' ? 'where' : 'which'
    const { stdout } = await execFileAsync(lookupCmd, [raw], {
      windowsHide: true
    })
    const out = stdout.toString()
    const first =
      process.platform === 'win32'
        ? pickWindowsExecutableFromWhere(out, isExecutableFile)
        : out
            .split(/\r?\n/)
            .map((l) => l.trim())
            .find((l) => Boolean(l) && isExecutableFile(l)) ?? null
    if (first) {
      return first
    }
  } catch {
    // Fall through to common directory scan
  }

  // Scan common global npm/nvm directories
  const names = getCandidateFileNames(raw)
  for (const dir of getCandidateBinDirs()) {
    for (const name of names) {
      const fullPath = path.join(dir, name)
      if (isExecutableFile(fullPath)) {
        return fullPath
      }
    }
  }

  return null
}

/**
 * Checks version output of a resolved CLI binary.
 */
export async function probeCliVersion(binaryPath: string): Promise<string> {
  const spec = resolveWinSpawnSpec(binaryPath, ['--version'])
  const { stdout, stderr } = await execFileAsync(spec.command, spec.args, {
    shell: spec.shell,
    windowsVerbatimArguments: spec.windowsVerbatimArguments,
    windowsHide: true,
    timeout: 15_000
  })
  return (stdout || stderr).toString().trim().split(/\r?\n/)[0] || 'installed'
}

function getEnrichedEnv(): NodeJS.ProcessEnv {
  const sep = process.platform === 'win32' ? ';' : ':'
  const existing = (process.env.PATH ?? '').split(sep).filter(Boolean)
  const merged = Array.from(new Set([...getCandidateBinDirs(), ...existing]))
  return { ...process.env, PATH: merged.join(sep) }
}

/**
 * Checks whether a Node.js version satisfies `@deepseek-ai/dsh` engines requirement:
 * `^24.22.3 || >=26.13.1`.
 */
export function meetsDshNodeRequirement(version: string | null): boolean {
  if (!version) return false
  const m = String(version).trim().match(/^v?(\d+)\.(\d+)\.(\d+)/)
  if (!m) return false
  const major = Number(m[1])
  const minor = Number(m[2])
  const patch = Number(m[3])
  if (major === 24) {
    return minor > 22 || (minor === 22 && patch >= 3)
  }
  if (major === 26) {
    return minor > 13 || (minor === 13 && patch >= 1)
  }
  return major > 26
}

/**
 * Resolves Node.js version info using enriched PATH (compatible with GUI launches).
 */
export async function resolveNodeInfo(): Promise<{
  available: boolean
  version: string | null
  majorVersion: number | null
  meetsDshRequirement: boolean
  managed: boolean
  error?: string
}> {
  const env = getEnrichedEnv()
  try {
    const { stdout, stderr } = await execFileAsync('node', ['--version'], {
      shell: process.platform === 'win32',
      windowsHide: true,
      timeout: 8_000,
      env
    })
    const version = (stdout || stderr).toString().trim().split(/\r?\n/)[0] || null
    const match = version?.match(/^v?(\d+)\./)
    const majorVersion = match ? Number(match[1]) : null
    let managed = false
    try {
      const lookupCmd = process.platform === 'win32' ? 'where' : 'which'
      const { stdout: whereOut } = await execFileAsync(lookupCmd, ['node'], {
        windowsHide: true,
        timeout: 5_000,
        env
      })
      const firstPath = whereOut.toString().split(/\r?\n/).map((l) => l.trim()).find(Boolean)
      if (firstPath && firstPath.startsWith(getManagedNodeDir())) {
        managed = true
      }
    } catch {
      managed = false
    }
    return {
      available: Boolean(version),
      version,
      majorVersion,
      meetsDshRequirement: meetsDshNodeRequirement(version),
      managed
    }
  } catch (err) {
    return {
      available: false,
      version: null,
      majorVersion: null,
      meetsDshRequirement: false,
      managed: false,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

/**
 * Resolves npm availability, path, and version.
 */
export async function resolveNpmInfo(): Promise<{
  available: boolean
  version: string | null
  path: string | null
  error?: string
}> {
  try {
    const npmBin =
      process.platform === 'win32' ? 'npm.cmd' : (await findNpmOnPosix()) ?? 'npm'
    const npmSpec = resolveWinSpawnSpec(npmBin, ['--version'])
    const { stdout, stderr } = await execFileAsync(npmSpec.command, npmSpec.args, {
      shell: npmSpec.shell,
      windowsVerbatimArguments: npmSpec.windowsVerbatimArguments,
      windowsHide: true,
      timeout: 8_000,
      env: getEnrichedEnv()
    })
    const version = (stdout || stderr).toString().trim().split(/\r?\n/)[0] || null
    return {
      available: Boolean(version),
      version,
      path: npmBin
    }
  } catch (err) {
    return {
      available: false,
      version: null,
      path: null,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

/**
 * Resolves DSH binary path across system PATH and common global npm/nvm/pnpm directories.
 */
export async function resolveDshCliBinary(): Promise<string | null> {
  const names = getCandidateFileNames(DSH_PACKAGE.defaultBin)
  try {
    const lookupCmd = process.platform === 'win32' ? 'where' : 'which'
    const { stdout } = await execFileAsync(lookupCmd, [DSH_PACKAGE.defaultBin], {
      windowsHide: true,
      env: getEnrichedEnv()
    })
    const out = stdout.toString()
    const first =
      process.platform === 'win32'
        ? pickWindowsExecutableFromWhere(out, isExecutableFile)
        : out
            .split(/\r?\n/)
            .map((l) => l.trim())
            .find((l) => Boolean(l) && isExecutableFile(l)) ?? null
    if (first) return first
  } catch {
    // Fall through to common dir scan
  }
  const binDirs = getCandidateBinDirs()
  for (const dir of binDirs) {
    for (const name of names) {
      const fullPath = path.join(dir, name)
      if (isExecutableFile(fullPath)) return fullPath
    }
  }
  // Fallback for interrupted npm global updates where bin/dsh symlink was removed
  // while lib/node_modules/@deepseek-ai/dsh/lib/bin.js is still intact.
  for (const dir of binDirs) {
    const pkgBin = path.resolve(dir, '..', 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
    if (isExecutableFile(pkgBin)) return pkgBin
  }
  return null
}

function runNpmInstall(
  npmBin: string,
  pkg: string,
  registryUrl: string | null,
  env: NodeJS.ProcessEnv,
  onLog: (chunk: string) => void
): Promise<{ exitCode: number | null; stderrText: string }> {
  const args = ['install', '-g', pkg, '--no-audit', '--no-fund']
  if (registryUrl) {
    args.push(`--registry=${registryUrl}`)
  }
  return new Promise((resolve) => {
    let stderrText = ''
    const npmSpec = resolveWinSpawnSpec(npmBin, args)
    const child = spawn(npmSpec.command, npmSpec.args, {
      shell: npmSpec.shell,
      windowsVerbatimArguments: npmSpec.windowsVerbatimArguments,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env
    })

    child.stdout?.on('data', (buf: Buffer) => onLog(buf.toString('utf8')))
    child.stderr?.on('data', (buf: Buffer) => {
      const s = buf.toString('utf8')
      stderrText += s
      onLog(s)
    })
    child.on('error', (err) => {
      const msg = `\n[ERROR] Failed to run npm: ${err.message}\n`
      stderrText += msg
      onLog(msg)
      resolve({ exitCode: -1, stderrText })
    })
    child.on('close', (code) => resolve({ exitCode: code, stderrText }))
  })
}

/**
 * Builds the ordered list of npm registries to attempt (`null` = system default npm registry).
 */
async function buildRegistryAttemptOrder(
  options: (InstallOptions & { probedRegistries?: MirrorProbeResult[] }) | undefined,
  onLog: (chunk: string) => void
): Promise<Array<string | null>> {
  const mode = options?.registryMode ?? 'auto'
  const probed = options?.probedRegistries ?? (await probeNpmRegistries())

  if (mode === 'auto' && !options?.probedRegistries) {
    onLog('[INFO] 正在测速可用 npm 镜像源：\n')
    for (const m of probed) {
      onLog(`  ${m.name}：${m.ok ? `${m.latencyMs}ms` : `不可达 (${m.error ?? 'error'})`}\n`)
    }
  }

  const ordered: Array<string | null> = []
  const pushUnique = (val: string | null) => {
    const clean = val ? val.replace(/\/+$/, '') : null
    if (!ordered.includes(clean)) ordered.push(clean)
  }

  if (mode === 'custom' && options?.registryUrl?.trim()) {
    pushUnique(options.registryUrl.trim())
  } else if (mode === 'system') {
    pushUnique(null)
  }

  for (const m of probed) {
    if (m.ok) pushUnique(m.url)
  }
  pushUnique('https://registry.npmjs.org')
  return ordered
}

/**
 * Installs DSH or a supported coding CLI globally using `npm install -g <package>`.
 * - If Node.js 24+ / npm is missing on the machine, automatically downloads a self-contained
 *   portable Node.js 24 LTS runtime from the fastest reachable mirror.
 * - Speed-tests multiple npm registries and automatically falls back on failure.
 * - Automatically uses an isolated global prefix if POSIX global install fails with EACCES.
 */
export async function installPackageGlobally(
  target: InstallTarget,
  onLog: (chunk: string) => void,
  options?: InstallOptions & { probedRegistries?: MirrorProbeResult[] }
): Promise<CliInstallResult> {
  const meta = target === 'dsh' ? DSH_PACKAGE : CLI_PACKAGES[target]
  if (!meta) {
    return {
      ok: false,
      exitCode: -1,
      resolvedPath: null,
      version: null,
      error: `Unknown install target: ${String(target)}`
    }
  }

  // Ensure Node.js 24+ / npm is available (zero-dependency auto-bootstrap)
  const [nodeInfo, npmInfo] = await Promise.all([resolveNodeInfo(), resolveNpmInfo()])
  let usingManagedNode = nodeInfo.managed
  if (!npmInfo.available || (target === 'dsh' && !nodeInfo.meetsDshRequirement)) {
    const nodeRes = await ensureManagedNodeRuntime(onLog, options?.nodeMirrorUrl)
    if (!nodeRes.ok) {
      return {
        ok: false,
        exitCode: -1,
        resolvedPath: null,
        version: null,
        error: `内置 Node.js 24 自动准备失败：${nodeRes.error ?? '未知错误'}`
      }
    }
    usingManagedNode = true
  }

  const npmBin =
    process.platform === 'win32'
      ? 'npm.cmd'
      : (await findNpmOnPosix()) ?? 'npm'

  const baseEnv: NodeJS.ProcessEnv = getEnrichedEnv()
  if (usingManagedNode) {
    const managedPrefix = getManagedNpmPrefix()
    fs.mkdirSync(
      process.platform === 'win32' ? managedPrefix : path.join(managedPrefix, 'bin'),
      { recursive: true }
    )
    baseEnv.npm_config_prefix = managedPrefix
  }

  const registries = await buildRegistryAttemptOrder(options, onLog)
  const installSpec = target === 'dsh' ? DSH_PACKAGE.installSpec : meta.npmPackage
  let exitCode: number | null = -1
  let usedRegistry: string | null = null

  for (let i = 0; i < registries.length; i++) {
    const registryUrl = registries[i]
    const label = registryUrl ?? '本机默认源'
    onLog(`\n> npm install -g ${installSpec} --no-audit --no-fund${registryUrl ? ` --registry=${registryUrl}` : ''} [${label}]\n`)

    let attempt = await runNpmInstall(npmBin, installSpec, registryUrl, baseEnv, onLog)
    if (
      attempt.exitCode !== 0 &&
      /ETARGET|notarget/i.test(attempt.stderrText)
    ) {
      const lookupRegistries = [
        registryUrl || 'https://registry.npmmirror.com',
        'https://registry.npmjs.org'
      ]
      const latestMeta = await fetchLatestPkgVersion(meta.npmPackage, lookupRegistries)
      if (latestMeta.version) {
        const exactSpec = `${meta.npmPackage}@${latestMeta.version}`
        onLog(
          `\n[INFO] 检测到目标版本解析失败（ETARGET），自动锁定精确版本 ${exactSpec} 重试安装…\n`
        )
        attempt = await runNpmInstall(npmBin, exactSpec, registryUrl, baseEnv, onLog)
      }
    }
    if (
      attempt.exitCode !== 0 &&
      process.platform !== 'win32' &&
      !baseEnv.npm_config_prefix &&
      /EACCES|permission denied/i.test(attempt.stderrText)
    ) {
      const userPrefix = path.join(os.homedir(), '.npm-global')
      try {
        fs.mkdirSync(path.join(userPrefix, 'bin'), { recursive: true })
      } catch {
        // ignore mkdir failure
      }
      onLog(`\n[INFO] 检测到全局目录无写入权限，自动切换至用户目录 ${userPrefix} 重试安装…\n`)
      baseEnv.npm_config_prefix = userPrefix
      attempt = await runNpmInstall(npmBin, installSpec, registryUrl, baseEnv, onLog)
    }

    exitCode = attempt.exitCode
    if (exitCode === 0) {
      usedRegistry = registryUrl
      break
    }

    if (i < registries.length - 1) {
      onLog(`\n[WARN] 使用 ${label} 安装失败 (code ${exitCode})，自动切换下一个备用源重试…\n`)
    }
  }

  if (exitCode !== 0) {
    return {
      ok: false,
      exitCode,
      resolvedPath: null,
      version: null,
      error: `所有镜像源均安装失败：${meta.npmPackage} (exit code ${exitCode})`
    }
  }

  const resolvedPath =
    target === 'dsh' ? await resolveDshCliBinary() : await resolveCliBinary(target)
  let version: string | null = null
  if (resolvedPath) {
    try {
      version = await probeCliVersion(resolvedPath)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (target === 'opencode' && /postinstall/i.test(msg)) {
        const repaired = await repairOpencodePostinstallIfNeeded(resolvedPath, onLog)
        if (repaired) {
          try {
            version = await probeCliVersion(resolvedPath)
          } catch {
            version = 'installed'
          }
        }
      } else {
        version = 'installed'
      }
    }
  }

  onLog(
    `\n[OK] ${meta.displayName} installed${version ? ` (${version})` : ''}${resolvedPath ? ` at ${resolvedPath}` : ''}${usedRegistry ? ` via ${usedRegistry}` : ''}.\n`
  )
  return { ok: true, exitCode, resolvedPath, version, usedRegistry }
}

/**
 * Repairs OpenCode installations where `opencode-ai/postinstall.mjs` was skipped
 * (e.g., when installed with `--ignore-scripts` or pnpm).
 */
export async function repairOpencodePostinstallIfNeeded(
  resolvedBinPath: string,
  onLog?: (chunk: string) => void
): Promise<boolean> {
  try {
    const realBin = fs.realpathSync(resolvedBinPath)
    const dir1 = path.dirname(realBin)
    const candidates = [
      path.join(dir1, 'postinstall.mjs'),
      path.join(path.dirname(dir1), 'postinstall.mjs')
    ]
    const scriptPath = candidates.find((p) => fs.existsSync(p))
    if (!scriptPath) return false
    const scriptDir = path.dirname(scriptPath)
    const nodeBin = 'node'
    onLog?.(`\n[INFO] 检测到 opencode-ai 未执行 postinstall，正在自动修复：${scriptPath}\n`)
    await execFileAsync(nodeBin, [scriptPath], {
      cwd: scriptDir,
      windowsHide: true,
      timeout: 60_000
    })
    onLog?.('[OK] opencode-ai postinstall 修复完成。\n')
    return true
  } catch (err) {
    onLog?.(
      `[WARN] opencode-ai postinstall 自动修复失败：${err instanceof Error ? err.message : String(err)}\n`
    )
    return false
  }
}

/**
 * Installs a supported coding CLI globally using `npm install -g <package>`,
 * streaming real-time stdout/stderr chunks to the caller.
 */
export async function installCliGlobally(
  cliType: CliType,
  onLog: (chunk: string) => void
): Promise<CliInstallResult> {
  return installPackageGlobally(cliType, onLog)
}

/**
 * Uninstalls DSH or a supported coding CLI from detected global npm prefixes,
 * streaming stdout/stderr chunks to the caller.
 */
export async function uninstallPackageGlobally(
  target: InstallTarget,
  onLog: (chunk: string) => void
): Promise<CliInstallResult> {
  const pkgName =
    target === 'dsh' ? DSH_PACKAGE.npmPackage : CLI_PACKAGES[target].npmPackage
  const displayName =
    target === 'dsh' ? DSH_PACKAGE.displayName : CLI_PACKAGES[target].displayName

  const npmInfo = await resolveNpmInfo()
  if (!npmInfo.available) {
    const errMsg = '未检测到可用的 npm，无法自动卸载。请先手动删除对应可执行文件。'
    onLog(`[ERROR] ${errMsg}\n`)
    return {
      ok: false,
      exitCode: -1,
      resolvedPath: null,
      version: null,
      error: errMsg
    }
  }

  const prefixes: Array<string | null> = [null]
  const managedPrefix = getManagedNpmPrefix()
  if (managedPrefix && fs.existsSync(managedPrefix)) {
    prefixes.push(managedPrefix)
  }
  if (process.platform !== 'win32') {
    const userGlobal = path.join(os.homedir(), '.npm-global')
    if (fs.existsSync(userGlobal) && !prefixes.includes(userGlobal)) {
      prefixes.push(userGlobal)
    }
  }

  const npmCmd = npmInfo.path ?? 'npm'
  const env = getEnrichedEnv()

  for (const prefix of prefixes) {
    const args = ['uninstall', '-g', ...(prefix ? ['--prefix', prefix] : []), pkgName]
    const spec = resolveWinSpawnSpec(npmCmd, args)
    onLog(`> npm ${args.join(' ')}\n`)
    await new Promise<void>((resolve) => {
      const child = spawn(spec.command, spec.args, {
        shell: spec.shell,
        windowsVerbatimArguments: spec.windowsVerbatimArguments,
        windowsHide: true,
        env,
        stdio: ['ignore', 'pipe', 'pipe']
      })
      child.stdout?.on('data', (d: Buffer) => onLog(d.toString('utf8')))
      child.stderr?.on('data', (d: Buffer) => onLog(d.toString('utf8')))
      child.on('error', (err) => {
        onLog(`[WARN] 卸载命令启动失败：${err.message}\n`)
        resolve()
      })
      child.on('close', () => resolve())
    })
  }

  const remaining =
    target === 'dsh' ? await resolveDshCliBinary() : await resolveCliBinary(target)
  if (!remaining) {
    onLog(`[OK] 已完成 ${displayName} (${pkgName}) 卸载。\n`)
    return {
      ok: true,
      exitCode: 0,
      resolvedPath: null,
      version: null
    }
  }

  const msg = `已执行 npm 卸载，但仍在 ${remaining} 检测到可执行文件（可能由其他方式安装，请手动移除）。`
  onLog(`[WARN] ${msg}\n`)
  return {
    ok: false,
    exitCode: 0,
    resolvedPath: remaining,
    version: null,
    error: msg
  }
}

async function findNpmOnPosix(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('which', ['npm'])
    const p = stdout.toString().trim().split(/\r?\n/)[0]
    if (p && isExecutableFile(p)) return p
  } catch {
    // scan fallback
  }
  for (const dir of getCandidateBinDirs()) {
    const full = path.join(dir, 'npm')
    if (isExecutableFile(full)) return full
  }
  return null
}

function parseSemver(raw: string | null | undefined): {
  major: number
  minor: number
  patch: number
  pre: string
} | null {
  if (!raw) return null
  const m = String(raw).match(/(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/)
  if (!m) return null
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ?? ''
  }
}

/**
 * Returns true strictly when `latestRaw` is a newer semver than `currentRaw`.
 */
export function compareSemver(currentRaw: string | null, latestRaw: string | null): boolean {
  const cur = parseSemver(currentRaw)
  const lat = parseSemver(latestRaw)
  if (!cur || !lat) return false
  if (lat.major !== cur.major) return lat.major > cur.major
  if (lat.minor !== cur.minor) return lat.minor > cur.minor
  if (lat.patch !== cur.patch) return lat.patch > cur.patch
  if (cur.pre && !lat.pre) return true
  if (!cur.pre && lat.pre) return false
  if (cur.pre && lat.pre) {
    return lat.pre.localeCompare(cur.pre, undefined, { numeric: true }) > 0
  }
  return false
}

async function fetchLatestPkgVersion(
  pkg: string,
  registries: string[]
): Promise<{ version: string | null; latencyMs: number | null; registryUsed: string | null }> {
  const encoded = encodeURIComponent(pkg).replace(/^%40/, '@').replace(/%2F/gi, '%2f')
  for (const reg of registries) {
    const cleanReg = reg.replace(/\/+$/, '')
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 4000)
    const t0 = Date.now()
    try {
      const res = await fetch(`${cleanReg}/${encoded}/latest`, {
        signal: ctrl.signal,
        headers: { Accept: 'application/json' }
      })
      if (!res.ok) continue
      const data = (await res.json()) as { version?: unknown }
      if (typeof data.version === 'string' && data.version.trim()) {
        return {
          version: data.version.trim(),
          latencyMs: Date.now() - t0,
          registryUsed: cleanReg
        }
      }
    } catch {
      continue
    } finally {
      clearTimeout(timer)
    }
  }
  return { version: null, latencyMs: null, registryUsed: null }
}

/**
 * Checks npm registry `latest` versions and recent latency for DSH and all supported CLIs in parallel.
 */
export async function checkAllCliUpdates(
  installedVersions: Partial<Record<InstallTarget, string | null>>,
  preferredRegistry?: string
): Promise<Record<InstallTarget, CliUpdateInfo>> {
  const registries = Array.from(
    new Set(
      [
        preferredRegistry?.trim(),
        'https://registry.npmmirror.com',
        'https://registry.npmjs.org'
      ].filter((u): u is string => Boolean(u && /^https?:\/\//i.test(u)))
    )
  )
  const targets: Array<[InstallTarget, string]> = [
    ['dsh', DSH_PACKAGE.npmPackage],
    ['codex', CLI_PACKAGES.codex.npmPackage],
    ['opencode', CLI_PACKAGES.opencode.npmPackage],
    ['gemini-cli', CLI_PACKAGES['gemini-cli'].npmPackage]
  ]

  const entries = await Promise.all(
    targets.map(async ([target, pkg]) => {
      const curVer = installedVersions[target] ?? null
      const meta = await fetchLatestPkgVersion(pkg, registries)
      return [
        target,
        {
          latestVersion: meta.version,
          hasUpdate: curVer ? compareSemver(curVer, meta.version) : false,
          latencyMs: meta.latencyMs,
          registryUsed: meta.registryUsed
        }
      ] as const
    })
  )

  return Object.fromEntries(entries) as Record<InstallTarget, CliUpdateInfo>
}
