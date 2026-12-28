import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { buildWorkerEnv } from '../security/env-sanitizer'
import { resolveWinSpawnSpec } from '../utils/win-spawn'
import { probeCliVersion, resolveCliBinary } from './cli-installer'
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
 * Parses a single JSONL line emitted by `claude -p --output-format stream-json --verbose`.
 */
export function parseClaudeJsonLine(line: string): NormalizedCliEvent | null {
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
  const sessionId = typeof parsed.session_id === 'string' ? parsed.session_id.trim() : ''

  if (type === 'system') {
    const subtype = String(parsed.subtype ?? '')
    if (subtype === 'init' && sessionId) {
      return {
        kind: 'system',
        summary: `Claude Code session started: ${sessionId}`,
        rawJson: trimmed,
        externalSessionId: sessionId
      }
    }
    return {
      kind: 'system',
      summary: subtype ? `Claude system: ${subtype}` : 'Claude system event',
      rawJson: trimmed,
      externalSessionId: sessionId || undefined
    }
  }

  if (type === 'assistant') {
    const message =
      parsed.message && typeof parsed.message === 'object'
        ? (parsed.message as Record<string, unknown>)
        : {}
    const content = Array.isArray(message.content) ? message.content : []
    const usage =
      message.usage && typeof message.usage === 'object'
        ? (message.usage as Record<string, unknown>)
        : null

    let inputTokens: number | undefined
    let cachedInputTokens: number | undefined
    let outputTokens: number | undefined
    if (usage) {
      const inp = Number(usage.input_tokens ?? 0)
      const cacheRead = Number(usage.cache_read_input_tokens ?? 0)
      const cacheCreate = Number(usage.cache_creation_input_tokens ?? 0)
      const out = Number(usage.output_tokens ?? 0)
      const totalIn = inp + cacheRead + cacheCreate
      if (totalIn > 0) inputTokens = totalIn
      if (cacheRead > 0) cachedInputTokens = cacheRead
      if (out > 0) outputTokens = out
    }

    const toolUse = content.find(
      (c) => c && typeof c === 'object' && (c as Record<string, unknown>).type === 'tool_use'
    ) as Record<string, unknown> | undefined

    if (toolUse) {
      const id = String(toolUse.id ?? '')
      const name = String(toolUse.name ?? 'tool')
      return {
        kind: 'tool_start',
        summary: `Tool started: ${name}`,
        rawJson: trimmed,
        externalSessionId: sessionId || undefined,
        toolCallStartedId: id || name,
        inputTokens,
        cachedInputTokens,
        outputTokens
      }
    }

    const textBlock = content.find(
      (c) => c && typeof c === 'object' && (c as Record<string, unknown>).type === 'text'
    ) as Record<string, unknown> | undefined
    const text = String(textBlock?.text ?? 'Assistant response').trim().slice(0, 260)

    return {
      kind: 'assistant',
      summary: text,
      rawJson: trimmed,
      externalSessionId: sessionId || undefined,
      assistantTurnDelta: 1,
      inputTokens,
      cachedInputTokens,
      outputTokens
    }
  }

  if (type === 'user') {
    const message =
      parsed.message && typeof parsed.message === 'object'
        ? (parsed.message as Record<string, unknown>)
        : {}
    const content = Array.isArray(message.content) ? message.content : []
    const toolResult = content.find(
      (c) => c && typeof c === 'object' && (c as Record<string, unknown>).type === 'tool_result'
    ) as Record<string, unknown> | undefined

    if (toolResult) {
      const toolUseId = String(toolResult.tool_use_id ?? '')
      return {
        kind: 'tool_end',
        summary: `Tool finished: ${toolUseId || 'tool_result'}`,
        rawJson: trimmed,
        externalSessionId: sessionId || undefined,
        toolCallCompletedId: toolUseId || 'tool_result',
        assistantTurnDelta: 1
      }
    }
    return null
  }

  if (type === 'result') {
    const isError = Boolean(parsed.is_error)
    const resultText = String(parsed.result ?? parsed.subtype ?? 'Result received')
    const usage =
      parsed.usage && typeof parsed.usage === 'object'
        ? (parsed.usage as Record<string, unknown>)
        : null
    const inputTokens = usage
      ? Number(usage.input_tokens ?? 0) +
        Number(usage.cache_read_input_tokens ?? 0) +
        Number(usage.cache_creation_input_tokens ?? 0)
      : undefined
    const cachedInputTokens = usage ? Number(usage.cache_read_input_tokens ?? 0) : undefined
    const outputTokens = usage ? Number(usage.output_tokens ?? 0) : undefined

    if (isError) {
      const flags = detectRateOrLimitFlags(resultText)
      return {
        kind: 'error',
        summary: resultText.slice(0, 300),
        rawJson: trimmed,
        externalSessionId: sessionId || undefined,
        ...flags
      }
    }
    return {
      kind: 'token_usage',
      summary: `Turn completed (in: ${inputTokens ?? 0}, out: ${outputTokens ?? 0})`,
      rawJson: trimmed,
      externalSessionId: sessionId || undefined,
      inputTokens: inputTokens && inputTokens > 0 ? inputTokens : undefined,
      cachedInputTokens:
        cachedInputTokens && cachedInputTokens > 0 ? cachedInputTokens : undefined,
      outputTokens: outputTokens && outputTokens > 0 ? outputTokens : undefined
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
      ...detectRateOrLimitFlags(msg)
    }
  }

  return null
}

function deriveAnthropicBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '').replace(/\/v1$/i, '')
}

function quoteShellArg(arg: string): string {
  if (process.platform === 'win32') {
    return `"${arg.replace(/"/g, '""')}"`
  }
  return `'${arg.replace(/'/g, "'\\''")}'`
}

export class ClaudeCodeAdapter implements CliAdapter {
  readonly type = 'claude-code' as const
  readonly displayName = 'Claude Code (Anthropic Messages)'
  readonly supported = true

  async checkEnvironment(binaryPath = 'claude'): Promise<AdapterEnvCheck> {
    const resolved = await resolveCliBinary('claude-code', binaryPath)
    if (!resolved) {
      return {
        available: false,
        version: null,
        path: null,
        error: 'Claude Code binary not found. Install it or set a custom path.'
      }
    }
    try {
      const version = await probeCliVersion(resolved)
      return { available: true, version, path: resolved }
    } catch (err) {
      return {
        available: false,
        version: null,
        path: resolved,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  async prepareIsolatedHome(options: PrepareHomeOptions): Promise<PreparedHome> {
    const homeDir = path.join(options.workerDir, 'claude-home')
    fs.mkdirSync(homeDir, { recursive: true })
    const anthropicBaseUrl = deriveAnthropicBaseUrl(options.account.baseUrl)
    const settingsPath = path.join(homeDir, 'settings.json')
    fs.writeFileSync(
      settingsPath,
      JSON.stringify(
        {
          env: {
            ANTHROPIC_BASE_URL: anthropicBaseUrl,
            ANTHROPIC_AUTH_TOKEN: options.account.apiKey,
            ANTHROPIC_MODEL: options.account.model,
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1'
          },
          permissions: {
            defaultMode: 'acceptEdits'
          }
        },
        null,
        2
      ),
      { mode: 0o600 }
    )
    return {
      homeDir,
      envOverrides: {
        CLAUDE_CONFIG_DIR: homeDir,
        ANTHROPIC_BASE_URL: anthropicBaseUrl,
        ANTHROPIC_AUTH_TOKEN: options.account.apiKey,
        ANTHROPIC_MODEL: options.account.model,
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1'
      }
    }
  }

  async runTurn(
    options: RunTurnOptions,
    onEvent: (event: NormalizedCliEvent) => void
  ): Promise<RunTurnResult> {
    const resolved = (await resolveCliBinary('claude-code', options.binaryPath)) ?? options.binaryPath
    const baseArgs = [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      'acceptEdits'
    ]
    if (options.externalSessionId) {
      baseArgs.push('--resume', options.externalSessionId)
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
        const evt = parseClaudeJsonLine(line)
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
        onEvent({ kind: 'error', summary: `Failed to spawn Claude Code CLI: ${err.message}` })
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
    const bin = options.binaryPath.trim() || 'claude'
    const envVars = options.preparedHome.envOverrides
    if (process.platform === 'win32') {
      const sets = Object.entries(envVars)
        .map(([k, v]) => `set ${k}=${quoteShellArg(v)}`)
        .join(' && ')
      return `${sets} && cd /d ${quoteShellArg(options.worktreePath)} && ${quoteShellArg(bin)} --resume ${options.externalSessionId}`
    }
    const exports = Object.entries(envVars)
      .map(([k, v]) => `${k}=${quoteShellArg(v)}`)
      .join(' ')
    return `cd ${quoteShellArg(options.worktreePath)} && ${exports} ${quoteShellArg(bin)} --resume ${options.externalSessionId}`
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
