import React, { useEffect, useRef, useState } from 'react'
import { Button, Checkbox, Input, InputNumber, Modal, Popconfirm, Select, Space, Switch, Tag, message } from 'antd'
import {
  Compass,
  Download,
  ExternalLink,
  FolderOpen,
  Gauge,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Shield,
  Sliders,
  Terminal,
  Trash2,
  Upload
} from 'lucide-react'
import type {
  AccountRecord,
  AccountSelectionStrategy,
  AppSettings,
  AppUpdateInfo,
  AppUpdateProgress,
  CliType,
  CliUpdateInfo,
  CloseBehavior,
  CodexApprovalPolicy,
  DiskUsageReport,
  EnvironmentCheckResult,
  InstallOptions,
  InstallTarget,
  MirrorSpeedTestResult,
  RegistryMode
} from '@shared/types'

interface SettingsViewProps {
  appVersion?: string
  accounts?: AccountRecord[]
  settings: AppSettings
  envCheck: EnvironmentCheckResult | null
  installLogs: string
  installingCli: InstallTarget | null
  onRefreshEnv: () => void
  onInstallCli: (target: InstallTarget, options?: InstallOptions) => void
  onUninstallCli: (target: InstallTarget) => void
  onClearLogs: () => void
  onOpenOnboarding?: () => void
}

type SettingsSection = 'general' | 'runtime' | 'orchestration' | 'updates'

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = bytes
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

const SECTION_ITEMS: Array<{ key: SettingsSection; label: string; desc: string; icon: React.ReactNode }> = [
  { key: 'general', label: '通用与工作区', desc: '目录、常用项目、通知与窗口', icon: <FolderOpen size={15} /> },
  { key: 'runtime', label: '核心组件与 CLI', desc: 'DSH 与编程 CLI 安装及测速', icon: <Terminal size={15} /> },
  { key: 'orchestration', label: '调度与质量护栏', desc: '并发上限、交接阈值与 Magpie', icon: <Shield size={15} /> },
  { key: 'updates', label: '软件更新与诊断', desc: '版本更新、磁盘清理与配置备份', icon: <Sliders size={15} /> }
]

