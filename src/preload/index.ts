import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '@shared/ipc-channels'
import type {
  AccountRecord,
  AppUpdateInfo,
  AppUpdateProgress,
  AppSettings,
  AppSnapshot,
  AutoSetupInput,
  AutoSetupResult,
  BatchUpdateVendorInput,
  CliInstallLogEvent,
  CliInstallResult,
  CliUpdateInfo,
  CliType,
  CloseBehavior,
  CloseRequestEvent,
  ConnectionTestResult,
  CreateAccountInput,
  CreateManualTaskInput,
  CreateSupervisorInput,
  DirectLoginInput,
  DirectRegisterInput,
  DiskCleanupResult,
  DiskUsageReport,
  DshConversation,
  DshMessageItem,
  DshPermissionPreset,
  DshRuntimeState,
  DshStreamEvent,
  EnvironmentCheckResult,
  FetchModelsInput,
  FetchModelsResult,
  GitDiffResult,
  InstallOptions,
  InstallTarget,
  MagpieDetectionResult,
  MagpieSyncResult,
  MergeResult,
  MirrorSpeedTestResult,
  OpenPirtenAuthInput,
  OrchestrationRun,
  PirtenAuthConfig,
  PirtenModelStatusSnapshot,
  PirtenPublicSettings,
  PirtenQualityDetails,
  PirtenSyncResult,
  PlanRunInput,
  RescueSessionResult,
  RescuableSummary,
  ResetSettingsOptions,
  ResetSettingsResult,
  RunMessage,
  SendVerifyCodeInput,
  SessionEvent,
  SupervisorModelHealth,
  SupervisorProfile,
  TaskRecord,
  UpdateAccountInput,
  UpdateSupervisorInput,
  UpdateTaskDraftInput,
  WorkerSettledEvent
} from '@shared/types'

export interface PirtenApi {
  getSnapshot(): Promise<AppSnapshot>

  windowMinimize(): Promise<void>
  windowToggleMaximize(): Promise<boolean>
  windowClose(): Promise<void>
  confirmWindowClose(input: { action: CloseBehavior; remember?: boolean }): Promise<void>
  windowIsMaximized(): Promise<boolean>

  createAccount(input: CreateAccountInput): Promise<AccountRecord>
  updateAccount(input: UpdateAccountInput): Promise<AccountRecord>
  deleteAccount(id: string): Promise<void>

  openPirtenAuth(input: OpenPirtenAuthInput): Promise<PirtenSyncResult>
  syncPirtenAccount(accountId: string): Promise<PirtenSyncResult>
  syncAllPirtenAccounts(): Promise<PirtenSyncResult[]>
  getPirtenAuthConfig(): Promise<PirtenAuthConfig>
  getPirtenPublicSettings(): Promise<PirtenPublicSettings>
  directLoginPirten(input: DirectLoginInput): Promise<PirtenSyncResult>
  sendPirtenVerifyCode(input: SendVerifyCodeInput): Promise<{ countdown: number }>
  directRegisterPirten(input: DirectRegisterInput): Promise<PirtenSyncResult>
  openGithubBind(): Promise<{ ok: boolean; error?: string }>
  getPirtenModelStatus(): Promise<PirtenModelStatusSnapshot>
  getPirtenQualityDetails(accountId: string): Promise<PirtenQualityDetails>
  getRescuableSummary(): Promise<RescuableSummary>
  rescuePirtenSession(input: {
    accountId: string
    taskId?: string
    externalSessionId: string
  }): Promise<RescueSessionResult>

  createSupervisor(input: CreateSupervisorInput): Promise<SupervisorProfile>
  updateSupervisor(input: UpdateSupervisorInput): Promise<SupervisorProfile>
  deleteSupervisor(id: string): Promise<void>
  batchUpdateSupervisorVendor(input: BatchUpdateVendorInput): Promise<number>
  getSupervisorHealth(): Promise<Record<string, SupervisorModelHealth>>
  resetSupervisorCooldown(profileId: string): Promise<void>
  testSupervisor(id: string): Promise<ConnectionTestResult>
  fetchSupervisorModels(input: FetchModelsInput): Promise<FetchModelsResult>
  detectMagpie(): Promise<MagpieDetectionResult>
  syncAccountsToMagpie(): Promise<MagpieSyncResult>

