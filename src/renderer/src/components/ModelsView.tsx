import React, { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Empty, Segmented, Select, Space, Tag, Tooltip, message } from 'antd'
import { CheckCircle2, Cpu, Download, RefreshCw, Zap } from 'lucide-react'
import { resolveModelRouting } from '@shared/pirten-rules'
import type {
  AccountRecord,
  AppSettings,
  EnvironmentCheckResult,
  InstallTarget,
  PirtenModelStatusItem,
  PirtenModelStatusSnapshot
} from '@shared/types'

interface ModelsViewProps {
  accounts: AccountRecord[]
  settings: AppSettings
  envCheck: EnvironmentCheckResult | null
  installingCli: InstallTarget | null
  onInstallCli: (target: InstallTarget) => void
  onRefresh: () => void
}

function formatStatusBadge(status: string): { label: string; color: string } {
  if (status === 'healthy') return { label: '正常', color: 'success' }
  if (status === 'unstable') return { label: '波动', color: 'warning' }
  if (status === 'down' || status === 'offline') return { label: '不可用', color: 'error' }
  return { label: status || '未知', color: 'default' }
}

function formatPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  return `${(value * 100).toFixed(1)}%`
}

function renderTrendBars(model: PirtenModelStatusItem) {
  const recent = model.trend.slice(-20)
  if (recent.length === 0) return null
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 22 }}>
      {recent.map((pt, i) => {
        const hasSample = pt.samples > 0 && pt.value !== null
        const degraded = hasSample ? pt.value! : 0
        const healthyRatio = Math.max(0.15, 1 - degraded)
        const color = !hasSample
          ? 'rgba(255,255,255,0.08)'
          : degraded > 0.35
            ? '#f59e0b'
            : degraded > 0.1
              ? '#eab308'
              : '#22c55e'
        const label = pt.at ? new Date(pt.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : ''
        return (
          <Tooltip
            key={`${model.name}-${pt.at || i}`}
            title={
              hasSample
                ? `${label} · 降智率 ${(degraded * 100).toFixed(1)}% · ${pt.samples} 次`
                : `${label} · 暂无样本`
            }
          >
            <div
              style={{
                flex: 1,
                height: hasSample ? `${Math.round(healthyRatio * 100)}%` : '22%',
                minHeight: 4,
                borderRadius: 2,
                background: color,
                transition: 'height 0.2s ease'
              }}
            />
          </Tooltip>
        )
      })}
    </div>
  )
}

