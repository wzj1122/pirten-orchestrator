import React, { useEffect, useMemo, useState } from 'react'
import { Button, Checkbox, Modal, Radio, Space, message, notification } from 'antd'
import { BookOpen, Bot, Cpu, KeyRound, MessageSquare, Settings, ShieldAlert, ShieldCheck } from 'lucide-react'
import {
  getModelContextLimits,
  PIRTEN_HARD_MAX_TURNS
} from '@shared/pirten-rules'
import type {
  AppSnapshot,
  CloseBehavior,
  CloseRequestEvent,
  DshRuntimeState,
  EnvironmentCheckResult,
  InstallOptions,
  InstallTarget,
  RunMessage,
  SessionEvent
} from '@shared/types'
import { AccountsView } from './components/AccountsView'
import { GuideModal } from './components/GuideModal'
import { ModelsView } from './components/ModelsView'
import { OnboardingWizard } from './components/OnboardingWizard'
import { QualityView } from './components/QualityView'
import { SettingsView } from './components/SettingsView'
import { SupervisorView } from './components/SupervisorView'
import { TitleBar } from './components/TitleBar'
import { WorkspaceView } from './components/WorkspaceView'

type NavTab = 'workspace' | 'models' | 'quality' | 'accounts' | 'supervisor' | 'settings'

