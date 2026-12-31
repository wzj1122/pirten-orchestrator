import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { isGeminiModel, stripProviderPrefix } from '@shared/pirten-rules'
import { buildWorkerEnv } from '../security/env-sanitizer'
import { resolveWinSpawnSpec } from '../utils/win-spawn'
import { probeCliVersion, repairOpencodePostinstallIfNeeded, resolveCliBinary } from './cli-installer'
import type {
  AdapterEnvCheck,
  CliAdapter,
  ExternalResumeOptions,
  NormalizedCliEvent,
  PreparedHome,
  PrepareHomeOptions,
  RunTurnOptions,
  RunTurnResult
} from './types'

const execFileAsync = promisify(execFile)

function detectRateOrLimitFlags(text: string): {
  isRateLimit429: boolean
  isDailyLimit: boolean
  isTransientError: boolean
} {
  const isDailyLimit = /daily.*(limit|allowance|quota)|额度已用完|今日.*上限/i.test(text)
  const isRateLimit429 = /\b429\b|rate[_ -]?limit|too many requests|concurrency/i.test(text)
  const isTransientError =
    /\b(502|503|504|520|522|524)\b|econnreset|etimedout|socket hang up|overloaded|degraded|temporar/i.test(
      text
    )
  return { isRateLimit429, isDailyLimit, isTransientError }
}

/**
 * Generates an isolated OpenCode config (`opencode.json`) wired to a Pirten account.
 * Automatically picks the compliant SDK & protocol for the target model:
 * - Gemini (`gemini-*`): `@ai-sdk/google` + `/v1beta` (required by Pirten Gemini 4 Neon group).
 * - OpenAI/GPT (`gpt-*`): `@ai-sdk/openai` + `/v1` (uses OpenAI Responses `/v1/responses`, required by Pirten).
 */
export function buildOpenCodeConfig(account: {
  baseUrl: string
  apiKey: string
  model: string
}): string {
  const cleanModel = stripProviderPrefix(account.model)
  const gemini = isGeminiModel(cleanModel)
  const cleanedBase = account.baseUrl.trim().replace(/\/+$/, '')
  const resolvedBaseUrl = gemini
    ? `${cleanedBase.replace(/\/v1(?:beta)?$/i, '')}/v1beta`
    : cleanedBase
  return JSON.stringify(
    {
      $schema: 'https://opencode.ai/config.json',
      model: `pirten/${cleanModel}`,
      provider: {
        pirten: {
          npm: gemini ? '@ai-sdk/google' : '@ai-sdk/openai',
          name: 'Pirten',
          options: {
            baseURL: resolvedBaseUrl,
            apiKey: account.apiKey,
            ...(gemini ? {} : { store: false })
          },
          models: {
            [cleanModel]: {
              name: cleanModel,
              limit: {
                context: gemini ? 1000000 : 250000,
                output: gemini ? 65536 : 32000
              }
            }
          }
        }
      }
    },
    null,
    2
  )
}

/**
 * Parses a single JSONL event line emitted by `opencode run --format json`.
 */
