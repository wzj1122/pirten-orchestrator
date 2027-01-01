import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { buildWorkerEnv } from '../security/env-sanitizer'
import { resolveWinSpawnSpec } from '../utils/win-spawn'
import { probeCliVersion, resolveCliBinary } from './cli-installer'
import type {
  AdapterEnvCheck,
  AuthoritativeSessionMetrics,
  CliAdapter,
  ExternalResumeOptions,
  NormalizedCliEvent,
  PreparedHome,
  PrepareHomeOptions,
  RunTurnOptions,
  RunTurnResult
} from './types'

const execFileAsync = promisify(execFile)

function escapeTomlString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

/**
 * Generates Pirten-compliant Codex CLI config.toml in an isolated CODEX_HOME.
 * Includes WebSocket Responses mode and `approvals_reviewer = "user"` per Pirten Rule 4.
 */
export function buildCodexConfigToml(account: {
  model: string
  baseUrl: string
  wsBaseUrl: string
  apiKey: string
  reasoningEffort?: string
  supportsWebsockets?: boolean
  approvalPolicy?: 'never' | 'on-failure' | 'on-request'
}): string {
  const isLocalHttp = /^http:\/\/(127\.0\.0\.1|localhost)/i.test(account.baseUrl)
  // Defensive strip: never send a Magpie numbered prefix (e.g. pirten-1/) directly to api.pirten.com
  const sanitizedModel = isLocalHttp ? account.model : account.model.replace(/^pirten-\d+\//i, '')
  const model = escapeTomlString(sanitizedModel)
  const baseUrl = escapeTomlString(account.baseUrl)
  const wsBaseUrl = escapeTomlString(account.wsBaseUrl)
  const apiKey = escapeTomlString(account.apiKey)
  const modelsUrl = escapeTomlString(`${account.baseUrl.replace(/\/+$/, '')}/models`)
  const effort = escapeTomlString(account.reasoningEffort || 'medium')
  const approvalPolicy = escapeTomlString(account.approvalPolicy || 'never')
  const useWs = account.supportsWebsockets ?? !isLocalHttp

  return [
    'model_provider = "OpenAI"',
    `model = "${model}"`,
    `review_model = "${model}"`,
    'web_search = "live"',
    'approvals_reviewer = "user"',
    `approval_policy = "${approvalPolicy}"`,
    ...(useWs ? [`experimental_realtime_ws_base_url = "${wsBaseUrl}"`] : []),
    `model_reasoning_effort = "${effort}"`,
    '',
    '[sandbox_workspace_write]',
    'network_access = true',
    '',
    '[model_providers.OpenAI]',
    'name = "OpenAI"',
    `base_url = "${baseUrl}"`,
    `model_catalog_url = "${modelsUrl}"`,
    'wire_api = "responses"',
    `supports_websockets = ${useWs ? 'true' : 'false'}`,
    'requires_openai_auth = false',
    `experimental_bearer_token = "${apiKey}"`,
    'http_headers = { "x-openai-actor-authorization" = "local-image-extension" }',
    '',
    '[features]',
    'api_key_model_discovery = true',
    'image_generation = true',
    'goals = true',
    'multi_agent_v2 = false',
    ...(useWs ? ['responses_websockets_v2 = true'] : []),
    ''
  ].join('\n')
}

function detectRateOrLimitFlags(text: string): {
  isRateLimit429: boolean
  isDailyLimit: boolean
  isTransientError: boolean
  isPolicyOrSecretBlock: boolean
  isSessionLimitOrCompactError: boolean
} {
  const isDailyLimit = /daily.*(limit|allowance|quota)|额度已用完|今日.*上限/i.test(text)
  const isRateLimit429 = /\b429\b|rate[_ -]?limit|too many requests|concurrency/i.test(text)
  const isTransientError =
    /\b(502|503|504|520|522|524)\b|econnreset|etimedout|socket hang up|overloaded|degraded|temporar/i.test(
      text
    )
  const isPolicyOrSecretBlock =
    /疑似真实密钥|敏感内容|invalid_vault_reference|sealed subagent task|本站只收文本|账号.*停用|account.*suspend/i.test(
      text
    )
  const isSessionLimitOrCompactError =
    /assistant_turns_limit|已达\s*(?:80|95|100)\s*轮|approaching the context limit|start a new session to continue|rotate_required|本站不支持上下文压缩/i.test(
      text
    )
  return {
    isRateLimit429,
    isDailyLimit,
    isTransientError,
    isPolicyOrSecretBlock,
    isSessionLimitOrCompactError
  }
}

/**
 * Parses a single JSONL line emitted by `codex exec --json` or `codex exec resume --json`.
 */
export function parseCodexJsonLine(line: string): NormalizedCliEvent | null {
  const trimmed = line.trim()
  if (!trimmed) return null

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(trimmed) as Record<string, unknown>
  } catch {
    const flags = detectRateOrLimitFlags(trimmed)
    if (flags.isRateLimit429 || flags.isDailyLimit || flags.isTransientError) {
      return {
        kind: 'error',
        summary: trimmed.slice(0, 260),
        rawJson: trimmed,
        ...flags
      }
    }
    return {
      kind: 'system',
      summary: trimmed.slice(0, 260)
    }
  }

  const type = String(parsed.type ?? '')
  const payload =
    parsed.payload && typeof parsed.payload === 'object'
      ? (parsed.payload as Record<string, unknown>)
      : parsed

  // Session / Thread identification
  if (type === 'thread.started' || type === 'session_meta') {
    const id = String(
      parsed.thread_id ?? payload.session_id ?? payload.id ?? parsed.session_id ?? ''
    ).trim()
    return {
      kind: 'system',
      summary: id ? `Session started: ${id}` : 'Session started',
      rawJson: trimmed,
      externalSessionId: id || undefined
    }
  }

  // Turn lifecycle
  if (type === 'turn.started') {
    return {
      kind: 'system',
      summary: 'Turn started',
      rawJson: trimmed
    }
  }

  if (type === 'turn.completed') {
    const usage =
      parsed.usage && typeof parsed.usage === 'object'
        ? (parsed.usage as Record<string, unknown>)
        : {}
    const inputTokens = Number(usage.input_tokens ?? 0)
    const cachedInputTokens = Number(usage.cached_input_tokens ?? 0)
    const outputTokens = Number(usage.output_tokens ?? 0)
    // NOTE: turn.completed.usage.input_tokens from codex exec --json is the CUMULATIVE sum
    // across all API calls in the turn, NOT the single-request context window size.
    // Authoritative single-request context size & Pirten turn count are read from the rollout file.
    return {
      kind: 'token_usage',
      summary: `Turn completed (cum_in: ${inputTokens}, cached: ${cachedInputTokens}, out: ${outputTokens})`,
      rawJson: trimmed,
      assistantTurnDelta: 0,
      outputTokens: Number.isFinite(outputTokens) && outputTokens > 0 ? outputTokens : undefined
    }
  }

  if (type === 'event_msg') {
    const payloadType = String(payload.type ?? '')
    if (payloadType === 'token_count' || payloadType === 'token_usage_record') {
      const info =
        payload.info && typeof payload.info === 'object'
          ? (payload.info as Record<string, unknown>)
          : payload
      const usage =
        info.last_token_usage && typeof info.last_token_usage === 'object'
          ? (info.last_token_usage as Record<string, unknown>)
          : info.total_token_usage && typeof info.total_token_usage === 'object'
            ? (info.total_token_usage as Record<string, unknown>)
            : info
      const inputTokens = Number(usage.input_tokens ?? 0)
      const cachedInputTokens = Number(usage.cached_input_tokens ?? 0)
      const outputTokens = Number(usage.output_tokens ?? 0)
      return {
        kind: 'token_usage',
        summary: `Tokens updated (in: ${inputTokens}, cached: ${cachedInputTokens}, out: ${outputTokens})`,
        rawJson: trimmed,
        inputTokens: Number.isFinite(inputTokens) && inputTokens > 0 ? inputTokens : undefined,
        cachedInputTokens:
          Number.isFinite(cachedInputTokens) && cachedInputTokens > 0
            ? cachedInputTokens
            : undefined,
        outputTokens: Number.isFinite(outputTokens) && outputTokens > 0 ? outputTokens : undefined
      }
    }
    if (payloadType === 'task_complete') {
      return {
        kind: 'assistant',
        summary: String(payload.last_agent_message ?? 'Assistant task step completed'),
        rawJson: trimmed,
        assistantTurnDelta: 1
      }
    }
  }

  // Item lifecycle (tool calls and assistant messages)
  if (type === 'item.started' || type === 'item.completed') {
    const item =
      parsed.item && typeof parsed.item === 'object'
        ? (parsed.item as Record<string, unknown>)
        : payload
    const itemId = String(item.id ?? item.call_id ?? '')
    const itemType = String(item.type ?? '')

    if (
      itemType === 'command_execution' ||
      itemType === 'function_call' ||
      itemType === 'mcp_tool_call' ||
      itemType === 'tool_call' ||
      itemType === 'file_change'
    ) {
      if (itemType === 'tool_call') {
        const hasDetails = Boolean(
          item.command || item.arguments !== undefined || item.output !== undefined || item.aggregated_output !== undefined
        )
        if (!hasDetails) {
          return null
        }
      }
      const changePath =
        Array.isArray(item.changes) && item.changes[0] && typeof item.changes[0] === 'object'
          ? String((item.changes[0] as Record<string, unknown>).path ?? '')
          : ''
      const desc = String(
        item.command ?? item.name ?? item.tool ?? (changePath ? `file_change: ${changePath}` : itemType)
      )
      if (type === 'item.started') {
        return {
          kind: 'tool_start',
          summary: `Tool started: ${desc}`,
          rawJson: trimmed,
          toolCallStartedId: itemId || desc
        }
      }
      return {
        kind: 'tool_end',
        summary: `Tool finished: ${desc}`,
        rawJson: trimmed,
        toolCallCompletedId: itemId || desc,
        // Ignore generic wrapper `tool_call` so we don't double-count alongside command_execution/file_change
        assistantTurnDelta: itemType === 'tool_call' ? 0 : 1
      }
    }

    if (itemType === 'reasoning') {
      if (type === 'item.completed') {
        const text = String(item.text ?? item.message ?? '').trim()
        return {
          kind: 'thinking',
          summary: text || 'reasoning completed',
          rawJson: trimmed,
          assistantTurnDelta: 0
        }
      }
      return null
    }

    if (itemType === 'agent_message') {
      if (type === 'item.completed') {
        const text = String(item.text ?? item.message ?? '').trim()
        // Per Pirten's real counting rules, intermediate agent_message items
        // do NOT count as separate API/tool turns (only real tool executions and turn.completed do).
        return {
          kind: 'assistant',
          summary: text || 'agent_message completed',
          rawJson: trimmed,
          assistantTurnDelta: 0
        }
      }
      return null
    }
  }

  if (type === 'error' || type === 'turn.failed') {
    const errText =
      typeof parsed.message === 'string'
        ? parsed.message
        : typeof parsed.error === 'string'
          ? parsed.error
          : JSON.stringify(parsed.error ?? parsed)
    const flags = detectRateOrLimitFlags(errText)
    return {
      kind: 'error',
      summary: errText.slice(0, 300),
      rawJson: trimmed,
      ...flags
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

/**
 * Reads authoritative Pirten-aligned metrics directly from Codex's local rollout JSONL file:
 * - Pirten assistant turns match `token_usage_record` count minus 1 (4/4 verified exact match).
 * - Single-request context size comes from `event_msg(token_count).info.last_token_usage.input_tokens`
 *   (NOT cumulative input sum across API calls).
 */
export function readCodexRolloutMetrics(
  codexHomeDir: string,
  externalSessionId: string
): AuthoritativeSessionMetrics | null {
  if (!externalSessionId.trim()) return null
  const sessionsRoot = path.join(codexHomeDir, 'sessions')
  if (!fs.existsSync(sessionsRoot)) return null

  const findRollout = (dir: string): string | null => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return null
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        const hit = findRollout(full)
        if (hit) return hit
      } else if (entry.name.endsWith('.jsonl') && entry.name.includes(externalSessionId)) {
        return full
      }
    }
    return null
  }

  const rolloutPath = findRollout(sessionsRoot)
  if (!rolloutPath) return null

  let apiCalls = 0
  let latestContextInputTokens = 0
  let latestCachedInputTokens = 0
  let totalOutputTokens = 0
  let realUserTurns = 0
  let firstTsMs: number | null = null
  let callGenStartMs: number | null = null
  const outSamples: Array<{ tsMs: number; totalOut: number }> = []
  const callSamples: Array<{ out: number; genSec: number }> = []

  try {
    const content = fs.readFileSync(rolloutPath, 'utf8')
    for (const line of content.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      let parsed: Record<string, unknown>
      try {
        parsed = JSON.parse(trimmed) as Record<string, unknown>
      } catch {
        continue
      }
      const rawTs = typeof parsed.timestamp === 'string' ? Date.parse(parsed.timestamp) : NaN
      const tsMs = Number.isFinite(rawTs) ? rawTs : null
      if (tsMs !== null && firstTsMs === null) {
        firstTsMs = tsMs
      }
      const type = String(parsed.type ?? '')
      const payload = (
        parsed.payload && typeof parsed.payload === 'object' ? parsed.payload : {}
      ) as Record<string, unknown>
      const payloadType = String(payload.type ?? '')

      if (type === 'token_usage_record') {
        apiCalls++
        const usage = (
          payload.usage && typeof payload.usage === 'object' ? payload.usage : {}
        ) as Record<string, unknown>
        const threadUsage = (
          payload.thread_token_usage && typeof payload.thread_token_usage === 'object'
            ? payload.thread_token_usage
            : payload.turn_token_usage && typeof payload.turn_token_usage === 'object'
              ? payload.turn_token_usage
              : {}
        ) as Record<string, unknown>
        if (Number(usage.input_tokens ?? 0) > 0) {
          latestContextInputTokens = Number(usage.input_tokens)
        }
        if (Number(usage.cached_input_tokens ?? 0) >= 0 && usage.cached_input_tokens !== undefined) {
          latestCachedInputTokens = Number(usage.cached_input_tokens)
        }
        const curTotalOut = Number(threadUsage.output_tokens ?? 0)
        if (curTotalOut > 0) {
          totalOutputTokens = curTotalOut
          if (tsMs !== null) {
            const prev = outSamples[outSamples.length - 1]
            if (!prev || curTotalOut > prev.totalOut) {
              outSamples.push({ tsMs, totalOut: curTotalOut })
            }
          }
        }
        const lastOut = Number(usage.output_tokens ?? 0)
        if (lastOut > 0 && tsMs !== null && callGenStartMs !== null) {
          const genSec = (tsMs - callGenStartMs) / 1000
          if (genSec >= 0.25) {
            callSamples.push({ out: lastOut, genSec })
          }
        }
        callGenStartMs = null
      } else if (
        type === 'response_item' &&
        (payloadType === 'reasoning' ||
          payloadType === 'function_call' ||
          payloadType === 'custom_tool_call' ||
          (payloadType === 'message' && payload.role === 'assistant'))
      ) {
        // Track start of model generation for the current API call (excludes TTFT / tool execution time)
        if (tsMs !== null && callGenStartMs === null) {
          callGenStartMs = tsMs
        }
      } else if (type === 'event_msg' && payloadType === 'token_count') {
        const info = (
          payload.info && typeof payload.info === 'object' ? payload.info : {}
        ) as Record<string, unknown>
        const lastUsage = (
          info.last_token_usage && typeof info.last_token_usage === 'object'
            ? info.last_token_usage
            : {}
        ) as Record<string, unknown>
        const totalUsage = (
          info.total_token_usage && typeof info.total_token_usage === 'object'
            ? info.total_token_usage
            : {}
        ) as Record<string, unknown>
        if (Number(lastUsage.input_tokens ?? 0) > 0) {
          latestContextInputTokens = Number(lastUsage.input_tokens)
        }
        if (Number(lastUsage.cached_input_tokens ?? 0) >= 0 && lastUsage.cached_input_tokens !== undefined) {
          latestCachedInputTokens = Number(lastUsage.cached_input_tokens)
        }
        const lastOut = Number(lastUsage.output_tokens ?? 0)
        if (lastOut > 0 && tsMs !== null && callGenStartMs !== null) {
          const genSec = (tsMs - callGenStartMs) / 1000
          if (genSec >= 0.25) {
            callSamples.push({ out: lastOut, genSec })
          }
          callGenStartMs = null
        }

        const curTotalOut = Number(totalUsage.output_tokens ?? 0)
        if (curTotalOut > 0) {
          totalOutputTokens = curTotalOut
          if (tsMs !== null) {
            const prev = outSamples[outSamples.length - 1]
            if (!prev || curTotalOut > prev.totalOut) {
              outSamples.push({ tsMs, totalOut: curTotalOut })
            }
          }
        }
      } else if (type === 'response_item' && payloadType === 'message' && payload.role === 'user') {
        const txt = typeof payload.content === 'string' ? payload.content : JSON.stringify(payload.content ?? '')
        if (!txt.includes('<environment_context>')) {
          realUserTurns++
        }
      }
    }
  } catch {
    return null
  }

  let outputTokensPerSec = 0
  const longSamples = callSamples.filter((s) => s.genSec >= 1.0 && s.out >= 20)
  if (longSamples.length > 0) {
    const recent = longSamples.slice(-3)
    const sumOut = recent.reduce((acc, s) => acc + s.out, 0)
    const sumSec = recent.reduce((acc, s) => acc + s.genSec, 0)
    const recentAvg = sumSec > 0 ? sumOut / sumSec : 0
    const newest = callSamples[callSamples.length - 1]
    if (newest && newest.genSec >= 1.0 && newest.out >= 20) {
      const latestRate = newest.out / newest.genSec
      outputTokensPerSec = Math.round((latestRate * 0.6 + recentAvg * 0.4) * 10) / 10
    } else {
      outputTokensPerSec = Math.round(recentAvg * 10) / 10
    }
  } else if (callSamples.length > 0) {
    const recent = callSamples.slice(-3)
    const sumOut = recent.reduce((acc, s) => acc + s.out, 0)
    const sumSec = recent.reduce((acc, s) => acc + s.genSec, 0)
    if (sumSec > 0) {
      outputTokensPerSec = Math.round((sumOut / sumSec) * 10) / 10
    }
  } else if (outSamples.length >= 2) {
    const last = outSamples[outSamples.length - 1]
    const prev = outSamples[outSamples.length - 2]
    const deltaSec = (last.tsMs - prev.tsMs) / 1000
    const deltaOut = last.totalOut - prev.totalOut
    if (deltaSec >= 0.5 && deltaOut > 0) {
      outputTokensPerSec = Math.round((deltaOut / deltaSec) * 10) / 10
    }
  } else if (outSamples.length === 1 && firstTsMs !== null) {
    const deltaSec = (outSamples[0].tsMs - firstTsMs) / 1000
    if (deltaSec >= 0.5 && outSamples[0].totalOut > 0) {
      outputTokensPerSec = Math.round((outSamples[0].totalOut / deltaSec) * 10) / 10
    }
  }

  return {
    assistantTurns: Math.max(0, apiCalls - 1),
    latestContextInputTokens,
    latestCachedInputTokens,
    totalOutputTokens,
    outputTokensPerSec,
    realUserTurns
  }
}

