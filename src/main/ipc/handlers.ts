import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { IPC } from '@shared/ipc-channels'
import type {
  AppSettings,
  AppSnapshot,
  AppUpdateProgress,
  AutoSetupInput,
  AutoSetupResult,
  BatchUpdateVendorInput,
  CliInstallLogEvent,
  CliType,
  CreateAccountInput,
  CreateManualTaskInput,
  CreateSupervisorInput,
  DirectLoginInput,
  DirectRegisterInput,
  DiskCleanupResult,
  DiskUsageReport,
  DshPermissionPreset,
  DshRuntimeState,
  FetchModelsInput,
  InstallOptions,
  InstallTarget,
  OpenPirtenAuthInput,
  PlanRunInput,
  RescuableSummary,
  ResetSettingsOptions,
  ResetSettingsResult,
  SendVerifyCodeInput,
  UpdateAccountInput,
  UpdateSupervisorInput,
  UpdateTaskDraftInput
} from '@shared/types'
import {
  checkAllCliUpdates,
  installPackageGlobally,
  probeCliVersion,
  resolveCliBinary,
  resolveDshCliBinary,
  resolveNodeInfo,
  resolveNpmInfo,
  uninstallPackageGlobally
} from '../adapters/cli-installer'
import {
  ensureManagedNodeRuntime,
  probeAllMirrors,
  probeNpmRegistries
} from '../adapters/runtime-bootstrap'
import { AdapterRegistry } from '../adapters/registry'
import {
  checkAppUpdate,
  downloadAppUpdate,
  getAppVersion,
  installAppUpdate,
  openReleaseUrl,
  resolveAllowPrerelease,
  setAutoUpdaterPrerelease
} from '../update/app-updater'
import { getLogsDir } from '../utils/logger'
import { openSafeLink } from '../utils/open-link'
import { Repositories } from '../db/repositories'
import { DshRuntimeManager } from '../dsh/dsh-runtime'
import { WorktreeManager } from '../git/worktree-manager'
import { OrchestratorEngine } from '../orchestrator/orchestrator-engine'
import {
  directLoginAndSync,
  directRegisterAndSync,
  openGithubBindPopup,
  openPirtenAuthWindow,
  syncAccountById,
  syncAllLinkedAccounts
} from '../pirten/pirten-auth-service'
import {
  PirtenAuthExpiredError,
  fetchPirtenAuthConfig,
  fetchPirtenModelStatus,
  fetchPirtenPublicSettings,
  fetchPirtenQualityDetails,
  refreshPirtenToken,
  sendPirtenVerifyCode
} from '../pirten/pirten-client'
import { fetchSupervisorModels, testSupervisorConnection } from '../supervisor/llm-client'
import { detectMagpie, syncAccountsToMagpie } from '../supervisor/magpie-detector'

export interface IpcDeps {
  repos: Repositories
  adapters: AdapterRegistry
  worktrees: WorktreeManager
  engine: OrchestratorEngine
  dshRuntime: DshRuntimeManager
}