export function parseOpenCodeJsonLine(line: string): NormalizedCliEvent | null {
  const trimmed = line.trim()
  if (!trimmed) return null

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(trimmed) as Record<string, unknown>
  } catch {
    const flags = detectRateOrLimitFlags(trimmed)
    if (flags.isRateLimit429 || flags.isDailyLimit || flags.isTransientError) {
      return { kind: 'error', summary: trimmed.slice(0, 260), rawJson: trimmed, ...flags }
    }
    return { kind: 'system', summary: trimmed.slice(0, 260) }
  }

  const type = String(parsed.type ?? '')
  const sessionId = String(parsed.sessionID ?? parsed.session_id ?? '').trim()
  const part =
    parsed.part && typeof parsed.part === 'object'
      ? (parsed.part as Record<string, unknown>)
      : parsed

  if (type === 'step_start') {
    return {
      kind: 'system',
      summary: sessionId ? `OpenCode session step started: ${sessionId}` : 'OpenCode step started',
      rawJson: trimmed,
      externalSessionId: sessionId || undefined
    }
  }

  if (type === 'tool_use') {
    const callId = String(part.callID ?? part.id ?? part.tool ?? '')
    const state =
      part.state && typeof part.state === 'object'
        ? (part.state as Record<string, unknown>)
        : {}
    const status = String(state.status ?? '')
    const toolName = String(part.tool ?? 'tool')

    if (status === 'completed' || status === 'error') {
      return {
        kind: 'tool_end',
        summary: `Tool finished: ${toolName}`,
        rawJson: trimmed,
        externalSessionId: sessionId || undefined,
        toolCallCompletedId: callId || toolName,
        assistantTurnDelta: 1
      }
    }
    return {
      kind: 'tool_start',
      summary: `Tool started: ${toolName}`,
      rawJson: trimmed,
      externalSessionId: sessionId || undefined,
      toolCallStartedId: callId || toolName
    }
  }

  if (type === 'text') {
    const text = String(part.text ?? '').trim()
    return {
      kind: 'assistant',
      summary: text || 'OpenCode response',
      rawJson: trimmed,
      externalSessionId: sessionId || undefined,
      assistantTurnDelta: 1
    }
  }

  if (type === 'step_finish') {
    const tokens =
      part.tokens && typeof part.tokens === 'object'
        ? (part.tokens as Record<string, unknown>)
        : {}
    const cache =
      tokens.cache && typeof tokens.cache === 'object'
        ? (tokens.cache as Record<string, unknown>)
        : {}
    const inputTokens = Number(tokens.input ?? 0)
    const cachedInputTokens = Number(cache.read ?? 0)
    const totalInputTokens = inputTokens + cachedInputTokens
    const outputTokens = Number(tokens.output ?? 0)
    return {
      kind: 'token_usage',
      summary: `Step finished (in: ${totalInputTokens}, cached: ${cachedInputTokens}, out: ${outputTokens})`,
      rawJson: trimmed,
      externalSessionId: sessionId || undefined,
      inputTokens: totalInputTokens > 0 ? totalInputTokens : undefined,
      cachedInputTokens: cachedInputTokens > 0 ? cachedInputTokens : undefined,
      outputTokens: outputTokens > 0 ? outputTokens : undefined
    }
  }

  if (type === 'error') {
    const msg =
      typeof parsed.error === 'string'
        ? parsed.error
        : typeof parsed.message === 'string'
          ? parsed.message
          : JSON.stringify(parsed.error ?? parsed)
    return {
      kind: 'error',
      summary: msg.slice(0, 300),
      rawJson: trimmed,
      externalSessionId: sessionId || undefined,
      ...detectRateOrLimitFlags(msg)
    }
  }

  return null
}

function quoteShellArg(arg: string): string {
  if (process.platform === 'win32') {
    return `"${arg.replace(/"/g, '""')}"`
  }
  return `'${arg.replace(/'/g, "'\\''")}'`
}

export class OpenCodeAdapter implements CliAdapter {
  readonly type = 'opencode' as const
  readonly displayName = 'OpenCode (OpenAI-Compatible)'
  readonly supported = true

  async checkEnvironment(binaryPath = 'opencode'): Promise<AdapterEnvCheck> {
    const resolved = await resolveCliBinary('opencode', binaryPath)
    if (!resolved) {
      return {
        available: false,
        version: null,
        path: null,
        error: 'OpenCode binary not found. Install it or set a custom path.'
      }
    }
    try {
      const version = await probeCliVersion(resolved)
      return { available: true, version, path: resolved }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (/postinstall/i.test(msg)) {
        const repaired = await repairOpencodePostinstallIfNeeded(resolved)
        if (repaired) {
          try {
            const version = await probeCliVersion(resolved)
            return { available: true, version, path: resolved }
          } catch (retryErr) {
            return {
              available: false,
              version: null,
              path: resolved,
              error: retryErr instanceof Error ? retryErr.message : String(retryErr)
            }
          }
        }
      }
      return {
        available: false,
        version: null,
        path: resolved,
        error: msg
      }
    }
  }

