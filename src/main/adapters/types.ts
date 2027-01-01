import type {
  AccountWithSecret,
  CliType,
  CodexApprovalPolicy,
  ReasoningEffort,
  SessionEventKind
} from '@shared/types'

export interface NormalizedCliEvent {
  kind: SessionEventKind
  summary: string
  rawJson?: string
  externalSessionId?: string
  assistantTurnDelta?: number
  authoritativeAssistantTurns?: number
  toolCallStartedId?: string
  toolCallCompletedId?: string
  inputTokens?: number
  cachedInputTokens?: number
  outputTokens?: number
  authoritativeOutputTokens?: number
  tokensPerSec?: number
  silent?: boolean
  isRateLimit429?: boolean
  isDailyLimit?: boolean
  isTransientError?: boolean
  isPolicyOrSecretBlock?: boolean
  isSessionLimitOrCompactError?: boolean
}

export interface AdapterEnvCheck {
  available: boolean
  version: string | null
  path: string | null
  error?: string
}

export interface PrepareHomeOptions {
  account: AccountWithSecret
  workerDir: string
  reasoningEffort?: ReasoningEffort
  approvalPolicy?: CodexApprovalPolicy
}

export interface PreparedHome {
  homeDir: string
  envOverrides: Record<string, string>
}

export interface RunTurnOptions {
  binaryPath: string
  worktreePath: string
  preparedHome: PreparedHome
  prompt: string
  externalSessionId: string | null
  enableBwrapOnLinux: boolean
  approvalPolicy?: CodexApprovalPolicy
  signal?: AbortSignal
}

export interface AuthoritativeSessionMetrics {
  assistantTurns: number
  latestContextInputTokens: number
  latestCachedInputTokens: number
  totalOutputTokens: number
  outputTokensPerSec?: number
  realUserTurns?: number
}

export interface RunTurnResult {
  exitCode: number | null
  externalSessionId: string | null
  lastError: string | null
  sawRateLimit429: boolean
  sawDailyLimit: boolean
  sawTransientError: boolean
  sawPolicyOrSecretBlock?: boolean
  sawSessionLimitOrCompactError?: boolean
  authoritativeMetrics?: AuthoritativeSessionMetrics
}

export interface ExternalResumeOptions {
  binaryPath: string
  worktreePath: string
  preparedHome: PreparedHome
  externalSessionId: string
}

export interface CliAdapter {
  readonly type: CliType
  readonly displayName: string
  readonly supported: boolean

  checkEnvironment(binaryPath?: string): Promise<AdapterEnvCheck>
  prepareIsolatedHome(options: PrepareHomeOptions): Promise<PreparedHome>
  runTurn(
    options: RunTurnOptions,
    onEvent: (event: NormalizedCliEvent) => void
  ): Promise<RunTurnResult>
  buildExternalResumeCommand(options: ExternalResumeOptions): string
  launchExternalTerminal(options: ExternalResumeOptions): Promise<void>
}