export const ModelsView: React.FC<ModelsViewProps> = ({
  accounts,
  settings,
  envCheck,
  installingCli,
  onInstallCli,
  onRefresh
}) => {
  const [snapshot, setSnapshot] = useState<PirtenModelStatusSnapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savingModel, setSavingModel] = useState<string | null>(null)

  const loadModels = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await window.pirtenApi.getPirtenModelStatus()
      setSnapshot(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadModels()
    const timer = setInterval(() => {
      void loadModels()
    }, 30_000)
    return () => clearInterval(timer)
  }, [loadModels])

  const codexInstalled = Boolean(envCheck?.adapters.find((a) => a.type === 'codex')?.available)
  const claudeInstalled = Boolean(envCheck?.adapters.find((a) => a.type === 'claude-code')?.available)
  const opencodeInstalled = Boolean(envCheck?.adapters.find((a) => a.type === 'opencode')?.available)
  const geminiCliInstalled = Boolean(envCheck?.adapters.find((a) => a.type === 'gemini-cli')?.available)
  const geminiPref: 'gemini-cli' | 'opencode' | 'claude-code' =
    settings.geminiCliPreference ?? 'gemini-cli'
  const openaiPref: 'codex' | 'opencode' | 'claude-code' =
    settings.defaultCliType === 'opencode'
      ? 'opencode'
      : settings.defaultCliType === 'claude-code'
        ? 'claude-code'
        : 'codex'
  const isCliInstalled = (cli: 'codex' | 'opencode' | 'claude-code' | 'gemini-cli') => {
    if (cli === 'codex') return codexInstalled
    if (cli === 'claude-code') return claudeInstalled
    if (cli === 'opencode') return opencodeInstalled
    return geminiCliInstalled
  }
  const cliDisplayLabel = (cli: 'codex' | 'opencode' | 'claude-code' | 'gemini-cli') => {
    if (cli === 'codex') return 'Codex CLI'
    if (cli === 'claude-code') return 'Claude Code'
    if (cli === 'opencode') return 'OpenCode'
    return 'Gemini CLI'
  }
  const selectedGeminiInstalled = isCliInstalled(geminiPref)
  const selectedOpenAiInstalled = isCliInstalled(openaiPref)
  const activeAccounts = accounts.filter((a) => a.enabled)
  const geminiKeyReadyCount = activeAccounts.filter((a) => a.hasGeminiKey).length
  const currentDefault = settings.defaultWorkerModel || 'gpt-6.3-astra'
  const currentRouting = resolveModelRouting(currentDefault, openaiPref, geminiPref)
  const currentActiveCli: 'codex' | 'gemini-cli' | 'opencode' | 'claude-code' =
    currentRouting.requiredGroup === 'gemini' ? geminiPref : openaiPref
  const currentActiveCliLabel = cliDisplayLabel(currentActiveCli)
  const currentActiveCliInstalled = isCliInstalled(currentActiveCli)

  const selectGeminiClient = async (pref: 'gemini-cli' | 'opencode' | 'claude-code') => {
    await window.pirtenApi.updateSettings({ geminiCliPreference: pref })
    onRefresh()
    message.success(
      pref === 'gemini-cli'
        ? '已切换 Gemini 默认客户端为官方 Gemini CLI（工具调用更稳）'
        : pref === 'claude-code'
          ? '已切换 Gemini 默认客户端为 Claude Code（经 Magpie 自动转换协议）'
          : '已切换 Gemini 默认客户端为 OpenCode（/v1beta）'
    )
  }

  const selectOpenAiClient = async (pref: 'codex' | 'opencode' | 'claude-code') => {
    await window.pirtenApi.updateSettings({ defaultCliType: pref })
    onRefresh()
    message.success(
      pref === 'codex'
        ? '已切换 GPT 默认客户端为 Codex CLI（Responses /v1）'
        : pref === 'claude-code'
          ? '已切换 GPT 默认客户端为 Claude Code（经 Magpie 自动转换协议）'
          : '已切换 GPT 默认客户端为 OpenCode（/v1）'
    )
  }

  const selectDefaultModel = async (modelName: string) => {
    setSavingModel(modelName)
    try {
      const routing = resolveModelRouting(modelName, settings.defaultCliType, geminiPref)
      await window.pirtenApi.updateSettings({ defaultWorkerModel: routing.cleanModel })
      onRefresh()
      message.success(
        routing.requiredGroup === 'gemini'
          ? `已切换默认模型为 ${routing.cleanModel}（将自动使用 ${geminiPref === 'gemini-cli' ? 'Gemini CLI' : 'OpenCode'} + ${routing.protocolLabel}）`
          : `已切换默认模型为 ${routing.cleanModel}（自动匹配 ${routing.protocolLabel}）`
      )
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingModel(null)
    }
  }

  return (
    <div className="page-scroll">
      <div className="page-head">
        <div>
          <h1>可用模型</h1>
          <p>
            实时同步 Pirten 可用模型状态与速度，点击设为默认子 Agent 模型。
            系统会根据模型自动选择合规客户端与协议（无需手动改请求头）。
          </p>
        </div>
        <Space size="small">
          {snapshot?.updatedAt && (
            <span className="tabular" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              更新于 {new Date(snapshot.updatedAt).toLocaleTimeString('zh-CN')}
            </span>
          )}
          <Button icon={<RefreshCw size={14} />} loading={loading} onClick={() => void loadModels()}>
            刷新模型状态
          </Button>
        </Space>
      </div>

      {!currentActiveCliInstalled && (
        <Alert
          type="warning"
          showIcon
          title={`当前默认模型（${currentDefault}）使用的 ${currentActiveCliLabel} 尚未安装`}
          description={
            currentRouting.requiredGroup === 'gemini'
              ? 'Pirten 的 Gemini 4 Neon 仅限官方 Gemini CLI 或 OpenCode 通过 /v1beta 协议调用，不支持 Codex CLI。'
              : '该模型需要 Codex CLI 或 OpenCode 通过 OpenAI Responses /v1 协议调用，点击右侧按钮可一键安装并查看日志。'
          }
          action={
            <Button
              type="primary"
              size="small"
              icon={<Download size={13} />}
              loading={installingCli === currentActiveCli}
              onClick={() => onInstallCli(currentActiveCli)}
            >
              一键安装 {currentActiveCliLabel}
            </Button>
          }
        />
      )}

      {error && (
        <Alert type="error" showIcon title="拉取可用模型状态失败" description={error} />
      )}

      <div
        className="panel-surface"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          padding: '12px 16px'
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <strong style={{ fontSize: 13.5 }}>默认思考强度</strong>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            新建子 Agent 任务默认使用的推理强度，与模型搭配生效
          </span>
        </div>
        <Select
          style={{ minWidth: 160 }}
          value={settings.defaultReasoningEffort ?? 'high'}
          onChange={(v) => {
            void window.pirtenApi
              .updateSettings({ defaultReasoningEffort: v })
              .then(() => {
                onRefresh()
                message.success(`默认思考强度已设为 ${v}`)
              })
              .catch((err) => message.error(err instanceof Error ? err.message : String(err)))
          }}
          options={[
            { value: 'low', label: 'low（快速）' },
            { value: 'medium', label: 'medium（均衡）' },
            { value: 'high', label: 'high（推荐）' },
            { value: 'xhigh', label: 'xhigh（深度）' },
            { value: 'persistent', label: 'persistent（持续）' }
          ]}
        />
      </div>

      {!snapshot && !error ? (
        <div className="panel-surface" style={{ padding: 48, textAlign: 'center', color: 'var(--text-muted)' }}>
          正在同步 Pirten 可用模型面板…
        </div>
      ) : snapshot && snapshot.models.length === 0 ? (
        <div className="panel-surface">
          <Empty description="当前未获取到可用模型列表" />
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(330px, 1fr))', gap: 14 }}>
          {(snapshot?.models ?? []).map((model) => {
            const badge = formatStatusBadge(model.status)
            const routing = resolveModelRouting(model.name, settings.defaultCliType, geminiPref)
            const isSelected = currentDefault === model.name
            const isGemini = routing.requiredGroup === 'gemini'

            return (
              <div
                key={model.name}
                className="panel-surface"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                  borderColor: isSelected ? 'var(--accent-border)' : undefined,
                  background: isSelected
                    ? 'linear-gradient(180deg, rgba(99, 102, 241, 0.08) 0%, var(--bg-surface) 100%)'
                    : undefined
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ minWidth: 0 }}>
                    <Space size={6} wrap>
                      <Cpu size={15} color={isSelected ? '#818cf8' : '#94a3b8'} />
                      <strong className="mono" style={{ fontSize: 14.5 }}>
                        {model.name}
                      </strong>
                    </Space>
                    <div
                      style={{
                        fontSize: 11.5,
                        color: 'var(--text-muted)',
                        marginTop: 5,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                        lineHeight: 1.45
                      }}
                    >
                      <div>
                        自动协议：<span style={{ color: 'var(--text-secondary)' }}>{routing.protocolLabel}</span>
                      </div>
                      <div>
                        支持客户端：<span style={{ color: 'var(--text-secondary)' }}>{routing.allowedClientsLabel}</span>
                      </div>
                    </div>
                  </div>
                  <Space size={4}>
                    {isSelected && (
                      <Tag color="purple" style={{ margin: 0 }}>
                        当前默认
                      </Tag>
                    )}
                    <Tag color={badge.color} style={{ margin: 0 }}>
                      {badge.label}
                    </Tag>
                  </Space>
                </div>

                <div className="worker-metrics-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
                  <div className="worker-metric-cell">
                    <span className="worker-metric-label">输出速度</span>
                    <span className="worker-metric-value" style={{ color: '#34d399' }}>
                      <Zap size={11} />
                      {model.speed !== null ? `${model.speed.toFixed(1)} tok/s` : '—'}
                    </span>
                  </div>
                  <div className="worker-metric-cell">
                    <span className="worker-metric-label">首字延迟 TTFT</span>
                    <span className="worker-metric-value">
                      {model.ttftMs !== null ? `${Math.round(model.ttftMs)} ms` : '—'}
                    </span>
                  </div>
                  <div className="worker-metric-cell">
                    <span className="worker-metric-label">缓存命中率</span>
                    <span className="worker-metric-value">{formatPct(model.cacheHit)}</span>
                  </div>
                  <div className="worker-metric-cell">
                    <span className="worker-metric-label">近 1h 正常率（样本）</span>
                    <span className="worker-metric-value">
                      {formatPct(model.normal1h)} · {model.samples.toLocaleString()}
                    </span>
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginBottom: 4, display: 'flex', justifyContent: 'space-between' }}>
                    <span>近 1 小时稳定性趋势</span>
                    {isGemini ? (
                      <span style={{ color: geminiKeyReadyCount > 0 ? '#4ade80' : '#fbbf24' }}>
                        Gemini 密钥 {geminiKeyReadyCount}/{activeAccounts.length} 账号已同步
                      </span>
                    ) : (
                      <span>OpenAI 密钥 {activeAccounts.length} 账号就绪</span>
                    )}
                  </div>
                  {renderTrendBars(model)}
                </div>

                {isGemini ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>调用客户端（Gemini）</span>
                      {!selectedGeminiInstalled && (
                        <Button
                          size="small"
                          type="link"
                          style={{ padding: 0, height: 'auto', fontSize: 11 }}
                          loading={installingCli === geminiPref}
                          onClick={() => onInstallCli(geminiPref)}
                        >
                          一键安装 {cliDisplayLabel(geminiPref)}
                        </Button>
                      )}
                    </div>
                    <Segmented
                      block
                      size="small"
                      value={geminiPref}
                      onChange={(val) =>
                        void selectGeminiClient(val as 'gemini-cli' | 'opencode' | 'claude-code')
                      }
                      options={[
                        {
                          value: 'gemini-cli',
                          label: `Gemini CLI${geminiCliInstalled ? '' : '（未装）'}`
                        },
                        {
                          value: 'opencode',
                          label: `OpenCode${opencodeInstalled ? '' : '（未装）'}`
                        },
                        {
                          value: 'claude-code',
                          label: `Claude Code${claudeInstalled ? '' : '（未装）'}`
                        }
                      ]}
                    />
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>调用客户端（OpenAI / GPT）</span>
                      {!selectedOpenAiInstalled && (
                        <Button
                          size="small"
                          type="link"
                          style={{ padding: 0, height: 'auto', fontSize: 11 }}
                          loading={installingCli === openaiPref}
                          onClick={() => onInstallCli(openaiPref)}
                        >
                          一键安装 {cliDisplayLabel(openaiPref)}
                        </Button>
                      )}
                    </div>
                    <Segmented
                      block
                      size="small"
                      value={openaiPref}
                      onChange={(val) =>
                        void selectOpenAiClient(val as 'codex' | 'opencode' | 'claude-code')
                      }
                      options={[
                        {
                          value: 'codex',
                          label: `Codex CLI${codexInstalled ? '' : '（未装）'}`
                        },
                        {
                          value: 'opencode',
                          label: `OpenCode${opencodeInstalled ? '' : '（未装）'}`
                        },
                        {
                          value: 'claude-code',
                          label: `Claude Code${claudeInstalled ? '' : '（未装）'}`
                        }
                      ]}
                    />
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 'auto' }}>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {isGemini
                      ? `调用客户端：${cliDisplayLabel(geminiPref)}${geminiPref === 'claude-code' ? '（经 Magpie）' : ' (/v1beta)'}`
                      : `调用客户端：${cliDisplayLabel(openaiPref)}${openaiPref === 'claude-code' ? '（经 Magpie）' : ' (/v1)'}`}
                  </span>
                  <Button
                    size="small"
                    type={isSelected ? 'default' : 'primary'}
                    icon={isSelected ? <CheckCircle2 size={12} /> : undefined}
                    loading={savingModel === model.name}
                    disabled={isSelected}
                    onClick={() => void selectDefaultModel(model.name)}
                  >
                    {isSelected ? '使用中' : '设为默认'}
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <div className="panel-surface" style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
        <strong style={{ color: 'var(--text)', display: 'block', marginBottom: 4 }}>
          自动协议与客户端适配说明（无需手动修改请求头）
        </strong>
        <div>• <strong>gemini-4-neon-high</strong> 支持 <strong>Gemini CLI / OpenCode / Claude Code</strong> 三选一（前两者直连 <code>/v1beta</code>，Claude Code 经 Magpie <code>pirten-N-gemini</code> 自动转换协议）。</div>
        <div>• 选择 <strong>gpt-6.3-astra / gpt-6.2-sol</strong> 时，支持 <strong>Codex CLI / OpenCode / Claude Code</strong> 三选一（Claude Code 经 Magpie <code>pirten-N</code> 自动转换协议）。</div>
      </div>
    </div>
  )
}
