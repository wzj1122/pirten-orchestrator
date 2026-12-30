import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, ipcMain, Menu, nativeImage, Notification, safeStorage, Tray } from 'electron'
import { IPC } from '@shared/ipc-channels'
import type { CloseBehavior, CloseRequestEvent } from '@shared/types'
import { AdapterRegistry } from './adapters/registry'
import { prependManagedRuntimeToProcessPath, setManagedRuntimeRoot } from './adapters/runtime-bootstrap'
import { AppDatabase } from './db/database'
import { migrateLegacyElectronUserData } from './db/legacy-userdata-migration'
import { Repositories } from './db/repositories'
import { DshRuntimeManager } from './dsh/dsh-runtime'
import { WorktreeManager } from './git/worktree-manager'
import {
  broadcastAppUpdateProgress,
  broadcastDshStatus,
  broadcastSessionEvent,
  broadcastState,
  registerIpcHandlers
} from './ipc/handlers'
import { PirtenMcpServer } from './mcp/pirten-mcp-server'
import { AccountPool } from './orchestrator/account-pool'
import { OrchestratorEngine } from './orchestrator/orchestrator-engine'
import { proactivelyRefreshExpiringTokens } from './pirten/pirten-auth-service'
import { SecretStore, setSafeStorage } from './security/secret-store'
import { syncAccountsToMagpie } from './supervisor/magpie-detector'
import { getAppVersion, initAutoUpdater } from './update/app-updater'
import { appLog, initAppLogger } from './utils/logger'
import { openSafeLink } from './utils/open-link'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let engineRef: OrchestratorEngine | null = null
let reposRef: Repositories | null = null
let dbRef: AppDatabase | null = null
let mcpRef: PirtenMcpServer | null = null
let dshRef: DshRuntimeManager | null = null
let tokenRefreshTimer: NodeJS.Timeout | null = null
let isQuitting = false
let didCleanup = false
let isBootstrapped = false

function resolveAppIconPath(): string | null {
  const candidates = [
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.join(__dirname, '../../build/icon.png'),
    path.join(process.resourcesPath || '', 'build', 'icon.png')
  ]
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p
  }
  return null
}

function getActiveWorkerCount(): number {
  if (!engineRef) return 0
  let total = 0
  for (const count of engineRef.accountPool.getActiveCounts().values()) {
    total += count
  }
  return total
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function refreshTrayMenu(): void {
  if (!tray) return
  const activeWorkers = getActiveWorkerCount()
  const statusLabel = activeWorkers > 0 ? `状态：${activeWorkers} 个子任务运行中` : '状态：空闲'
  tray.setToolTip(
    activeWorkers > 0
      ? `Pirten Orchestrator · ${activeWorkers} 个子任务运行中`
      : 'Pirten Orchestrator'
  )
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示主窗口', click: () => showMainWindow() },
      { label: '隐藏到后台', click: () => mainWindow?.hide() },
      { type: 'separator' },
      { label: statusLabel, enabled: false },
      { type: 'separator' },
      {
        label: '彻底退出（停止所有子任务与 DSH）',
        click: () => {
          isQuitting = true
          app.quit()
        }
      }
    ])
  )
}

function setupTray(): void {
  if (tray) return
  const iconPath = resolveAppIconPath()
  const icon = iconPath
    ? nativeImage.createFromPath(iconPath).resize({ width: 22, height: 22 })
    : nativeImage.createEmpty()
  tray = new Tray(icon)
  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow()
      return
    }
    if (mainWindow.isVisible()) {
      mainWindow.hide()
    } else {
      showMainWindow()
    }
  })
  tray.on('double-click', () => showMainWindow())
  refreshTrayMenu()
}