export default function App() {
  const [tab, setTab] = useState<NavTab>('workspace')
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null)
  const [envCheck, setEnvCheck] = useState<EnvironmentCheckResult | null>(null)
  const [installingCli, setInstallingCli] = useState<InstallTarget | null>(null)
  const [installLogs, setInstallLogs] = useState('')
  const [showOnboarding, setShowOnboarding] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [onboardingChecked, setOnboardingChecked] = useState(false)
  const [closeModal, setCloseModal] = useState<CloseRequestEvent | null>(null)
  const [closeChoice, setCloseChoice] = useState<CloseBehavior>('minimize-to-tray')
  const [rememberCloseChoice, setRememberCloseChoice] = useState(false)
  const [dshState, setDshState] = useState<DshRuntimeState>({
    status: 'stopped',
    url: null,
    dshHome: '',
    dshBinary: null,
    mcpPort: null,
    error: null
  })

  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [runMessages, setRunMessages] = useState<RunMessage[]>([])
  const [sessionEvents, setSessionEvents] = useState<SessionEvent[]>([])
  const autoSyncInFlight = React.useRef(false)

  const refreshEnv = () => {
    void window.pirtenApi.checkEnvironment().then(setEnvCheck)
  }

  useEffect(() => {
    void window.pirtenApi.getSnapshot().then((s) => {
      setSnapshot(s)
      if (!onboardingChecked) {
        setOnboardingChecked(true)
        if (s.settings.onboardingCompleted === false) {
          setShowOnboarding(true)
        }
      }
      if (s.runs.length > 0 && !selectedRunId) {
        setSelectedRunId(s.runs[0].id)
      }
    })
    void window.pirtenApi.dshGetStatus().then(setDshState).catch(() => {})
    refreshEnv()
    void window.pirtenApi
      .checkAppUpdate()
      .then((u) => {
        if (!u.hasUpdate) return
        notification.info({
          message: `发现新版本 ${u.latestVersion}`,
          description: '点击下载，或在「环境与设置」中查看。',
          btn: (
            <Button size="small" type="primary" onClick={() => void window.pirtenApi.openReleaseUrl(u.downloadUrl ?? u.releaseUrl)}>
              下载
            </Button>
          ),
          duration: 12
        })
      })
      .catch(() => {})

    const offState = window.pirtenApi.onStateChanged((next) => setSnapshot(next))
    const offDsh = window.pirtenApi.onDshStatus((next) => setDshState(next))
    const offEvent = window.pirtenApi.onSessionEvent((evt) => {
      setSessionEvents((prev) => {
        if (!selectedTaskId || evt.taskId !== selectedTaskId) return prev
        return [...prev.slice(-399), evt]
      })
    })
    const offRunMsg = window.pirtenApi.onRunMessage((msg) => {
      setRunMessages((prev) => {
        if (!selectedRunId || msg.runId !== selectedRunId) return prev
        if (prev.some((m) => m.id === msg.id)) return prev
        return [...prev, msg]
      })
    })
    const offInstall = window.pirtenApi.onInstallLog((evt) => {
      if (evt.chunk) setInstallLogs((prev) => `${prev}${evt.chunk}`)
      if (evt.done) {
        setInstallingCli(null)
        refreshEnv()
        if (evt.success) message.success(`${evt.cliType} 安装完成。`)
        else message.error(`${evt.cliType} 安装失败：${evt.error ?? '未知错误'}`)
      }
    })
    const offCloseReq = window.pirtenApi.onCloseRequested((evt) => {
      setCloseChoice(evt.currentBehavior)
      setRememberCloseChoice(false)
      setCloseModal(evt)
    })
    return () => {
      offState()
      offDsh()
      offEvent()
      offRunMsg()
      offInstall()
      offCloseReq()
    }
  }, [selectedRunId, selectedTaskId, onboardingChecked])

  useEffect(() => {
    if (selectedRunId) {
      void window.pirtenApi.getRunMessages(selectedRunId).then(setRunMessages)
    } else {
      setRunMessages([])
    }
  }, [selectedRunId])

  useEffect(() => {
    const intervalSec = snapshot?.settings.accountSyncIntervalSec ?? 60
    const hasLinked = (snapshot?.accounts ?? []).some((a) => a.hasWebAuth)
    if (intervalSec <= 0 || !hasLinked) return

    const timer = setInterval(() => {
      if (autoSyncInFlight.current) return
      autoSyncInFlight.current = true
      void window.pirtenApi
        .syncAllPirtenAccounts()
        .catch(() => {})
        .finally(() => {
          autoSyncInFlight.current = false
        })
    }, intervalSec * 1000)

    return () => clearInterval(timer)
  }, [snapshot?.settings.accountSyncIntervalSec, snapshot?.accounts.length])

  const selectedTask = useMemo(
    () => snapshot?.tasks.find((t) => t.id === selectedTaskId) ?? null,
    [snapshot, selectedTaskId]
  )

  useEffect(() => {
    if (selectedTask?.currentSessionId) {
      void window.pirtenApi.getSessionEvents(selectedTask.currentSessionId).then(setSessionEvents)
    } else {
      setSessionEvents([])
    }
  }, [selectedTask?.currentSessionId])

  const handleInstallCli = async (target: InstallTarget, options?: InstallOptions) => {
    setInstallingCli(target)
    setInstallLogs(`开始安装 / 更新 ${target}...\n`)
    try {
      await window.pirtenApi.installCli(target, options)
    } catch (err) {
      setInstallingCli(null)
      message.error(err instanceof Error ? err.message : String(err))
    }
  }

  const handleUninstallCli = async (target: InstallTarget) => {
    setInstallingCli(target)
    setInstallLogs(`开始卸载 ${target}...\n`)
    try {
      await window.pirtenApi.uninstallCli(target)
    } catch (err) {
      setInstallingCli(null)
      message.error(err instanceof Error ? err.message : String(err))
    }
  }

  const finishOnboarding = (nextTab?: NavTab) => {
    void window.pirtenApi.updateSettings({ onboardingCompleted: true })
    setShowOnboarding(false)
    if (nextTab) setTab(nextTab)
  }

  const totalCapacity = (snapshot?.accounts ?? [])
    .filter((a) => a.enabled)
    .reduce((sum, a) => sum + a.maxConcurrency, 0)
  const activeWorkers = (snapshot?.accounts ?? []).reduce((sum, a) => sum + a.activeSessions, 0)

  return (
    <div className="app-frame">
      <TitleBar appVersion={snapshot?.appVersion} activeWorkers={activeWorkers} totalCapacity={totalCapacity} />

      {showOnboarding && snapshot ? (
        <OnboardingWizard
          settings={snapshot.settings}
          envCheck={envCheck}
          accounts={snapshot.accounts}
          supervisorProfiles={snapshot.supervisorProfiles}
          dshState={dshState}
          installLogs={installLogs}
          onRefreshEnv={refreshEnv}
          onClearLogs={() => setInstallLogs('')}
          onComplete={() => finishOnboarding('workspace')}
          onSkip={() => finishOnboarding()}
          onOpenSupervisorTab={() => finishOnboarding('supervisor')}
        />
      ) : (
      <div className="app-body">
        <nav className="nav-rail">
          <div className="nav-section-label">工作区</div>
          <button
            type="button"
            className={`nav-item ${tab === 'workspace' ? 'active' : ''}`}
            onClick={() => setTab('workspace')}
          >
            <MessageSquare size={16} /> 工作台
          </button>
          <button
            type="button"
            className={`nav-item ${tab === 'models' ? 'active' : ''}`}
            onClick={() => setTab('models')}
          >
            <Cpu size={16} /> 可用模型
          </button>
          <button
            type="button"
            className={`nav-item ${tab === 'quality' ? 'active' : ''}`}
            onClick={() => setTab('quality')}
          >
            <ShieldAlert size={16} /> 质量与补救
          </button>
          <button
            type="button"
            className={`nav-item ${tab === 'accounts' ? 'active' : ''}`}
            onClick={() => setTab('accounts')}
          >
            <KeyRound size={16} /> 多账号池
          </button>
          <button
            type="button"
            className={`nav-item ${tab === 'supervisor' ? 'active' : ''}`}
            onClick={() => setTab('supervisor')}
          >
            <Bot size={16} /> 调度 Agent
          </button>
          <button
            type="button"
            className={`nav-item ${tab === 'settings' ? 'active' : ''}`}
            onClick={() => setTab('settings')}
          >
            <Settings size={16} /> 环境与设置
          </button>

          <button
            type="button"
            className="nav-item"
            style={{ marginTop: 6 }}
            onClick={() => setGuideOpen(true)}
          >
            <BookOpen size={16} /> 使用指南
          </button>

          {snapshot && (
            <div className="nav-footer">
              <div className="nav-guard-card">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#e5e7eb', fontWeight: 500 }}>
                  <ShieldCheck size={14} color="#22c55e" /> 质量护栏运行中
                </div>
                <div>
                  交接 {snapshot.settings.handoffTurnThreshold} 轮 /{' '}
                  {Math.round(
                    getModelContextLimits(
                      snapshot.settings.defaultWorkerModel,
                      snapshot.settings.handoffTokenThreshold
                    ).handoffTokens / 1000
                  )}K
                </div>
                <div>
                  硬上限 80/{PIRTEN_HARD_MAX_TURNS} 轮 /{' '}
                  {(() => {
                    const max = getModelContextLimits(
                      snapshot.settings.defaultWorkerModel,
                      snapshot.settings.handoffTokenThreshold
                    ).hardMaxTokens
                    return max >= 1_000_000 ? `${max / 1_000_000}M` : `${Math.round(max / 1000)}K`
                  })()}
                </div>
              </div>
            </div>
          )}
        </nav>

        <main className="content-pane">
          {!snapshot ? (
            <div style={{ margin: 'auto', color: 'var(--text-muted)' }}>正在启动工作台...</div>
          ) : (
            <>
              <div
                style={{
                  display: tab === 'workspace' ? 'flex' : 'none',
                  flex: 1,
                  minWidth: 0,
                  height: '100%',
                  overflow: 'hidden'
                }}
              >
                <WorkspaceView
                  runs={snapshot.runs}
                  tasks={snapshot.tasks}
                  sessions={snapshot.sessions}
                  accounts={snapshot.accounts}
                  supervisorProfiles={snapshot.supervisorProfiles}
                  settings={snapshot.settings}
                  onRefresh={() => void window.pirtenApi.getSnapshot().then(setSnapshot)}
                  onOpenSettings={() => setTab('settings')}
                  onOpenOnboarding={() => setShowOnboarding(true)}
                  onNavigateTab={(next) => setTab(next)}
                />
              </div>
              {tab === 'models' ? (
            <ModelsView
              accounts={snapshot.accounts}
              settings={snapshot.settings}
              envCheck={envCheck}
              installingCli={installingCli}
              onInstallCli={(c) => {
                setTab('settings')
                void handleInstallCli(c)
              }}
              onRefresh={() => void window.pirtenApi.getSnapshot().then(setSnapshot)}
            />
          ) : tab === 'quality' ? (
            <QualityView
              accounts={snapshot.accounts}
              settings={snapshot.settings}
              onRefresh={() => void window.pirtenApi.getSnapshot().then(setSnapshot)}
            />
          ) : tab === 'accounts' ? (
            <AccountsView
              accounts={snapshot.accounts}
              autoRefreshSec={snapshot.settings.accountSyncIntervalSec ?? 60}
              routeWorkersViaMagpie={Boolean(snapshot.settings.routeWorkersViaMagpie)}
            />
          ) : tab === 'supervisor' ? (
            <SupervisorView
              profiles={snapshot.supervisorProfiles}
              settings={snapshot.settings}
              onRefresh={() => void window.pirtenApi.getSnapshot().then(setSnapshot)}
            />
          ) : tab === 'settings' ? (
            <SettingsView
              appVersion={snapshot.appVersion}
              accounts={snapshot.accounts}
              settings={snapshot.settings}
              envCheck={envCheck}
              installLogs={installLogs}
              installingCli={installingCli}
              onRefreshEnv={refreshEnv}
              onInstallCli={(c, opts) => void handleInstallCli(c, opts)}
              onUninstallCli={(c) => void handleUninstallCli(c)}
              onClearLogs={() => setInstallLogs('')}
              onOpenOnboarding={() => setShowOnboarding(true)}
            />
          ) : null}
            </>
          )}
        </main>
      </div>
      )}

      <GuideModal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        onNavigateTab={(next) => setTab(next)}
        onOpenOnboarding={() => setShowOnboarding(true)}
      />

      <Modal
        open={Boolean(closeModal)}
        title={
          closeModal?.reason === 'tasks-running'
            ? `仍有 ${closeModal.activeWorkers} 个子任务正在运行`
            : '关闭主窗口'
        }
        onCancel={() => setCloseModal(null)}
        footer={
          closeModal?.reason === 'tasks-running' ? (
            <Space>
              <Button onClick={() => setCloseModal(null)}>取消</Button>
              <Button
                danger
                onClick={() => {
                  setCloseModal(null)
                  void window.pirtenApi.confirmWindowClose({ action: 'quit', remember: false })
                }}
              >
                仍要彻底退出
              </Button>
              <Button
                type="primary"
                onClick={() => {
                  setCloseModal(null)
                  void window.pirtenApi.confirmWindowClose({
                    action: 'minimize-to-tray',
                    remember: false
                  })
                }}
              >
                隐藏到后台运行（推荐）
              </Button>
            </Space>
          ) : (
            <Space>
              <Button onClick={() => setCloseModal(null)}>取消</Button>
              <Button
                type="primary"
                onClick={() => {
                  setCloseModal(null)
                  void window.pirtenApi.confirmWindowClose({
                    action: closeChoice,
                    remember: rememberCloseChoice
                  })
                }}
              >
                确认
              </Button>
            </Space>
          )
        }
      >
        {closeModal?.reason === 'tasks-running' ? (
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            当前有 <strong>{closeModal.activeWorkers}</strong> 个子 Agent 正在后台执行。
            彻底退出会中断这些子任务和隔离 DSH；隐藏到系统托盘后它们会继续运行，你随时可从任务栏托盘恢复窗口。
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              请选择本次关闭主窗口时的操作：
            </div>
            <Radio.Group
              value={closeChoice}
              onChange={(e) => setCloseChoice(e.target.value as CloseBehavior)}
              style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
            >
              <Radio value="minimize-to-tray">
                <strong>隐藏到系统托盘（推荐）</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  后台继续运行子 Agent 与隔离 DSH，点击任务栏托盘图标随时恢复
                </div>
              </Radio>
              <Radio value="quit">
                <strong>直接彻底退出</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  同时优雅终止所有正在运行的子 Agent、pirten-mcp 与隔离 DSH
                </div>
              </Radio>
            </Radio.Group>
            <Checkbox
              checked={rememberCloseChoice}
              onChange={(e) => setRememberCloseChoice(e.target.checked)}
              style={{ marginTop: 4, fontSize: 12.5, color: 'var(--text-secondary)' }}
            >
              记住我的选择，下次不再询问（可随时在「环境与设置」修改）
            </Checkbox>
          </div>
        )}
      </Modal>
    </div>
  )
}
