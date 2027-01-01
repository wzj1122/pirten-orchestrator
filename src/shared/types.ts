export type CliType = 'codex' | 'opencode' | 'gemini-cli'

export type InstallTarget = 'dsh' | CliType

export type RegistryMode = 'auto' | 'custom' | 'system'

export interface MirrorProbeResult {
  id: string
  name: string
  url: string
  ok: boolean
  latencyMs: number | null
  error?: string
}

export interface MirrorSpeedTestResult {
  npmRegistries: MirrorProbeResult[]
  nodeMirrors: MirrorProbeResult[]
  recommendedNpmRegistry: string | null
  recommendedNodeMirror: string | null
  testedAt: number
}

export interface InstallOptions {
  registryMode?: RegistryMode
  registryUrl?: string
  nodeMirrorUrl?: string
}

export type ReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'persistent'

export interface SupervisorStep {
  id: string
  kind: 'thinking' | 'tool_call' | 'tool_result' | 'error'
  title: string
  detail?: string
  status: 'loading' | 'success' | 'error'
  timestamp: number
}

export type SupervisorProvider = 'openai-compatible' | 'anthropic'

export type RunStatus =
  | 'planning'
  | 'awaiting_approval'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'

export type TaskStatus =
  | 'queued'
  | 'running'
  | 'handing_off'
  | 'verifying'
  | 'ready_to_merge'
  | 'merged'
  | 'failed'
  | 'paused'

export type SessionStatus =
  | 'running'
  | 'handing_off'
  | 'handed_off'
  | 'completed'
  | 'failed'

export type SessionEventKind =
  | 'system'
  | 'user'
  | 'assistant'
  | 'thinking'
  | 'tool_start'
  | 'tool_end'
  | 'token_usage'
  | 'handoff'
  | 'error'

export type StrategyMode =
  | 'recovery'
  | 'cautious'
  | 'high-throughput'
  | 'suspended'
  | 'manual'

export interface PirtenFailureReason {
  code: string
  label: string
  hint: string
  count: number
}

export interface AccountRecord {
  id: string
  name: string
  apiKeyMasked: string
  baseUrl: string
  wsBaseUrl: string
  model: string
  maxConcurrency: number
  activeSessions: number
  passRate: number
  reviewedSessions: number
  enabled: boolean
  cooldownUntil: number | null
  dailyLimitedUntil: number | null
  hasWebAuth: boolean
  needsReauth?: boolean
  hasGeminiKey?: boolean
  loginEmail?: string | null
  hasSavedPassword?: boolean
  pirtenUserId: string | null
  strategyMode: StrategyMode
  strategyNote: string | null
  recommendedHandoffTurns: number | null
  suspendWarning: string | null
  failureReasons: PirtenFailureReason[]
  lastSyncedAt: number | null
  magpieProviderId: string | null
  magpieSyncedAt: number | null
  recent20Passed?: number | null
  recent20Total?: number | null
  coolingSessionsCount?: number
  pendingConfirmCount?: number
  unlimitedEligible?: boolean
  unlimitedProgressNote?: string | null
  preferDirectWebSocket?: boolean
  createdAt: number
}

export interface AccountWithSecret extends AccountRecord {
  apiKey: string
  geminiApiKey?: string | null
  authToken: string | null
  refreshToken: string | null
  tokenExpiresAt: number | null
  loginPassword?: string | null
}

export interface PirtenModelTrendPoint {
  at: string
  value: number | null
  samples: number
}

export interface PirtenModelStatusItem {
  name: string
  status: 'healthy' | 'unstable' | 'down' | string
  ttftMs: number | null
  totalMs: number | null
  speed: number | null
  cacheHit: number | null
  degraded1h: number | null
  normal1h: number | null
  samples: number
  trend: PirtenModelTrendPoint[]
}

export interface PirtenModelStatusSnapshot {
  updatedAt: string
  degraded: boolean
  models: PirtenModelStatusItem[]
}