  planRun(input: PlanRunInput): Promise<{ run: OrchestrationRun; tasks: TaskRecord[] }>
  updateTaskDraft(input: UpdateTaskDraftInput): Promise<TaskRecord>
  deleteTaskDraft(id: string): Promise<void>
  startRun(runId: string): Promise<void>
  cancelRun(runId: string): Promise<void>
  deleteRun(runId: string): Promise<void>
  createManualTask(input: CreateManualTaskInput): Promise<TaskRecord>
  pauseTask(taskId: string): Promise<void>
  resumeTask(taskId: string): Promise<void>
  sendFollowup(taskId: string, prompt: string): Promise<void>
  triggerHandoff(taskId: string): Promise<void>
  getSessionEvents(sessionId: string): Promise<SessionEvent[]>
  attachTerminal(taskId: string): Promise<string>
  getResumeCommand(taskId: string): Promise<string>
  continueTaskWithCli(input: { taskId: string; cliType: CliType }): Promise<TaskRecord>
  getRunMessages(runId: string): Promise<RunMessage[]>
  sendSupervisorChat(runId: string, content: string): Promise<RunMessage>
  inspectRun(runId: string): Promise<RunMessage>

  verifyRepo(repoPath: string): Promise<{ valid: boolean; currentBranch: string; error?: string }>
  getTaskDiff(taskId: string): Promise<GitDiffResult>
  mergeTask(taskId: string): Promise<MergeResult>
  cleanupWorktree(taskId: string, deleteBranch?: boolean): Promise<void>

  updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  resetSettings(options?: ResetSettingsOptions): Promise<ResetSettingsResult>
  checkEnvironment(): Promise<EnvironmentCheckResult>
  checkCliUpdates(registryUrl?: string): Promise<Record<InstallTarget, CliUpdateInfo>>
  checkAppUpdate(): Promise<AppUpdateInfo>
  downloadAppUpdate(): Promise<{ ok: boolean; error?: string }>
  installAppUpdate(): Promise<void>
  onAppUpdateProgress(cb: (progress: AppUpdateProgress) => void): () => void
  openReleaseUrl(url: string): Promise<boolean>
  openLink(href: string): Promise<{ ok: boolean; error?: string }>
  openLogsDir(): Promise<string>
  openPath(targetPath: string): Promise<string>
  getDiskUsage(): Promise<DiskUsageReport>
  cleanupDisk(input: { cleanMergedWorktrees?: boolean; cleanOldLogs?: boolean }): Promise<DiskCleanupResult>
  exportConfig(): Promise<{ ok: boolean; filePath?: string; error?: string }>
  importConfig(): Promise<{ ok: boolean; importedProfiles: number; error?: string }>
  testMirrors(): Promise<MirrorSpeedTestResult>
  installCli(target: InstallTarget, options?: InstallOptions): Promise<CliInstallResult>
  uninstallCli(target: InstallTarget): Promise<CliInstallResult>
  reinstallClis(
    targets: InstallTarget[],
    options?: InstallOptions
  ): Promise<{ ok: boolean; results: Record<string, { ok: boolean; error?: string }> }>
  runAutoSetup(input: AutoSetupInput): Promise<AutoSetupResult>
  pickDirectory(): Promise<string | null>
  pickFiles(): Promise<string[]>

