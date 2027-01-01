import crypto from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import type { SqlValue } from 'sql.js'
import {
  DEFAULT_HANDOFF_TOKENS,
  DEFAULT_HANDOFF_TURNS,
  MIN_PASSING_ASSISTANT_TURNS,
  MIN_USER_TURNS,
  PIRTEN_DEFAULT_BASE_URL,
  PIRTEN_DEFAULT_MODEL,
  PIRTEN_DEFAULT_WS_URL,
  evaluateUnlimitedQuotaProgress,
  maskSecret
} from '@shared/pirten-rules'
import type {
  AccountRecord,
  AccountWithSecret,
  AppSettings,
  BatchUpdateVendorInput,
  CliType,
  CreateAccountInput,
  CreateSupervisorInput,
  DshConversation,
  DshMessageBlock,
  DshMessageItem,
  DshPermissionPreset,
  DshToolCallItem,
  OrchestrationRun,
  PirtenFailureReason,
  ReasoningEffort,
  RunMessage,
  RunStatus,
  SessionEvent,
  SessionEventKind,
  SessionRecord,
  SessionStatus,
  StrategyMode,
  SupervisorProfile,
  SupervisorProfileWithSecret,
  SupervisorProvider,
  SupervisorStep,
  TaskRecord,
  TaskStatus,
  UpdateAccountInput,
  UpdateSupervisorInput
} from '@shared/types'
import { SecretStore } from '../security/secret-store'
import { AppDatabase } from './database'

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`
}

function defaultSettings(): AppSettings {
  return {
    codexBinaryPath: 'codex',
    opencodeBinaryPath: 'opencode',
    geminiBinaryPath: 'gemini',
    geminiCliPreference: 'gemini-cli',
    defaultCliType: 'codex',
    defaultWorkspaceDir: path.join(os.homedir(), 'pirten-workspace'),
    worktreeBaseDir: path.join(os.homedir(), '.pirten-orchestrator', 'worktrees'),
    workersBaseDir: '',
    dshHomeDir: '',
    handoffTurnThreshold: DEFAULT_HANDOFF_TURNS,
    handoffTokenThreshold: DEFAULT_HANDOFF_TOKENS,
    minUserTurns: MIN_USER_TURNS,
    minAssistantTurns: MIN_PASSING_ASSISTANT_TURNS,
    planFirstUserTurn: true,
    singleAccountPerRun: false,
    codexApprovalPolicy: 'never',
    maxConsecutiveRetries: 3,
    accountSelectionStrategy: 'pass-rate',
    defaultManualAccountId: null,
    enableBwrapOnLinux: false,
    autoMerge: false,
    autoApprovePlan: false,
    accountSyncIntervalSec: 60,
    supervisorMaxTokens: 16384,
    defaultWorkerModel: PIRTEN_DEFAULT_MODEL,
    defaultReasoningEffort: 'medium',
    routeWorkersViaMagpie: false,
    onboardingCompleted: false,
    closeBehavior: 'minimize-to-tray',
    closeBehaviorPrompted: false,
    auxiliarySupervisorId: null,
    auxiliaryModel: null,
    mainModelChain: [],
    auxiliaryModelChain: [],
    favoriteWorkspaces: [],
    rememberLastWorkspace: true,
    lastWorkspaceDir: '',
    enableDesktopNotifications: true,
    maxGlobalConcurrency: 0,
    autoRescueCoolingFailures: false
  }
}

export class Repositories {
  constructor(
    private readonly db: AppDatabase,
    private readonly secrets: SecretStore
  ) {}

  private queryAll<T extends Record<string, SqlValue>>(sql: string, params: SqlValue[] = []): T[] {
    const stmt = this.db.raw.prepare(sql)
    stmt.bind(params)
    const rows: T[] = []
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T)
    }
    stmt.free()
    return rows
  }

  private exec(sql: string, params: SqlValue[] = []): void {
    this.db.raw.run(sql, params)
    this.db.persist()
  }

  // --- Accounts ---
  listAccounts(activeCounts: Map<string, number> = new Map()): AccountRecord[] {
    const rows = this.queryAll<Record<string, SqlValue>>(
      'SELECT * FROM accounts ORDER BY created_at ASC, rowid ASC'
    )
    return rows.map((row) => this.mapAccountPublic(row, activeCounts.get(String(row.id)) ?? 0))
  }

  listAccountsWithSecrets(activeCounts: Map<string, number> = new Map()): AccountWithSecret[] {
    const rows = this.queryAll<Record<string, SqlValue>>(
      'SELECT * FROM accounts ORDER BY created_at ASC, rowid ASC'
    )
    return rows.map((row) => this.mapAccountWithSecret(row, activeCounts.get(String(row.id)) ?? 0))
  }

  getAccountWithSecret(id: string, activeSessions = 0): AccountWithSecret | null {
    const rows = this.queryAll<Record<string, SqlValue>>('SELECT * FROM accounts WHERE id = ?', [
      id
    ])
    if (rows.length === 0) return null
    return this.mapAccountWithSecret(rows[0], activeSessions)
  }

  findAccountByPirtenUserId(pirtenUserId: string): AccountWithSecret | null {
    const rows = this.queryAll<Record<string, SqlValue>>(
      'SELECT * FROM accounts WHERE pirten_user_id = ? LIMIT 1',
      [pirtenUserId]
    )
    if (rows.length === 0) return null
    return this.mapAccountWithSecret(rows[0], 0)
  }

  upsertSyncedPirtenAccount(input: {
    accountId?: string
    pirtenUserId: string
    name: string
    apiKey: string
    baseUrl: string
    wsBaseUrl: string
    model?: string
    authToken: string | null
    refreshToken: string | null
    tokenExpiresAt: number | null
    maxConcurrency: number
    passRate: number
    reviewedSessions: number
    enabled: boolean
    strategyMode: StrategyMode
    strategyNote: string | null
    recommendedHandoffTurns: number | null
    suspendWarning: string | null
    failureReasons: PirtenFailureReason[]
    syncedAt: number
  }): AccountRecord {
    const existing =
      (input.accountId ? this.getAccountWithSecret(input.accountId) : null) ??
      this.findAccountByPirtenUserId(input.pirtenUserId)

    const encKey = this.secrets.encrypt(input.apiKey.trim())
    const encAuth = input.authToken ? this.secrets.encrypt(input.authToken) : null
    const encRefresh = input.refreshToken ? this.secrets.encrypt(input.refreshToken) : null
    const reasonsJson = JSON.stringify(input.failureReasons)

    if (existing) {
      const nextKeyEnc = input.apiKey.trim()
        ? encKey
        : this.secrets.encrypt(existing.apiKey)
      const nextAuthEnc = encAuth ?? (existing.authToken ? this.secrets.encrypt(existing.authToken) : null)
      const nextRefreshEnc =
        encRefresh ?? (existing.refreshToken ? this.secrets.encrypt(existing.refreshToken) : null)

      this.exec(
        `UPDATE accounts SET
          name = ?, api_key_encrypted = ?, base_url = ?, ws_base_url = ?, model = ?,
          max_concurrency = ?, pass_rate = ?, reviewed_sessions = ?, enabled = ?,
          pirten_user_id = ?, auth_token_encrypted = ?, refresh_token_encrypted = ?, token_expires_at = ?,
          strategy_mode = ?, strategy_note = ?, recommended_handoff_turns = ?,
          suspend_warning = ?, failure_reasons_json = ?, last_synced_at = ?
        WHERE id = ?`,
        [
          existing.name || input.name,
          nextKeyEnc,
          input.baseUrl,
          input.wsBaseUrl,
          input.model ?? existing.model,
          Math.max(1, input.maxConcurrency),
          Math.max(0, Math.min(100, input.passRate)),
          Math.max(0, input.reviewedSessions),
          input.enabled ? 1 : 0,
          input.pirtenUserId,
          nextAuthEnc,
          nextRefreshEnc,
          input.tokenExpiresAt ?? existing.tokenExpiresAt,
          input.strategyMode,
          input.strategyNote,
          input.recommendedHandoffTurns,
          input.suspendWarning,
          reasonsJson,
          input.syncedAt,
          existing.id
        ]
      )
      const updated = this.getAccountWithSecret(existing.id)!
      const { apiKey: _k, authToken: _a, refreshToken: _r, tokenExpiresAt: _e, ...pub } = updated
      return pub
    }

    const id = newId('acc')
    const now = Date.now()
    this.exec(
      `INSERT INTO accounts (
        id, name, api_key_encrypted, base_url, ws_base_url, model,
        max_concurrency, pass_rate, reviewed_sessions, enabled, cooldown_until, daily_limited_until,
        pirten_user_id, auth_token_encrypted, refresh_token_encrypted, token_expires_at,
        strategy_mode, strategy_note, recommended_handoff_turns, suspend_warning, failure_reasons_json,
        last_synced_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.name.trim() || `Pirten-${input.pirtenUserId}`,
        encKey,
        input.baseUrl,
        input.wsBaseUrl,
        input.model ?? PIRTEN_DEFAULT_MODEL,
        Math.max(1, input.maxConcurrency),
        Math.max(0, Math.min(100, input.passRate)),
        Math.max(0, input.reviewedSessions),
        input.enabled ? 1 : 0,
        input.pirtenUserId,
        encAuth,
        encRefresh,
        input.tokenExpiresAt,
        input.strategyMode,
        input.strategyNote,
        input.recommendedHandoffTurns,
        input.suspendWarning,
        reasonsJson,
        input.syncedAt,
        now
      ]
    )
    const created = this.getAccountWithSecret(id)!
    const { apiKey: _k, authToken: _a, refreshToken: _r, tokenExpiresAt: _e, ...pub } = created
    return pub
  }

  createAccount(input: CreateAccountInput): AccountRecord {
    const id = newId('acc')
    const now = Date.now()
    const encrypted = this.secrets.encrypt(input.apiKey.trim())
    this.exec(
      `INSERT INTO accounts (
        id, name, api_key_encrypted, base_url, ws_base_url, model,
        max_concurrency, pass_rate, reviewed_sessions, enabled, cooldown_until, daily_limited_until, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
      [
        id,
        input.name.trim(),
        encrypted,
        (input.baseUrl ?? PIRTEN_DEFAULT_BASE_URL).trim(),
        (input.wsBaseUrl ?? PIRTEN_DEFAULT_WS_URL).trim(),
        (input.model ?? PIRTEN_DEFAULT_MODEL).trim(),
        Math.max(1, input.maxConcurrency ?? 1),
        Math.max(0, Math.min(100, input.passRate ?? 100)),
        Math.max(0, input.reviewedSessions ?? 0),
        input.enabled === false ? 0 : 1,
        now
      ]
    )
    return this.getAccountWithSecret(id) as AccountRecord
  }

  updateAccount(input: UpdateAccountInput): AccountRecord {
    const existing = this.getAccountWithSecret(input.id)
    if (!existing) throw new Error(`Account not found: ${input.id}`)
    const nextEncrypted =
      input.apiKey !== undefined && input.apiKey.trim() !== ''
        ? this.secrets.encrypt(input.apiKey.trim())
        : this.secrets.encrypt(existing.apiKey)
    this.exec(
      `UPDATE accounts SET
        name = ?, api_key_encrypted = ?, base_url = ?, ws_base_url = ?, model = ?,
        max_concurrency = ?, pass_rate = ?, reviewed_sessions = ?, enabled = ?,
        cooldown_until = ?, daily_limited_until = ?
      WHERE id = ?`,
      [
        input.name !== undefined ? input.name.trim() : existing.name,
        nextEncrypted,
        input.baseUrl !== undefined ? input.baseUrl.trim() : existing.baseUrl,
        input.wsBaseUrl !== undefined ? input.wsBaseUrl.trim() : existing.wsBaseUrl,
        input.model !== undefined ? input.model.trim() : existing.model,
        input.maxConcurrency !== undefined ? Math.max(1, input.maxConcurrency) : existing.maxConcurrency,
        input.passRate !== undefined ? Math.max(0, Math.min(100, input.passRate)) : existing.passRate,
        input.reviewedSessions !== undefined ? Math.max(0, input.reviewedSessions) : existing.reviewedSessions,
        input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled ? 1 : 0,
        input.cooldownUntil !== undefined ? input.cooldownUntil : existing.cooldownUntil,
        input.dailyLimitedUntil !== undefined ? input.dailyLimitedUntil : existing.dailyLimitedUntil,
        input.id
      ]
    )
    const updated = this.getAccountWithSecret(input.id)!
    const { apiKey: _omit, ...pub } = updated
    return pub
  }

  deleteAccount(id: string): void {
    this.exec('DELETE FROM accounts WHERE id = ?', [id])
  }

  setAccountMagpieProvider(accountId: string, providerId: string, syncedAt: number): void {
    this.exec(
      'UPDATE accounts SET magpie_provider_id = ?, magpie_synced_at = ? WHERE id = ?',
      [providerId, syncedAt, accountId]
    )
  }

  setAccountGeminiApiKey(accountId: string, geminiApiKey: string): void {
    const trimmed = geminiApiKey.trim()
    this.exec(
      'UPDATE accounts SET gemini_api_key_encrypted = ? WHERE id = ?',
      [trimmed ? this.secrets.encrypt(trimmed) : null, accountId]
    )
  }

  setAccountAuthTokens(
    accountId: string,
    tokens: { authToken: string; refreshToken: string | null; tokenExpiresAt: number | null }
  ): void {
    this.exec(
      'UPDATE accounts SET auth_token_encrypted = ?, refresh_token_encrypted = ?, token_expires_at = ? WHERE id = ?',
      [
        this.secrets.encrypt(tokens.authToken),
        tokens.refreshToken ? this.secrets.encrypt(tokens.refreshToken) : null,
        tokens.tokenExpiresAt,
        accountId
      ]
    )
  }

  clearAccountAuthTokens(accountId: string): void {
    this.exec(
      'UPDATE accounts SET auth_token_encrypted = NULL, refresh_token_encrypted = NULL, token_expires_at = NULL WHERE id = ?',
      [accountId]
    )
  }

  setAccountLoginCredentials(accountId: string, email: string, password: string): void {
    this.exec(
      'UPDATE accounts SET login_email = ?, login_password_encrypted = ? WHERE id = ?',
      [email.trim(), password ? this.secrets.encrypt(password) : null, accountId]
    )
  }

  private tryDecrypt(cipherText: unknown): { value: string; failed: boolean } {
    if (cipherText === null || cipherText === undefined) return { value: '', failed: false }
    const str = String(cipherText)
    if (!str) return { value: '', failed: false }
    try {
      return { value: this.secrets.decrypt(str), failed: false }
    } catch {
      return { value: '', failed: true }
    }
  }

  private mapAccountWithSecret(
    row: Record<string, SqlValue>,
    activeSessions: number
  ): AccountWithSecret {
    const apiKeyRes = this.tryDecrypt(row.api_key_encrypted)
    const geminiRes = this.tryDecrypt(row.gemini_api_key_encrypted)
    const authRes = this.tryDecrypt(row.auth_token_encrypted)
    const refreshRes = this.tryDecrypt(row.refresh_token_encrypted)
    const pwdRes = this.tryDecrypt(row.login_password_encrypted)
    const tokenExpiresAt =
      row.token_expires_at === null || row.token_expires_at === undefined
        ? null
        : Number(row.token_expires_at)

    return {
      ...this.mapAccountPublic(
        row,
        activeSessions,
        apiKeyRes,
        Boolean(authRes.value || refreshRes.value),
        authRes.failed || refreshRes.failed,
        Boolean(pwdRes.value)
      ),
      apiKey: apiKeyRes.value,
      geminiApiKey: geminiRes.value || null,
      authToken: authRes.value || null,
      refreshToken: refreshRes.value || null,
      tokenExpiresAt,
      loginPassword: pwdRes.value || null
    }
  }

  private mapAccountPublic(
    row: Record<string, SqlValue>,
    activeSessions: number,
    decryptedKey?: { value: string; failed: boolean },
    hasValidAuth?: boolean,
    authFailed?: boolean,
    hasSavedPasswordOverride?: boolean
  ): AccountRecord {
    const keyRes = decryptedKey ?? this.tryDecrypt(row.api_key_encrypted)
    let hasWebAuth: boolean
    let authDecryptFailed: boolean
    if (hasValidAuth !== undefined && authFailed !== undefined) {
      hasWebAuth = hasValidAuth
      authDecryptFailed = authFailed
    } else {
      const authRes = this.tryDecrypt(row.auth_token_encrypted)
      const refreshRes = this.tryDecrypt(row.refresh_token_encrypted)
      hasWebAuth = Boolean(authRes.value || refreshRes.value)
      authDecryptFailed = authRes.failed || refreshRes.failed
    }
    const hasSavedPassword =
      hasSavedPasswordOverride ?? Boolean(this.tryDecrypt(row.login_password_encrypted).value)
    const needsReauth = keyRes.failed || authDecryptFailed || (!hasWebAuth && !keyRes.value)
    let failureReasons: PirtenFailureReason[] = []
    if (row.failure_reasons_json) {
      try {
        const parsed = JSON.parse(String(row.failure_reasons_json))
        if (Array.isArray(parsed)) failureReasons = parsed as PirtenFailureReason[]
      } catch {
        failureReasons = []
      }
    }
    const passRate = Number(row.pass_rate)
    const reviewedSessions = Number(row.reviewed_sessions)
    const maxConcurrency = Number(row.max_concurrency)
    const unlimited = evaluateUnlimitedQuotaProgress({
      judged: reviewedSessions,
      passRatePct: passRate,
      serverConcurrency: maxConcurrency
    })
    return {
      id: String(row.id),
      name: String(row.name),
      apiKeyMasked: keyRes.failed
        ? '需重新登录 / 更新密钥'
        : keyRes.value
          ? maskSecret(keyRes.value)
          : '免密 / 本地',
      baseUrl: String(row.base_url),
      wsBaseUrl: String(row.ws_base_url),
      model: String(row.model),
      maxConcurrency,
      activeSessions,
      passRate,
      reviewedSessions,
      enabled: Number(row.enabled) === 1,
      cooldownUntil: row.cooldown_until === null ? null : Number(row.cooldown_until),
      dailyLimitedUntil: row.daily_limited_until === null ? null : Number(row.daily_limited_until),
      hasWebAuth,
      needsReauth,
      hasGeminiKey: Boolean(row.gemini_api_key_encrypted),
      loginEmail: row.login_email === null || row.login_email === undefined ? null : String(row.login_email),
      hasSavedPassword,
      pirtenUserId: row.pirten_user_id === null || row.pirten_user_id === undefined ? null : String(row.pirten_user_id),
      strategyMode: (row.strategy_mode ? String(row.strategy_mode) : 'manual') as StrategyMode,
      strategyNote: row.strategy_note === null || row.strategy_note === undefined ? null : String(row.strategy_note),
      recommendedHandoffTurns:
        row.recommended_handoff_turns === null || row.recommended_handoff_turns === undefined
          ? null
          : Number(row.recommended_handoff_turns),
      suspendWarning:
        row.suspend_warning === null || row.suspend_warning === undefined
          ? null
          : String(row.suspend_warning),
      failureReasons,
      unlimitedEligible: unlimited.eligible,
      unlimitedProgressNote: unlimited.note,
      lastSyncedAt:
        row.last_synced_at === null || row.last_synced_at === undefined
          ? null
          : Number(row.last_synced_at),
      magpieProviderId:
        row.magpie_provider_id === null || row.magpie_provider_id === undefined
          ? null
          : String(row.magpie_provider_id),
      magpieSyncedAt:
        row.magpie_synced_at === null || row.magpie_synced_at === undefined
          ? null
          : Number(row.magpie_synced_at),
      createdAt: Number(row.created_at)
    }
  }

  // --- Supervisor Profiles ---
  listSupervisorProfiles(): SupervisorProfile[] {
    const rows = this.queryAll<Record<string, SqlValue>>(
      'SELECT * FROM supervisor_profiles ORDER BY is_default DESC, created_at ASC'
    )
    return rows.map((row) => this.mapSupervisorPublic(row))
  }

  getDefaultSupervisorWithSecret(): SupervisorProfileWithSecret | null {
    const rows = this.queryAll<Record<string, SqlValue>>(
      'SELECT * FROM supervisor_profiles ORDER BY is_default DESC, created_at ASC LIMIT 1'
    )
    if (rows.length === 0) return null
    return this.mapSupervisorWithSecret(rows[0])
  }

  getSupervisorWithSecret(id: string): SupervisorProfileWithSecret | null {
    const rows = this.queryAll<Record<string, SqlValue>>(
      'SELECT * FROM supervisor_profiles WHERE id = ?',
      [id]
    )
    if (rows.length === 0) return null
    return this.mapSupervisorWithSecret(rows[0])
  }

  createSupervisorProfile(input: CreateSupervisorInput): SupervisorProfile {
    const id = newId('sup')
    const now = Date.now()
    const existing = this.listSupervisorProfiles()
    const isDefault = input.isDefault === true || existing.length === 0
    if (isDefault) {
      this.db.raw.run('UPDATE supervisor_profiles SET is_default = 0')
    }
    let resolvedKey = (input.apiKey ?? '').trim()
    if (!resolvedKey && input.cloneKeyFromProfileId) {
      const donor = this.getSupervisorWithSecret(input.cloneKeyFromProfileId)
      if (donor) resolvedKey = donor.apiKey
    }
    this.exec(
      `INSERT INTO supervisor_profiles (
        id, name, provider, base_url, api_key_encrypted, model, is_default, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.name.trim(),
        input.provider,
        input.baseUrl.trim(),
        this.secrets.encrypt(resolvedKey),
        input.model.trim(),
        isDefault ? 1 : 0,
        now
      ]
    )
    const { apiKey: _omit, ...pub } = this.getSupervisorWithSecret(id)!
    return pub
  }

  batchUpdateSupervisorVendor(input: BatchUpdateVendorInput): number {
    const normMatch = input.matchBaseUrl.trim().replace(/\/+$/, '').toLowerCase()
    const rows = this.queryAll<Record<string, SqlValue>>('SELECT * FROM supervisor_profiles')
    let updatedCount = 0
    for (const row of rows) {
      const rowProvider = String(row.provider) as SupervisorProvider
      const rowBase = String(row.base_url).trim().replace(/\/+$/, '').toLowerCase()
      if (rowProvider !== input.matchProvider || rowBase !== normMatch) continue
      const existing = this.mapSupervisorWithSecret(row)
      const nextProvider = input.provider ?? existing.provider
      const nextBaseUrl = input.baseUrl !== undefined ? input.baseUrl.trim() : existing.baseUrl
      const nextEncrypted =
        input.apiKey !== undefined
          ? this.secrets.encrypt(input.apiKey.trim())
          : this.secrets.encrypt(existing.apiKey)
      this.db.raw.run(
        `UPDATE supervisor_profiles SET provider = ?, base_url = ?, api_key_encrypted = ? WHERE id = ?`,
        [nextProvider, nextBaseUrl, nextEncrypted, existing.id]
      )
      updatedCount++
    }
    if (updatedCount > 0) this.db.persist()
    return updatedCount
  }

  updateSupervisorProfile(input: UpdateSupervisorInput): SupervisorProfile {
    const existing = this.getSupervisorWithSecret(input.id)
    if (!existing) throw new Error(`Supervisor profile not found: ${input.id}`)
    if (input.isDefault === true) {
      this.db.raw.run('UPDATE supervisor_profiles SET is_default = 0')
    }
    const nextEncrypted =
      input.apiKey !== undefined && input.apiKey.trim() !== ''
        ? this.secrets.encrypt(input.apiKey.trim())
        : this.secrets.encrypt(existing.apiKey)
    this.exec(
      `UPDATE supervisor_profiles SET
        name = ?, provider = ?, base_url = ?, api_key_encrypted = ?, model = ?, is_default = ?
      WHERE id = ?`,
      [
        input.name !== undefined ? input.name.trim() : existing.name,
        input.provider ?? existing.provider,
        input.baseUrl !== undefined ? input.baseUrl.trim() : existing.baseUrl,
        nextEncrypted,
        input.model !== undefined ? input.model.trim() : existing.model,
        input.isDefault !== undefined ? (input.isDefault ? 1 : 0) : existing.isDefault ? 1 : 0,
        input.id
      ]
    )
    const { apiKey: _omit, ...pub } = this.getSupervisorWithSecret(input.id)!
    return pub
  }

  deleteSupervisorProfile(id: string): void {
    this.exec('DELETE FROM supervisor_profiles WHERE id = ?', [id])
    const s = this.getSettings()
    const nextMain = (s.mainModelChain ?? []).filter((pid) => pid !== id)
    const nextAux = (s.auxiliaryModelChain ?? []).filter((pid) => pid !== id)
    const patch: Partial<AppSettings> = {}
    if ((s.mainModelChain ?? []).length !== nextMain.length) patch.mainModelChain = nextMain
    if ((s.auxiliaryModelChain ?? []).length !== nextAux.length) patch.auxiliaryModelChain = nextAux
    if (s.auxiliarySupervisorId === id) {
      patch.auxiliarySupervisorId = null
      patch.auxiliaryModel = null
    }
    if (Object.keys(patch).length > 0) {
      this.updateSettings(patch)
    }
  }

  private mapSupervisorPublic(row: Record<string, SqlValue>): SupervisorProfile {
    const keyRes = this.tryDecrypt(row.api_key_encrypted)
    return {
      id: String(row.id),
      name: String(row.name),
      provider: String(row.provider) as SupervisorProvider,
      baseUrl: String(row.base_url),
      apiKeyMasked: keyRes.failed
        ? '需重新填写密钥'
        : keyRes.value
          ? maskSecret(keyRes.value)
          : '免密 / 本地',
      model: String(row.model),
      isDefault: Number(row.is_default) === 1,
      createdAt: Number(row.created_at)
    }
  }

  private mapSupervisorWithSecret(row: Record<string, SqlValue>): SupervisorProfileWithSecret {
    const keyRes = this.tryDecrypt(row.api_key_encrypted)
    return {
      id: String(row.id),
      name: String(row.name),
      provider: String(row.provider) as SupervisorProvider,
      baseUrl: String(row.base_url),
      apiKeyMasked: keyRes.failed
        ? '需重新填写密钥'
        : keyRes.value
          ? maskSecret(keyRes.value)
          : '免密 / 本地',
      apiKey: keyRes.value,
      model: String(row.model),
      isDefault: Number(row.is_default) === 1,
      createdAt: Number(row.created_at)
    }
  }

  // --- Runs ---
  listRuns(): OrchestrationRun[] {
    return this.queryAll<Record<string, SqlValue>>(
      'SELECT * FROM runs ORDER BY updated_at DESC'
    ).map(this.mapRun)
  }

  getRun(id: string): OrchestrationRun | null {
    const rows = this.queryAll<Record<string, SqlValue>>('SELECT * FROM runs WHERE id = ?', [id])
    return rows.length ? this.mapRun(rows[0]) : null
  }

  createRun(input: {
    projectPath: string
    baseBranch: string
    goal: string
    status: RunStatus
    autoApprovePlan: boolean
    autoMerge: boolean
    conversationId?: string | null
  }): OrchestrationRun {
    const id = newId('run')
    const now = Date.now()
    this.exec(
      `INSERT INTO runs (id, project_path, base_branch, goal, status, auto_approve_plan, auto_merge, conversation_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.projectPath,
        input.baseBranch,
        input.goal,
        input.status,
        input.autoApprovePlan ? 1 : 0,
        input.autoMerge ? 1 : 0,
        input.conversationId ?? null,
        now,
        now
      ]
    )
    return this.getRun(id)!
  }

  updateRunConversation(id: string, conversationId: string | null): void {
    this.exec('UPDATE runs SET conversation_id = ?, updated_at = ? WHERE id = ?', [
      conversationId,
      Date.now(),
      id
    ])
  }

  /**
   * Backfills `conversation_id` on historical tasks/runs that were created before
   * explicit conversation attribution existed.
   *
   * Pass 1 (authoritative): exact match of `task.id` (preferred) or `task.run_id`
   *   inside `dsh_messages` (`tool_calls_json`, `blocks_json`, `content`).
   * Pass 2 (fallback): exact `project_path` reference/workspaceDir + active time window.
   */
  backfillTaskConversations(): number {
    const unlinked = this.queryAll<Record<string, SqlValue>>(
      `SELECT t.id, t.run_id, t.created_at, r.project_path, r.conversation_id AS run_conversation_id
       FROM tasks t
       LEFT JOIN runs r ON r.id = t.run_id
       WHERE t.conversation_id IS NULL OR t.conversation_id = ''
       ORDER BY t.created_at ASC`
    )
    if (unlinked.length === 0) return 0

    const convs = this.queryAll<Record<string, SqlValue>>(
      'SELECT id, title, workspace_dir, created_at, updated_at FROM dsh_conversations'
    )
    if (convs.length === 0) return 0

    const msgs = this.queryAll<Record<string, SqlValue>>(
      'SELECT conversation_id, content, tool_calls_json, blocks_json, created_at FROM dsh_messages ORDER BY created_at ASC'
    )

    const msgBlobs = msgs.map((m) => ({
      conversationId: String(m.conversation_id ?? ''),
      createdAt: Number(m.created_at ?? 0),
      blob: `${String(m.tool_calls_json ?? '')}\n${String(m.blocks_json ?? '')}\n${String(m.content ?? '')}`
    }))

    const convStats = new Map<
      string,
      {
        id: string
        workspaceDir: string
        title: string
        minAt: number
        maxAt: number
        allText: string
      }
    >()
    for (const c of convs) {
      const id = String(c.id)
      const createdAt = Number(c.created_at ?? 0)
      const updatedAt = Number(c.updated_at ?? createdAt)
      convStats.set(id, {
        id,
        workspaceDir: String(c.workspace_dir ?? '').trim(),
        title: String(c.title ?? ''),
        minAt: createdAt,
        maxAt: Math.max(createdAt, updatedAt),
        allText: String(c.title ?? '')
      })
    }
    for (const m of msgBlobs) {
      const st = convStats.get(m.conversationId)
      if (!st) continue
      if (m.createdAt > 0 && m.createdAt < st.minAt) st.minAt = m.createdAt
      if (m.createdAt > st.maxAt) st.maxAt = m.createdAt
      st.allText += `\n${m.blob}`
    }

    const FIVE_MIN = 5 * 60_000
    const THIRTY_MIN = 30 * 60_000
    let updatedCount = 0

    for (const row of unlinked) {
      const taskId = String(row.id)
      const runId = String(row.run_id ?? '')
      const taskCreatedAt = Number(row.created_at ?? 0)
      const projectPath = String(row.project_path ?? '').trim()
      const runConvId = row.run_conversation_id ? String(row.run_conversation_id) : ''

      let matchedConvId: string | null = null

      // Pass 1: exact task.id match, then run_id match in dsh_messages
      for (const m of msgBlobs) {
        if (m.conversationId && convStats.has(m.conversationId) && m.blob.includes(taskId)) {
          matchedConvId = m.conversationId
          break
        }
      }
      if (!matchedConvId && runId) {
        for (const m of msgBlobs) {
          if (m.conversationId && convStats.has(m.conversationId) && m.blob.includes(runId)) {
            matchedConvId = m.conversationId
            break
          }
        }
      }

      // Pass 2: projectPath + time window fallback
      if (!matchedConvId && projectPath) {
        const normProj = path.resolve(projectPath)
        let bestDist = Number.POSITIVE_INFINITY
        for (const st of convStats.values()) {
          const normWs = st.workspaceDir ? path.resolve(st.workspaceDir) : ''
          const mentionsPath =
            (normWs && normWs === normProj) ||
            st.allText.includes(projectPath) ||
            st.allText.includes(normProj)
          if (!mentionsPath) continue
          const winStart = st.minAt - FIVE_MIN
          const winEnd = st.maxAt + THIRTY_MIN
          if (taskCreatedAt < winStart || taskCreatedAt > winEnd) continue
          const dist = Math.min(
            Math.abs(taskCreatedAt - st.minAt),
            Math.abs(taskCreatedAt - st.maxAt)
          )
          if (dist < bestDist) {
            bestDist = dist
            matchedConvId = st.id
          }
        }
      }

      if (matchedConvId) {
        this.db.raw.run('UPDATE tasks SET conversation_id = ? WHERE id = ?', [
          matchedConvId,
          taskId
        ])
        if (runId && !runConvId) {
          this.db.raw.run(
            "UPDATE runs SET conversation_id = ? WHERE id = ? AND (conversation_id IS NULL OR conversation_id = '')",
            [matchedConvId, runId]
          )
        }
        updatedCount++
      }
    }

    if (updatedCount > 0) {
      this.db.persist()
    }
    return updatedCount
  }

  updateRunStatus(id: string, status: RunStatus): void {
    this.exec('UPDATE runs SET status = ?, updated_at = ? WHERE id = ?', [status, Date.now(), id])
  }

  deleteRun(id: string): void {
    const tasks = this.listTasks(id)
    for (const t of tasks) {
      this.db.raw.run('DELETE FROM session_events WHERE task_id = ?', [t.id])
      this.db.raw.run('DELETE FROM sessions WHERE task_id = ?', [t.id])
    }
    this.db.raw.run('DELETE FROM tasks WHERE run_id = ?', [id])
    this.db.raw.run('DELETE FROM run_messages WHERE run_id = ?', [id])
    this.exec('DELETE FROM runs WHERE id = ?', [id])
  }

  private mapRun(row: Record<string, SqlValue>): OrchestrationRun {
    return {
      id: String(row.id),
      projectPath: String(row.project_path),
      baseBranch: String(row.base_branch),
      goal: String(row.goal),
      status: String(row.status) as RunStatus,
      autoApprovePlan: Number(row.auto_approve_plan) === 1,
      autoMerge: Number(row.auto_merge) === 1,
      conversationId:
        row.conversation_id === null || row.conversation_id === undefined
          ? null
          : String(row.conversation_id),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at)
    }
  }

  // --- Tasks ---
  listTasks(runId?: string): TaskRecord[] {
    if (runId) {
      return this.queryAll<Record<string, SqlValue>>(
        'SELECT * FROM tasks WHERE run_id = ? ORDER BY created_at ASC',
        [runId]
      ).map(this.mapTask)
    }
    return this.queryAll<Record<string, SqlValue>>(
      'SELECT * FROM tasks ORDER BY updated_at DESC'
    ).map(this.mapTask)
  }

  getTask(id: string): TaskRecord | null {
    const rows = this.queryAll<Record<string, SqlValue>>('SELECT * FROM tasks WHERE id = ?', [id])
    return rows.length ? this.mapTask(rows[0]) : null
  }

  createTask(input: {
    runId: string
    title: string
    description: string
    scopePaths: string[]
    acceptanceCriteria: string[]
    cliType: CliType
    model?: string | null
    reasoningEffort?: ReasoningEffort
    status?: TaskStatus
    conversationId?: string | null
  }): TaskRecord {
    const id = newId('task')
    const now = Date.now()
    this.exec(
      `INSERT INTO tasks (
        id, run_id, title, description, scope_paths_json, acceptance_criteria_json,
        cli_type, model, reasoning_effort, status, worktree_path, branch_name, assigned_account_id, current_session_id,
        handoff_count, error_message, conversation_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, 0, NULL, ?, ?, ?)`,
      [
        id,
        input.runId,
        input.title.trim(),
        input.description.trim(),
        JSON.stringify(input.scopePaths),
        JSON.stringify(input.acceptanceCriteria),
        input.cliType,
        input.model ?? null,
        input.reasoningEffort ?? 'medium',
        input.status ?? 'queued',
        input.conversationId ?? null,
        now,
        now
      ]
    )
    return this.getTask(id)!
  }

  updateTask(
    id: string,
    patch: Partial<{
      title: string
      description: string
      scopePaths: string[]
      acceptanceCriteria: string[]
      cliType: CliType
      model: string | null
      status: TaskStatus
      worktreePath: string | null
      branchName: string | null
      assignedAccountId: string | null
      currentSessionId: string | null
      handoffCount: number
      errorMessage: string | null
      conversationId: string | null
    }>
  ): TaskRecord {
    const existing = this.getTask(id)
    if (!existing) throw new Error(`Task not found: ${id}`)
    this.exec(
      `UPDATE tasks SET
        title = ?, description = ?, scope_paths_json = ?, acceptance_criteria_json = ?,
        cli_type = ?, model = ?, status = ?, worktree_path = ?, branch_name = ?, assigned_account_id = ?,
        current_session_id = ?, handoff_count = ?, error_message = ?, conversation_id = ?, updated_at = ?
      WHERE id = ?`,
      [
        patch.title ?? existing.title,
        patch.description ?? existing.description,
        JSON.stringify(patch.scopePaths ?? existing.scopePaths),
        JSON.stringify(patch.acceptanceCriteria ?? existing.acceptanceCriteria),
        patch.cliType ?? existing.cliType,
        patch.model !== undefined ? patch.model : existing.model,
        patch.status ?? existing.status,
        patch.worktreePath !== undefined ? patch.worktreePath : existing.worktreePath,
        patch.branchName !== undefined ? patch.branchName : existing.branchName,
        patch.assignedAccountId !== undefined
          ? patch.assignedAccountId
          : existing.assignedAccountId,
        patch.currentSessionId !== undefined ? patch.currentSessionId : existing.currentSessionId,
        patch.handoffCount ?? existing.handoffCount,
        patch.errorMessage !== undefined ? patch.errorMessage : existing.errorMessage,
        patch.conversationId !== undefined
          ? patch.conversationId
          : existing.conversationId ?? null,
        Date.now(),
        id
      ]
    )
    return this.getTask(id)!
  }

  deleteTask(id: string): void {
    this.exec('DELETE FROM tasks WHERE id = ?', [id])
  }

  private mapTask(row: Record<string, SqlValue>): TaskRecord {
    return {
      id: String(row.id),
      runId: String(row.run_id),
      title: String(row.title),
      description: String(row.description),
      scopePaths: JSON.parse(String(row.scope_paths_json || '[]')),
      acceptanceCriteria: JSON.parse(String(row.acceptance_criteria_json || '[]')),
      cliType: String(row.cli_type) as CliType,
      model: row.model === null || row.model === undefined ? null : String(row.model),
      reasoningEffort: (row.reasoning_effort ? String(row.reasoning_effort) : 'medium') as ReasoningEffort,
      status: String(row.status) as TaskStatus,
      worktreePath: row.worktree_path === null ? null : String(row.worktree_path),
      branchName: row.branch_name === null ? null : String(row.branch_name),
      assignedAccountId:
        row.assigned_account_id === null ? null : String(row.assigned_account_id),
      currentSessionId:
        row.current_session_id === null ? null : String(row.current_session_id),
      handoffCount: Number(row.handoff_count),
      errorMessage: row.error_message === null ? null : String(row.error_message),
      conversationId:
        row.conversation_id === null || row.conversation_id === undefined
          ? null
          : String(row.conversation_id),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at)
    }
  }

  // --- Sessions ---
  listSessions(taskId?: string): SessionRecord[] {
    if (taskId) {
      return this.queryAll<Record<string, SqlValue>>(
        'SELECT * FROM sessions WHERE task_id = ? ORDER BY started_at ASC',
        [taskId]
      ).map(this.mapSession)
    }
    return this.queryAll<Record<string, SqlValue>>(
      'SELECT * FROM sessions ORDER BY started_at DESC'
    ).map(this.mapSession)
  }

  getSession(id: string): SessionRecord | null {
    const rows = this.queryAll<Record<string, SqlValue>>('SELECT * FROM sessions WHERE id = ?', [
      id
    ])
    return rows.length ? this.mapSession(rows[0]) : null
  }

  createSession(input: { taskId: string; accountId: string; cliType: CliType }): SessionRecord {
    const id = newId('ses')
    const now = Date.now()
    this.exec(
      `INSERT INTO sessions (
        id, task_id, account_id, cli_type, external_session_id, status,
        user_turns, assistant_and_tool_turns, input_tokens, cached_input_tokens,
        output_tokens, tokens_per_sec, pending_tool_calls, started_at, ended_at
      ) VALUES (?, ?, ?, ?, NULL, 'running', 0, 0, 0, 0, 0, 0, 0, ?, NULL)`,
      [id, input.taskId, input.accountId, input.cliType, now]
    )
    return this.getSession(id)!
  }

  updateSession(
    id: string,
    patch: Partial<{
      externalSessionId: string | null
      status: SessionStatus
      userTurns: number
      assistantAndToolTurns: number
      inputTokens: number
      cachedInputTokens: number
      outputTokens: number
      tokensPerSec: number
      pendingToolCalls: number
      endedAt: number | null
    }>
  ): SessionRecord {
    const existing = this.getSession(id)
    if (!existing) throw new Error(`Session not found: ${id}`)
    this.exec(
      `UPDATE sessions SET
        external_session_id = ?, status = ?, user_turns = ?, assistant_and_tool_turns = ?,
        input_tokens = ?, cached_input_tokens = ?, output_tokens = ?, tokens_per_sec = ?,
        pending_tool_calls = ?, ended_at = ?
      WHERE id = ?`,
      [
        patch.externalSessionId !== undefined
          ? patch.externalSessionId
          : existing.externalSessionId,
        patch.status ?? existing.status,
        patch.userTurns ?? existing.userTurns,
        patch.assistantAndToolTurns ?? existing.assistantAndToolTurns,
        patch.inputTokens ?? existing.inputTokens,
        patch.cachedInputTokens ?? existing.cachedInputTokens,
        patch.outputTokens ?? existing.outputTokens,
        patch.tokensPerSec ?? existing.tokensPerSec ?? 0,
        patch.pendingToolCalls ?? existing.pendingToolCalls,
        patch.endedAt !== undefined ? patch.endedAt : existing.endedAt,
        id
      ]
    )
    return this.getSession(id)!
  }

  private mapSession(row: Record<string, SqlValue>): SessionRecord {
    return {
      id: String(row.id),
      taskId: String(row.task_id),
      accountId: String(row.account_id),
      cliType: String(row.cli_type) as CliType,
      externalSessionId:
        row.external_session_id === null ? null : String(row.external_session_id),
      status: String(row.status) as SessionStatus,
      userTurns: Number(row.user_turns),
      assistantAndToolTurns: Number(row.assistant_and_tool_turns),
      inputTokens: Number(row.input_tokens),
      cachedInputTokens: Number(row.cached_input_tokens),
      outputTokens: Number(row.output_tokens),
      tokensPerSec: Number(row.tokens_per_sec ?? 0),
      pendingToolCalls: Number(row.pending_tool_calls),
      startedAt: Number(row.started_at),
      endedAt: row.ended_at === null ? null : Number(row.ended_at)
    }
  }

  // --- Session Events ---
  addSessionEvent(input: {
    sessionId: string
    taskId: string
    kind: SessionEventKind
    summary: string
    rawJson?: string | null
  }): SessionEvent {
    const id = newId('evt')
    const timestamp = Date.now()
    this.exec(
      `INSERT INTO session_events (id, session_id, task_id, timestamp, kind, summary, raw_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, input.sessionId, input.taskId, timestamp, input.kind, input.summary, input.rawJson ?? null]
    )
    return {
      id,
      sessionId: input.sessionId,
      taskId: input.taskId,
      timestamp,
      kind: input.kind,
      summary: input.summary,
      rawJson: input.rawJson ?? null
    }
  }

  listSessionEvents(sessionId: string, limit = 5000): SessionEvent[] {
    const rows = this.queryAll<Record<string, SqlValue>>(
      'SELECT * FROM session_events WHERE session_id = ? ORDER BY timestamp ASC LIMIT ?',
      [sessionId, limit]
    )
    return rows.map((row) => ({
      id: String(row.id),
      sessionId: String(row.session_id),
      taskId: String(row.task_id),
      timestamp: Number(row.timestamp),
      kind: String(row.kind) as SessionEventKind,
      summary: String(row.summary),
      rawJson: row.raw_json === null ? null : String(row.raw_json)
    }))
  }

  // --- Run Messages (Supervisor Conversation) ---
  addRunMessage(
    runId: string,
    role: RunMessage['role'],
    content: string,
    meta?: { thinking?: string | null; steps?: SupervisorStep[] }
  ): RunMessage {
    const id = newId('msg')
    const createdAt = Date.now()
    const thinking = meta?.thinking ?? null
    const steps = meta?.steps ?? []
    this.exec(
      'INSERT INTO run_messages (id, run_id, role, content, thinking, steps_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, runId, role, content, thinking, steps.length ? JSON.stringify(steps) : null, createdAt]
    )
    return { id, runId, role, content, thinking, steps, createdAt }
  }

  listRunMessages(runId: string, limit = 300): RunMessage[] {
    const rows = this.queryAll<Record<string, SqlValue>>(
      'SELECT * FROM run_messages WHERE run_id = ? ORDER BY created_at ASC LIMIT ?',
      [runId, limit]
    )
    return rows.map((row) => {
      let steps: SupervisorStep[] = []
      if (row.steps_json) {
        try {
          const parsed = JSON.parse(String(row.steps_json))
          if (Array.isArray(parsed)) steps = parsed as SupervisorStep[]
        } catch {
          steps = []
        }
      }
      return {
        id: String(row.id),
        runId: String(row.run_id),
        role: String(row.role) as RunMessage['role'],
        content: String(row.content),
        thinking: row.thinking === null || row.thinking === undefined ? null : String(row.thinking),
        steps,
        createdAt: Number(row.created_at)
      }
    })
  }

  // --- Native DSH SDK Conversations ---
  listDshConversations(query?: string): DshConversation[] {
    const q = (query ?? '').trim().toLowerCase()
    if (!q) {
      return this.queryAll<Record<string, SqlValue>>(
        'SELECT * FROM dsh_conversations ORDER BY updated_at DESC'
      ).map(this.mapDshConversation)
    }
    const like = `%${q}%`
    return this.queryAll<Record<string, SqlValue>>(
      `SELECT DISTINCT c.* FROM dsh_conversations c
       LEFT JOIN dsh_messages m ON m.conversation_id = c.id
       WHERE lower(c.title) LIKE ? OR lower(coalesce(m.content, '')) LIKE ?
       ORDER BY c.updated_at DESC`,
      [like, like]
    ).map(this.mapDshConversation)
  }

  getDshConversation(id: string): DshConversation | null {
    const rows = this.queryAll<Record<string, SqlValue>>(
      'SELECT * FROM dsh_conversations WHERE id = ?',
      [id]
    )
    return rows.length ? this.mapDshConversation(rows[0]) : null
  }

  createDshConversation(input?: {
    id?: string
    title?: string
    permissionMode?: DshPermissionPreset
    modelLabel?: string | null
    workspaceDir?: string | null
    pinnedAccountId?: string | null
    createdAt?: number
    updatedAt?: number
  }): DshConversation {
    const id = input?.id?.trim() || newId('dsh')
    const now = Date.now()
    const createdAt = input?.createdAt ?? now
    const updatedAt = input?.updatedAt ?? createdAt
    const title = (input?.title ?? '').trim() || '新对话'
    const mode: DshPermissionPreset = input?.permissionMode ?? 'danger-full-access'
    const workspaceDir =
      input?.workspaceDir !== undefined
        ? input.workspaceDir
        : this.getSettings().defaultWorkspaceDir?.trim() || null
    const pinnedAccountId = input?.pinnedAccountId?.trim() || null
    this.exec(
      `INSERT INTO dsh_conversations (id, title, permission_mode, model_label, workspace_dir, pinned_account_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, title, mode, input?.modelLabel ?? null, workspaceDir, pinnedAccountId, createdAt, updatedAt]
    )
    return this.getDshConversation(id)!
  }

  updateDshConversation(
    id: string,
    patch: Partial<{
      title: string
      permissionMode: DshPermissionPreset
      modelLabel: string | null
      workspaceDir: string | null
      pinnedAccountId: string | null
    }>
  ): DshConversation {
    const existing = this.getDshConversation(id)
    if (!existing) throw new Error(`Conversation not found: ${id}`)
    const now = Date.now()
    this.exec(
      `UPDATE dsh_conversations SET title = ?, permission_mode = ?, model_label = ?, workspace_dir = ?, pinned_account_id = ?, updated_at = ?
       WHERE id = ?`,
      [
        patch.title ?? existing.title,
        patch.permissionMode ?? existing.permissionMode,
        patch.modelLabel !== undefined ? patch.modelLabel : existing.modelLabel,
        patch.workspaceDir !== undefined ? patch.workspaceDir : existing.workspaceDir ?? null,
        patch.pinnedAccountId !== undefined
          ? patch.pinnedAccountId
          : existing.pinnedAccountId ?? null,
        now,
        id
      ]
    )
    return this.getDshConversation(id)!
  }

  deleteDshConversation(id: string): void {
    this.db.raw.run('DELETE FROM dsh_messages WHERE conversation_id = ?', [id])
    this.exec('DELETE FROM dsh_conversations WHERE id = ?', [id])
  }

  listDshMessages(conversationId: string): DshMessageItem[] {
    return this.queryAll<Record<string, SqlValue>>(
      'SELECT * FROM dsh_messages WHERE conversation_id = ? ORDER BY created_at ASC',
      [conversationId]
    ).map((row) => {
      let toolCalls: DshToolCallItem[] = []
      if (row.tool_calls_json) {
        try {
          const parsed = JSON.parse(String(row.tool_calls_json))
          if (Array.isArray(parsed)) toolCalls = parsed as DshToolCallItem[]
        } catch {
          toolCalls = []
        }
      }
      let blocks: DshMessageBlock[] | undefined
      if (row.blocks_json) {
        try {
          const parsed = JSON.parse(String(row.blocks_json))
          if (Array.isArray(parsed)) blocks = parsed as DshMessageBlock[]
        } catch {
          blocks = undefined
        }
      }
      let usage: DshMessageItem['usage'] = null
      if (row.usage_json) {
        try {
          const parsed = JSON.parse(String(row.usage_json))
          if (parsed && typeof parsed === 'object') usage = parsed as DshMessageItem['usage']
        } catch {
          usage = null
        }
      }
      return {
        id: String(row.id),
        conversationId: String(row.conversation_id),
        role: String(row.role) as DshMessageItem['role'],
        content: String(row.content),
        thinking: row.thinking === null || row.thinking === undefined ? null : String(row.thinking),
        toolCalls,
        ...(blocks && blocks.length > 0 ? { blocks } : {}),
        status: String(row.status) as DshMessageItem['status'],
        startedAt: row.started_at === null || row.started_at === undefined ? null : Number(row.started_at),
        completedAt: row.completed_at === null || row.completed_at === undefined ? null : Number(row.completed_at),
        stopReason:
          row.stop_reason === null || row.stop_reason === undefined
            ? null
            : (String(row.stop_reason) as DshMessageItem['stopReason']),
        ...(usage ? { usage } : {}),
        createdAt: Number(row.created_at)
      }
    })
  }

  addDshMessage(input: {
    conversationId: string
    role: DshMessageItem['role']
    content: string
    thinking?: string | null
    toolCalls?: DshToolCallItem[]
    blocks?: DshMessageBlock[]
    status?: DshMessageItem['status']
    startedAt?: number | null
    completedAt?: number | null
    stopReason?: DshMessageItem['stopReason']
    usage?: DshMessageItem['usage']
    createdAt?: number
    skipTouch?: boolean
  }): DshMessageItem {
    const id = newId('dmsg')
    const now = input.createdAt ?? Date.now()
    const toolCalls = input.toolCalls ?? []
    const blocks = input.blocks ?? []
    const status = input.status ?? 'done'
    const startedAt = input.startedAt ?? null
    const completedAt = input.completedAt ?? null
    const stopReason = input.stopReason ?? null
    const usage = input.usage ?? null
    this.db.raw.run(
      `INSERT INTO dsh_messages (
         id, conversation_id, role, content, thinking, tool_calls_json, blocks_json,
         status, started_at, completed_at, stop_reason, usage_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.conversationId,
        input.role,
        input.content,
        input.thinking ?? null,
        toolCalls.length > 0 ? JSON.stringify(toolCalls) : null,
        blocks.length > 0 ? JSON.stringify(blocks) : null,
        status,
        startedAt,
        completedAt,
        stopReason,
        usage ? JSON.stringify(usage) : null,
        now
      ]
    )
    if (!input.skipTouch) {
      this.db.raw.run('UPDATE dsh_conversations SET updated_at = ? WHERE id = ?', [
        now,
        input.conversationId
      ])
    }
    this.db.persist()
    return {
      id,
      conversationId: input.conversationId,
      role: input.role,
      content: input.content,
      thinking: input.thinking ?? null,
      toolCalls,
      ...(blocks.length > 0 ? { blocks } : {}),
      status,
      startedAt,
      completedAt,
      stopReason,
      ...(usage ? { usage } : {}),
      createdAt: now
    }
  }

  updateDshMessage(
    id: string,
    patch: Partial<{
      content: string
      thinking: string | null
      toolCalls: DshToolCallItem[]
      blocks: DshMessageBlock[]
      status: DshMessageItem['status']
      startedAt: number | null
      completedAt: number | null
      stopReason: DshMessageItem['stopReason']
      usage: DshMessageItem['usage']
    }>
  ): void {
    const rows = this.queryAll<Record<string, SqlValue>>('SELECT * FROM dsh_messages WHERE id = ?', [
      id
    ])
    if (rows.length === 0) return
    const row = rows[0]
    let currentTools: DshToolCallItem[] = []
    if (row.tool_calls_json) {
      try {
        const parsed = JSON.parse(String(row.tool_calls_json))
        if (Array.isArray(parsed)) currentTools = parsed as DshToolCallItem[]
      } catch {
        currentTools = []
      }
    }
    let currentBlocks: DshMessageBlock[] = []
    if (row.blocks_json) {
      try {
        const parsed = JSON.parse(String(row.blocks_json))
        if (Array.isArray(parsed)) currentBlocks = parsed as DshMessageBlock[]
      } catch {
        currentBlocks = []
      }
    }
    const nextTools = patch.toolCalls ?? currentTools
    const nextBlocks = patch.blocks ?? currentBlocks
    const nextStartedAt =
      patch.startedAt !== undefined
        ? patch.startedAt
        : row.started_at === null || row.started_at === undefined
          ? null
          : Number(row.started_at)
    const nextCompletedAt =
      patch.completedAt !== undefined
        ? patch.completedAt
        : row.completed_at === null || row.completed_at === undefined
          ? null
          : Number(row.completed_at)
    const nextStopReason =
      patch.stopReason !== undefined
        ? patch.stopReason
        : row.stop_reason === null || row.stop_reason === undefined
          ? null
          : String(row.stop_reason)
    const nextUsageJson =
      patch.usage !== undefined
        ? patch.usage
          ? JSON.stringify(patch.usage)
          : null
        : row.usage_json === null || row.usage_json === undefined
          ? null
          : String(row.usage_json)
    this.exec(
      `UPDATE dsh_messages
       SET content = ?, thinking = ?, tool_calls_json = ?, blocks_json = ?,
           status = ?, started_at = ?, completed_at = ?, stop_reason = ?, usage_json = ?
       WHERE id = ?`,
      [
        patch.content !== undefined ? patch.content : String(row.content),
        patch.thinking !== undefined
          ? patch.thinking
          : row.thinking === null || row.thinking === undefined
            ? null
            : String(row.thinking),
        nextTools.length > 0 ? JSON.stringify(nextTools) : null,
        nextBlocks.length > 0 ? JSON.stringify(nextBlocks) : null,
        patch.status ?? String(row.status),
        nextStartedAt,
        nextCompletedAt,
        nextStopReason,
        nextUsageJson,
        id
      ]
    )
  }

  finalizeStreamingDshMessages(
    conversationId?: string,
    stopReason: DshMessageItem['stopReason'] = 'aborted',
    completedAt: number = Date.now()
  ): string[] {
    const rows = conversationId
      ? this.queryAll<Record<string, SqlValue>>(
          "SELECT id FROM dsh_messages WHERE conversation_id = ? AND status = 'streaming'",
          [conversationId]
        )
      : this.queryAll<Record<string, SqlValue>>(
          "SELECT id FROM dsh_messages WHERE status = 'streaming'"
        )
    if (rows.length === 0) return []
    const ids = rows.map((r) => String(r.id))
    for (const id of ids) {
      this.db.raw.run(
        `UPDATE dsh_messages
         SET status = 'done',
             completed_at = COALESCE(completed_at, ?),
             stop_reason = COALESCE(stop_reason, ?)
         WHERE id = ?`,
        [completedAt, stopReason ?? 'aborted', id]
      )
    }
    this.db.persist()
    return ids
  }

  purgeInjectedDshSystemMessages(): number {
    return this.normalizeInjectedDshSystemMessages()
  }

  normalizeInjectedDshSystemMessages(): number {
    const re = /<system-reminder>[\s\S]*?<\/system-reminder>/gi
    const rows = this.queryAll<Record<string, SqlValue>>(
      `SELECT id, content FROM dsh_messages
       WHERE role = 'user' AND (
         content LIKE '%<system-reminder>%'
         OR content LIKE '%<compacted-summary>%'
         OR content LIKE 'This is an automatically generated checkpoint%'
       )`
    )
    if (rows.length === 0) return 0
    let changed = 0
    for (const row of rows) {
      const id = String(row.id)
      const original = String(row.content ?? '')
      const trimmed = original.trim()
      const isCompact =
        trimmed.startsWith('This is an automatically generated checkpoint') ||
        /<compacted-summary>/i.test(trimmed)
      if (isCompact) {
        this.db.raw.run("UPDATE dsh_messages SET role = 'system' WHERE id = ?", [id])
        changed++
        continue
      }
      const cleaned = original.replace(re, '').trim()
      if (!cleaned) {
        this.db.raw.run("UPDATE dsh_messages SET role = 'system' WHERE id = ?", [id])
        changed++
      } else if (cleaned !== original) {
        this.db.raw.run('UPDATE dsh_messages SET content = ? WHERE id = ?', [cleaned, id])
        changed++
      }
    }
    if (changed > 0) this.db.persist()
    return changed
  }

  private mapDshConversation(row: Record<string, SqlValue>): DshConversation {
    return {
      id: String(row.id),
      title: String(row.title),
      permissionMode: String(row.permission_mode) as DshPermissionPreset,
      modelLabel: row.model_label === null || row.model_label === undefined ? null : String(row.model_label),
      workspaceDir:
        row.workspace_dir === null || row.workspace_dir === undefined
          ? null
          : String(row.workspace_dir),
      pinnedAccountId:
        row.pinned_account_id === null || row.pinned_account_id === undefined
          ? null
          : String(row.pinned_account_id),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at)
    }
  }

  // --- Settings ---
  getSettings(): AppSettings {
    const base = defaultSettings()
    const rows = this.queryAll<Record<string, SqlValue>>('SELECT key, value_json FROM settings')
    for (const row of rows) {
      const key = String(row.key) as keyof AppSettings
      try {
        const value = JSON.parse(String(row.value_json))
        ;(base as unknown as Record<string, unknown>)[key] = value
      } catch {
        // Ignore malformed setting value and keep default
      }
    }
    if ((base.defaultCliType as string) === 'claude-code') {
      base.defaultCliType = 'codex'
    }
    return base
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue
      this.db.raw.run(
        `INSERT INTO settings (key, value_json) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
        [key, JSON.stringify(value)]
      )
    }
    this.db.persist()
    return this.getSettings()
  }

  resetSettings(options?: {
    keepOnboardingCompleted?: boolean
    detectedDefaultCli?: CliType
  }): AppSettings {
    this.db.raw.run('DELETE FROM settings')
    const defaults = defaultSettings()
    const overrides: Partial<AppSettings> = {
      onboardingCompleted: Boolean(options?.keepOnboardingCompleted),
      defaultCliType: options?.detectedDefaultCli ?? defaults.defaultCliType
    }
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) continue
      this.db.raw.run(
        `INSERT INTO settings (key, value_json) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
        [key, JSON.stringify(value)]
      )
    }
    this.db.persist()
    return this.getSettings()
  }
}