export class CodexAdapter implements CliAdapter {
  readonly type = 'codex' as const
  readonly displayName = 'Codex CLI (Responses + WebSocket)'
  readonly supported = true

  async checkEnvironment(binaryPath = 'codex'): Promise<AdapterEnvCheck> {
    const resolved = await resolveCliBinary('codex', binaryPath)
    if (!resolved) {
      return {
        available: false,
        version: null,
        path: null,
        error: 'Codex CLI binary not found. Install it or set a custom path.'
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
    const homeDir = path.join(options.workerDir, 'codex-home')
    fs.mkdirSync(homeDir, { recursive: true })
    const configPath = path.join(homeDir, 'config.toml')
    const toml = buildCodexConfigToml({
      model: options.account.model,
      baseUrl: options.account.baseUrl,
      wsBaseUrl: options.account.wsBaseUrl,
      apiKey: options.account.apiKey,
      reasoningEffort: options.reasoningEffort,
      approvalPolicy: options.approvalPolicy
    })
    fs.writeFileSync(configPath, toml, { mode: 0o600 })
    return {
      homeDir,
      envOverrides: {
        CODEX_HOME: homeDir
      }
    }
  }

  async runTurn(
    options: RunTurnOptions,
    onEvent: (event: NormalizedCliEvent) => void
  ): Promise<RunTurnResult> {
    const bin = (await resolveCliBinary('codex', options.binaryPath)) ?? (options.binaryPath.trim() || 'codex')
    const approvalPolicy = options.approvalPolicy ?? 'never'
    const baseArgs = options.externalSessionId
      ? [
          'exec',
          'resume',
          options.externalSessionId,
          '--json',
          '--skip-git-repo-check',
          '-c',
          'sandbox_mode="workspace-write"',
          '-c',
          `approval_policy="${approvalPolicy}"`,
          options.prompt
        ]
      : [
          'exec',
          '--json',
          '-s',
          'workspace-write',
          '-c',
          `approval_policy="${approvalPolicy}"`,
          '--skip-git-repo-check',
          options.prompt
        ]

    let command = bin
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
        bin,
        ...baseArgs
      ]
    } else if (process.platform === 'win32') {
      const spec = resolveWinSpawnSpec(bin, baseArgs)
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
      let sawPolicyOrSecretBlock = false
      let sawSessionLimitOrCompactError = false
      let lastRolloutSyncMs = 0
      let hasRolloutSync = false
      let lastSyncedKey = ''

      const syncRolloutNow = (emitSilentIfChanged: boolean) => {
        if (!externalSessionId) return null
        const live = readCodexRolloutMetrics(options.preparedHome.homeDir, externalSessionId)
        if (!live) return null
        hasRolloutSync = true
        lastRolloutSyncMs = Date.now()
        const key = `${live.assistantTurns}:${live.latestContextInputTokens}:${live.latestCachedInputTokens}:${live.totalOutputTokens}:${live.outputTokensPerSec ?? 0}`
        if (emitSilentIfChanged && key !== lastSyncedKey) {
          lastSyncedKey = key
          onEvent({
            kind: 'token_usage',
            silent: true,
            summary: `Rollout live sync (turns: ${live.assistantTurns}, ctx_in: ${live.latestContextInputTokens}, out: ${live.totalOutputTokens}, speed: ${live.outputTokensPerSec ?? 0} tok/s)`,
            authoritativeAssistantTurns: live.assistantTurns,
            assistantTurnDelta: 0,
            inputTokens: live.latestContextInputTokens > 0 ? live.latestContextInputTokens : undefined,
            cachedInputTokens: live.latestCachedInputTokens,
            authoritativeOutputTokens: live.totalOutputTokens,
            tokensPerSec: live.outputTokensPerSec ?? 0
          })
        } else {
          lastSyncedKey = key
        }
        return live
      }

      const rolloutPollTimer = setInterval(() => {
        syncRolloutNow(true)
      }, 1000)
      rolloutPollTimer.unref?.()

      const handleAbort = () => {
        if (!child.killed) {
          child.kill('SIGTERM')
        }
      }
      options.signal?.addEventListener('abort', handleAbort, { once: true })

      const processLine = (line: string) => {
        const evt = parseCodexJsonLine(line)
        if (!evt) return
        if (evt.externalSessionId) externalSessionId = evt.externalSessionId
        if (evt.isRateLimit429) sawRateLimit429 = true
        if (evt.isDailyLimit) sawDailyLimit = true
        if (evt.isTransientError) sawTransientError = true
        if (evt.isPolicyOrSecretBlock) sawPolicyOrSecretBlock = true
        if (evt.isSessionLimitOrCompactError) sawSessionLimitOrCompactError = true
        if (evt.kind === 'error') lastError = evt.summary

        // Keep UI turn, context, output & speed metrics aligned with the real rollout JSONL in real time
        if (externalSessionId && (evt.kind === 'tool_end' || evt.kind === 'token_usage')) {
          if (Date.now() - lastRolloutSyncMs >= 1000) {
            const live = syncRolloutNow(false)
            if (live) {
              evt.authoritativeAssistantTurns = live.assistantTurns
              evt.assistantTurnDelta = 0
              if (live.latestContextInputTokens > 0) evt.inputTokens = live.latestContextInputTokens
              if (live.latestCachedInputTokens >= 0) evt.cachedInputTokens = live.latestCachedInputTokens
              evt.authoritativeOutputTokens = live.totalOutputTokens
              evt.tokensPerSec = live.outputTokensPerSec ?? 0
            }
          } else if (hasRolloutSync) {
            // Prevent rapid parallel tool bursts from inflating assistant turns between rollout syncs
            evt.assistantTurnDelta = 0
          }
        }
        onEvent(evt)
      }

      child.stdout?.on('data', (chunk: Buffer) => {
        stdoutBuffer += chunk.toString('utf8')
        const lines = stdoutBuffer.split(/\r?\n/)
        stdoutBuffer = lines.pop() ?? ''
        for (const line of lines) {
          processLine(line)
        }
      })

      child.stderr?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8')
        stderrBuffer += text
        const lines = stderrBuffer.split(/\r?\n/)
        stderrBuffer = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.trim()) continue
          const flags = detectRateOrLimitFlags(line)
          if (flags.isRateLimit429) sawRateLimit429 = true
          if (flags.isDailyLimit) sawDailyLimit = true
          if (flags.isTransientError) sawTransientError = true
          if (flags.isPolicyOrSecretBlock) sawPolicyOrSecretBlock = true
          if (flags.isSessionLimitOrCompactError) sawSessionLimitOrCompactError = true
          if (
            flags.isRateLimit429 ||
            flags.isDailyLimit ||
            flags.isTransientError ||
            flags.isPolicyOrSecretBlock ||
            flags.isSessionLimitOrCompactError
          ) {
            lastError = line.trim().slice(0, 300)
            onEvent({
              kind: 'error',
              summary: line.trim().slice(0, 300),
              ...flags
            })
          }
        }
      })

      child.on('error', (err) => {
        clearInterval(rolloutPollTimer)
        options.signal?.removeEventListener('abort', handleAbort)
        const msg = err.message
        onEvent({ kind: 'error', summary: `Failed to spawn Codex CLI: ${msg}` })
        resolve({
          exitCode: -1,
          externalSessionId,
          lastError: msg,
          sawRateLimit429,
          sawDailyLimit,
          sawTransientError,
          sawPolicyOrSecretBlock,
          sawSessionLimitOrCompactError
        })
      })

      child.on('close', (code) => {
        clearInterval(rolloutPollTimer)
        options.signal?.removeEventListener('abort', handleAbort)
        if (stdoutBuffer.trim()) processLine(stdoutBuffer)
        if (stderrBuffer.trim()) {
          const flags = detectRateOrLimitFlags(stderrBuffer)
          if (flags.isRateLimit429) sawRateLimit429 = true
          if (flags.isDailyLimit) sawDailyLimit = true
          if (flags.isTransientError) sawTransientError = true
          if (flags.isPolicyOrSecretBlock) sawPolicyOrSecretBlock = true
          if (flags.isSessionLimitOrCompactError) sawSessionLimitOrCompactError = true
          if (code !== 0 && !lastError) {
            lastError = stderrBuffer.trim().slice(0, 300)
          }
        }
        const authoritativeMetrics = externalSessionId
          ? readCodexRolloutMetrics(options.preparedHome.homeDir, externalSessionId) ?? undefined
          : undefined
        if (authoritativeMetrics && authoritativeMetrics.latestContextInputTokens > 0) {
          onEvent({
            kind: 'token_usage',
            summary: `Rollout synced (turns: ${authoritativeMetrics.assistantTurns}, ctx_in: ${authoritativeMetrics.latestContextInputTokens}, cached: ${authoritativeMetrics.latestCachedInputTokens}, out: ${authoritativeMetrics.totalOutputTokens}, speed: ${authoritativeMetrics.outputTokensPerSec ?? 0} tok/s)`,
            authoritativeAssistantTurns: authoritativeMetrics.assistantTurns,
            assistantTurnDelta: 0,
            inputTokens: authoritativeMetrics.latestContextInputTokens,
            cachedInputTokens: authoritativeMetrics.latestCachedInputTokens,
            authoritativeOutputTokens: authoritativeMetrics.totalOutputTokens,
            tokensPerSec: authoritativeMetrics.outputTokensPerSec ?? 0
          })
        }
        resolve({
          exitCode: code,
          externalSessionId,
          lastError,
          sawRateLimit429,
          sawDailyLimit,
          sawTransientError,
          sawPolicyOrSecretBlock,
          sawSessionLimitOrCompactError,
          authoritativeMetrics
        })
      })
    })
  }

  buildExternalResumeCommand(options: ExternalResumeOptions): string {
    const bin = options.binaryPath.trim() || 'codex'
    if (process.platform === 'win32') {
      return `set CODEX_HOME=${quoteShellArg(options.preparedHome.homeDir)} && cd /d ${quoteShellArg(options.worktreePath)} && ${bin} resume ${options.externalSessionId}`
    }
    return `CODEX_HOME=${quoteShellArg(options.preparedHome.homeDir)} cd ${quoteShellArg(options.worktreePath)} && CODEX_HOME=${quoteShellArg(options.preparedHome.homeDir)} ${bin} resume ${options.externalSessionId}`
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
        // Try next terminal emulator
      }
    }

    throw new Error(`No supported terminal emulator found. Run manually:\n${cmd}`)
  }
}