export interface OpenPirtenAuthInput {
  mode: 'login' | 'register'
  accountId?: string
}

export interface PirtenSyncResult {
  ok: boolean
  account?: AccountRecord
  consented?: boolean
  strategyMode?: StrategyMode
  strategyNote?: string
  error?: string
}

export interface PirtenAuthConfig {
  allowedRegistrationEmailDomains: string[]
  foreignEduEnabled: boolean
  githubEnabled: boolean
  githubRequired: boolean
  githubMinAccountAgeDays: number
  githubMinPublicRepos: number
  githubMinRepoAgeDays: number
  githubRequireNonForkRepo: boolean
}

export interface EmailEligibilityResult {
  eligible: boolean
  needsGithub: boolean
  reason: string
}

export interface RunMessage {
  id: string
  runId: string
  role: 'user' | 'assistant' | 'system'
  content: string
  thinking?: string | null
  steps?: SupervisorStep[]
  createdAt: number
}

export interface FetchModelsInput {
  provider: SupervisorProvider
  baseUrl: string
  apiKey?: string
  profileId?: string
}

export interface FetchModelsResult {
  ok: boolean
  models: string[]
  error?: string
}

export interface PirtenPublicSettings {
  turnstileEnabled: boolean
  turnstileSiteKey: string | null
  registrationEnabled: boolean
  emailVerifyEnabled: boolean
}

export interface DirectLoginInput {
  email: string
  password?: string
  useSavedPassword?: boolean
  turnstileToken?: string
  accountId?: string
}

export interface SendVerifyCodeInput {
  email: string
  turnstileToken?: string
}

export interface DirectRegisterInput {
  email: string
  password: string
  verifyCode: string
  birthYm: string
  consentAuthorized: boolean
  turnstileToken?: string
}

export interface CreateAccountInput {
  name: string
  apiKey: string
  baseUrl?: string
  wsBaseUrl?: string
  model?: string
  maxConcurrency?: number
  passRate?: number
  reviewedSessions?: number
  enabled?: boolean
}

export interface UpdateAccountInput {
  id: string
  name?: string
  apiKey?: string
  baseUrl?: string
  wsBaseUrl?: string
  model?: string
  maxConcurrency?: number
  passRate?: number
  reviewedSessions?: number
  enabled?: boolean
  cooldownUntil?: number | null
  dailyLimitedUntil?: number | null
}

export interface SupervisorProfile {
  id: string
  name: string
  provider: SupervisorProvider
  baseUrl: string
  apiKeyMasked: string
  model: string
  isDefault: boolean
  createdAt: number
}

export interface SupervisorProfileWithSecret extends SupervisorProfile {
  apiKey: string
}

export interface CreateSupervisorInput {
  name: string
  provider: SupervisorProvider
  baseUrl: string
  apiKey?: string
  cloneKeyFromProfileId?: string
  model: string
  isDefault?: boolean
}

export interface BatchUpdateVendorInput {
  matchProvider: SupervisorProvider
  matchBaseUrl: string
  provider?: SupervisorProvider
  baseUrl?: string
  apiKey?: string
}

export interface SupervisorModelHealth {
  profileId: string
  cooldownUntil: number | null
  consecutiveFailures: number
  lastError: string | null
}

export interface DiskUsageReport {
  worktreesBytes: number
  workersBytes: number
  logsBytes: number
  worktreesCount: number
  cleanableWorktreesCount: number
}

export interface DiskCleanupResult {
  freedBytes: number
  removedWorktrees: number
  clearedLogFiles: number
}

export interface MagpieDetectionResult {
  installed: boolean
  running: boolean
  version: string | null
  binaryPath: string | null
  baseUrl: string | null
  models: string[]
}

export interface MagpieSyncResult {
  ok: boolean
  synced: Array<{
    accountId: string
    accountName: string
    providerId: string
    action: 'added' | 'updated'
  }>
  errors: string[]
}