export function registerIpcHandlers(deps: IpcDeps): void {
  const { repos, adapters, worktrees, engine, dshRuntime } = deps

  const buildSnapshot = (): AppSnapshot => ({
    appVersion: getAppVersion(),
    accounts: repos.listAccounts(engine.accountPool.getActiveCounts()),
    supervisorProfiles: repos.listSupervisorProfiles(),
    runs: repos.listRuns(),
    tasks: repos.listTasks(),
    sessions: repos.listSessions(),
    settings: repos.getSettings()
  })

  ipcMain.handle(IPC.STATE_GET_SNAPSHOT, () => buildSnapshot())

  // Frameless window controls
  ipcMain.handle(IPC.WINDOW_MINIMIZE, (evt) => {
    BrowserWindow.fromWebContents(evt.sender)?.minimize()
  })
  ipcMain.handle(IPC.WINDOW_TOGGLE_MAXIMIZE, (evt) => {
    const win = BrowserWindow.fromWebContents(evt.sender)
    if (!win) return false
    if (win.isMaximized()) {
      win.unmaximize()
      return false
    }
    win.maximize()
    return true
  })
  ipcMain.handle(IPC.WINDOW_CLOSE, (evt) => {
    BrowserWindow.fromWebContents(evt.sender)?.close()
  })
  ipcMain.handle(IPC.WINDOW_IS_MAXIMIZED, (evt) =>
    BrowserWindow.fromWebContents(evt.sender)?.isMaximized() ?? false
  )

  const maybeAutoSyncMagpie = () => {
    if (!repos.getSettings().routeWorkersViaMagpie) return
    void syncAccountsToMagpie(repos)
      .then(() => broadcastState(buildSnapshot()))
      .catch(() => {})
  }

  // Accounts
  ipcMain.handle(IPC.ACCOUNTS_CREATE, (_evt, input: CreateAccountInput) => {
    const acc = repos.createAccount(input)
    broadcastState(buildSnapshot())
    maybeAutoSyncMagpie()
    return acc
  })
  ipcMain.handle(IPC.ACCOUNTS_UPDATE, (_evt, input: UpdateAccountInput) => {
    const acc = repos.updateAccount(input)
    broadcastState(buildSnapshot())
    maybeAutoSyncMagpie()
    return acc
  })
  ipcMain.handle(IPC.ACCOUNTS_DELETE, (_evt, id: string) => {
    repos.deleteAccount(id)
    broadcastState(buildSnapshot())
  })

  // Pirten Web Auth & Auto-Sync
  ipcMain.handle(IPC.PIRTEN_OPEN_AUTH, (_evt, input: OpenPirtenAuthInput) =>
    openPirtenAuthWindow({
      input,
      repos,
      onSynced: () => {
        broadcastState(buildSnapshot())
        maybeAutoSyncMagpie()
      }
    })
  )
  ipcMain.handle(IPC.PIRTEN_SYNC_ACCOUNT, async (_evt, accountId: string) => {
    const result = await syncAccountById(accountId, repos)
    broadcastState(buildSnapshot())
    maybeAutoSyncMagpie()
    return result
  })
  ipcMain.handle(IPC.PIRTEN_SYNC_ALL, async () => {
    const results = await syncAllLinkedAccounts(repos)
    broadcastState(buildSnapshot())
    maybeAutoSyncMagpie()
    return results
  })
  ipcMain.handle(IPC.PIRTEN_GET_AUTH_CONFIG, () => fetchPirtenAuthConfig())
  ipcMain.handle(IPC.PIRTEN_GET_PUBLIC_SETTINGS, () => fetchPirtenPublicSettings())
  ipcMain.handle(IPC.PIRTEN_DIRECT_LOGIN, async (_evt, input: DirectLoginInput) => {
    const result = await directLoginAndSync(input, repos)
    broadcastState(buildSnapshot())
    maybeAutoSyncMagpie()
    return result
  })
  ipcMain.handle(IPC.PIRTEN_SEND_VERIFY_CODE, (_evt, input: SendVerifyCodeInput) =>
    sendPirtenVerifyCode(input)
  )
  ipcMain.handle(IPC.PIRTEN_DIRECT_REGISTER, async (_evt, input: DirectRegisterInput) => {
    const result = await directRegisterAndSync(input, repos)
    broadcastState(buildSnapshot())
    maybeAutoSyncMagpie()
    return result
  })
  ipcMain.handle(IPC.PIRTEN_OPEN_GITHUB_BIND, () => openGithubBindPopup())
  ipcMain.handle(IPC.PIRTEN_GET_MODEL_STATUS, () => fetchPirtenModelStatus())
  ipcMain.handle(IPC.PIRTEN_GET_QUALITY_DETAILS, async (_evt, accountId: string) => {
    const acc = repos.getAccountWithSecret(accountId)
    if (!acc) throw new Error('账号不存在。')
    if (!acc.authToken) throw new Error('该账号尚未绑定网页登录会话，请先到「多账号池」登录并同步。')
    let authToken = acc.authToken
    if (acc.tokenExpiresAt && acc.tokenExpiresAt - Date.now() < 120_000 && acc.refreshToken) {
      try {
        const refreshed = await refreshPirtenToken(acc.refreshToken, fetch, acc.id)
        authToken = refreshed.accessToken
        repos.setAccountAuthTokens(acc.id, {
          authToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken ?? acc.refreshToken,
          tokenExpiresAt: refreshed.expiresAt
        })
      } catch {
        // Keep existing token and let the API call surface auth failure if truly expired
      }
    }
    let details
    try {
      details = await fetchPirtenQualityDetails(acc.id, acc.name, authToken)
    } catch (err) {
      if (err instanceof PirtenAuthExpiredError && acc.refreshToken) {
        const refreshed = await refreshPirtenToken(acc.refreshToken, fetch, acc.id)
        authToken = refreshed.accessToken
        repos.setAccountAuthTokens(acc.id, {
          authToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken ?? acc.refreshToken,
          tokenExpiresAt: refreshed.expiresAt
        })
        details = await fetchPirtenQualityDetails(acc.id, acc.name, authToken)
      } else {
        throw err
      }
    }
    const localSessions = repos.listSessions().filter((s) => s.accountId === acc.id && s.externalSessionId)
    const tasksById = new Map(repos.listTasks().map((t) => [t.id, t]))
    const usedSessionIds = new Set<string>()
    for (const item of details.sessions) {
      if (!item.recordedAtMs) continue
      const inWindow = localSessions
        .filter((s) => Math.abs(s.startedAt - item.recordedAtMs!) <= 20 * 60_000)
        .sort(
          (a, b) =>
            Math.abs(a.startedAt - item.recordedAtMs!) - Math.abs(b.startedAt - item.recordedAtMs!)
        )
      const candidate = inWindow.find((s) => !usedSessionIds.has(s.id)) ?? inWindow[0]
      if (candidate) {
        usedSessionIds.add(candidate.id)
        const task = tasksById.get(candidate.taskId)
        item.matchedTaskId = candidate.taskId
        item.matchedTaskTitle = task?.title ?? null
        item.matchedExternalSessionId = candidate.externalSessionId
        item.canRescue = item.inCoolingWindow && item.verdict !== 'pass' && Boolean(candidate.externalSessionId)
      }
    }
    return details
  })
  ipcMain.handle(
    IPC.PIRTEN_GET_RESCUABLE_SUMMARY,
    async (): Promise<RescuableSummary> => {
      const byConversationId: Record<string, number> = {}
      const byTaskId: Record<string, number> = {}
      let totalRescuable = 0
      try {
        const accounts = repos.listAccountsWithSecrets().filter((a) => a.enabled && a.authToken)
        const allSessions = repos.listSessions()
        const tasksById = new Map(repos.listTasks().map((t) => [t.id, t]))
        for (const acc of accounts) {
          let details
          try {
            details = await fetchPirtenQualityDetails(acc.id, acc.name, acc.authToken!)
          } catch {
            continue
          }
          const localSessions = allSessions.filter(
            (s) => s.accountId === acc.id && s.externalSessionId
          )
          for (const item of details.sessions) {
            if (!item.inCoolingWindow || item.verdict === 'pass' || !item.recordedAtMs) continue
            const candidate = localSessions
              .filter((s) => Math.abs(s.startedAt - item.recordedAtMs!) <= 20 * 60_000)
              .sort(
                (a, b) =>
                  Math.abs(a.startedAt - item.recordedAtMs!) -
                  Math.abs(b.startedAt - item.recordedAtMs!)
              )[0]
            if (!candidate) continue
            totalRescuable++
            byTaskId[candidate.taskId] = (byTaskId[candidate.taskId] ?? 0) + 1
            const convId = tasksById.get(candidate.taskId)?.conversationId
            if (convId) {
              byConversationId[convId] = (byConversationId[convId] ?? 0) + 1
            }
          }
        }
      } catch {
        // Never block delete/cleanup dialogs if upstream quality endpoint is unreachable
      }
      return { totalRescuable, byConversationId, byTaskId }
    }
  )
  ipcMain.handle(
    IPC.PIRTEN_RESCUE_SESSION,
    async (_evt, input: { accountId: string; taskId?: string; externalSessionId: string }) => {
      const res = await engine.rescueSession(input)
      if (res.ok) {
        await syncAccountById(input.accountId, repos).catch(() => {})
        broadcastState(buildSnapshot())
      }
      return res
    }
  )

  // Supervisor profiles
  ipcMain.handle(IPC.SUPERVISOR_CREATE, (_evt, input: CreateSupervisorInput) => {
    const profile = repos.createSupervisorProfile(input)
    broadcastState(buildSnapshot())
    void dshRuntime.syncModelsAndRestart()
    return profile
  })
  ipcMain.handle(IPC.SUPERVISOR_BATCH_UPDATE_VENDOR, (_evt, input: BatchUpdateVendorInput) => {
    const count = repos.batchUpdateSupervisorVendor(input)
    if (count > 0) {
      broadcastState(buildSnapshot())
      void dshRuntime.syncModelsAndRestart()
    }
    return count
  })
  ipcMain.handle(IPC.SUPERVISOR_GET_HEALTH, () => dshRuntime.getModelPool().getHealthSnapshot())
  ipcMain.handle(IPC.SUPERVISOR_RESET_COOLDOWN, (_evt, profileId: string) => {
    dshRuntime.getModelPool().resetCooldown(profileId)
  })
  ipcMain.handle(IPC.SUPERVISOR_UPDATE, (_evt, input: UpdateSupervisorInput) => {
    const profile = repos.updateSupervisorProfile(input)
    broadcastState(buildSnapshot())
    void dshRuntime.syncModelsAndRestart()
    return profile
  })
  ipcMain.handle(IPC.SUPERVISOR_DELETE, (_evt, id: string) => {
    repos.deleteSupervisorProfile(id)
    broadcastState(buildSnapshot())
    void dshRuntime.syncModelsAndRestart()
  })
  ipcMain.handle(IPC.SUPERVISOR_TEST, async (_evt, id: string) => {
    const profile = repos.getSupervisorWithSecret(id)
    if (!profile) return { ok: false, latencyMs: 0, error: 'Profile not found.' }
    return testSupervisorConnection(profile)
  })
  ipcMain.handle(IPC.SUPERVISOR_FETCH_MODELS, async (_evt, input: FetchModelsInput) => {
    let apiKey = input.apiKey?.trim() ?? ''
    if (!apiKey && input.profileId) {
      apiKey = repos.getSupervisorWithSecret(input.profileId)?.apiKey ?? ''
    }
    return fetchSupervisorModels({
      provider: input.provider,
      baseUrl: input.baseUrl,
      apiKey
    })
  })
  ipcMain.handle(IPC.SUPERVISOR_DETECT_MAGPIE, () => detectMagpie())
  ipcMain.handle(IPC.MAGPIE_SYNC_ACCOUNTS, async () => {
    const result = await syncAccountsToMagpie(repos)
    broadcastState(buildSnapshot())
    return result
  })

  // Orchestrator
  ipcMain.handle(IPC.ORCHESTRATOR_PLAN_RUN, (_evt, input: PlanRunInput) => engine.planRun(input))
  ipcMain.handle(IPC.ORCHESTRATOR_UPDATE_TASK_DRAFT, (_evt, input: UpdateTaskDraftInput) => {
    const updated = repos.updateTask(input.id, {
      title: input.title,
      description: input.description,
      scopePaths: input.scopePaths,
      acceptanceCriteria: input.acceptanceCriteria
    })
    broadcastState(buildSnapshot())
    return updated
  })
  ipcMain.handle(IPC.ORCHESTRATOR_DELETE_TASK_DRAFT, (_evt, id: string) => {
    repos.deleteTask(id)
    broadcastState(buildSnapshot())
  })
  ipcMain.handle(IPC.ORCHESTRATOR_START_RUN, (_evt, runId: string) => engine.startRun(runId))
  ipcMain.handle(IPC.ORCHESTRATOR_CANCEL_RUN, (_evt, runId: string) => engine.cancelRun(runId))
  ipcMain.handle(IPC.ORCHESTRATOR_DELETE_RUN, (_evt, runId: string) => engine.deleteRun(runId))
  ipcMain.handle(IPC.ORCHESTRATOR_CREATE_MANUAL_TASK, (_evt, input: CreateManualTaskInput) =>
    engine.createManualTask(input)
  )
  ipcMain.handle(IPC.ORCHESTRATOR_PAUSE_TASK, (_evt, taskId: string) => engine.pauseTask(taskId))
  ipcMain.handle(IPC.ORCHESTRATOR_RESUME_TASK, (_evt, taskId: string) => engine.resumeTask(taskId))
  ipcMain.handle(IPC.ORCHESTRATOR_SEND_FOLLOWUP, (_evt, taskId: string, prompt: string) =>
    engine.sendManualFollowup(taskId, prompt)
  )
  ipcMain.handle(IPC.ORCHESTRATOR_TRIGGER_HANDOFF, (_evt, taskId: string) =>
    engine.triggerManualHandoff(taskId)
  )
  ipcMain.handle(IPC.ORCHESTRATOR_GET_SESSION_EVENTS, (_evt, sessionId: string) =>
    repos.listSessionEvents(sessionId)
  )
  ipcMain.handle(IPC.ORCHESTRATOR_ATTACH_TERMINAL, (_evt, taskId: string) =>
    engine.attachExternalTerminal(taskId)
  )
  ipcMain.handle(IPC.ORCHESTRATOR_GET_RESUME_COMMAND, (_evt, taskId: string) =>
    engine.getExternalResumeCommand(taskId)
  )
  ipcMain.handle(
    IPC.ORCHESTRATOR_CONTINUE_WITH_CLI,
    (_evt, input: { taskId: string; cliType: CliType }) =>
      engine.continueTaskWithCli(input.taskId, input.cliType)
  )
  ipcMain.handle(IPC.ORCHESTRATOR_GET_RUN_MESSAGES, (_evt, runId: string) =>
    repos.listRunMessages(runId)
  )
  ipcMain.handle(IPC.ORCHESTRATOR_SUPERVISOR_CHAT, (_evt, runId: string, content: string) =>
    engine.sendSupervisorMessage(runId, content)
  )
  ipcMain.handle(IPC.ORCHESTRATOR_SUPERVISOR_INSPECT, (_evt, runId: string) =>
    engine.inspectRun(runId)
  )

  // Git worktrees
  ipcMain.handle(IPC.GIT_VERIFY_REPO, (_evt, repoPath: string) =>
    worktrees.verifyGitRepo(repoPath)
  )
  ipcMain.handle(IPC.GIT_GET_DIFF, async (_evt, taskId: string) => {
    const task = repos.getTask(taskId)
    if (!task || !task.worktreePath || !task.branchName) {
      throw new Error('Task has no worktree yet.')
    }
    const run = repos.getRun(task.runId)
    if (!run) throw new Error('Parent run not found.')
    return worktrees.getWorktreeDiff(task.worktreePath, run.baseBranch, task.branchName)
  })
  ipcMain.handle(IPC.GIT_MERGE_TASK, async (_evt, taskId: string) => {
    const task = repos.getTask(taskId)
    if (!task || !task.branchName) throw new Error('Task has no branch to merge.')
    const run = repos.getRun(task.runId)
    if (!run) throw new Error('Parent run not found.')
    const result = await worktrees.mergeWorktreeBranch(
      run.projectPath,
      run.baseBranch,
      task.branchName,
      {
        worktreePath: task.worktreePath ?? undefined,
        commitMessage: `feat: ${task.title}`,
        cleanupAfterMerge: true
      }
    )
    if (result.merged) {
      repos.updateTask(task.id, { status: 'merged', worktreePath: null })
      broadcastState(buildSnapshot())
    }
    return result
  })
  ipcMain.handle(IPC.GIT_CLEANUP_WORKTREE, async (_evt, taskId: string, deleteBranch = false) => {
    const task = repos.getTask(taskId)
    if (!task || !task.worktreePath) return
    const run = repos.getRun(task.runId)
    if (!run) return
    await worktrees.removeWorktree(
      run.projectPath,
      task.worktreePath,
      deleteBranch ? task.branchName ?? undefined : undefined
    )
    repos.updateTask(task.id, { worktreePath: null })
    broadcastState(buildSnapshot())
  })

  // Settings & System
  ipcMain.handle(IPC.SETTINGS_UPDATE, (_evt, patch: Partial<AppSettings>) => {
    const prev = repos.getSettings()
    const next = repos.updateSettings(patch)
    broadcastState(buildSnapshot())
    if (
      (patch.defaultWorkspaceDir !== undefined &&
        patch.defaultWorkspaceDir !== prev.defaultWorkspaceDir) ||
      (patch.dshHomeDir !== undefined && patch.dshHomeDir !== prev.dshHomeDir)
    ) {
      void dshRuntime.restart()
    }
    if (patch.receiveBetaUpdates !== undefined) {
      setAutoUpdaterPrerelease(resolveAllowPrerelease(next.receiveBetaUpdates))
    }
    return next
  })
  ipcMain.handle(
    IPC.SETTINGS_RESET,
    async (_evt, options?: ResetSettingsOptions): Promise<ResetSettingsResult> => {
      try {
        const env = await adapters.checkEnvironment({
          codexBinaryPath: '',
          opencodeBinaryPath: '',
          geminiBinaryPath: ''
        })
        const installedTypes = env.adapters.filter((a) => a.available).map((a) => a.type)
        const priority: CliType[] = ['codex', 'gemini-cli', 'opencode']
        const detectedDefaultCli = priority.find((c) => installedTypes.includes(c)) ?? 'codex'

        const next = repos.resetSettings({
          keepOnboardingCompleted: !options?.reopenOnboarding,
          detectedDefaultCli
        })
        setAutoUpdaterPrerelease(resolveAllowPrerelease(next.receiveBetaUpdates))
        if (options?.resetDshHome) {
          await dshRuntime.resetHome().catch(() => {})
        } else {
          void dshRuntime.restart()
        }
        broadcastState(buildSnapshot())
        return { ok: true, settings: next, dshReset: Boolean(options?.resetDshHome) }
      } catch (err) {
        return {
          ok: false,
          settings: repos.getSettings(),
          error: err instanceof Error ? err.message : String(err)
        }
      }
    }
  )
  ipcMain.handle(IPC.SYSTEM_CHECK_ENV, async () => {
    const s = repos.getSettings()
    const env = await adapters.checkEnvironment({
      codexBinaryPath: s.codexBinaryPath,
      opencodeBinaryPath: s.opencodeBinaryPath,
      geminiBinaryPath: s.geminiBinaryPath
    })
    return {
      ...env,
      defaultPaths: {
        defaultWorkspaceDir: path.join(os.homedir(), 'pirten-workspace'),
        worktreeBaseDir: path.join(os.homedir(), '.pirten-orchestrator', 'worktrees'),
        workersBaseDir: engine.getDefaultWorkerRootDir(),
        dshHomeDir: dshRuntime.getDefaultDshHome()
      }
    }
  })
  ipcMain.handle(IPC.SYSTEM_CHECK_APP_UPDATE, () =>
    checkAppUpdate({
      allowPrerelease: resolveAllowPrerelease(repos.getSettings().receiveBetaUpdates)
    })
  )
  ipcMain.handle(IPC.SYSTEM_DOWNLOAD_APP_UPDATE, () =>
    downloadAppUpdate({
      allowPrerelease: resolveAllowPrerelease(repos.getSettings().receiveBetaUpdates)
    })
  )
  ipcMain.handle(IPC.SYSTEM_INSTALL_APP_UPDATE, () => installAppUpdate())
  ipcMain.handle(IPC.SYSTEM_OPEN_RELEASE_URL, (_evt, url: string) => openReleaseUrl(url))
  ipcMain.handle(IPC.SYSTEM_OPEN_LINK, (_evt, href: string) => openSafeLink(href))
  ipcMain.handle(IPC.SYSTEM_OPEN_LOGS_DIR, async () => {
    const dir = getLogsDir()
    if (!dir) return ''
    try {
      const fs = await import('node:fs')
      fs.mkdirSync(dir, { recursive: true })
    } catch {
      // ignore
    }
    await shell.openPath(dir)
    return dir
  })
  ipcMain.handle(IPC.SYSTEM_CHECK_CLI_UPDATES, async (_evt, registryUrl?: string) => {
    const s = repos.getSettings()
    const env = await adapters.checkEnvironment({
      codexBinaryPath: s.codexBinaryPath,
      opencodeBinaryPath: s.opencodeBinaryPath,
      geminiBinaryPath: s.geminiBinaryPath
    })
    const installed: Partial<Record<InstallTarget, string | null>> = {
      dsh: env.dsh.available ? env.dsh.version : null
    }
    for (const a of env.adapters) {
      installed[a.type] = a.available ? a.version : null
    }
    return checkAllCliUpdates(installed, registryUrl)
  })
  ipcMain.handle(IPC.SYSTEM_TEST_MIRRORS, () => probeAllMirrors())
  ipcMain.handle(
    IPC.SYSTEM_INSTALL_CLI,
    async (_evt, target: InstallTarget, options?: InstallOptions) => {
      const result = await installPackageGlobally(
        target,
        (chunk) => {
          broadcastInstallLog({ cliType: target, chunk })
        },
        options
      )
      if (target === 'dsh' && result.ok) {
        void dshRuntime.restart()
      }
      if (target === 'gemini-cli' && result.ok && result.resolvedPath) {
        repos.updateSettings({ geminiBinaryPath: result.resolvedPath })
        broadcastState(buildSnapshot())
      }
      broadcastInstallLog({
        cliType: target,
        chunk: '',
        done: true,
        success: result.ok,
        error: result.error
      })
      return result
    }
  )
  ipcMain.handle(IPC.SYSTEM_UNINSTALL_CLI, async (_evt, target: InstallTarget) => {
    if (target === 'dsh') {
      await dshRuntime.stop().catch(() => {})
    }
    const result = await uninstallPackageGlobally(target, (chunk) => {
      broadcastInstallLog({ cliType: target, chunk })
    })
    if (result.ok) {
      const current = repos.getSettings()
      const patch: Partial<AppSettings> = {}
      if (target === 'codex') patch.codexBinaryPath = ''
      else if (target === 'opencode') patch.opencodeBinaryPath = ''
      else if (target === 'gemini-cli') patch.geminiBinaryPath = ''

      if (target === 'opencode' && current.geminiCliPreference === 'opencode') {
        patch.geminiCliPreference = 'gemini-cli'
      }
      if (current.defaultCliType === target) {
        const env = await adapters.checkEnvironment({
          codexBinaryPath: target === 'codex' ? '' : current.codexBinaryPath,
          opencodeBinaryPath: target === 'opencode' ? '' : current.opencodeBinaryPath,
          geminiBinaryPath: target === 'gemini-cli' ? '' : current.geminiBinaryPath
        })
        const available = env.adapters
          .filter((a) => a.available && a.type !== target)
          .map((a) => a.type)
        const priority: CliType[] = ['codex', 'gemini-cli', 'opencode']
        patch.defaultCliType = priority.find((c) => available.includes(c)) ?? 'codex'
      }
      if (Object.keys(patch).length > 0) {
        repos.updateSettings(patch)
      }
      broadcastState(buildSnapshot())
    }
    broadcastInstallLog({
      cliType: target,
      chunk: '',
      done: true,
      success: result.ok,
      error: result.error
    })
    return result
  })
  ipcMain.handle(
    IPC.SYSTEM_REINSTALL_CLI,
    async (_evt, targets: InstallTarget[], options?: InstallOptions) => {
      const results: Record<string, { ok: boolean; error?: string }> = {}
      const includesDsh = targets.includes('dsh')
      if (includesDsh) {
        await dshRuntime.stop().catch(() => {})
      }
      for (const target of targets) {
        broadcastInstallLog({
          cliType: target,
          chunk: `\n[REINSTALL] 正在卸载 ${target}…\n`
        })
        await uninstallPackageGlobally(target, (chunk) => {
          broadcastInstallLog({ cliType: target, chunk })
        })
        broadcastInstallLog({
          cliType: target,
          chunk: `\n[REINSTALL] 正在重新安装 ${target}…\n`
        })
        const installRes = await installPackageGlobally(
          target,
          (chunk) => {
            broadcastInstallLog({ cliType: target, chunk })
          },
          options
        )
        results[target] = { ok: installRes.ok, error: installRes.error }
        if (installRes.ok && target !== 'dsh') {
          if (target === 'codex') {
            repos.updateSettings({ codexBinaryPath: installRes.resolvedPath ?? '' })
          } else if (target === 'opencode') {
            repos.updateSettings({ opencodeBinaryPath: installRes.resolvedPath ?? '' })
          } else if (target === 'gemini-cli') {
            repos.updateSettings({ geminiBinaryPath: installRes.resolvedPath ?? '' })
          }
        }
        broadcastInstallLog({
          cliType: target,
          chunk: '',
          done: true,
          success: installRes.ok,
          error: installRes.error
        })
      }
      if (includesDsh && results.dsh?.ok) {
        void dshRuntime.restart()
      }
      broadcastState(buildSnapshot())
      const allOk = targets.every((t) => results[t]?.ok)
      return { ok: allOk, results }
    }
  )
  ipcMain.handle(IPC.SYSTEM_AUTO_SETUP, async (_evt, input: AutoSetupInput): Promise<AutoSetupResult> => {
    const selectedCli = input.selectedCli
    const log = (cliType: InstallTarget, chunk: string) => broadcastInstallLog({ cliType, chunk })

    // Step 1/5: Ensure Node.js 24+ & npm are available (auto-download portable Node 24 if missing)
    const [initialNode, initialNpm] = await Promise.all([resolveNodeInfo(), resolveNpmInfo()])
    let nodeInstalled = initialNode.available && initialNode.meetsDshRequirement && initialNpm.available
    let nodeVersion = initialNode.version
    if (!nodeInstalled) {
      log('dsh', '[STEP 1/5] 未检测到 Node.js 24+ / npm，自动测速下载内置便携版 Node.js 24 LTS…\n')
      const nodeRes = await ensureManagedNodeRuntime((chunk) => log('dsh', chunk), input.nodeMirrorUrl)
      if (!nodeRes.ok) {
        broadcastInstallLog({ cliType: 'dsh', chunk: '', done: true, success: false, error: nodeRes.error })
        return {
          ok: false,
          nodeInstalled: false,
          nodeVersion: null,
          dshInstalled: false,
          dshPath: null,
          dshVersion: null,
          cliInstalled: false,
          cliType: selectedCli,
          cliPath: null,
          cliVersion: null,
          dshStarted: false,
          error: nodeRes.error ?? '内置 Node.js 24 安装失败'
        }
      }
      nodeInstalled = true
      nodeVersion = nodeRes.version
    } else {
      log('dsh', `[STEP 1/5] 已检测到 Node.js ${initialNode.version} / npm ${initialNpm.version}。\n`)
    }

    // Step 2/5: Probe npm registries once and share fastest order across DSH + CLI installs
    log('dsh', '\n[STEP 2/5] 正在测速可用 npm 镜像源…\n')
    const probedRegistries = await probeNpmRegistries()
    for (const m of probedRegistries) {
      log('dsh', `  ${m.name}：${m.ok ? `${m.latencyMs}ms` : `不可达 (${m.error ?? 'error'})`}\n`)
    }
    const installOpts: InstallOptions & { probedRegistries: typeof probedRegistries } = {
      registryMode: input.registryMode ?? 'auto',
      registryUrl: input.registryUrl,
      nodeMirrorUrl: input.nodeMirrorUrl,
      probedRegistries
    }
    let usedRegistry: string | null = null

    let dshPath = await resolveDshCliBinary()
    let dshVersion: string | null = null
    if (dshPath) {
      dshVersion = await probeCliVersion(dshPath).catch(() => 'installed')
      log('dsh', `\n[STEP 3/5] 已检测到 DSH (${dshVersion})：${dshPath}\n`)
    } else if (input.installDshIfMissing !== false) {
      log('dsh', '\n[STEP 3/5] 正在自动安装必装组件 DSH (@deepseek-ai/dsh)…\n')
      const res = await installPackageGlobally('dsh', (chunk) => log('dsh', chunk), installOpts)
      if (!res.ok) {
        broadcastInstallLog({ cliType: 'dsh', chunk: '', done: true, success: false, error: res.error })
        return {
          ok: false,
          nodeInstalled,
          nodeVersion,
          dshInstalled: false,
          dshPath: null,
          dshVersion: null,
          cliInstalled: false,
          cliType: selectedCli,
          cliPath: null,
          cliVersion: null,
          dshStarted: false,
          error: res.error ?? 'DSH 安装失败'
        }
      }
      dshPath = res.resolvedPath
      dshVersion = res.version
      usedRegistry = res.usedRegistry ?? usedRegistry
    }

    const s = repos.getSettings()
    const configuredCliPath =
      selectedCli === 'codex'
        ? s.codexBinaryPath
        : selectedCli === 'gemini-cli'
          ? s.geminiBinaryPath
          : s.opencodeBinaryPath

    let cliPath = await resolveCliBinary(selectedCli, configuredCliPath)
    let cliVersion: string | null = null
    if (cliPath) {
      cliVersion = await probeCliVersion(cliPath).catch(() => 'installed')
      log(selectedCli, `\n[STEP 4/5] 已检测到 ${selectedCli} (${cliVersion})：${cliPath}\n`)
    } else if (input.installCliIfMissing !== false) {
      log(selectedCli, `\n[STEP 4/5] 正在自动安装所选编程 CLI (${selectedCli})…\n`)
      const res = await installPackageGlobally(
        selectedCli,
        (chunk) => log(selectedCli, chunk),
        installOpts
      )
      if (!res.ok) {
        broadcastInstallLog({ cliType: selectedCli, chunk: '', done: true, success: false, error: res.error })
        return {
          ok: false,
          nodeInstalled,
          nodeVersion,
          usedRegistry,
          dshInstalled: Boolean(dshPath),
          dshPath,
          dshVersion,
          cliInstalled: false,
          cliType: selectedCli,
          cliPath: null,
          cliVersion: null,
          dshStarted: false,
          error: res.error ?? `${selectedCli} 安装失败`
        }
      }
      cliPath = res.resolvedPath
      cliVersion = res.version
      usedRegistry = res.usedRegistry ?? usedRegistry
    }

    if (input.configureDefaultCli !== false) {
      log(selectedCli, `\n[STEP 5/5] 正在自动写入默认 CLI 与环境路径配置…\n`)
      const patch: Partial<AppSettings> = { defaultCliType: selectedCli }
      if (cliPath) {
        if (selectedCli === 'codex') patch.codexBinaryPath = cliPath
        else if (selectedCli === 'gemini-cli') patch.geminiBinaryPath = cliPath
        else patch.opencodeBinaryPath = cliPath
      }
      if (input.defaultWorkspaceDir?.trim()) {
        patch.defaultWorkspaceDir = path.resolve(input.defaultWorkspaceDir.trim())
        fs.mkdirSync(patch.defaultWorkspaceDir, { recursive: true })
      }
      if (input.worktreeBaseDir?.trim()) {
        patch.worktreeBaseDir = path.resolve(input.worktreeBaseDir.trim())
        fs.mkdirSync(patch.worktreeBaseDir, { recursive: true })
      }
      if (input.workersBaseDir !== undefined) {
        patch.workersBaseDir = input.workersBaseDir.trim()
          ? path.resolve(input.workersBaseDir.trim())
          : ''
        if (patch.workersBaseDir) fs.mkdirSync(patch.workersBaseDir, { recursive: true })
      }
      repos.updateSettings(patch)
      broadcastState(buildSnapshot())
      log(selectedCli, `[OK] 已将默认编程 CLI 设为 ${selectedCli}，工作区配置已保存。\n`)
    }

    let dshStarted = false
    let dshInitializedOnly = false
    if (input.startDshAfterSetup !== false && dshPath) {
      log('dsh', `正在初始化隔离 DSH 工作区并挂载 pirten-mcp…\n`)
      await dshRuntime.ensureCleanDshHome(true)
      const state = await dshRuntime.restart()
      dshStarted = state.status === 'running'
      if (dshStarted) {
        log('dsh', `[OK] 隔离 DSH 已就绪（MCP 端口 ${state.mcpPort ?? '-'}）。\n`)
      } else if (state.error && state.error.includes('配置至少一个主决策模型')) {
        dshInitializedOnly = true
        log('dsh', `[INFO] 隔离 DSH 工作区与 pirten-mcp 已初始化，配置调度模型后将自动启动。\n`)
      } else {
        log('dsh', `[WARN] DSH 暂未完全启动：${state.error ?? state.status}\n`)
      }
    }

    broadcastInstallLog({ cliType: selectedCli, chunk: '', done: true, success: true })
    return {
      ok: true,
      nodeInstalled,
      nodeVersion,
      usedRegistry,
      dshInstalled: Boolean(dshPath),
      dshPath,
      dshVersion,
      cliInstalled: Boolean(cliPath),
      cliType: selectedCli,
      cliPath,
      cliVersion,
      dshStarted,
      dshInitializedOnly
    }
  })
  ipcMain.handle(IPC.SYSTEM_OPEN_PATH, async (_evt, targetPath: string) => {
    const resolved = path.resolve(targetPath.trim())
    if (!fs.existsSync(resolved)) {
      fs.mkdirSync(resolved, { recursive: true })
    }
    return shell.openPath(resolved)
  })
  const calcDirSize = (dirPath: string): number => {
    if (!dirPath || !fs.existsSync(dirPath)) return 0
    let total = 0
    try {
      const entries = fs.readdirSync(dirPath, { withFileTypes: true })
      for (const entry of entries) {
        const full = path.join(dirPath, entry.name)
        try {
          if (entry.isSymbolicLink()) continue
          if (entry.isDirectory()) total += calcDirSize(full)
          else if (entry.isFile()) total += fs.statSync(full).size
        } catch {
          // ignore unreadable entries
        }
      }
    } catch {
      // ignore
    }
    return total
  }
  ipcMain.handle(IPC.SYSTEM_GET_DISK_USAGE, (): DiskUsageReport => {
    const s = repos.getSettings()
    const worktreeRoot = s.worktreeBaseDir?.trim() || path.join(os.homedir(), '.pirten-orchestrator', 'worktrees')
    const workersRoot = s.workersBaseDir?.trim() || engine.getDefaultWorkerRootDir()
    const logsRoot = getLogsDir() || ''
    const tasks = repos.listTasks()
    const activeWorktreeSet = new Set(
      tasks
        .filter((t) => t.status !== 'merged' && t.worktreePath)
        .map((t) => path.resolve(t.worktreePath!))
    )
    let worktreesCount = 0
    let cleanableWorktreesCount = 0
    if (fs.existsSync(worktreeRoot)) {
      try {
        for (const entry of fs.readdirSync(worktreeRoot, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue
          worktreesCount++
          const full = path.resolve(worktreeRoot, entry.name)
          if (!activeWorktreeSet.has(full)) cleanableWorktreesCount++
        }
      } catch {
        // ignore
      }
    }
    return {
      worktreesBytes: calcDirSize(worktreeRoot),
      workersBytes: calcDirSize(workersRoot),
      logsBytes: logsRoot ? calcDirSize(logsRoot) : 0,
      worktreesCount,
      cleanableWorktreesCount
    }
  })
  ipcMain.handle(
    IPC.SYSTEM_CLEANUP_DISK,
    (
      _evt,
      input: { cleanMergedWorktrees?: boolean; cleanOldLogs?: boolean }
    ): DiskCleanupResult => {
      const s = repos.getSettings()
      const worktreeRoot = s.worktreeBaseDir?.trim() || path.join(os.homedir(), '.pirten-orchestrator', 'worktrees')
      const logsRoot = getLogsDir() || ''
      let freedBytes = 0
      let removedWorktrees = 0
      let clearedLogFiles = 0

      if (input.cleanMergedWorktrees && fs.existsSync(worktreeRoot)) {
        const activeWorktreeSet = new Set(
          repos
            .listTasks()
            .filter((t) => t.status !== 'merged' && t.worktreePath)
            .map((t) => path.resolve(t.worktreePath!))
        )
        try {
          for (const entry of fs.readdirSync(worktreeRoot, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue
            const full = path.resolve(worktreeRoot, entry.name)
            if (activeWorktreeSet.has(full)) continue
            freedBytes += calcDirSize(full)
            fs.rmSync(full, { recursive: true, force: true })
            removedWorktrees++
          }
        } catch {
          // ignore
        }
      }

      if (input.cleanOldLogs && logsRoot && fs.existsSync(logsRoot)) {
        try {
          for (const entry of fs.readdirSync(logsRoot, { withFileTypes: true })) {
            if (!entry.isFile()) continue
            const full = path.join(logsRoot, entry.name)
            const stat = fs.statSync(full)
            if (entry.name === 'app.log') {
              freedBytes += stat.size
              fs.writeFileSync(full, '', 'utf8')
              clearedLogFiles++
            } else if (entry.name.startsWith('app.log')) {
              freedBytes += stat.size
              fs.rmSync(full, { force: true })
              clearedLogFiles++
            }
          }
        } catch {
          // ignore
        }
      }

      return { freedBytes, removedWorktrees, clearedLogFiles }
    }
  )
  ipcMain.handle(IPC.SYSTEM_EXPORT_CONFIG, async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = await dialog.showSaveDialog(win, {
      title: '导出 Pirten 配置备份',
      defaultPath: `pirten-config-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePath) return { ok: false }
    try {
      const bundle = {
        schema: 'pirten-orchestrator-config/v1',
        exportedAt: new Date().toISOString(),
        note: '出于安全考虑，API Key 未包含在备份文件中，导入后请补填对应密钥。',
        settings: repos.getSettings(),
        supervisorProfiles: repos.listSupervisorProfiles().map((p) => ({
          name: p.name,
          provider: p.provider,
          baseUrl: p.baseUrl,
          model: p.model,
          isDefault: p.isDefault
        }))
      }
      fs.writeFileSync(result.filePath, JSON.stringify(bundle, null, 2), 'utf8')
      return { ok: true, filePath: result.filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle(IPC.SYSTEM_IMPORT_CONFIG, async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = await dialog.showOpenDialog(win, {
      title: '导入 Pirten 配置备份',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePaths[0]) return { ok: false, importedProfiles: 0 }
    try {
      const raw = JSON.parse(fs.readFileSync(result.filePaths[0], 'utf8')) as {
        settings?: Partial<AppSettings>
        supervisorProfiles?: Array<{
          name?: string
          provider?: 'openai-compatible' | 'anthropic'
          baseUrl?: string
          model?: string
          isDefault?: boolean
        }>
      }
      if (raw.settings && typeof raw.settings === 'object') {
        repos.updateSettings(raw.settings)
      }
      let importedProfiles = 0
      const existingKeys = new Set(
        repos
          .listSupervisorProfiles()
          .map((p) => `${p.provider}::${p.baseUrl.trim().replace(/\/+$/, '').toLowerCase()}::${p.model.trim()}`)
      )
      for (const p of raw.supervisorProfiles ?? []) {
        if (!p.name || !p.provider || !p.baseUrl || !p.model) continue
        const key = `${p.provider}::${p.baseUrl.trim().replace(/\/+$/, '').toLowerCase()}::${p.model.trim()}`
        if (existingKeys.has(key)) continue
        repos.createSupervisorProfile({
          name: p.name,
          provider: p.provider,
          baseUrl: p.baseUrl,
          model: p.model,
          apiKey: '',
          isDefault: p.isDefault
        })
        existingKeys.add(key)
        importedProfiles++
      }
      broadcastState(buildSnapshot())
      return { ok: true, importedProfiles }
    } catch (err) {
      return { ok: false, importedProfiles: 0, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle(IPC.SYSTEM_PICK_DIRECTORY, async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'createDirectory']
    })
    return result.canceled ? null : result.filePaths[0] ?? null
  })
  ipcMain.handle(IPC.SYSTEM_PICK_FILES, async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections']
    })
    return result.canceled ? [] : result.filePaths
  })

  // Isolated clean DSH SDK runtime & native conversations
  ipcMain.handle(IPC.DSH_GET_STATUS, () => dshRuntime.getState())
  ipcMain.handle(IPC.DSH_START, () => dshRuntime.start())
  ipcMain.handle(IPC.DSH_RESTART, () => dshRuntime.restart())
  ipcMain.handle(IPC.DSH_SYNC_MODELS, () => dshRuntime.syncModelsAndRestart())
  ipcMain.handle(IPC.DSH_RESET_HOME, () => dshRuntime.resetHome())
  ipcMain.handle(IPC.DSH_LIST_CONVERSATIONS, (_evt, query?: string) => {
    dshRuntime.importLegacySessions()
    return repos.listDshConversations(query)
  })
  ipcMain.handle(
    IPC.DSH_CREATE_CONVERSATION,
    (_evt, input?: string | { title?: string; workspaceDir?: string | null }) => {
      if (typeof input === 'string' || input === undefined) {
        return repos.createDshConversation({ title: input })
      }
      return repos.createDshConversation({
        title: input.title,
        workspaceDir: input.workspaceDir
      })
    }
  )
  ipcMain.handle(
    IPC.DSH_RENAME_CONVERSATION,
    (_evt, input: { conversationId: string; title: string }) =>
      dshRuntime.renameConversation(input.conversationId, input.title)
  )
  ipcMain.handle(IPC.DSH_DELETE_CONVERSATION, (_evt, id: string) =>
    repos.deleteDshConversation(id)
  )
  ipcMain.handle(IPC.DSH_GET_MESSAGES, (_evt, conversationId: string) =>
    repos.listDshMessages(conversationId)
  )
  ipcMain.handle(
    IPC.DSH_SEND_QUERY,
    (_evt, input: { conversationId: string; text: string; filePaths?: string[] }) =>
      dshRuntime.sendQuery(input)
  )
  ipcMain.handle(IPC.DSH_ABORT, (_evt, conversationId: string) =>
    dshRuntime.abortConversation(conversationId)
  )
  ipcMain.handle(
    IPC.DSH_SET_PERMISSION,
    async (_evt, input: { conversationId: string; preset: DshPermissionPreset }) => {
      await dshRuntime.setPermissionMode(input.conversationId, input.preset)
      return repos.getDshConversation(input.conversationId)!
    }
  )
  ipcMain.handle(
    IPC.DSH_SET_WORKSPACE,
    (_evt, input: { conversationId: string; workspaceDir: string }) =>
      dshRuntime.setWorkspaceDir(input.conversationId, input.workspaceDir)
  )
  ipcMain.handle(
    IPC.DSH_SET_PINNED_ACCOUNT,
    (_evt, input: { conversationId: string; accountId: string | null }) =>
      repos.updateDshConversation(input.conversationId, {
        pinnedAccountId: input.accountId?.trim() || null
      })
  )
  ipcMain.handle(IPC.DSH_SWITCH_MODEL, (_evt, input: { profileId: string }) =>
    dshRuntime.switchModel(input.profileId)
  )
}

export function broadcastState(snapshot: AppSnapshot): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC.EVENT_STATE_CHANGED, snapshot)
    }
  }
}

export function broadcastSessionEvent(event: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC.EVENT_SESSION_LOG, event)
    }
  }
}

export function broadcastInstallLog(event: CliInstallLogEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC.EVENT_INSTALL_LOG, event)
    }
  }
}

export function broadcastDshStatus(state: DshRuntimeState): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC.EVENT_DSH_STATUS, state)
    }
  }
}

export function broadcastAppUpdateProgress(progress: AppUpdateProgress): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC.EVENT_APP_UPDATE_PROGRESS, progress)
    }
  }
}