  dshGetStatus(): Promise<DshRuntimeState>
  dshStart(): Promise<DshRuntimeState>
  dshRestart(): Promise<DshRuntimeState>
  dshSyncModels(): Promise<DshRuntimeState>
  dshResetHome(): Promise<DshRuntimeState>
  dshListConversations(query?: string): Promise<DshConversation[]>
  dshCreateConversation(input?: string | { title?: string; workspaceDir?: string | null }): Promise<DshConversation>
  dshRenameConversation(input: { conversationId: string; title: string }): Promise<DshConversation>
  dshDeleteConversation(id: string): Promise<void>
  dshGetMessages(conversationId: string): Promise<DshMessageItem[]>
  dshSendQuery(input: {
    conversationId: string
    text: string
    filePaths?: string[]
  }): Promise<{ ok: boolean; userMessage: DshMessageItem; error?: string }>
  dshAbort(conversationId: string): Promise<{ ok: boolean; error?: string }>
  dshSetPermission(input: { conversationId: string; preset: DshPermissionPreset }): Promise<DshConversation>
  dshSetWorkspace(input: { conversationId: string; workspaceDir: string }): Promise<DshConversation>
  dshSetPinnedAccount(input: { conversationId: string; accountId: string | null }): Promise<DshConversation>
  dshSwitchModel(input: { profileId: string; model?: string }): Promise<DshRuntimeState>

  onStateChanged(callback: (snapshot: AppSnapshot) => void): () => void
  onSessionEvent(callback: (event: SessionEvent) => void): () => void
  onInstallLog(callback: (event: CliInstallLogEvent) => void): () => void
  onRunMessage(callback: (msg: RunMessage) => void): () => void
  onDshStatus(callback: (state: DshRuntimeState) => void): () => void
  onDshStream(callback: (event: DshStreamEvent) => void): () => void
  onWorkerSettled(callback: (event: WorkerSettledEvent) => void): () => void
  onCloseRequested(callback: (event: CloseRequestEvent) => void): () => void
}