export interface UpdateSupervisorInput {
  id: string
  name?: string
  provider?: SupervisorProvider
  baseUrl?: string
  apiKey?: string
  model?: string
  isDefault?: boolean
}

export interface OrchestrationRun {
  id: string
  projectPath: string
  baseBranch: string
  goal: string
  status: RunStatus
  autoApprovePlan: boolean
  autoMerge: boolean
  conversationId?: string | null
  createdAt: number
  updatedAt: number
}

export interface TaskRecord {
  id: string
  runId: string
  title: string
  description: string
  scopePaths: string[]
  acceptanceCriteria: string[]
  cliType: CliType
  model: string | null
  reasoningEffort: ReasoningEffort
  status: TaskStatus
  worktreePath: string | null
  branchName: string | null
  assignedAccountId: string | null
  currentSessionId: string | null
  handoffCount: number
  errorMessage: string | null
  conversationId?: string | null
  createdAt: number
  updatedAt: number
}

export interface SessionRecord {
  id: string
  taskId: string
  accountId: string
  cliType: CliType
  externalSessionId: string | null
  status: SessionStatus
  userTurns: number
  assistantAndToolTurns: number
  inputTokens: number
  cachedInputTokens: number
  outputTokens: number
  tokensPerSec?: number
  pendingToolCalls: number
  startedAt: number
  endedAt: number | null
}

export interface SessionEvent {
  id: string
  sessionId: string
  taskId: string
  timestamp: number
  kind: SessionEventKind
  summary: string
  rawJson: string | null
}

export interface WorkerSettledEvent {
  taskId: string
  runId: string
  conversationId?: string | null
  title: string
  status: TaskStatus
  userTurns: number
  assistantAndToolTurns: number
  inputTokens: number
  outputTokens: number
  tokensPerSec: number
  qualityGateReady: boolean
  errorMessage: string | null
  timestamp: number
}

export type CloseBehavior = 'minimize-to-tray' | 'quit'

export interface CloseRequestEvent {
  reason: 'first-time' | 'tasks-running'
  activeWorkers: number
  currentBehavior: CloseBehavior
}

export interface AppUpdateInfo {
  currentVersion: string
  latestVersion: string | null
  hasUpdate: boolean
  prerelease: boolean
  releaseUrl: string
  downloadUrl: string | null
  notes: string
  error: string | null
  canAutoUpdate?: boolean
}

export interface AppUpdateProgress {
  phase: 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'not-available' | 'error'
  version?: string | null
  percent?: number
  bytesPerSecond?: number
  transferred?: number
  total?: number
  message?: string | null
}

export interface CliUpdateInfo {
  latestVersion: string | null
  hasUpdate: boolean
  latencyMs?: number | null
  registryUsed?: string | null
}

export type CodexApprovalPolicy = 'never' | 'on-failure' | 'on-request'

export type AccountSelectionStrategy =
  | 'pass-rate'
  | 'round-robin'
  | 'weighted'
  | 'least-loaded'
  | 'manual'

export interface AppSettings {
  codexBinaryPath: string
  opencodeBinaryPath: string
  geminiBinaryPath?: string
  geminiCliPreference?: 'gemini-cli' | 'opencode'
  defaultCliType: CliType
  defaultWorkspaceDir?: string
  worktreeBaseDir: string
  workersBaseDir?: string
  dshHomeDir?: string
  handoffTurnThreshold: number
  handoffTokenThreshold: number
  minUserTurns: number
  minAssistantTurns: number
  planFirstUserTurn?: boolean
  singleAccountPerRun?: boolean
  codexApprovalPolicy?: CodexApprovalPolicy
  maxConsecutiveRetries?: number
  accountSelectionStrategy?: AccountSelectionStrategy
  defaultManualAccountId?: string | null
  enableBwrapOnLinux: boolean
  autoMerge: boolean
  autoApprovePlan: boolean
  accountSyncIntervalSec: number
  supervisorMaxTokens: number
  defaultWorkerModel: string
  defaultReasoningEffort: ReasoningEffort
  routeWorkersViaMagpie: boolean
  onboardingCompleted?: boolean
  closeBehavior?: CloseBehavior
  closeBehaviorPrompted?: boolean
  auxiliarySupervisorId?: string | null
  auxiliaryModel?: string | null
  mainModelChain?: string[]
  auxiliaryModelChain?: string[]
  favoriteWorkspaces?: string[]
  rememberLastWorkspace?: boolean
  lastWorkspaceDir?: string
  enableDesktopNotifications?: boolean
  maxGlobalConcurrency?: number
  autoRescueCoolingFailures?: boolean
  receiveBetaUpdates?: boolean
}