  async prepareIsolatedHome(options: PrepareHomeOptions): Promise<PreparedHome> {
    const homeDir = path.join(options.workerDir, 'opencode-home')
    const configDir = path.join(homeDir, 'config')
    const dataDir = path.join(homeDir, 'data')
    const stateDir = path.join(homeDir, 'state')
    const cacheDir = path.join(homeDir, 'cache')
    fs.mkdirSync(configDir, { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })
    fs.mkdirSync(stateDir, { recursive: true })
    fs.mkdirSync(cacheDir, { recursive: true })
    const configPath = path.join(homeDir, 'opencode.json')
    fs.writeFileSync(
      configPath,
      buildOpenCodeConfig({
        baseUrl: options.account.baseUrl,
        apiKey: options.account.apiKey,
        model: options.account.model
      }),
      { mode: 0o600 }
    )
    return {
      homeDir,
      envOverrides: {
        OPENCODE_CONFIG: configPath,
        XDG_CONFIG_HOME: configDir,
        XDG_DATA_HOME: dataDir,
        XDG_STATE_HOME: stateDir,
        XDG_CACHE_HOME: cacheDir
      }
    }
  }

  async runTurn(
    options: RunTurnOptions,
    onEvent: (event: NormalizedCliEvent) => void
  ): Promise<RunTurnResult> {
    const resolved = (await resolveCliBinary('opencode', options.binaryPath)) ?? options.binaryPath
    const baseArgs = ['run', '--format', 'json']
    if (options.externalSessionId) {
      baseArgs.push('--session', options.externalSessionId)
    }
    baseArgs.push(options.prompt)

    let command = resolved
    let args = baseArgs
    let useShell = false
    let windowsVerbatimArguments: boolean | undefined

    if (options.enableBwrapOnLinux && process.platform === 'linux') {
      command = 'bwrap'
      args = [
        '--ro-bind',
        '/',
        '/',
        '--dev',
        '/dev',
        '--proc',
        '/proc',
        '--tmpfs',
        '/tmp',
        '--bind',
        options.worktreePath,
        options.worktreePath,
        '--bind',
        options.preparedHome.homeDir,
        options.preparedHome.homeDir,
        '--chdir',
        options.worktreePath,
        resolved,
        ...baseArgs
      ]
    } else if (process.platform === 'win32') {
      const spec = resolveWinSpawnSpec(resolved, baseArgs)
      command = spec.command
      args = spec.args
      useShell = spec.shell
      windowsVerbatimArguments = spec.windowsVerbatimArguments
    }

    const env = buildWorkerEnv(options.preparedHome.envOverrides)

    return new Promise<RunTurnResult>((resolve) => {
      const child = spawn(command, args, {
        cwd: options.worktreePath,
        env,
        shell: useShell,
        windowsVerbatimArguments,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      })

      let stdoutBuffer = ''
      let stderrBuffer = ''
      let externalSessionId = options.externalSessionId
      let lastError: string | null = null
      let sawRateLimit429 = false
      let sawDailyLimit = false
      let sawTransientError = false

      const handleAbort = () => {
        if (!child.killed) child.kill('SIGTERM')
      }
      options.signal?.addEventListener('abort', handleAbort, { once: true })

      const processLine = (line: string) => {
        const evt = parseOpenCodeJsonLine(line)
        if (!evt) return
        if (evt.externalSessionId) externalSessionId = evt.externalSessionId
        if (evt.isRateLimit429) sawRateLimit429 = true
        if (evt.isDailyLimit) sawDailyLimit = true
        if (evt.isTransientError) sawTransientError = true
        if (evt.kind === 'error') lastError = evt.summary
        onEvent(evt)
      }

      child.stdout?.on('data', (chunk: Buffer) => {
        stdoutBuffer += chunk.toString('utf8')
        const lines = stdoutBuffer.split(/\r?\n/)
        stdoutBuffer = lines.pop() ?? ''
        for (const line of lines) processLine(line)
      })

      child.stderr?.on('data', (chunk: Buffer) => {
        stderrBuffer += chunk.toString('utf8')
        const lines = stderrBuffer.split(/\r?\n/)
        stderrBuffer = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.trim()) continue
          const flags = detectRateOrLimitFlags(line)
          if (flags.isRateLimit429) sawRateLimit429 = true
          if (flags.isDailyLimit) sawDailyLimit = true
          if (flags.isTransientError) sawTransientError = true
          if (flags.isRateLimit429 || flags.isDailyLimit || flags.isTransientError) {
            lastError = line.trim().slice(0, 300)
            onEvent({ kind: 'error', summary: line.trim().slice(0, 300), ...flags })
          }
        }
      })

      child.on('error', (err) => {
        options.signal?.removeEventListener('abort', handleAbort)
        onEvent({ kind: 'error', summary: `Failed to spawn OpenCode CLI: ${err.message}` })
        resolve({
          exitCode: -1,
          externalSessionId,
          lastError: err.message,
          sawRateLimit429,
          sawDailyLimit,
          sawTransientError
        })
      })

      child.on('close', (code) => {
        options.signal?.removeEventListener('abort', handleAbort)
        if (stdoutBuffer.trim()) processLine(stdoutBuffer)
        if (stderrBuffer.trim()) {
          const flags = detectRateOrLimitFlags(stderrBuffer)
          if (flags.isRateLimit429) sawRateLimit429 = true
          if (flags.isDailyLimit) sawDailyLimit = true
          if (flags.isTransientError) sawTransientError = true
          if (code !== 0 && !lastError) lastError = stderrBuffer.trim().slice(0, 300)
        }
        resolve({
          exitCode: code,
          externalSessionId,
          lastError,
          sawRateLimit429,
          sawDailyLimit,
          sawTransientError
        })
      })
    })
  }

  buildExternalResumeCommand(options: ExternalResumeOptions): string {
    const bin = options.binaryPath.trim() || 'opencode'
    const configPath = options.preparedHome.envOverrides.OPENCODE_CONFIG ?? ''
    if (process.platform === 'win32') {
      return `set OPENCODE_CONFIG=${quoteShellArg(configPath)} && cd /d ${quoteShellArg(options.worktreePath)} && ${quoteShellArg(bin)} --session ${options.externalSessionId}`
    }
    return `cd ${quoteShellArg(options.worktreePath)} && OPENCODE_CONFIG=${quoteShellArg(configPath)} ${quoteShellArg(bin)} --session ${options.externalSessionId}`
  }

  async launchExternalTerminal(options: ExternalResumeOptions): Promise<void> {
    const cmd = this.buildExternalResumeCommand(options)
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', 'cmd.exe', '/k', cmd], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false
      }).unref()
      return
    }
    const candidates: Array<{ bin: string; args: string[] }> = [
      { bin: 'x-terminal-emulator', args: ['-e', 'bash', '-lc', `${cmd}; exec bash`] },
      { bin: 'gnome-terminal', args: ['--', 'bash', '-lc', `${cmd}; exec bash`] },
      { bin: 'konsole', args: ['-e', 'bash', '-lc', `${cmd}; exec bash`] },
      { bin: 'xfce4-terminal', args: ['-e', `bash -lc "${cmd.replace(/"/g, '\\"')}; exec bash"`] }
    ]
    for (const candidate of candidates) {
      try {
        await execFileAsync('which', [candidate.bin])
        spawn(candidate.bin, candidate.args, { detached: true, stdio: 'ignore' }).unref()
        return
      } catch {
        // try next
      }
    }
    throw new Error(`No supported terminal emulator found. Run manually:\n${cmd}`)
  }
}