async function bootstrap(): Promise<void> {
  setSafeStorage(safeStorage)

  const userDataDir = app.getPath('userData')
  initAppLogger(userDataDir, { appVersion: getAppVersion() })
  initAutoUpdater((progress) => broadcastAppUpdateProgress(progress))

  const legacyElectronDir = path.join(app.getPath('appData'), 'Electron')
  try {
    const migration = await migrateLegacyElectronUserData(userDataDir, legacyElectronDir)
    if (migration.migrated) {
      appLog(
        'INFO',
        'migration',
        `migrated legacy userData from=${legacyElectronDir} items=${migration.copiedItems.join(',')}`
      )
    }
  } catch (err) {
    appLog(
      'WARN',
      'migration',
      `legacy userData migration failed: ${err instanceof Error ? err.message : String(err)}`
    )
  }

  setManagedRuntimeRoot(path.join(userDataDir, 'runtime'))
  prependManagedRuntimeToProcessPath()
  const dbPath = path.join(userDataDir, 'pirten-orchestrator.sqlite')
  const fallbackKeyPath = path.join(userDataDir, '.local-secret.key')

  const db = new AppDatabase(dbPath)
  await db.init()
  dbRef = db

  const secrets = new SecretStore(fallbackKeyPath)
  const repos = new Repositories(db, secrets)
  reposRef = repos
  const adapters = new AdapterRegistry()
  const worktrees = new WorktreeManager()
  const accountPool = new AccountPool(repos)

  const engine = new OrchestratorEngine(
    repos,
    adapters,
    worktrees,
    accountPool,
    {
      onStateChanged: () => {
        refreshTrayMenu()
        broadcastState({
          appVersion: getAppVersion(),
          accounts: repos.listAccounts(accountPool.getActiveCounts()),
          supervisorProfiles: repos.listSupervisorProfiles(),
          runs: repos.listRuns(),
          tasks: repos.listTasks(),
          sessions: repos.listSessions(),
          settings: repos.getSettings()
        })
      },
      onSessionEvent: (evt) => broadcastSessionEvent(evt),
      onRunMessage: (msg) => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send('event:run-message', msg)
          }
        }
      }
    },
    path.join(userDataDir, 'workers')
  )
  engineRef = engine

  const mcpServer = new PirtenMcpServer(repos, accountPool, engine, worktrees)
  mcpRef = mcpServer
  await mcpServer.start()

  // Layer 2 idle-DSH auto-wake: only broadcast to renderer when no pirten_wait_for_workers call is waiting
  engine.onWorkerSettled((evt) => {
    if (
      repos.getSettings().enableDesktopNotifications !== false &&
      Notification.isSupported() &&
      (evt.status === 'ready_to_merge' || evt.status === 'failed')
    ) {
      const title = evt.status === 'ready_to_merge' ? '子任务已完成待验收' : '子任务执行失败'
      const body =
        evt.status === 'ready_to_merge'
          ? `「${evt.title}」已完成（${evt.userTurns} 轮用户 / ${evt.assistantAndToolTurns} 轮助手）`
          : `「${evt.title}」执行失败：${evt.errorMessage ?? '请打开软件查看详情'}`
      const n = new Notification({ title, body })
      n.on('click', () => showMainWindow())
      n.show()
    }
    if (mcpServer.hasActiveWaiterFor(evt.taskId, evt.runId, evt.conversationId)) {
      return
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC.EVENT_WORKER_SETTLED, evt)
      }
    }
  })

  const dshRuntime = new DshRuntimeManager(
    path.join(userDataDir, 'dsh-home'),
    repos,
    () => ({
      port: mcpServer.getPort(),
      url: mcpServer.getUrl(),
      token: mcpServer.getToken()
    })
  )
  dshRef = dshRuntime
  mcpServer.setConversationResolver((info) => dshRuntime.resolveDispatchConversation(info))
  dshRuntime.onTaskAttributionChanged(() => {
    broadcastState({
      appVersion: getAppVersion(),
      accounts: repos.listAccounts(accountPool.getActiveCounts()),
      supervisorProfiles: repos.listSupervisorProfiles(),
      runs: repos.listRuns(),
      tasks: repos.listTasks(),
      sessions: repos.listSessions(),
      settings: repos.getSettings()
    })
  })
  dshRuntime.onStatusChange((state) => {
    appLog(
      state.status === 'error' ? 'ERROR' : 'INFO',
      'dsh',
      `status=${state.status} mcpPort=${state.mcpPort ?? 'none'}${state.error ? ` error=${state.error}` : ''}`
    )
    broadcastDshStatus(state)
  })
  dshRuntime.onStreamEvent((evt) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC.EVENT_DSH_STREAM, evt)
      }
    }
  })

  try {
    dshRuntime.importLegacySessions()
    const backfilled = repos.backfillTaskConversations()
    if (backfilled > 0) {
      appLog('INFO', 'migration', `backfilled conversation_id for ${backfilled} historical tasks`)
    }
  } catch {
    // ignore startup backfill errors
  }

  // Reconcile any stale tasks left in 'running'/'handing_off'/'verifying' from a previous exit
  for (const t of repos.listTasks()) {
    if (t.status === 'running' || t.status === 'handing_off' || t.status === 'verifying') {
      repos.updateTask(t.id, { status: 'paused' })
    }
  }

  registerIpcHandlers({ repos, adapters, worktrees, engine, dshRuntime })

  // If user already opted into Magpie auto-sync, silently keep numbered providers in sync on launch
  if (repos.getSettings().routeWorkersViaMagpie) {
    void syncAccountsToMagpie(repos)
      .then(() => {
        broadcastState({
          appVersion: getAppVersion(),
          accounts: repos.listAccounts(accountPool.getActiveCounts()),
          supervisorProfiles: repos.listSupervisorProfiles(),
          runs: repos.listRuns(),
          tasks: repos.listTasks(),
          sessions: repos.listSessions(),
          settings: repos.getSettings()
        })
      })
      .catch(() => {})
  }

  // Start isolated clean `dsh web` workspace asynchronously (non-blocking)
  void dshRuntime.start()

  // Proactively keep Pirten web auth tokens renewed independent of renderer sync interval
  const runProactiveTokenRefresh = () => {
    void proactivelyRefreshExpiringTokens(repos)
      .then(({ refreshed, expired }) => {
        if (refreshed > 0 || expired.length > 0) {
          appLog(
            'INFO',
            'pirten-auth',
            `proactive token refresh: refreshed=${refreshed} expired=${expired.length}`
          )
          broadcastState({
            appVersion: getAppVersion(),
            accounts: repos.listAccounts(accountPool.getActiveCounts()),
            supervisorProfiles: repos.listSupervisorProfiles(),
            runs: repos.listRuns(),
            tasks: repos.listTasks(),
            sessions: repos.listSessions(),
            settings: repos.getSettings()
          })
        }
      })
      .catch(() => {})
  }
  runProactiveTokenRefresh()
  tokenRefreshTimer = setInterval(runProactiveTokenRefresh, 10 * 60_000)
  tokenRefreshTimer.unref()
}