const api: PirtenApi = {
  getSnapshot: () => ipcRenderer.invoke(IPC.STATE_GET_SNAPSHOT),

  windowMinimize: () => ipcRenderer.invoke(IPC.WINDOW_MINIMIZE),
  windowToggleMaximize: () => ipcRenderer.invoke(IPC.WINDOW_TOGGLE_MAXIMIZE),
  windowClose: () => ipcRenderer.invoke(IPC.WINDOW_CLOSE),
  confirmWindowClose: (input) => ipcRenderer.invoke(IPC.WINDOW_CONFIRM_CLOSE, input),
  windowIsMaximized: () => ipcRenderer.invoke(IPC.WINDOW_IS_MAXIMIZED),

  createAccount: (input) => ipcRenderer.invoke(IPC.ACCOUNTS_CREATE, input),
  updateAccount: (input) => ipcRenderer.invoke(IPC.ACCOUNTS_UPDATE, input),
  deleteAccount: (id) => ipcRenderer.invoke(IPC.ACCOUNTS_DELETE, id),

  openPirtenAuth: (input) => ipcRenderer.invoke(IPC.PIRTEN_OPEN_AUTH, input),
  syncPirtenAccount: (accountId) => ipcRenderer.invoke(IPC.PIRTEN_SYNC_ACCOUNT, accountId),
  syncAllPirtenAccounts: () => ipcRenderer.invoke(IPC.PIRTEN_SYNC_ALL),
  getPirtenAuthConfig: () => ipcRenderer.invoke(IPC.PIRTEN_GET_AUTH_CONFIG),
  getPirtenPublicSettings: () => ipcRenderer.invoke(IPC.PIRTEN_GET_PUBLIC_SETTINGS),
  directLoginPirten: (input) => ipcRenderer.invoke(IPC.PIRTEN_DIRECT_LOGIN, input),
  sendPirtenVerifyCode: (input) => ipcRenderer.invoke(IPC.PIRTEN_SEND_VERIFY_CODE, input),
  directRegisterPirten: (input) => ipcRenderer.invoke(IPC.PIRTEN_DIRECT_REGISTER, input),
  openGithubBind: () => ipcRenderer.invoke(IPC.PIRTEN_OPEN_GITHUB_BIND),
  getPirtenModelStatus: () => ipcRenderer.invoke(IPC.PIRTEN_GET_MODEL_STATUS),
  getPirtenQualityDetails: (accountId) =>
    ipcRenderer.invoke(IPC.PIRTEN_GET_QUALITY_DETAILS, accountId),
  getRescuableSummary: () => ipcRenderer.invoke(IPC.PIRTEN_GET_RESCUABLE_SUMMARY),
  rescuePirtenSession: (input) => ipcRenderer.invoke(IPC.PIRTEN_RESCUE_SESSION, input),

  createSupervisor: (input) => ipcRenderer.invoke(IPC.SUPERVISOR_CREATE, input),
  updateSupervisor: (input) => ipcRenderer.invoke(IPC.SUPERVISOR_UPDATE, input),
  deleteSupervisor: (id) => ipcRenderer.invoke(IPC.SUPERVISOR_DELETE, id),
  batchUpdateSupervisorVendor: (input) => ipcRenderer.invoke(IPC.SUPERVISOR_BATCH_UPDATE_VENDOR, input),
  getSupervisorHealth: () => ipcRenderer.invoke(IPC.SUPERVISOR_GET_HEALTH),
  resetSupervisorCooldown: (profileId) => ipcRenderer.invoke(IPC.SUPERVISOR_RESET_COOLDOWN, profileId),
  testSupervisor: (id) => ipcRenderer.invoke(IPC.SUPERVISOR_TEST, id),
  fetchSupervisorModels: (input) => ipcRenderer.invoke(IPC.SUPERVISOR_FETCH_MODELS, input),
  detectMagpie: () => ipcRenderer.invoke(IPC.SUPERVISOR_DETECT_MAGPIE),
  syncAccountsToMagpie: () => ipcRenderer.invoke(IPC.MAGPIE_SYNC_ACCOUNTS),

  planRun: (input) => ipcRenderer.invoke(IPC.ORCHESTRATOR_PLAN_RUN, input),
  updateTaskDraft: (input) => ipcRenderer.invoke(IPC.ORCHESTRATOR_UPDATE_TASK_DRAFT, input),
  deleteTaskDraft: (id) => ipcRenderer.invoke(IPC.ORCHESTRATOR_DELETE_TASK_DRAFT, id),
  startRun: (runId) => ipcRenderer.invoke(IPC.ORCHESTRATOR_START_RUN, runId),
  cancelRun: (runId) => ipcRenderer.invoke(IPC.ORCHESTRATOR_CANCEL_RUN, runId),
  deleteRun: (runId) => ipcRenderer.invoke(IPC.ORCHESTRATOR_DELETE_RUN, runId),
  createManualTask: (input) => ipcRenderer.invoke(IPC.ORCHESTRATOR_CREATE_MANUAL_TASK, input),
  pauseTask: (taskId) => ipcRenderer.invoke(IPC.ORCHESTRATOR_PAUSE_TASK, taskId),
  resumeTask: (taskId) => ipcRenderer.invoke(IPC.ORCHESTRATOR_RESUME_TASK, taskId),
  sendFollowup: (taskId, prompt) =>
    ipcRenderer.invoke(IPC.ORCHESTRATOR_SEND_FOLLOWUP, taskId, prompt),
  triggerHandoff: (taskId) => ipcRenderer.invoke(IPC.ORCHESTRATOR_TRIGGER_HANDOFF, taskId),
  getSessionEvents: (sessionId) =>
    ipcRenderer.invoke(IPC.ORCHESTRATOR_GET_SESSION_EVENTS, sessionId),
  attachTerminal: (taskId) => ipcRenderer.invoke(IPC.ORCHESTRATOR_ATTACH_TERMINAL, taskId),
  getResumeCommand: (taskId) => ipcRenderer.invoke(IPC.ORCHESTRATOR_GET_RESUME_COMMAND, taskId),
  continueTaskWithCli: (input) => ipcRenderer.invoke(IPC.ORCHESTRATOR_CONTINUE_WITH_CLI, input),
  getRunMessages: (runId) => ipcRenderer.invoke(IPC.ORCHESTRATOR_GET_RUN_MESSAGES, runId),
  sendSupervisorChat: (runId, content) =>
    ipcRenderer.invoke(IPC.ORCHESTRATOR_SUPERVISOR_CHAT, runId, content),
  inspectRun: (runId) => ipcRenderer.invoke(IPC.ORCHESTRATOR_SUPERVISOR_INSPECT, runId),

  verifyRepo: (repoPath) => ipcRenderer.invoke(IPC.GIT_VERIFY_REPO, repoPath),
  getTaskDiff: (taskId) => ipcRenderer.invoke(IPC.GIT_GET_DIFF, taskId),
  mergeTask: (taskId) => ipcRenderer.invoke(IPC.GIT_MERGE_TASK, taskId),
  cleanupWorktree: (taskId, deleteBranch) =>
    ipcRenderer.invoke(IPC.GIT_CLEANUP_WORKTREE, taskId, deleteBranch),

  updateSettings: (patch) => ipcRenderer.invoke(IPC.SETTINGS_UPDATE, patch),
  resetSettings: (options) => ipcRenderer.invoke(IPC.SETTINGS_RESET, options),
  checkEnvironment: () => ipcRenderer.invoke(IPC.SYSTEM_CHECK_ENV),
  checkCliUpdates: (registryUrl) => ipcRenderer.invoke(IPC.SYSTEM_CHECK_CLI_UPDATES, registryUrl),
  checkAppUpdate: () => ipcRenderer.invoke(IPC.SYSTEM_CHECK_APP_UPDATE),
  downloadAppUpdate: () => ipcRenderer.invoke(IPC.SYSTEM_DOWNLOAD_APP_UPDATE),
  installAppUpdate: () => ipcRenderer.invoke(IPC.SYSTEM_INSTALL_APP_UPDATE),
  onAppUpdateProgress: (cb) => {
    const listener = (_evt: unknown, progress: AppUpdateProgress) => cb(progress)
    ipcRenderer.on(IPC.EVENT_APP_UPDATE_PROGRESS, listener)
    return () => ipcRenderer.removeListener(IPC.EVENT_APP_UPDATE_PROGRESS, listener)
  },
  openReleaseUrl: (url) => ipcRenderer.invoke(IPC.SYSTEM_OPEN_RELEASE_URL, url),
  openLink: (href) => ipcRenderer.invoke(IPC.SYSTEM_OPEN_LINK, href),
  openLogsDir: () => ipcRenderer.invoke(IPC.SYSTEM_OPEN_LOGS_DIR),
  openPath: (targetPath) => ipcRenderer.invoke(IPC.SYSTEM_OPEN_PATH, targetPath),
  getDiskUsage: () => ipcRenderer.invoke(IPC.SYSTEM_GET_DISK_USAGE),
  cleanupDisk: (input) => ipcRenderer.invoke(IPC.SYSTEM_CLEANUP_DISK, input),
  exportConfig: () => ipcRenderer.invoke(IPC.SYSTEM_EXPORT_CONFIG),
  importConfig: () => ipcRenderer.invoke(IPC.SYSTEM_IMPORT_CONFIG),
  testMirrors: () => ipcRenderer.invoke(IPC.SYSTEM_TEST_MIRRORS),
  installCli: (target, options) => ipcRenderer.invoke(IPC.SYSTEM_INSTALL_CLI, target, options),
  uninstallCli: (target) => ipcRenderer.invoke(IPC.SYSTEM_UNINSTALL_CLI, target),
  reinstallClis: (targets, options) =>
    ipcRenderer.invoke(IPC.SYSTEM_REINSTALL_CLI, targets, options),
  runAutoSetup: (input) => ipcRenderer.invoke(IPC.SYSTEM_AUTO_SETUP, input),
  pickDirectory: () => ipcRenderer.invoke(IPC.SYSTEM_PICK_DIRECTORY),
  pickFiles: () => ipcRenderer.invoke(IPC.SYSTEM_PICK_FILES),

  dshGetStatus: () => ipcRenderer.invoke(IPC.DSH_GET_STATUS),
  dshStart: () => ipcRenderer.invoke(IPC.DSH_START),
  dshRestart: () => ipcRenderer.invoke(IPC.DSH_RESTART),
  dshSyncModels: () => ipcRenderer.invoke(IPC.DSH_SYNC_MODELS),
  dshResetHome: () => ipcRenderer.invoke(IPC.DSH_RESET_HOME),
  dshListConversations: (query) => ipcRenderer.invoke(IPC.DSH_LIST_CONVERSATIONS, query),
  dshCreateConversation: (input) => ipcRenderer.invoke(IPC.DSH_CREATE_CONVERSATION, input),
  dshRenameConversation: (input) => ipcRenderer.invoke(IPC.DSH_RENAME_CONVERSATION, input),
  dshDeleteConversation: (id) => ipcRenderer.invoke(IPC.DSH_DELETE_CONVERSATION, id),
  dshGetMessages: (conversationId) => ipcRenderer.invoke(IPC.DSH_GET_MESSAGES, conversationId),
  dshSendQuery: (input) => ipcRenderer.invoke(IPC.DSH_SEND_QUERY, input),
  dshAbort: (conversationId) => ipcRenderer.invoke(IPC.DSH_ABORT, conversationId),
  dshSetPermission: (input) => ipcRenderer.invoke(IPC.DSH_SET_PERMISSION, input),
  dshSetWorkspace: (input) => ipcRenderer.invoke(IPC.DSH_SET_WORKSPACE, input),
  dshSetPinnedAccount: (input) => ipcRenderer.invoke(IPC.DSH_SET_PINNED_ACCOUNT, input),
  dshSwitchModel: (input) => ipcRenderer.invoke(IPC.DSH_SWITCH_MODEL, input),

  onStateChanged: (callback) => {
    const handler = (_evt: Electron.IpcRendererEvent, snapshot: AppSnapshot) => callback(snapshot)
    ipcRenderer.on(IPC.EVENT_STATE_CHANGED, handler)
    return () => ipcRenderer.removeListener(IPC.EVENT_STATE_CHANGED, handler)
  },
  onSessionEvent: (callback) => {
    const handler = (_evt: Electron.IpcRendererEvent, event: SessionEvent) => callback(event)
    ipcRenderer.on(IPC.EVENT_SESSION_LOG, handler)
    return () => ipcRenderer.removeListener(IPC.EVENT_SESSION_LOG, handler)
  },
  onInstallLog: (callback) => {
    const handler = (_evt: Electron.IpcRendererEvent, event: CliInstallLogEvent) => callback(event)
    ipcRenderer.on(IPC.EVENT_INSTALL_LOG, handler)
    return () => ipcRenderer.removeListener(IPC.EVENT_INSTALL_LOG, handler)
  },
  onRunMessage: (callback) => {
    const handler = (_evt: Electron.IpcRendererEvent, msg: RunMessage) => callback(msg)
    ipcRenderer.on(IPC.EVENT_RUN_MESSAGE, handler)
    return () => ipcRenderer.removeListener(IPC.EVENT_RUN_MESSAGE, handler)
  },
  onDshStatus: (callback) => {
    const handler = (_evt: Electron.IpcRendererEvent, state: DshRuntimeState) => callback(state)
    ipcRenderer.on(IPC.EVENT_DSH_STATUS, handler)
    return () => ipcRenderer.removeListener(IPC.EVENT_DSH_STATUS, handler)
  },
  onDshStream: (callback) => {
    const handler = (_evt: Electron.IpcRendererEvent, event: DshStreamEvent) => callback(event)
    ipcRenderer.on(IPC.EVENT_DSH_STREAM, handler)
    return () => ipcRenderer.removeListener(IPC.EVENT_DSH_STREAM, handler)
  },
  onWorkerSettled: (callback) => {
    const handler = (_evt: Electron.IpcRendererEvent, event: WorkerSettledEvent) => callback(event)
    ipcRenderer.on(IPC.EVENT_WORKER_SETTLED, handler)
    return () => ipcRenderer.removeListener(IPC.EVENT_WORKER_SETTLED, handler)
  },
  onCloseRequested: (callback) => {
    const handler = (_evt: Electron.IpcRendererEvent, event: CloseRequestEvent) => callback(event)
    ipcRenderer.on(IPC.EVENT_CLOSE_REQUESTED, handler)
    return () => ipcRenderer.removeListener(IPC.EVENT_CLOSE_REQUESTED, handler)
  }
}

contextBridge.exposeInMainWorld('pirtenApi', api)
