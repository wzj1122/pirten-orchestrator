import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Button, Input, Select, Space, Steps, Tag, message } from 'antd'
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  FolderOpen,
  Gauge,
  KeyRound,
  Loader2,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Sparkles,
  Terminal,
  XCircle
} from 'lucide-react'
import type {
  AccountRecord,
  AppSettings,
  AutoSetupResult,
  CliType,
  DshRuntimeState,
  EnvironmentCheckResult,
  MagpieDetectionResult,
  MirrorSpeedTestResult,
  RegistryMode,
  SupervisorProfile
} from '@shared/types'
import { PirtenAuthDrawer } from './PirtenAuthDrawer'

interface OnboardingWizardProps {
  settings: AppSettings
  envCheck: EnvironmentCheckResult | null
  accounts: AccountRecord[]
  supervisorProfiles: SupervisorProfile[]
  dshState: DshRuntimeState
  installLogs: string
  onRefreshEnv: () => void
  onClearLogs: () => void
  onComplete: () => void
  onSkip: () => void
  onOpenSupervisorTab: () => void
}

type ChecklistStatus = 'pending' | 'running' | 'done' | 'error'

const CLI_CHOICES: Array<{
  type: CliType
  name: string
  pkg: string
  badge?: string
  desc: string
}> = [
  {
    type: 'codex',
    name: 'Codex CLI',
    pkg: '@openai/codex',
    badge: '推荐',
    desc: '默认优先适配器，支持独立 CODEX_HOME 隔离、rollout 精确计轮与无感交接。'
  },
  {
    type: 'opencode',
    name: 'OpenCode',
    pkg: 'opencode-ai',
    desc: '开源多模型 CLI，支持 --format json、隔离 opencode.json 配置与会话续接。'
  },
  {
    type: 'gemini-cli',
    name: 'Gemini CLI',
    pkg: '@google/gemini-cli',
    desc: '官方 Gemini CLI，原生 /v1beta 协议与 stream-json 输出，用于调用 Pirten Gemini 4 Neon 模型。'
  }
]