function createWindow(): void {
  Menu.setApplicationMenu(null)
  const iconPath = resolveAppIconPath()
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1080,
    minHeight: 700,
    frame: false,
    titleBarStyle: 'hidden',
    title: 'Pirten Orchestrator',
    backgroundColor: '#09090b',
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true
    }
  })

  mainWindow.webContents.on('render-process-gone', (_evt, details) => {
    appLog('ERROR', 'renderer', `render-process-gone reason=${details.reason} exitCode=${details.exitCode}`)
  })

  const allowedRendererUrl = process.env.ELECTRON_RENDERER_URL
    ? process.env.ELECTRON_RENDERER_URL
    : null
  const bundledIndexPath = path.join(__dirname, '../renderer/index.html')

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (allowedRendererUrl) {
      try {
        if (new URL(targetUrl).origin === new URL(allowedRendererUrl).origin) return
      } catch {
        // block malformed URLs
      }
    } else if (/^file:\/\//i.test(targetUrl)) {
      try {
        const parsed = new URL(targetUrl)
        if (
          path.normalize(decodeURIComponent(parsed.pathname)) === path.normalize(bundledIndexPath)
        ) {
          return
        }
      } catch {
        // block malformed file URLs
      }
    }
    event.preventDefault()
    void openSafeLink(targetUrl)
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void openSafeLink(url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  mainWindow.on('close', (event) => {
    if (isQuitting) return
    const activeWorkers = getActiveWorkerCount()
    const settings = reposRef?.getSettings()
    const behavior: CloseBehavior = settings?.closeBehavior ?? 'minimize-to-tray'
    const prompted = Boolean(settings?.closeBehaviorPrompted)

    if (activeWorkers > 0) {
      event.preventDefault()
      const payload: CloseRequestEvent = {
        reason: 'tasks-running',
        activeWorkers,
        currentBehavior: behavior
      }
      mainWindow?.webContents.send(IPC.EVENT_CLOSE_REQUESTED, payload)
      return
    }
    if (!prompted) {
      event.preventDefault()
      const payload: CloseRequestEvent = {
        reason: 'first-time',
        activeWorkers: 0,
        currentBehavior: behavior
      }
      mainWindow?.webContents.send(IPC.EVENT_CLOSE_REQUESTED, payload)
      return
    }
    if (behavior === 'minimize-to-tray') {
      event.preventDefault()
      mainWindow?.hide()
      refreshTrayMenu()
    } else {
      isQuitting = true
      app.quit()
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

ipcMain.handle(
  IPC.WINDOW_CONFIRM_CLOSE,
  (_evt, input: { action: CloseBehavior; remember?: boolean }) => {
    if (input.remember && reposRef) {
      reposRef.updateSettings({
        closeBehavior: input.action,
        closeBehaviorPrompted: true
      })
      broadcastState({
        appVersion: getAppVersion(),
        accounts: reposRef.listAccounts(engineRef?.accountPool.getActiveCounts() ?? new Map()),
        supervisorProfiles: reposRef.listSupervisorProfiles(),
        runs: reposRef.listRuns(),
        tasks: reposRef.listTasks(),
        sessions: reposRef.listSessions(),
        settings: reposRef.getSettings()
      })
    }
    if (input.action === 'minimize-to-tray') {
      mainWindow?.hide()
      refreshTrayMenu()
    } else {
      isQuitting = true
      app.quit()
    }
  }
)

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    appLog('INFO', 'lifecycle', 'second-instance blocked; focusing existing window')
    if (isBootstrapped) {
      showMainWindow()
    }
  })

  app.whenReady().then(async () => {
    await bootstrap()
    isBootstrapped = true
    createWindow()
    setupTray()

    app.on('activate', () => {
      showMainWindow()
    })
  })

  app.on('before-quit', (event) => {
    if (didCleanup) return
    event.preventDefault()
    isQuitting = true
    if (tokenRefreshTimer) {
      clearInterval(tokenRefreshTimer)
      tokenRefreshTimer = null
    }
    void (async () => {
      try {
        await Promise.allSettled([
          engineRef?.shutdownAll(),
          dshRef?.stop(),
          mcpRef?.stop()
        ])
      } finally {
        try {
          dbRef?.close()
        } catch {
          // ignore
        }
        try {
          tray?.destroy()
          tray = null
        } catch {
          // ignore
        }
        didCleanup = true
        app.exit(0)
      }
    })()
  })

  app.on('window-all-closed', () => {
    if (isQuitting && process.platform !== 'darwin') {
      app.quit()
    }
  })
}