export type DshPermissionPreset = 'danger-full-access' | 'workspace-write' | 'read-only'

export interface DshToolCallItem {
  id: string
  name: string
  detail?: string
  status: 'running' | 'done' | 'error'
}

export type DshMessageBlock =
  | { id: string; type: 'thinking'; text: string }
  | { id: string; type: 'text'; text: string }
  | { id: string; type: 'tool_group'; tools: DshToolCallItem[] }

export interface DshConversation {
  id: string
  title: string
  permissionMode: DshPermissionPreset
  modelLabel: string | null
  workspaceDir?: string | null
  pinnedAccountId?: string | null
  createdAt: number
  updatedAt: number
}

export interface DshMessageUsage {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
  totalTokens?: number
  tps?: number
}

export interface DshMessageItem {
  id: string
  conversationId: string
  role: 'user' | 'assistant' | 'system'
  content: string
  thinking?: string | null
  toolCalls: DshToolCallItem[]
  blocks?: DshMessageBlock[]
  status: 'streaming' | 'done' | 'error'
  startedAt?: number | null
  completedAt?: number | null
  stopReason?: 'completed' | 'aborted' | 'error' | 'max-tokens' | null
  usage?: DshMessageUsage | null
  createdAt: number
}

export interface DshStreamEvent {
  conversationId: string
  messageId: string
  kind: 'delta' | 'thinking' | 'tool_start' | 'tool_end' | 'done' | 'error' | 'system'
  text?: string
  tool?: DshToolCallItem
  blocks?: DshMessageBlock[]
  sourceKind?: string
  modelLabel?: string
  startedAt?: number
  completedAt?: number
  stopReason?: DshMessageItem['stopReason']
  usage?: DshMessageUsage | null
}

export interface PirtenQualitySessionItem {
  id: string
  verdict: 'pass' | 'fail' | 'in_progress' | 'pending' | string
  userTurns: number
  assistantTurns: number
  recordedAt: string | null
  recordedAtMs: number | null
  settledAt: string | null
  coolingUntil: string | null
  coolingUntilMs: number | null
  inCoolingWindow: boolean
  failureReasons: string[]
  matchedTaskId: string | null
  matchedTaskTitle: string | null
  matchedExternalSessionId: string | null
  canRescue: boolean
}

export interface PirtenQualityDetails {
  accountId: string
  accountName: string
  passRatePct: number
  passed: number
  failed: number
  judged: number
  inProgress: number
  concurrency: number
  suspendWarning: string | null
  failureReasons: PirtenFailureReason[]
  sessions: PirtenQualitySessionItem[]
  fetchedAt: number
}

export interface RescueSessionResult {
  ok: boolean
  message: string
  assistantTurns?: number
  userTurns?: number
}

export interface ProposedSubtask {
  title: string
  description: string
  scopePaths: string[]
  acceptanceCriteria: string[]
}

