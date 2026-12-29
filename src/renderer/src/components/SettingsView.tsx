import React, { useEffect, useRef, useState } from 'react'
import { Button, Input, InputNumber, Select, Space, Switch, Tag, message } from 'antd'
import { Compass, FolderOpen, Gauge, RefreshCw, RotateCcw } from 'lucide-react'
import type {
  AppSettings,
  AppUpdateInfo,
  AppUpdateProgress,
  CliType,
  CliUpdateInfo,
  CloseBehavior,
  EnvironmentCheckResult,
  InstallOptions,
  InstallTarget,
  MirrorSpeedTestResult,
  RegistryMode
} from '@shared/types'

interface SettingsViewProps {
  appVersion?: string
  settings: AppSettings
  envCheck: EnvironmentCheckResult | null
  installLogs: string
  installingCli: InstallTarget | null
  onRefreshEnv: () => void
  onInstallCli: (target: InstallTarget, options?: InstallOptions) => void
  onClearLogs: () => void
  onOpenOnboarding?: () => void
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  appVersion,
  settings,
  envCheck,
  installLogs,
  installingCli,
  onRefreshEnv,
  onInstallCli,
  onClearLogs,
  onOpenOnboarding
}) => {
  const isLinux = envCheck?.platform === 'linux'
  const isWindows = envCheck?.platform === 'win32'
  const [updating, setUpdating] = useState(false)
  const [mirrorResult, setMirrorResult] = useState<MirrorSpeedTestResult | null>(null)
  const [testingMirrors, setTestingMirrors] = useState(false)
  const [registryChoice, setRegistryChoice] = useState<string>('auto')
  const [updateInfo, setUpdateInfo] = useState<Partial<Record<InstallTarget, CliUpdateInfo>>>({})
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null)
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
    if (installingCli && logSectionRef.current) {
      logSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [installingCli])

  useEffect(() => {
    if (logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight
    }
  }, [installLogs])
  const [checkingApp, setCheckingApp] = useState(false)
  const [updateProgress, setUpdateProgress] = useState<AppUpdateProgress>({ phase: 'idle' })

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

  return (
    <div className="page-scroll">
      <div className="cli-card" style={{ marginBottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <Space size={8} wrap>
          <strong style={{ fontSize: 13.5 }}>软件更新</strong>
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
          <Space size={6} style={{ marginRight: 6 }}>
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
          <Button size="small" icon={<RefreshCw size={12} />} loading={checkingApp} onClick={runAppUpdateCheck}>
            检查更新
          </Button>
          {appUpdate?.hasUpdate && appUpdate.canAutoUpdate && updateProgress.phase === 'downloading' && (
            <Tag color="processing" style={{ margin: 0 }}>
              增量下载中 {updateProgress.percent ?? 0}%
              {typeof updateProgress.bytesPerSecond === 'number'
                ? ` · ${(updateProgress.bytesPerSecond / 1024 / 1024).toFixed(1)} MB/s`
                : ''}
            </Tag>
          )}
          {appUpdate?.hasUpdate && appUpdate.canAutoUpdate && updateProgress.phase === 'downloaded' ? (
            <Button
              size="small"
              type="primary"
              onClick={() => void window.pirtenApi.installAppUpdate()}
            >
              重启并安装更新
            </Button>
          ) : appUpdate?.hasUpdate && appUpdate.canAutoUpdate && updateProgress.phase !== 'downloading' ? (
            <>
              <Button size="small" type="primary" onClick={runIncrementalDownload}>
                增量下载更新
              </Button>
              <Button
                size="small"
                onClick={() => void window.pirtenApi.openReleaseUrl(appUpdate.downloadUrl ?? appUpdate.releaseUrl)}
              >
                浏览器下载
              </Button>
            </>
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

      <div className="page-head">
        <div>
          <h1>环境与设置</h1>
          <p>自动检测与一键安装 DSH（必装）及 Codex CLI / OpenCode / Gemini CLI，配置交接与隔离护栏</p>
        </div>
        <Space size="small">
          {onOpenOnboarding && (
            <Button icon={<Compass size={14} />} onClick={onOpenOnboarding}>
              重新运行新手引导
            </Button>
          )}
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
        </Space>
      </div>

      <div className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <strong style={{ fontSize: 14 }}>核心组件与编程 CLI（{envCheck?.platform ?? '...'}）</strong>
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
                bwrap {envCheck?.bwrap.available ? '可用' : '不可用'}
              </Tag>
            )}
            {isWindows && (
              <Tag color="geekblue" style={{ margin: 0 }}>
                Worktree + Env 隔离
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
          {/* Mandatory DSH Card */}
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
                <Button
                  size="small"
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
                <Button
                  size="small"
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
              </div>
            )
          })}
        </div>

        {installLogs && (
          <div ref={logSectionRef} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Space size={8}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>安装日志</span>
                {installingCli && (
                  <Tag color="processing" style={{ margin: 0 }}>
                    正在安装 {installingCli}…
                  </Tag>
                )}
              </Space>
              <Button size="small" onClick={onClearLogs}>清空</Button>
            </div>
            <pre ref={logBoxRef} className="diff-box" style={{ maxHeight: 180 }}>{installLogs}</pre>
          </div>
        )}
      </div>

      <div className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <Space size={8}>
            <FolderOpen size={15} color="#818cf8" />
            <strong style={{ fontSize: 14 }}>工作区与目录设置</strong>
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
                选择目录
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

      <div className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <strong style={{ fontSize: 14 }}>运行与交接护栏</strong>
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

        <Space size="large" wrap style={{ paddingTop: 4 }}>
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
          {isLinux && (
            <Space>
              <Switch
                size="small"
                loading={updating}
                checked={settings.enableBwrapOnLinux}
                onChange={(checked) => void update({ enableBwrapOnLinux: checked })}
              />
              <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>Linux 下启用 bwrap 沙箱隔离</span>
            </Space>
          )}
          <Space>
            <Switch
              size="small"
              loading={updating}
              checked={settings.autoApprovePlan}
              onChange={(checked) => void update({ autoApprovePlan: checked })}
            />
            <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>拆解后自动并发启动</span>
          </Space>
          <Space>
            <Switch
              size="small"
              loading={updating}
              checked={settings.autoMerge}
              onChange={(checked) => void update({ autoMerge: checked })}
            />
            <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>完成后自动合并分支</span>
          </Space>
        </Space>
      </div>
    </div>
  )
}