export const SettingsView: React.FC<SettingsViewProps> = ({
  appVersion,
  accounts = [],
  settings,
  envCheck,
  installLogs,
  installingCli,
  onRefreshEnv,
  onInstallCli,
  onUninstallCli,
  onClearLogs,
  onOpenOnboarding
}) => {
  const [section, setSection] = useState<SettingsSection>('general')
  const isLinux = envCheck?.platform === 'linux'
  const isWindows = envCheck?.platform === 'win32'
  const [updating, setUpdating] = useState(false)
  const [mirrorResult, setMirrorResult] = useState<MirrorSpeedTestResult | null>(null)
  const [testingMirrors, setTestingMirrors] = useState(false)
  const [registryChoice, setRegistryChoice] = useState<string>('auto')
  const [updateInfo, setUpdateInfo] = useState<Partial<Record<InstallTarget, CliUpdateInfo>>>({})
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null)
  const [checkingApp, setCheckingApp] = useState(false)
  const [updateProgress, setUpdateProgress] = useState<AppUpdateProgress>({ phase: 'idle' })
  const [diskUsage, setDiskUsage] = useState<DiskUsageReport | null>(null)
  const [loadingDisk, setLoadingDisk] = useState(false)
  const [cleaningDisk, setCleaningDisk] = useState(false)
  const [resettingSettings, setResettingSettings] = useState(false)
  const [reinstallModalOpen, setReinstallModalOpen] = useState(false)
  const [reinstallTargets, setReinstallTargets] = useState<InstallTarget[]>([])
  const [reinstalling, setReinstalling] = useState(false)

  const [dirDrafts, setDirDrafts] = useState({
    defaultWorkspaceDir: settings.defaultWorkspaceDir ?? '',
    worktreeBaseDir: settings.worktreeBaseDir ?? '',
    workersBaseDir: settings.workersBaseDir ?? '',
    dshHomeDir: settings.dshHomeDir ?? ''
  })

  useEffect(() => {
    setDirDrafts({
      defaultWorkspaceDir: settings.defaultWorkspaceDir ?? '',
      worktreeBaseDir: settings.worktreeBaseDir ?? '',
      workersBaseDir: settings.workersBaseDir ?? '',
      dshHomeDir: settings.dshHomeDir ?? ''
    })
  }, [
    settings.defaultWorkspaceDir,
    settings.worktreeBaseDir,
    settings.workersBaseDir,
    settings.dshHomeDir
  ])

  const logSectionRef = useRef<HTMLDivElement | null>(null)
  const logBoxRef = useRef<HTMLPreElement | null>(null)

  useEffect(() => {
    if (installingCli) {
      setSection('runtime')
      setTimeout(() => {
        logSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      }, 60)
    }
  }, [installingCli])

  useEffect(() => {
    if (logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight
    }
  }, [installLogs])

  const refreshDiskUsage = () => {
    setLoadingDisk(true)
    void window.pirtenApi
      .getDiskUsage()
      .then((res) => setDiskUsage(res))
      .catch(() => {})
      .finally(() => setLoadingDisk(false))
  }

  useEffect(() => {
    if (section === 'updates' && !diskUsage) {
      refreshDiskUsage()
    }
  }, [section, diskUsage])

  const runAppUpdateCheck = () => {
    setCheckingApp(true)
    void window.pirtenApi
      .checkAppUpdate()
      .then((res) => {
        setAppUpdate(res)
        if (res.error) void message.warning(`检查更新失败：${res.error}`)
        else if (!res.hasUpdate) void message.success('已是最新版本')
      })
      .catch(() => {})
      .finally(() => setCheckingApp(false))
  }

  const runIncrementalDownload = () => {
    setUpdateProgress({ phase: 'checking' })
    void window.pirtenApi
      .downloadAppUpdate()
      .then((res) => {
        if (!res.ok) {
          setUpdateProgress({ phase: 'error', message: res.error ?? '下载失败' })
          void message.warning(res.error ?? '增量更新下载失败')
        }
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err)
        setUpdateProgress({ phase: 'error', message: msg })
        void message.warning(msg)
      })
  }

  useEffect(() => {
    void window.pirtenApi.checkAppUpdate().then(setAppUpdate).catch(() => {})
    return window.pirtenApi.onAppUpdateProgress((progress) => setUpdateProgress(progress))
  }, [])

  const runMirrorTest = () => {
    setTestingMirrors(true)
    void window.pirtenApi
      .testMirrors()
      .then((res) => setMirrorResult(res))
      .catch(() => {})
      .finally(() => setTestingMirrors(false))
  }

  const runUpdateCheck = (registryUrl?: string) => {
    setCheckingUpdates(true)
    void window.pirtenApi
      .checkCliUpdates(registryUrl)
      .then((res) => setUpdateInfo(res))
      .catch(() => {})
      .finally(() => setCheckingUpdates(false))
  }

  useEffect(() => {
    runMirrorTest()
  }, [])

  useEffect(() => {
    if (!envCheck) return
    const reg = registryChoice !== 'auto' && registryChoice !== 'system' ? registryChoice : undefined
    runUpdateCheck(reg)
  }, [envCheck?.dsh.version, envCheck?.adapters.map((a) => a.version).join('|')])

  const getInstallOptions = (): InstallOptions => {
    const mode: RegistryMode =
      registryChoice === 'auto' ? 'auto' : registryChoice === 'system' ? 'system' : 'custom'
    return {
      registryMode: mode,
      registryUrl: mode === 'custom' ? registryChoice : undefined,
      nodeMirrorUrl: mirrorResult?.recommendedNodeMirror ?? undefined
    }
  }

  const update = async (patch: Partial<AppSettings>) => {
    setUpdating(true)
    try {
      await window.pirtenApi.updateSettings(patch)
      onRefreshEnv()
      message.success('设置已保存。')
    } finally {
      setUpdating(false)
    }
  }

  const favorites = settings.favoriteWorkspaces ?? []

  const handleAddFavoriteWorkspace = () => {
    void window.pirtenApi.pickDirectory().then((dir) => {
      if (!dir) return
      if (favorites.includes(dir)) {
        message.info('该目录已在常用工作区列表中。')
        return
      }
      void update({ favoriteWorkspaces: [...favorites, dir] })
    })
  }

  const handleCleanDisk = async (opts: { cleanMergedWorktrees?: boolean; cleanOldLogs?: boolean }) => {
    setCleaningDisk(true)
    try {
      const res = await window.pirtenApi.cleanupDisk(opts)
      refreshDiskUsage()
      message.success(
        `清理完成：释放 ${formatBytes(res.freedBytes)}` +
          (res.removedWorktrees > 0 ? `，移除 ${res.removedWorktrees} 个旧 Worktree` : '') +
          (res.clearedLogFiles > 0 ? `，清理 ${res.clearedLogFiles} 个日志文件` : '')
      )
    } finally {
      setCleaningDisk(false)
    }
  }

  return (
    <div className="settings-shell">
      {/* Left Directory Sidebar */}
      <aside className="settings-nav">
        <div style={{ padding: '4px 10px 10px' }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>环境与设置</div>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
            分类目录 · 即改即存
          </div>
        </div>
        {SECTION_ITEMS.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`settings-nav-item${section === item.key ? ' active' : ''}`}
            onClick={() => setSection(item.key)}
          >
            <span className="settings-nav-icon">{item.icon}</span>
            <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', minWidth: 0 }}>
              <span style={{ fontSize: 13, fontWeight: section === item.key ? 600 : 500 }}>{item.label}</span>
              <span style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
                {item.desc}
              </span>
            </span>
          </button>
        ))}
      </aside>

      {/* Right Content Area */}
      <div className="settings-content page-scroll">
        {section === 'general' && (
          <>
            <div className="page-head">
              <div>
                <h1>通用与工作区</h1>
                <p>配置主 Agent / 子 Agent 目录、常用项目列表、桌面通知与窗口关闭行为</p>
              </div>
            </div>

            <div className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <Space size={8}>
                  <FolderOpen size={15} color="#818cf8" />
                  <strong style={{ fontSize: 14 }}>默认目录配置</strong>
                </Space>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  修改主 Agent 工作区或 DSH_HOME 后会自动重启 DSH 生效
                </span>
              </div>

              {(
                [
                  {
                    key: 'defaultWorkspaceDir' as const,
                    label: '主 Agent 默认工作区（DSH 调度主工作目录）',
                    fallback: envCheck?.defaultPaths?.defaultWorkspaceDir ?? '~/pirten-workspace',
                    resetValue: envCheck?.defaultPaths?.defaultWorkspaceDir ?? ''
                  },
                  {
                    key: 'worktreeBaseDir' as const,
                    label: '子 Agent Git Worktree 根目录（并发子任务独立分支）',
                    fallback: envCheck?.defaultPaths?.worktreeBaseDir ?? '~/.pirten-orchestrator/worktrees',
                    resetValue: envCheck?.defaultPaths?.worktreeBaseDir ?? ''
                  },
                  {
                    key: 'workersBaseDir' as const,
                    label: '子 Agent 隔离运行目录（CODEX_HOME / OpenCode / Gemini CLI）',
                    fallback: envCheck?.defaultPaths?.workersBaseDir ?? '默认 <userData>/workers',
                    resetValue: ''
                  },
                  {
                    key: 'dshHomeDir' as const,
                    label: '主 Agent 隔离配置目录（DSH_HOME，绝不触碰日常 ~/.dsh）',
                    fallback: envCheck?.defaultPaths?.dshHomeDir ?? '默认 <userData>/dsh-home',
                    resetValue: ''
                  }
                ] as const
              ).map((item) => (
                <div key={item.key}>
                  <div className="field-label" style={{ marginBottom: 4 }}>
                    {item.label}
                  </div>
                  <Space.Compact style={{ width: '100%' }}>
                    <Input
                      className="mono"
                      value={dirDrafts[item.key]}
                      placeholder={item.fallback}
                      onChange={(e) =>
                        setDirDrafts((prev) => ({ ...prev, [item.key]: e.target.value }))
                      }
                      onBlur={() => {
                        const nextVal = dirDrafts[item.key].trim()
                        const prevVal = (settings[item.key] ?? '').trim()
                        if (nextVal !== prevVal) {
                          void update({ [item.key]: nextVal })
                        }
                      }}
                      onPressEnter={() => {
                        const nextVal = dirDrafts[item.key].trim()
                        void update({ [item.key]: nextVal })
                      }}
                    />
                    <Button
                      icon={<ExternalLink size={12} />}
                      onClick={() => {
                        const target = dirDrafts[item.key].trim() || item.fallback
                        if (target) void window.pirtenApi.openPath(target)
                      }}
                    >
                      打开
                    </Button>
                    <Button
                      icon={<FolderOpen size={13} />}
                      onClick={() => {
                        void window.pirtenApi.pickDirectory().then((dir) => {
                          if (dir) {
                            setDirDrafts((prev) => ({ ...prev, [item.key]: dir }))
                            void update({ [item.key]: dir })
                          }
                        })
                      }}
                    >
                      选择
                    </Button>
                    <Button
                      icon={<RotateCcw size={12} />}
                      onClick={() => {
                        setDirDrafts((prev) => ({ ...prev, [item.key]: item.resetValue }))
                        void update({ [item.key]: item.resetValue })
                      }}
                    >
                      恢复默认
                    </Button>
                  </Space.Compact>
                </div>
              ))}
            </div>

            <div className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <strong style={{ fontSize: 14 }}>常用工作区 / 项目收藏</strong>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                    预存常用项目目录，在工作台切换或新建对话时可快速选中
                  </div>
                </div>
                <Button size="small" type="primary" onClick={handleAddFavoriteWorkspace}>
                  + 添加常用目录
                </Button>
              </div>

              {favorites.length === 0 ? (
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)', padding: '6px 0' }}>
                  暂未添加常用工作区目录。
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {favorites.map((dir) => {
                    const isDef = dir === settings.defaultWorkspaceDir
                    return (
                      <div
                        key={dir}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '7px 10px',
                          borderRadius: 6,
                          border: '1px solid var(--border-subtle)',
                          background: 'rgba(255,255,255,0.02)'
                        }}
                      >
                        <Space size={8} style={{ minWidth: 0, flex: 1 }}>
                          <span className="mono" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {dir}
                          </span>
                          {isDef && <Tag color="blue" style={{ margin: 0, fontSize: 10.5 }}>默认</Tag>}
                        </Space>
                        <Space size={4}>
                          <Button size="small" onClick={() => void window.pirtenApi.openPath(dir)}>
                            打开
                          </Button>
                          {!isDef && (
                            <Button size="small" onClick={() => void update({ defaultWorkspaceDir: dir })}>
                              设为默认
                            </Button>
                          )}
                          <Button
                            size="small"
                            danger
                            icon={<Trash2 size={12} />}
                            onClick={() => void update({ favoriteWorkspaces: favorites.filter((d) => d !== dir) })}
                          />
                        </Space>
                      </div>
                    )
                  })}
                </div>
              )}

              <Space style={{ paddingTop: 4 }}>
                <Switch
                  size="small"
                  loading={updating}
                  checked={settings.rememberLastWorkspace !== false}
                  onChange={(checked) => void update({ rememberLastWorkspace: checked })}
                />
                <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  新建对话时默认记住上次使用的工作区
                </span>
              </Space>
            </div>

            <div className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <strong style={{ fontSize: 14 }}>窗口与通知</strong>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
                <div>
                  <div className="field-label">关闭主窗口时</div>
                  <Select
                    style={{ width: '100%' }}
                    value={
                      settings.closeBehaviorPrompted
                        ? (settings.closeBehavior ?? 'minimize-to-tray')
                        : 'ask'
                    }
                    onChange={(v) => {
                      if (v === 'ask') {
                        void update({ closeBehaviorPrompted: false })
                      } else {
                        void update({
                          closeBehavior: v as CloseBehavior,
                          closeBehaviorPrompted: true
                        })
                      }
                    }}
                    options={[
                      { value: 'ask', label: '每次关闭时询问' },
                      { value: 'minimize-to-tray', label: '隐藏到系统托盘（后台继续运行）' },
                      { value: 'quit', label: '直接彻底退出（停止所有子任务与 DSH）' }
                    ]}
                  />
                </div>
              </div>
              <Space>
                <Switch
                  size="small"
                  loading={updating}
                  checked={settings.enableDesktopNotifications !== false}
                  onChange={(checked) => void update({ enableDesktopNotifications: checked })}
                />
                <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  开启桌面系统通知（子任务完工待验收或执行失败时提醒）
                </span>
              </Space>
            </div>
          </>
        )}

        {section === 'runtime' && (
          <>
            <div className="page-head">
              <div>
                <h1>核心组件与 CLI</h1>
                <p>自动检测与一键安装 DSH（必装）及 Codex CLI / OpenCode / Gemini CLI</p>
              </div>
              <Button
                icon={<RefreshCw size={14} />}
                loading={checkingUpdates}
                onClick={() => {
                  onRefreshEnv()
                  runUpdateCheck(
                    registryChoice !== 'auto' && registryChoice !== 'system' ? registryChoice : undefined
                  )
                }}
              >
                检测环境与更新
              </Button>
            </div>

            <div className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <strong style={{ fontSize: 14 }}>环境状态（{envCheck?.platform ?? '...'}）</strong>
                <Space size={6} wrap>
                  <Tag color={envCheck?.node.available ? (envCheck.node.meetsDshRequirement ? 'green' : 'orange') : 'red'} style={{ margin: 0 }}>
                    Node {envCheck?.node.available ? envCheck.node.version : '未安装'}
                  </Tag>
                  <Tag color={envCheck?.npm.available ? 'green' : 'red'} style={{ margin: 0 }}>
                    npm {envCheck?.npm.available ? envCheck.npm.version : '未安装'}
                  </Tag>
                  <Tag color={envCheck?.git.available ? 'green' : 'red'} style={{ margin: 0 }}>
                    Git {envCheck?.git.available ? envCheck.git.version : '未安装'}
                  </Tag>
                  {isLinux && (
                    <Tag color={envCheck?.bwrap.available ? 'green' : 'default'} style={{ margin: 0 }}>
                      bwrap 沙箱：{envCheck?.bwrap.available ? '可用' : '系统未安装'}
                    </Tag>
                  )}
                  {isWindows && (
                    <Tag color="geekblue" style={{ margin: 0 }}>
                      Worktree + Env 默认隔离
                    </Tag>
                  )}
                </Space>
              </div>

              <div className="runtime-strip" style={{ padding: '9px 12px' }}>
                <Space size={8} wrap>
                  <Gauge size={14} color="#818cf8" />
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>安装源：</span>
                  <Select
                    size="small"
                    style={{ minWidth: 280 }}
                    value={registryChoice}
                    onChange={setRegistryChoice}
                    options={[
                      { value: 'auto', label: '自动测速优选（失败自动切换备用源）' },
                      ...(mirrorResult?.npmRegistries ?? []).map((m) => ({
                        value: m.url,
                        label: `${m.name} · ${m.ok ? `${m.latencyMs}ms` : '不可达'}`
                      })),
                      { value: 'system', label: '本机默认 npm 源' }
                    ]}
                  />
                </Space>
                <Button
                  size="small"
                  icon={<RefreshCw size={12} />}
                  loading={testingMirrors}
                  onClick={runMirrorTest}
                >
                  {testingMirrors ? '测速中…' : '镜像测速'}
                </Button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 12 }}>
                {(() => {
                  const dshInfo = updateInfo.dsh
                  const dshAvailable = Boolean(envCheck?.dsh.available)
                  const dshHasUpdate = Boolean(dshInfo?.hasUpdate)
                  return (
                    <div className="cli-card required">
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <Space size={6} style={{ minWidth: 0 }}>
                          <strong style={{ fontSize: 13.5, whiteSpace: 'nowrap' }}>DSH</strong>
                          <Tag color="purple" style={{ margin: 0, flexShrink: 0 }}>必装</Tag>
                        </Space>
                        <Tag color={dshAvailable ? (dshHasUpdate ? 'processing' : 'green') : 'orange'} style={{ margin: 0, flexShrink: 0 }}>
                          {dshAvailable ? (dshHasUpdate ? '有更新' : '已安装') : '未检测到'}
                        </Tag>
                      </div>
                      <div className="tabular" style={{ fontSize: 12, color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        版本：{envCheck?.dsh.version ?? '—'}
                      </div>
                      <div className="tabular" style={{ fontSize: 11.5, color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        最新：{dshInfo?.latestVersion ? `v${dshInfo.latestVersion}` : '—'} · 最近延时：{typeof dshInfo?.latencyMs === 'number' ? `${dshInfo.latencyMs}ms` : checkingUpdates ? '测速中…' : '—'}
                      </div>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', wordBreak: 'break-all', minHeight: 30 }}>
                        {envCheck?.dsh.path ?? '未找到 dsh 可执行文件'}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 'auto', minHeight: 24, display: 'flex', alignItems: 'center' }}>
                        独立隔离于软件目录，不触碰日常 ~/.dsh
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <Button
                          size="small"
                          style={{ flex: 1 }}
                          type={!dshAvailable || dshHasUpdate ? 'primary' : 'default'}
                          ghost={dshAvailable && dshHasUpdate}
                          disabled={dshAvailable && !dshHasUpdate}
                          loading={installingCli === 'dsh'}
                          onClick={() => onInstallCli('dsh', getInstallOptions())}
                        >
                          {!dshAvailable
                            ? `一键安装 (${envCheck?.dsh.installPackage ?? '@deepseek-ai/dsh'})`
                            : dshHasUpdate
                              ? `更新至 v${dshInfo?.latestVersion}`
                              : checkingUpdates
                                ? '检查更新中…'
                                : '已是最新'}
                        </Button>
                        {dshAvailable && (
                          <Popconfirm
                            title="确认卸载 DSH？"
                            description="卸载将停止当前调度引擎，之后可随时重新一键安装（不会删除您的历史对话数据）。"
                            okText="确认卸载"
                            cancelText="取消"
                            okButtonProps={{ danger: true }}
                            onConfirm={() => onUninstallCli('dsh')}
                          >
                            <Button
                              size="small"
                              danger
                              icon={<Trash2 size={12} />}
                              disabled={Boolean(installingCli)}
                            >
                              卸载
                            </Button>
                          </Popconfirm>
                        )}
                      </div>
                    </div>
                  )
                })()}

                {(['codex', 'opencode', 'gemini-cli'] as CliType[]).map((cliType) => {
                  const info = envCheck?.adapters.find((a) => a.type === cliType)
                  const upd = updateInfo[cliType]
                  const hasUpdate = Boolean(upd?.hasUpdate)
                  const key =
                    cliType === 'codex'
                      ? 'codexBinaryPath'
                      : cliType === 'gemini-cli'
                        ? 'geminiBinaryPath'
                        : 'opencodeBinaryPath'
                  const isDefault = settings.defaultCliType === cliType
                  const currentVal = settings[key] ?? (cliType === 'gemini-cli' ? 'gemini' : '')
                  const shortTitle =
                    cliType === 'codex'
                      ? 'Codex CLI'
                      : cliType === 'gemini-cli'
                        ? 'Gemini CLI'
                        : 'OpenCode'
                  return (
                    <div key={cliType} className="cli-card">
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <Space size={6} style={{ minWidth: 0 }}>
                          <strong style={{ fontSize: 13.5, whiteSpace: 'nowrap' }}>{shortTitle}</strong>
                          {isDefault && <Tag color="blue" style={{ margin: 0, flexShrink: 0 }}>默认</Tag>}
                        </Space>
                        <Tag color={info?.available ? (hasUpdate ? 'processing' : 'green') : 'orange'} style={{ margin: 0, flexShrink: 0 }}>
                          {info?.available ? (hasUpdate ? '有更新' : '已安装') : '未检测到'}
                        </Tag>
                      </div>
                      <div className="tabular" style={{ fontSize: 12, color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        版本：{info?.version ?? '—'}
                      </div>
                      <div className="tabular" style={{ fontSize: 11.5, color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        最新：{upd?.latestVersion ? `v${upd.latestVersion}` : '—'} · 最近延时：{typeof upd?.latencyMs === 'number' ? `${upd.latencyMs}ms` : checkingUpdates ? '测速中…' : '—'}
                      </div>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', wordBreak: 'break-all', minHeight: 30 }}>
                        {info?.path ?? '未找到路径'}
                      </div>
                      <div style={{ marginTop: 'auto', display: 'flex', gap: 6 }}>
                        <Button
                          size="small"
                          style={{ flex: 1 }}
                          onClick={() => {
                            void window.pirtenApi
                              .pickFiles()
                              .then((files) => {
                                if (files && files[0]) {
                                  void update({ [key]: files[0] }).then(() => {
                                    onRefreshEnv()
                                    message.success(`已设置 ${shortTitle} 路径：${files[0]}`)
                                  })
                                }
                              })
                              .catch(() => {})
                          }}
                        >
                          自定义路径
                        </Button>
                        {currentVal &&
                          !['codex', 'opencode', 'gemini'].includes(currentVal.trim()) && (
                            <Button
                              size="small"
                              onClick={() => {
                                void update({ [key]: '' }).then(() => {
                                  onRefreshEnv()
                                  message.success(`已恢复自动检测 ${shortTitle} 路径`)
                                })
                              }}
                            >
                              恢复自动
                            </Button>
                          )}
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <Button
                          size="small"
                          style={{ flex: 1 }}
                          type={!info?.available || hasUpdate ? 'primary' : 'default'}
                          ghost={Boolean(info?.available) && hasUpdate}
                          disabled={Boolean(info?.available) && !hasUpdate}
                          loading={installingCli === cliType}
                          onClick={() => onInstallCli(cliType, getInstallOptions())}
                        >
                          {!info?.available
                            ? `一键安装 (${info?.installPackage ?? ''})`
                            : hasUpdate
                              ? `更新至 v${upd?.latestVersion}`
                              : checkingUpdates
                                ? '检查更新中…'
                                : '已是最新'}
                        </Button>
                        {info?.available && (
                          <Popconfirm
                            title={`确认卸载 ${shortTitle}？`}
                            description={`将通过 npm 全局卸载 ${shortTitle}，之后可随时重新一键安装。`}
                            okText="确认卸载"
                            cancelText="取消"
                            okButtonProps={{ danger: true }}
                            onConfirm={() => onUninstallCli(cliType)}
                          >
                            <Button
                              size="small"
                              danger
                              icon={<Trash2 size={12} />}
                              disabled={Boolean(installingCli)}
                            >
                              卸载
                            </Button>
                          </Popconfirm>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>

              {installLogs && (
                <div ref={logSectionRef} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Space size={8}>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>操作日志</span>
                      {installingCli && (
                        <Tag color="processing" style={{ margin: 0 }}>
                          正在处理 {installingCli}…
                        </Tag>
                      )}
                    </Space>
                    <Button size="small" onClick={onClearLogs}>清空</Button>
                  </div>
                  <pre ref={logBoxRef} className="diff-box" style={{ maxHeight: 180 }}>{installLogs}</pre>
                </div>
              )}
            </div>
          </>
        )}

        {section === 'orchestration' && (
          <>
            <div className="page-head">
              <div>
                <h1>调度与质量护栏</h1>
                <p>配置全局并发上限、自动交接阈值与 Magpie 联动（沙箱隔离已默认开启）</p>
              </div>
            </div>

            <div className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
                <div>
                  <div className="field-label">交接轮数阈值</div>
                  <InputNumber
                    style={{ width: '100%' }}
                    min={15}
                    max={95}
                    value={settings.handoffTurnThreshold}
                    onChange={(v) => {
                      if (typeof v === 'number') void update({ handoffTurnThreshold: v })
                    }}
                  />
                </div>
                <div>
                  <div className="field-label">交接 Token 阈值</div>
                  <InputNumber
                    style={{ width: '100%' }}
                    min={50000}
                    max={240000}
                    step={5000}
                    value={settings.handoffTokenThreshold}
                    onChange={(v) => {
                      if (typeof v === 'number') void update({ handoffTokenThreshold: v })
                    }}
                  />
                </div>
                <div>
                  <div className="field-label">最少用户轮次</div>
                  <InputNumber
                    style={{ width: '100%' }}
                    min={1}
                    max={5}
                    value={settings.minUserTurns}
                    onChange={(v) => {
                      if (typeof v === 'number') void update({ minUserTurns: v })
                    }}
                  />
                </div>
                <div>
                  <div className="field-label">全局最大并发子任务数（0 = 不限制）</div>
                  <InputNumber
                    style={{ width: '100%' }}
                    min={0}
                    max={32}
                    value={settings.maxGlobalConcurrency ?? 0}
                    onChange={(v) => {
                      if (typeof v === 'number') void update({ maxGlobalConcurrency: v })
                    }}
                  />
                </div>
                <div>
                  <div className="field-label">子 Agent 账号分配策略</div>
                  <Select
                    style={{ width: '100%' }}
                    value={(settings.accountSelectionStrategy ?? 'pass-rate') as AccountSelectionStrategy}
                    onChange={(v) => void update({ accountSelectionStrategy: v })}
                    options={[
                      { value: 'pass-rate', label: '按通过率优先（默认）' },
                      { value: 'round-robin', label: '按顺序轮询（均衡分摊额度）' },
                      { value: 'weighted', label: '按权重分配（通过率 × 剩余并发）' },
                      { value: 'least-loaded', label: '按最低负载优先（最空闲先接单）' },
                      { value: 'manual', label: '手动指定（支持每个对话单独选）' }
                    ]}
                  />
                </div>
                <div>
                  <div className="field-label">Codex 审批策略</div>
                  <Select
                    style={{ width: '100%' }}
                    value={(settings.codexApprovalPolicy ?? 'never') as CodexApprovalPolicy}
                    onChange={(v) => void update({ codexApprovalPolicy: v })}
                    options={[
                      { value: 'never', label: '自动免审批（推荐，保留 workspace-write 沙箱）' },
                      { value: 'on-failure', label: '仅失败时请求审批' },
                      { value: 'on-request', label: '按需人工审批（非交互下可能被拒）' }
                    ]}
                  />
                </div>
                <div>
                  <div className="field-label">单任务连续中断重试上限</div>
                  <InputNumber
                    style={{ width: '100%' }}
                    min={0}
                    max={10}
                    value={settings.maxConsecutiveRetries ?? 3}
                    onChange={(v) => {
                      if (typeof v === 'number') void update({ maxConsecutiveRetries: v })
                    }}
                  />
                </div>
                {settings.accountSelectionStrategy === 'manual' && (
                  <div>
                    <div className="field-label">默认手动账号（对话未单独指定时使用）</div>
                    <Select
                      style={{ width: '100%' }}
                      allowClear
                      placeholder="请选择默认账号"
                      value={settings.defaultManualAccountId ?? undefined}
                      onChange={(v) => void update({ defaultManualAccountId: v ?? null })}
                      options={accounts
                        .filter((a) => a.enabled)
                        .map((a) => ({
                          value: a.id,
                          label: `${a.name} (${a.passRate}% · 并发${a.maxConcurrency})`
                        }))}
                    />
                  </div>
                )}
              </div>

              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                安全隔离说明：每个子任务均强制运行于独立 Git Worktree + 独立配置目录 + 环境变量白名单中；Linux 下检测到 <span className="mono">bwrap</span> 时默认启用沙箱隔离。
              </div>

              <Space size="large" wrap style={{ paddingTop: 4 }}>
                <Space>
                  <Switch
                    size="small"
                    loading={updating}
                    checked={settings.singleAccountPerRun ?? false}
                    onChange={(checked) => void update({ singleAccountPerRun: checked })}
                  />
                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    同一任务只使用同一个账号（开启后，同一对话/任务下的并发子 Agent 与自动交接均锁定同一账号；若在对话输入框左下角手动指定了账号，则始终以对话指定为准）
                  </span>
                </Space>
                <Space>
                  <Switch
                    size="small"
                    loading={updating}
                    checked={settings.routeWorkersViaMagpie ?? false}
                    onChange={(checked) => {
                      void update({ routeWorkersViaMagpie: checked }).then(() => {
                        if (checked) {
                          void window.pirtenApi.syncAccountsToMagpie().then((res) => {
                            if (res.synced.length > 0) {
                              message.success(`已开启自动同步并同步 ${res.synced.length} 个编号供应商到 Magpie。`)
                            }
                          })
                        }
                      })
                    }}
                  />
                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    自动同步并经由 Magpie 编号供应商调用子 Agent（启动时自动同步）
                  </span>
                </Space>
              </Space>
            </div>
          </>
        )}

        {section === 'updates' && (
          <>
            <div className="page-head">
              <div>
                <h1>软件更新与诊断</h1>
                <p>检查更新、清理旧 Worktree 与日志、导入导出配置备份</p>
              </div>
              {onOpenOnboarding && (
                <Button icon={<Compass size={14} />} onClick={onOpenOnboarding}>
                  重新运行新手引导
                </Button>
              )}
            </div>

            <div className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <Space size={8} wrap>
                  <strong style={{ fontSize: 14 }}>版本与更新</strong>
                  <span className="tabular" style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    当前版本 v{appUpdate?.currentVersion ?? appVersion ?? '—'}
                  </span>
                  {appUpdate?.hasUpdate ? (
                    <Tag color="processing" style={{ margin: 0 }}>
                      有新版本 {appUpdate.latestVersion}
                      {appUpdate.prerelease ? '（测试版）' : ''}
                    </Tag>
                  ) : appUpdate && !appUpdate.error ? (
                    <Tag color="green" style={{ margin: 0 }}>已是最新</Tag>
                  ) : null}
                </Space>
                <Space size={6} wrap>
                  <Switch
                    size="small"
                    loading={updating}
                    checked={
                      typeof settings.receiveBetaUpdates === 'boolean'
                        ? settings.receiveBetaUpdates
                        : Boolean((appUpdate?.currentVersion ?? appVersion ?? '').includes('-'))
                    }
                    onChange={(checked) => {
                      void update({ receiveBetaUpdates: checked }).then(() => {
                        runAppUpdateCheck()
                      })
                    }}
                  />
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    接收测试版（Beta）更新
                  </span>
                </Space>
              </div>
              <Space size={8} wrap>
                <Button size="small" icon={<RefreshCw size={12} />} loading={checkingApp} onClick={runAppUpdateCheck}>
                  检查更新
                </Button>
                {appUpdate?.hasUpdate && appUpdate.canAutoUpdate && updateProgress.phase === 'downloading' && (
                  <Tag color="processing" style={{ margin: 0 }}>
                    增量下载中 {updateProgress.percent ?? 0}%
                  </Tag>
                )}
                {appUpdate?.hasUpdate && appUpdate.canAutoUpdate && updateProgress.phase === 'downloaded' ? (
                  <Button size="small" type="primary" onClick={() => void window.pirtenApi.installAppUpdate()}>
                    重启并安装更新
                  </Button>
                ) : appUpdate?.hasUpdate && appUpdate.canAutoUpdate && updateProgress.phase !== 'downloading' ? (
                  <Button size="small" type="primary" onClick={runIncrementalDownload}>
                    增量下载更新
                  </Button>
                ) : appUpdate?.hasUpdate && !appUpdate.canAutoUpdate ? (
                  <Button
                    size="small"
                    type="primary"
                    onClick={() => void window.pirtenApi.openReleaseUrl(appUpdate.downloadUrl ?? appUpdate.releaseUrl)}
                  >
                    下载新版本
                  </Button>
                ) : null}
                <Button size="small" onClick={() => void window.pirtenApi.openReleaseUrl('https://github.com/wzj1122/pirten-orchestrator/releases')}>
                  发布页
                </Button>
                <Button size="small" onClick={() => void window.pirtenApi.openLogsDir()}>
                  打开日志目录
                </Button>
              </Space>
            </div>

            <div className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <Space size={8}>
                  <HardDrive size={15} color="#818cf8" />
                  <strong style={{ fontSize: 14 }}>磁盘占用与一键清理</strong>
                </Space>
                <Button size="small" icon={<RefreshCw size={12} />} loading={loadingDisk} onClick={refreshDiskUsage}>
                  刷新统计
                </Button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                <div className="cli-card" style={{ gap: 4 }}>
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Git Worktrees</span>
                  <strong className="tabular" style={{ fontSize: 16 }}>
                    {diskUsage ? formatBytes(diskUsage.worktreesBytes) : '—'}
                  </strong>
                  <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    共 {diskUsage?.worktreesCount ?? 0} 个，可清理 {diskUsage?.cleanableWorktreesCount ?? 0} 个
                  </span>
                </div>
                <div className="cli-card" style={{ gap: 4 }}>
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>子 Agent 隔离目录</span>
                  <strong className="tabular" style={{ fontSize: 16 }}>
                    {diskUsage ? formatBytes(diskUsage.workersBytes) : '—'}
                  </strong>
                  <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>含 CLI 会话缓存</span>
                </div>
                <div className="cli-card" style={{ gap: 4 }}>
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>运行日志</span>
                  <strong className="tabular" style={{ fontSize: 16 }}>
                    {diskUsage ? formatBytes(diskUsage.logsBytes) : '—'}
                  </strong>
                  <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>userData/logs</span>
                </div>
              </div>
              <Space size={8} wrap>
                <Button
                  size="small"
                  loading={cleaningDisk}
                  disabled={!diskUsage || diskUsage.cleanableWorktreesCount === 0}
                  onClick={() => {
                    void window.pirtenApi
                      .getRescuableSummary()
                      .then((summary) => {
                        const warn =
                          summary.totalRescuable > 0
                            ? `检测到当前共有 ${summary.totalRescuable} 条处于 24 小时冷静期内、仍可「一键补救」的未通过会话。清理 Worktree 可能导致对应会话缺少工作区上下文，建议先前往「质量与补救」处理后再清理。`
                            : '将清理所有已合并或孤立的 Git Worktree 目录，不影响正在运行的任务。'
                        Modal.confirm({
                          title: summary.totalRescuable > 0 ? '清理前提醒：存在可补救会话' : '确认清理已合并/孤立 Worktree？',
                          content: warn,
                          okText: '确认清理',
                          cancelText: '取消',
                          okButtonProps: { danger: summary.totalRescuable > 0 },
                          onOk: () => handleCleanDisk({ cleanMergedWorktrees: true })
                        })
                      })
                      .catch(() => {
                        void handleCleanDisk({ cleanMergedWorktrees: true })
                      })
                  }}
                >
                  清理已合并/孤立 Worktree
                </Button>
                <Popconfirm
                  title="确认清空旧日志？"
                  description="清空后将无法提供历史运行日志排查问题。"
                  okText="确认清空"
                  cancelText="取消"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => void handleCleanDisk({ cleanOldLogs: true })}
                >
                  <Button
                    size="small"
                    loading={cleaningDisk}
                  >
                    清空旧日志
                  </Button>
                </Popconfirm>
              </Space>
            </div>

            <div className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <strong style={{ fontSize: 14 }}>配置导出与导入</strong>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                备份/迁移通用设置与调度供应商列表（出于安全考虑，备份文件不包含明文 API Key，导入后请补填）。
              </div>
              <Space size={8} wrap>
                <Button
                  size="small"
                  icon={<Download size={12} />}
                  onClick={() => {
                    void window.pirtenApi.exportConfig().then((res) => {
                      if (res.ok && res.filePath) message.success(`已导出配置备份：${res.filePath}`)
                      else if (res.error) message.error(`导出失败：${res.error}`)
                    })
                  }}
                >
                  导出配置 (JSON)
                </Button>
                <Button
                  size="small"
                  icon={<Upload size={12} />}
                  onClick={() => {
                    void window.pirtenApi.importConfig().then((res) => {
                      if (res.ok) {
                        onRefreshEnv()
                        message.success(`导入成功：已合并设置，新增 ${res.importedProfiles} 个模型配置。`)
                      } else if (res.error) {
                        message.error(`导入失败：${res.error}`)
                      }
                    })
                  }}
                >
                  导入配置 (JSON)
                </Button>
              </Space>
            </div>

            <div className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <strong style={{ fontSize: 14 }}>重置设置与初始化</strong>
                <Button
                  size="small"
                  icon={<Download size={12} />}
                  onClick={() => {
                    void window.pirtenApi.exportConfig().then((res) => {
                      if (res.ok && res.filePath) message.success(`已导出配置备份：${res.filePath}`)
                      else if (res.error) message.error(`导出失败：${res.error}`)
                    })
                  }}
                >
                  先导出配置备份
                </Button>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                重置前建议先导出配置备份；所有重置选项均保留已登录的 Pirten 账号、调度模型与历史对话记录。
              </div>
              <Space size={8} wrap>
                <Popconfirm
                  title="确认重置所有软件设置？"
                  description="将恢复默认 CLI 与路径、默认模型与推理强度、交接阈值（60 轮 / 175K）、审批策略、账号分配策略、工作区目录及 Magpie 开关，保留已登录账号、调度模型与历史对话。"
                  okText="确认重置"
                  cancelText="取消"
                  onConfirm={() => {
                    setResettingSettings(true)
                    void window.pirtenApi
                      .resetSettings({ resetDshHome: false, reopenOnboarding: false })
                      .then((res) => {
                        if (res.ok) {
                          onRefreshEnv()
                          refreshDiskUsage()
                          message.success('已重置所有软件设置，并自动匹配本机已安装的默认 CLI。')
                        } else {
                          message.error(`重置失败：${res.error ?? '未知错误'}`)
                        }
                      })
                      .finally(() => setResettingSettings(false))
                  }}
                >
                  <Button
                    size="small"
                    icon={<RotateCcw size={12} />}
                    loading={resettingSettings}
                  >
                    重置所有软件设置
                  </Button>
                </Popconfirm>
                <Button
                  size="small"
                  icon={<RefreshCw size={12} />}
                  onClick={() => {
                    const preselected: InstallTarget[] = []
                    if (envCheck?.dsh.available) preselected.push('dsh')
                    for (const a of envCheck?.adapters ?? []) {
                      if (a.available) preselected.push(a.type)
                    }
                    setReinstallTargets(preselected.length > 0 ? preselected : ['dsh', 'codex'])
                    setReinstallModalOpen(true)
                  }}
                >
                  重置核心组件（卸载并重装）
                </Button>
                <Popconfirm
                  title="确认重置设置并重新初始化？"
                  description="将重置所有软件设置、清空并重建隔离 DSH 运行目录，并重新打开新手引导向导以检查/重装 DSH 与编程 CLI。已登录账号、调度模型与历史对话会保留。"
                  okText="确认重置并初始化"
                  cancelText="取消"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => {
                    setResettingSettings(true)
                    void window.pirtenApi
                      .resetSettings({ resetDshHome: true, reopenOnboarding: true })
                      .then((res) => {
                        if (res.ok) {
                          onRefreshEnv()
                          refreshDiskUsage()
                          message.success('已完成重置与初始化，正在打开新手引导。')
                          onOpenOnboarding?.()
                        } else {
                          message.error(`重置失败：${res.error ?? '未知错误'}`)
                        }
                      })
                      .finally(() => setResettingSettings(false))
                  }}
                >
                  <Button
                    size="small"
                    danger
                    icon={<RotateCcw size={12} />}
                    loading={resettingSettings}
                  >
                    全部重置并重新初始化（含隔离 DSH）
                  </Button>
                </Popconfirm>
              </Space>
            </div>
            <Modal
              title="选择要重置（卸载并重装）的核心组件"
              open={reinstallModalOpen}
              okText="开始卸载并重装"
              cancelText="取消"
              confirmLoading={reinstalling}
              okButtonProps={{ danger: true, disabled: reinstallTargets.length === 0 }}
              onCancel={() => setReinstallModalOpen(false)}
              onOk={() => {
                setReinstalling(true)
                setReinstallModalOpen(false)
                setSection('runtime')
                void window.pirtenApi
                  .reinstallClis(reinstallTargets, getInstallOptions())
                  .then((res) => {
                    onRefreshEnv()
                    if (res.ok) message.success('所选核心组件已完成卸载并重新安装。')
                    else message.warning('部分组件重装未成功，请查看操作日志。')
                  })
                  .finally(() => setReinstalling(false))
              }}
            >
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 12 }}>
                勾选的组件将按顺序执行全局卸载并重新安装，进度会显示在「核心组件与 CLI → 操作日志」中。
              </div>
              <Checkbox.Group
                value={reinstallTargets}
                onChange={(vals) => setReinstallTargets(vals as InstallTarget[])}
                style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
              >
                <Checkbox value="dsh">DSH（@deepseek-ai/dsh）</Checkbox>
                <Checkbox value="codex">Codex CLI（@openai/codex）</Checkbox>
                <Checkbox value="opencode">OpenCode（opencode-ai）</Checkbox>
                <Checkbox value="gemini-cli">Gemini CLI（@google/gemini-cli）</Checkbox>
              </Checkbox.Group>
            </Modal>
          </>
        )}
      </div>
    </div>
  )
}