function renderStatusIcon(status: ChecklistStatus) {
  if (status === 'done') return <CheckCircle2 size={18} color="#22c55e" />
  if (status === 'running') return <Loader2 size={18} color="#818cf8" className="spin-icon" />
  if (status === 'error') return <XCircle size={18} color="#ef4444" />
  return <Circle size={18} color="#6b7280" />
}

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({
  settings,
  envCheck,
  accounts,
  supervisorProfiles,
  dshState,
  installLogs,
  onRefreshEnv,
  onClearLogs,
  onComplete,
  onSkip,
  onOpenSupervisorTab
}) => {
  const [step, setStep] = useState(0)
  const [selectedCli, setSelectedCli] = useState<CliType>(settings.defaultCliType || 'codex')
  const [cliPickedByUser, setCliPickedByUser] = useState(false)
  const [magpieInfo, setMagpieInfo] = useState<MagpieDetectionResult | null>(null)
  const [connectingMagpie, setConnectingMagpie] = useState(false)

  // Mirror speed test & registry selection
  const [mirrorResult, setMirrorResult] = useState<MirrorSpeedTestResult | null>(null)
  const [testingMirrors, setTestingMirrors] = useState(false)
  const [registryChoice, setRegistryChoice] = useState<string>('auto')

  // Workspace & directory configuration (defaults provided, user-editable)
  const [defaultWorkspaceDir, setDefaultWorkspaceDir] = useState(
    settings.defaultWorkspaceDir || envCheck?.defaultPaths?.defaultWorkspaceDir || ''
  )
  const [worktreeBaseDir, setWorktreeBaseDir] = useState(
    settings.worktreeBaseDir || envCheck?.defaultPaths?.worktreeBaseDir || ''
  )
  const [workersBaseDir, setWorkersBaseDir] = useState(settings.workersBaseDir || '')
  const [showAdvancedDirs, setShowAdvancedDirs] = useState(false)

  useEffect(() => {
    if (!defaultWorkspaceDir && envCheck?.defaultPaths?.defaultWorkspaceDir) {
      setDefaultWorkspaceDir(envCheck.defaultPaths.defaultWorkspaceDir)
    }
    if (!worktreeBaseDir && envCheck?.defaultPaths?.worktreeBaseDir) {
      setWorktreeBaseDir(envCheck.defaultPaths.worktreeBaseDir)
    }
  }, [envCheck?.defaultPaths, defaultWorkspaceDir, worktreeBaseDir])

  // Step 2 automated setup state
  const [runningSetup, setRunningSetup] = useState(false)
  const [setupResult, setSetupResult] = useState<AutoSetupResult | null>(null)
  const [setupError, setSetupError] = useState<string | null>(null)
  const [stepStatuses, setStepStatuses] = useState<{
    node: ChecklistStatus
    dsh: ChecklistStatus
    cli: ChecklistStatus
    config: ChecklistStatus
    startDsh: ChecklistStatus
  }>({
    node: 'pending',
    dsh: 'pending',
    cli: 'pending',
    config: 'pending',
    startDsh: 'pending'
  })

  // Step 3 inline auth drawer
  const [authOpen, setAuthOpen] = useState(false)
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login')
  const logRef = useRef<HTMLPreElement | null>(null)

  const runMirrorTest = () => {
    setTestingMirrors(true)
    void window.pirtenApi
      .testMirrors()
      .then((res) => setMirrorResult(res))
      .catch(() => {})
      .finally(() => setTestingMirrors(false))
  }

  useEffect(() => {
    void window.pirtenApi
      .detectMagpie()
      .then((info) => {
        if (info.installed) setMagpieInfo(info)
      })
      .catch(() => {})
    runMirrorTest()
  }, [])

  // Auto-preselect an already-installed CLI on first load if user hasn't picked one yet
  useEffect(() => {
    if (!envCheck || cliPickedByUser) return
    const currentInfo = envCheck.adapters.find((a) => a.type === selectedCli)
    if (currentInfo?.available) return
    const firstInstalled = envCheck.adapters.find((a) => a.available)
    if (firstInstalled) {
      setSelectedCli(firstInstalled.type)
    }
  }, [envCheck, cliPickedByUser, selectedCli])

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight
    }
  }, [installLogs])

  const selectedCliMeta = useMemo(
    () => CLI_CHOICES.find((c) => c.type === selectedCli) ?? CLI_CHOICES[0],
    [selectedCli]
  )

  const selectedCliEnv = useMemo(
    () => envCheck?.adapters.find((a) => a.type === selectedCli),
    [envCheck, selectedCli]
  )

  const nodeReady = Boolean(
    setupResult?.nodeInstalled ||
      (envCheck?.node.available && envCheck.node.meetsDshRequirement && envCheck.npm.available)
  )
  const dshReady = Boolean(setupResult?.dshInstalled || envCheck?.dsh.available)
  const cliReady = Boolean(setupResult?.cliInstalled || selectedCliEnv?.available)
  const allCoreReady = Boolean(setupResult?.ok || (nodeReady && dshReady && cliReady && dshState.status === 'running'))

  const fastestNpm = useMemo(
    () => mirrorResult?.npmRegistries.find((m) => m.ok) ?? null,
    [mirrorResult]
  )

  const handleRunAutoSetup = async () => {
    setRunningSetup(true)
    setSetupError(null)
    setSetupResult(null)
    onClearLogs()
    setStepStatuses({
      node: nodeReady ? 'done' : 'running',
      dsh: nodeReady ? (envCheck?.dsh.available ? 'done' : 'running') : 'pending',
      cli: 'pending',
      config: 'pending',
      startDsh: 'pending'
    })

    const registryMode: RegistryMode =
      registryChoice === 'auto' ? 'auto' : registryChoice === 'system' ? 'system' : 'custom'
    const registryUrl = registryMode === 'custom' ? registryChoice : undefined

    try {
      const res = await window.pirtenApi.runAutoSetup({
        selectedCli,
        installDshIfMissing: true,
        installCliIfMissing: true,
        configureDefaultCli: true,
        startDshAfterSetup: true,
        registryMode,
        registryUrl,
        nodeMirrorUrl: mirrorResult?.recommendedNodeMirror ?? undefined,
        defaultWorkspaceDir: defaultWorkspaceDir.trim() || undefined,
        worktreeBaseDir: worktreeBaseDir.trim() || undefined,
        workersBaseDir: workersBaseDir.trim()
      })
      setSetupResult(res)
      onRefreshEnv()

      if (res.ok) {
        setStepStatuses({
          node: res.nodeInstalled !== false ? 'done' : 'error',
          dsh: res.dshInstalled ? 'done' : 'error',
          cli: res.cliInstalled ? 'done' : 'error',
          config: 'done',
          startDsh: res.dshStarted || res.dshInitializedOnly ? 'done' : 'error'
        })
        message.success(
          res.dshInitializedOnly
            ? '核心环境已安装完成！隔离 DSH 已初始化，下一步配置调度模型后将自动启动。'
            : '核心环境与隔离 DSH 工作区已全部自动配置完成！'
        )
      } else {
        setSetupError(res.error ?? '自动安装过程中出现错误，请查看下方日志后重试。')
        setStepStatuses({
          node: res.nodeInstalled ? 'done' : 'error',
          dsh: res.nodeInstalled ? (res.dshInstalled ? 'done' : 'error') : 'pending',
          cli: res.dshInstalled ? (res.cliInstalled ? 'done' : 'error') : 'pending',
          config: 'pending',
          startDsh: 'pending'
        })
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setSetupError(msg)
      setStepStatuses({
        node: nodeReady ? 'done' : 'error',
        dsh: nodeReady ? (envCheck?.dsh.available ? 'done' : 'error') : 'pending',
        cli: envCheck?.dsh.available ? 'error' : 'pending',
        config: 'pending',
        startDsh: 'pending'
      })
    } finally {
      setRunningSetup(false)
    }
  }

  const handleQuickAddMagpie = async () => {
    if (!magpieInfo?.baseUrl) return
    const chosenModel = magpieInfo.models[0]
    if (!chosenModel) {
      message.warning('Magpie 网关暂无可用模型，可在稍后的「调度 Agent」页手动填写。')
      return
    }
    setConnectingMagpie(true)
    try {
      await window.pirtenApi.createSupervisor({
        name: 'Magpie 本地网关',
        provider: 'openai-compatible',
        baseUrl: magpieInfo.baseUrl,
        apiKey: '',
        model: chosenModel,
        isDefault: true
      })
      message.success(`已接入 Magpie 本地网关（${chosenModel}）。`)
    } finally {
      setConnectingMagpie(false)
    }
  }

  return (
    <div className="onboarding-shell">
      <div className="onboarding-container">
        <div className="onboarding-header">
          <div>
            <h1>欢迎使用 Pirten Orchestrator</h1>
            <p>一次性自动安装并配置 DSH 主控台与你偏好的编程 CLI，约 1～3 分钟完成。</p>
          </div>
          <Button type="text" onClick={onSkip} style={{ color: 'var(--text-secondary)' }}>
            跳过引导
          </Button>
        </div>

        <Steps
          size="small"
          current={step}
          items={[
            { title: '环境与引擎选择' },
            { title: '自动安装与配置' },
            { title: '账号与模型（可选）' },
            { title: '准备就绪' }
          ]}
        />

        <div className="onboarding-card">
          {step === 0 && (
            <>
              <div className="runtime-strip">
                <Space size={8} wrap>
                  <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--text-secondary)' }}>
                    基础环境检测：
                  </span>
                  <Tag
                    color={
                      envCheck?.node.available
                        ? envCheck.node.meetsDshRequirement
                          ? 'green'
                          : 'orange'
                        : 'red'
                    }
                    style={{ margin: 0 }}
                  >
                    Node {envCheck?.node.available ? envCheck.node.version : '未检测到'}
                  </Tag>
                  <Tag color={envCheck?.npm.available ? 'green' : 'red'} style={{ margin: 0 }}>
                    npm {envCheck?.npm.available ? envCheck.npm.version : '未检测到'}
                  </Tag>
                  <Tag color={envCheck?.git.available ? 'green' : 'red'} style={{ margin: 0 }}>
                    Git {envCheck?.git.available ? envCheck.git.version : '未检测到'}
                  </Tag>
                  {magpieInfo?.installed && (
                    <Tag color={magpieInfo.running ? 'purple' : 'default'} style={{ margin: 0 }}>
                      Magpie {magpieInfo.running ? '运行中' : '已安装'}
                    </Tag>
                  )}
                </Space>
                <Button size="small" icon={<RefreshCw size={13} />} onClick={onRefreshEnv}>
                  重新检测
                </Button>
              </div>

              {envCheck && (!envCheck.npm.available || !envCheck.node.meetsDshRequirement) && (
                <Alert
                  type="info"
                  showIcon
                  message="未检测到 Node 24+ / npm：无需手动安装"
                  description="下一步会自动从最快的镜像源下载内置便携版 Node.js 24 LTS 到软件独立目录（不污染系统环境），然后自动完成 DSH 与编程 CLI 的安装配置。"
                />
              )}

              {/* Mirror speed test & selection */}
              <div className="runtime-strip" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <Space size={8}>
                    <Gauge size={15} color="#818cf8" />
                    <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--text)' }}>
                      下载源测速与选择
                    </span>
                    {fastestNpm && (
                      <Tag color="green" className="tabular" style={{ margin: 0 }}>
                        当前最快：{fastestNpm.name} · {fastestNpm.latencyMs}ms
                      </Tag>
                    )}
                  </Space>
                  <Button
                    size="small"
                    icon={<RefreshCw size={12} />}
                    loading={testingMirrors}
                    onClick={runMirrorTest}
                  >
                    {testingMirrors ? '测速中…' : '重新测速'}
                  </Button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <Select
                    style={{ minWidth: 300, flex: '1 1 300px' }}
                    value={registryChoice}
                    onChange={setRegistryChoice}
                    options={[
                      {
                        value: 'auto',
                        label: fastestNpm
                          ? `自动测速优选（推荐 · ${fastestNpm.name} ${fastestNpm.latencyMs}ms）`
                          : '自动测速优选（推荐 · 安装失败自动切备用源）'
                      },
                      ...(mirrorResult?.npmRegistries ?? []).map((m) => ({
                        value: m.url,
                        label: `${m.name} · ${m.ok ? `${m.latencyMs}ms` : '不可达'}`
                      })),
                      {
                        value: 'system',
                        label: '使用本机默认 npm 源（失败仍会自动切换备用源）'
                      }
                    ]}
                  />
                  <Space size={5} wrap>
                    {(mirrorResult?.npmRegistries ?? []).map((m) => (
                      <Tag
                        key={m.id}
                        color={!m.ok ? 'red' : (m.latencyMs ?? 9999) < 500 ? 'green' : 'orange'}
                        className="tabular"
                        style={{ margin: 0, fontSize: 11 }}
                      >
                        {m.id}: {m.ok ? `${m.latencyMs}ms` : '失败'}
                      </Tag>
                    ))}
                  </Space>
                </div>
              </div>

              {/* Workspace & Directory Configuration */}
              <div className="runtime-strip" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <Space size={8}>
                    <FolderOpen size={15} color="#818cf8" />
                    <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--text)' }}>
                      工作区与目录配置
                    </span>
                    <Tag color="default" style={{ margin: 0, fontSize: 11 }}>已提供默认路径 · 可随时修改</Tag>
                  </Space>
                  <Button
                    size="small"
                    type="text"
                    icon={showAdvancedDirs ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    onClick={() => setShowAdvancedDirs((v) => !v)}
                  >
                    子 Agent 目录（可选自定义）
                  </Button>
                </div>

                <div>
                  <div className="field-label" style={{ marginBottom: 4 }}>
                    主 Agent 默认工作区（DSH 调度默认工作目录）
                  </div>
                  <Space.Compact style={{ width: '100%' }}>
                    <Input
                      value={defaultWorkspaceDir}
                      onChange={(e) => setDefaultWorkspaceDir(e.target.value)}
                      placeholder={envCheck?.defaultPaths?.defaultWorkspaceDir ?? '默认 ~/pirten-workspace'}
                    />
                    <Button
                      icon={<FolderOpen size={13} />}
                      onClick={() => {
                        void window.pirtenApi.pickDirectory().then((dir) => {
                          if (dir) setDefaultWorkspaceDir(dir)
                        })
                      }}
                    >
                      选择目录
                    </Button>
                  </Space.Compact>
                </div>

                {showAdvancedDirs && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
                    <div>
                      <div className="field-label" style={{ marginBottom: 4 }}>
                        子 Agent Git Worktree 根目录
                      </div>
                      <Space.Compact style={{ width: '100%' }}>
                        <Input
                          value={worktreeBaseDir}
                          onChange={(e) => setWorktreeBaseDir(e.target.value)}
                          placeholder={envCheck?.defaultPaths?.worktreeBaseDir ?? '~/.pirten-orchestrator/worktrees'}
                        />
                        <Button
                          onClick={() => {
                            void window.pirtenApi.pickDirectory().then((dir) => {
                              if (dir) setWorktreeBaseDir(dir)
                            })
                          }}
                        >
                          选择
                        </Button>
                      </Space.Compact>
                    </div>
                    <div>
                      <div className="field-label" style={{ marginBottom: 4 }}>
                        子 Agent 隔离运行目录（留空则用默认）
                      </div>
                      <Space.Compact style={{ width: '100%' }}>
                        <Input
                          value={workersBaseDir}
                          onChange={(e) => setWorkersBaseDir(e.target.value)}
                          placeholder={envCheck?.defaultPaths?.workersBaseDir ?? '默认 <userData>/workers'}
                        />
                        <Button
                          onClick={() => {
                            void window.pirtenApi.pickDirectory().then((dir) => {
                              if (dir) setWorkersBaseDir(dir)
                            })
                          }}
                        >
                          选择
                        </Button>
                      </Space.Compact>
                    </div>
                  </div>
                )}
              </div>

              {/* Mandatory DSH */}
              <div>
                <div className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span>必装组件</span>
                  <Tag color="purple" style={{ margin: 0 }}>默认锁定</Tag>
                </div>
                <div className="cli-card required">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                    <Space size={8}>
                      <ShieldCheck size={18} color="#818cf8" />
                      <strong style={{ fontSize: 14.5 }}>DSH (DeepSeek Harness)</strong>
                      <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        @deepseek-ai/dsh
                      </span>
                    </Space>
                    <Tag color={envCheck?.dsh.available ? 'green' : 'orange'} style={{ margin: 0 }}>
                      {envCheck?.dsh.available ? `已安装 ${envCheck.dsh.version ?? ''}` : '待自动安装'}
                    </Tag>
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                    作为软件内嵌的纯净主调度工作台，运行在独立隔离目录 <span className="mono">dsh-home</span> 中，会自动注入 <span className="mono">pirten-mcp</span> 工具且绝不触碰你电脑原有的 <span className="mono">~/.dsh</span>。
                  </div>
                </div>
              </div>

              {/* Pick 1 of 3 Coding CLIs */}
              <div>
                <div className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span>选择要安装的编程 CLI（三选一，后续可在「环境与设置」随时增装或切换）</span>
                </div>
                <div className="engine-grid">
                  {CLI_CHOICES.map((item) => {
                    const info = envCheck?.adapters.find((a) => a.type === item.type)
                    const selected = selectedCli === item.type
                    return (
                      <button
                        key={item.type}
                        type="button"
                        className={`engine-card ${selected ? 'selected' : ''}`}
                        onClick={() => {
                          setSelectedCli(item.type)
                          setCliPickedByUser(true)
                        }}
                      >
                        <div className="engine-card-title">
                          <Space size={6}>
                            <span>{item.name}</span>
                            {item.badge && (
                              <Tag color="blue" style={{ margin: 0, fontSize: 10.5, lineHeight: '17px' }}>
                                {item.badge}
                              </Tag>
                            )}
                          </Space>
                          {selected ? (
                            <CheckCircle2 size={16} color="#818cf8" />
                          ) : (
                            <Circle size={16} color="#52525b" />
                          )}
                        </div>
                        <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {item.pkg}
                        </div>
                        <div className="engine-card-desc">{item.desc}</div>
                        <div style={{ marginTop: 'auto', paddingTop: 4 }}>
                          <Tag color={info?.available ? 'green' : 'default'} style={{ margin: 0 }}>
                            {info?.available ? `已安装 ${info.version ?? ''}` : '未安装 · 将自动安装'}
                          </Tag>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="onboarding-footer">
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  已选定：DSH + <strong style={{ color: 'var(--text)' }}>{selectedCliMeta.name}</strong>
                </span>
                <Button type="primary" size="large" onClick={() => setStep(1)}>
                  下一步：自动安装与配置 <ArrowRight size={15} />
                </Button>
              </div>
            </>
          )}

          {step === 1 && (
            <>
              <div>
                <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>
                  一键自动安装与环境配置
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  点击下方按钮后，将依次自动安装缺失组件、写入默认 CLI 与路径配置，并启动隔离 DSH 工作区。
                </div>
              </div>

              <div className="setup-step-list">
                <div className={`setup-step-row ${nodeReady && stepStatuses.node === 'pending' ? 'done' : stepStatuses.node}`}>
                  <Space size={10}>
                    {renderStatusIcon(nodeReady && stepStatuses.node === 'pending' ? 'done' : stepStatuses.node)}
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 500 }}>1. 准备 Node.js 24 LTS 与 npm</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {nodeReady
                          ? `已就绪 ${setupResult?.nodeVersion ?? envCheck?.node.version ?? ''}${envCheck?.node.managed ? '（内置便携版）' : ''}`
                          : '未检测到 Node 24+ / npm，将自动测速下载内置便携版（不污染系统）'}
                      </div>
                    </div>
                  </Space>
                  <Tag color={nodeReady ? 'green' : 'default'} style={{ margin: 0 }}>
                    {nodeReady ? '就绪' : '将自动准备'}
                  </Tag>
                </div>

                <div className={`setup-step-row ${envCheck?.dsh.available && stepStatuses.dsh === 'pending' ? 'done' : stepStatuses.dsh}`}>
                  <Space size={10}>
                    {renderStatusIcon(envCheck?.dsh.available && stepStatuses.dsh === 'pending' ? 'done' : stepStatuses.dsh)}
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 500 }}>2. 安装 / 验证 DSH（@deepseek-ai/dsh）</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {setupResult?.dshPath || envCheck?.dsh.path || '自动按最快镜像源安装，失败自动切换备用源'}
                      </div>
                    </div>
                  </Space>
                  <Tag color={dshReady ? 'green' : 'default'} style={{ margin: 0 }}>
                    {dshReady ? `就绪 ${setupResult?.dshVersion ?? envCheck?.dsh.version ?? ''}` : '待处理'}
                  </Tag>
                </div>

                <div className={`setup-step-row ${selectedCliEnv?.available && stepStatuses.cli === 'pending' ? 'done' : stepStatuses.cli}`}>
                  <Space size={10}>
                    {renderStatusIcon(selectedCliEnv?.available && stepStatuses.cli === 'pending' ? 'done' : stepStatuses.cli)}
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 500 }}>
                        3. 安装 / 验证 {selectedCliMeta.name}（{selectedCliMeta.pkg}）
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {setupResult?.cliPath || selectedCliEnv?.path || '自动按最快镜像源安装，失败自动切换备用源'}
                      </div>
                    </div>
                  </Space>
                  <Tag color={cliReady ? 'green' : 'default'} style={{ margin: 0 }}>
                    {cliReady ? `就绪 ${setupResult?.cliVersion ?? selectedCliEnv?.version ?? ''}` : '待处理'}
                  </Tag>
                </div>

                <div className={`setup-step-row ${stepStatuses.config}`}>
                  <Space size={10}>
                    {renderStatusIcon(stepStatuses.config)}
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 500 }}>4. 自动配置默认 CLI 与可执行路径</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        写入默认编程 CLI 为 {selectedCliMeta.name}，免去桌面端 PATH 丢失问题
                      </div>
                    </div>
                  </Space>
                  <Tag color={stepStatuses.config === 'done' ? 'green' : 'default'} style={{ margin: 0 }}>
                    {stepStatuses.config === 'done' ? '已配置' : '待处理'}
                  </Tag>
                </div>

                <div className={`setup-step-row ${dshState.status === 'running' && stepStatuses.startDsh === 'pending' ? 'done' : stepStatuses.startDsh}`}>
                  <Space size={10}>
                    {renderStatusIcon(dshState.status === 'running' && stepStatuses.startDsh === 'pending' ? 'done' : stepStatuses.startDsh)}
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 500 }}>5. 初始化隔离 DSH 工作区并挂载 pirten-mcp</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {dshState.status === 'running'
                          ? `运行中 · MCP 端口 :${dshState.mcpPort ?? '-'}`
                          : setupResult?.dshInitializedOnly
                            ? '隔离目录与 pirten-mcp 已初始化，配置调度模型后将自动启动'
                            : '生成纯净 pirten-overlay.yml 与 AGENTS.md 并自动启动'}
                      </div>
                    </div>
                  </Space>
                  <Tag
                    color={
                      dshState.status === 'running' || setupResult?.dshStarted
                        ? 'green'
                        : setupResult?.dshInitializedOnly
                          ? 'blue'
                          : 'default'
                    }
                    style={{ margin: 0 }}
                  >
                    {dshState.status === 'running' || setupResult?.dshStarted
                      ? '运行中'
                      : setupResult?.dshInitializedOnly
                        ? '已初始化'
                        : '待处理'}
                  </Tag>
                </div>
              </div>

              {setupError && (
                <Alert
                  type="error"
                  showIcon
                  message="自动安装未完成"
                  description={setupError}
                />
              )}

              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                  <Space size={6} style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    <Terminal size={13} />
                    <span>实时安装与配置日志</span>
                  </Space>
                  {installLogs && (
                    <Button size="small" type="text" onClick={onClearLogs}>
                      清空日志
                    </Button>
                  )}
                </div>
                <pre ref={logRef} className="diff-box" style={{ height: 150, overflowY: 'auto' }}>
                  {installLogs || '点击「开始一键自动安装与配置」查看实时输出…'}
                </pre>
              </div>

              <div className="onboarding-footer">
                <Button icon={<ArrowLeft size={14} />} disabled={runningSetup} onClick={() => setStep(0)}>
                  上一步
                </Button>
                <Space size="small">
                  <Button
                    type={setupResult?.ok ? 'default' : 'primary'}
                    size="large"
                    icon={setupResult?.ok ? <RefreshCw size={14} /> : <Rocket size={15} />}
                    loading={runningSetup}
                    onClick={() => void handleRunAutoSetup()}
                  >
                    {runningSetup
                      ? '正在自动安装与配置…'
                      : setupResult?.ok
                        ? '重新校验与配置'
                        : setupError
                          ? '重试一键安装与配置'
                          : '开始一键自动安装与配置'}
                  </Button>
                  {(setupResult?.ok || allCoreReady) && (
                    <Button type="primary" size="large" onClick={() => setStep(2)}>
                      下一步 <ArrowRight size={15} />
                    </Button>
                  )}
                </Space>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div>
                <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>
                  接入账号与调度模型（可选）
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  你也可以先跳过此步，进入主界面后再从左侧「多账号池」和「调度 Agent」中完成接入。
                </div>
              </div>

              <Alert
                type="info"
                showIcon
                message="新手必看：两套配置分工不同"
                description="「Pirten 多账号池」负责免费写代码（官方 CLI 干活主力）；「调度 Agent」负责拆任务与验收 Diff（指挥大脑，请配置你自己的 API 或 Magpie 里非 pirten-* 的模型）。"
              />

              <div className="summary-grid">
                <div className="summary-item" style={{ gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Space size={8}>
                      <KeyRound size={17} color="#818cf8" />
                      <strong style={{ fontSize: 13.5 }}>Pirten 多账号池</strong>
                    </Space>
                    <Tag color={accounts.length > 0 ? 'green' : 'default'} style={{ margin: 0 }}>
                      {accounts.length > 0 ? `已接入 ${accounts.length} 个` : '未接入'}
                    </Tag>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    软件内原生登录或注册 Pirten 账号，自动获取完整 API Key、通过率与并发护栏策略。
                  </div>
                  <Space size="small" style={{ marginTop: 'auto', paddingTop: 4 }}>
                    <Button
                      size="small"
                      type="primary"
                      onClick={() => {
                        setAuthMode('login')
                        setAuthOpen(true)
                      }}
                    >
                      登录并同步
                    </Button>
                    <Button
                      size="small"
                      onClick={() => {
                        setAuthMode('register')
                        setAuthOpen(true)
                      }}
                    >
                      注册新账号
                    </Button>
                  </Space>
                </div>

                <div className="summary-item" style={{ gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Space size={8}>
                      <Bot size={17} color="#818cf8" />
                      <strong style={{ fontSize: 13.5 }}>调度 Agent（决策模型）</strong>
                    </Space>
                    <Tag color={supervisorProfiles.length > 0 ? 'green' : 'default'} style={{ margin: 0 }}>
                      {supervisorProfiles.length > 0 ? `已配置 ${supervisorProfiles.length} 个` : '未配置'}
                    </Tag>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    {magpieInfo?.running
                      ? `检测到本机 Magpie 正在运行（${magpieInfo.models.length} 个可用模型），可一键免密接入。`
                      : '支持 OpenAI 兼容、Anthropic 或本地网关（如 Ollama / Magpie）作为隔离 DSH 的决策模型。'}
                  </div>
                  <Space size="small" style={{ marginTop: 'auto', paddingTop: 4 }}>
                    {magpieInfo?.running && supervisorProfiles.length === 0 && (
                      <Button
                        size="small"
                        type="primary"
                        icon={<Sparkles size={13} />}
                        loading={connectingMagpie}
                        onClick={() => void handleQuickAddMagpie()}
                      >
                        一键接入 Magpie
                      </Button>
                    )}
                    <Button size="small" onClick={onOpenSupervisorTab}>
                      进入调度配置
                    </Button>
                  </Space>
                </div>
              </div>

              <div className="onboarding-footer">
                <Button icon={<ArrowLeft size={14} />} onClick={() => setStep(1)}>
                  上一步
                </Button>
                <Space size="small">
                  <Button onClick={() => setStep(3)}>稍后配置，下一步</Button>
                  <Button type="primary" size="large" onClick={() => setStep(3)}>
                    下一步 <ArrowRight size={15} />
                  </Button>
                </Space>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <Space size={10}>
                  <CheckCircle2 size={24} color="#22c55e" />
                  <div style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-0.02em' }}>
                    一切就绪
                  </div>
                </Space>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  你的隔离 DSH 工作台与编程 CLI 已准备完成，随时可在工作台下发开发目标。
                </div>
              </div>

              <div className="summary-grid">
                <div className="summary-item">
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>DSH 主控工作台（必装）</span>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <strong className="tabular">{dshReady ? `已就绪 ${setupResult?.dshVersion ?? envCheck?.dsh.version ?? ''}` : '待安装'}</strong>
                    <Tag color={dshState.status === 'running' ? 'green' : 'orange'} style={{ margin: 0 }}>
                      {dshState.status === 'running' ? `MCP :${dshState.mcpPort ?? '-'}` : dshState.status}
                    </Tag>
                  </div>
                </div>
                <div className="summary-item">
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>默认编程 CLI</span>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <strong>{selectedCliMeta.name}</strong>
                    <Tag color={cliReady ? 'green' : 'orange'} style={{ margin: 0 }}>
                      {cliReady ? `已就绪 ${setupResult?.cliVersion ?? selectedCliEnv?.version ?? ''}` : '待安装'}
                    </Tag>
                  </div>
                </div>
                <div className="summary-item">
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Pirten 多账号池</span>
                  <strong className="tabular">{accounts.length > 0 ? `${accounts.length} 个账号已接入` : '尚未接入（可稍后添加）'}</strong>
                </div>
                <div className="summary-item">
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>调度 Agent 决策模型</span>
                  <strong className="tabular">{supervisorProfiles.length > 0 ? `${supervisorProfiles.length} 个配置已保存` : '默认自动检测'}</strong>
                </div>
              </div>

              <div className="onboarding-footer">
                <Button icon={<ArrowLeft size={14} />} onClick={() => setStep(2)}>
                  上一步
                </Button>
                <Button type="primary" size="large" icon={<Rocket size={15} />} onClick={onComplete}>
                  进入 Pirten 工作台
                </Button>
              </div>
            </>
          )}
        </div>
      </div>

      <PirtenAuthDrawer
        open={authOpen}
        initialMode={authMode}
        onClose={() => setAuthOpen(false)}
        onSuccess={(note) => message.success(note)}
      />
    </div>
  )
}