export interface EnvironmentCheckResult {
  platform: string
  node: {
    available: boolean
    version: string | null
    majorVersion: number | null
    meetsDshRequirement: boolean
    managed?: boolean
    error?: string
  }
  npm: { available: boolean; version: string | null; path: string | null; error?: string }
  dsh: {
    available: boolean
    version: string | null
    path: string | null
    installPackage: string
    error?: string
  }
  git: { available: boolean; version: string | null; error?: string }
  codex: { available: boolean; version: string | null; path: string | null; error?: string }
  opencode: { available: boolean; version: string | null; path: string | null; error?: string }
  bwrap: { available: boolean; version: string | null; error?: string }
  adapters: Array<{
    type: CliType
    displayName: string
    supported: boolean
    available: boolean
    version: string | null
    path: string | null
    installPackage: string
  }>
  defaultPaths?: {
    defaultWorkspaceDir: string
    worktreeBaseDir: string
    workersBaseDir: string
    dshHomeDir: string
  }
}

export interface AutoSetupInput {
  selectedCli: CliType
  installDshIfMissing?: boolean
  installCliIfMissing?: boolean
  configureDefaultCli?: boolean
  startDshAfterSetup?: boolean
  registryMode?: RegistryMode
  registryUrl?: string
  nodeMirrorUrl?: string
  defaultWorkspaceDir?: string
  worktreeBaseDir?: string
  workersBaseDir?: string
}

export interface AutoSetupResult {
  ok: boolean
  nodeInstalled?: boolean
  nodeVersion?: string | null
  usedRegistry?: string | null
  dshInstalled: boolean
  dshPath: string | null
  dshVersion: string | null
  cliInstalled: boolean
  cliType: CliType
  cliPath: string | null
  cliVersion: string | null
  dshStarted: boolean
  dshInitializedOnly?: boolean
  error?: string
}

export interface CliInstallLogEvent {
  cliType: InstallTarget
  chunk: string
  done?: boolean
  success?: boolean
  error?: string
}

export interface CliInstallResult {
  ok: boolean
  exitCode: number | null
  resolvedPath: string | null
  version: string | null
  usedRegistry?: string | null
  error?: string
}

export interface GitDiffResult {
  branchName: string
  baseBranch: string
  statusShort: string
  diff: string
  hasChanges: boolean
}

export interface MergeResult {
  merged: boolean
  conflict: boolean
  message: string
}

export interface AppSnapshot {
  appVersion: string
  accounts: AccountRecord[]
  supervisorProfiles: SupervisorProfile[]
  runs: OrchestrationRun[]
  tasks: TaskRecord[]
  sessions: SessionRecord[]
  settings: AppSettings
}

export interface ConnectionTestResult {
  ok: boolean
  latencyMs: number
  model?: string
  error?: string
}

export interface PlanRunInput {
  projectPath: string
  baseBranch?: string
  goal: string
  maxParallelTasks?: number
  cliType?: CliType
  workerModel?: string
  reasoningEffort?: ReasoningEffort
  autoApprovePlan?: boolean
  autoMerge?: boolean
}

export interface UpdateTaskDraftInput {
  id: string
  title?: string
  description?: string
  scopePaths?: string[]
  acceptanceCriteria?: string[]
}

export interface CreateManualTaskInput {
  projectPath: string
  baseBranch?: string
  title: string
  description: string
  scopePaths?: string[]
  acceptanceCriteria?: string[]
  cliType?: CliType
  workerModel?: string
  reasoningEffort?: ReasoningEffort
  conversationId?: string | null
}

export interface RescuableSummary {
  totalRescuable: number
  byConversationId: Record<string, number>
  byTaskId: Record<string, number>
}

export interface ResetSettingsOptions {
  resetDshHome?: boolean
  reopenOnboarding?: boolean
}

export interface ResetSettingsResult {
  ok: boolean
  settings: AppSettings
  dshReset?: boolean
  error?: string
}

export interface DshRuntimeState {
  status: 'stopped' | 'starting' | 'running' | 'error' | 'not_installed'
  url: string | null
  dshHome: string
  dshBinary: string | null
  mcpPort: number | null
  error?: string | null
  runningConversationIds?: string[]
  runningStartedAt?: Record<string, number>
}
