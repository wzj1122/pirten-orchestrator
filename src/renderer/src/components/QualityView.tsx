import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, Button, Empty, Segmented, Select, Space, Switch, Tag, Tooltip, message } from 'antd'
import { CheckCircle2, Clock, RefreshCw, ShieldAlert, Wrench } from 'lucide-react'
import type {
  AccountRecord,
  AppSettings,
  PirtenQualityDetails,
  PirtenQualitySessionItem
} from '@shared/types'

interface QualityViewProps {
  accounts: AccountRecord[]
  settings: AppSettings
  onRefresh: () => void
}

function calcNeededForRate(passed: number, judged: number, targetPct: number): number {
  const t = targetPct / 100
  if (judged === 0 || passed / judged >= t) return 0
  return Math.max(0, Math.ceil((t * judged - passed) / (1 - t)))
}

function formatRemaining(coolingUntilMs: number | null): string {
  if (!coolingUntilMs) return '24h 冷静期内'
  const diff = coolingUntilMs - Date.now()
  if (diff <= 0) return '已过冷静期'
  const hours = Math.floor(diff / 3600_000)
  const mins = Math.floor((diff % 3600_000) / 60_000)
  return hours > 0 ? `剩余 ${hours}h ${mins}m` : `剩余 ${mins}m`
}

export const QualityView: React.FC<QualityViewProps> = ({ accounts, settings, onRefresh }) => {
  const linkedAccounts = useMemo(() => accounts.filter((a) => a.hasWebAuth), [accounts])
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(
    linkedAccounts[0]?.id ?? null
  )
  const [details, setDetails] = useState<PirtenQualityDetails | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const loadingRef = React.useRef(false)
  const errorRef = React.useRef<string | null>(null)
  errorRef.current = error
  const [filter, setFilter] = useState<'all' | 'pending' | 'rescuable' | 'pass' | 'fail'>('all')
  const [rescuingId, setRescuingId] = useState<string | null>(null)

  useEffect(() => {
    if (!selectedAccountId && linkedAccounts.length > 0) {
      setSelectedAccountId(linkedAccounts[0].id)
    }
  }, [linkedAccounts, selectedAccountId])

  const loadDetails = useCallback(async (accId: string | null) => {
    if (!accId || loadingRef.current) return
    loadingRef.current = true
    setLoading(true)
    setError(null)
    try {
      const res = await window.pirtenApi.getPirtenQualityDetails(accId)
      setDetails(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      loadingRef.current = false
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadDetails(selectedAccountId)
    if (!selectedAccountId) return
    const timer = setInterval(() => {
      if (document.hidden || loadingRef.current) return
      if (errorRef.current && /429|频率限制/.test(errorRef.current)) return
      void loadDetails(selectedAccountId)
    }, 60_000)
    return () => clearInterval(timer)
  }, [selectedAccountId, loadDetails])

  const handleRescue = async (item: PirtenQualitySessionItem) => {
    if (!selectedAccountId || !item.matchedExternalSessionId) return
    setRescuingId(item.id)
    try {
      const res = await window.pirtenApi.rescuePirtenSession({
        accountId: selectedAccountId,
        taskId: item.matchedTaskId ?? undefined,
        externalSessionId: item.matchedExternalSessionId
      })
      if (res.ok) {
        message.success(res.message)
        onRefresh()
        await loadDetails(selectedAccountId)
      } else {
        message.error(res.message)
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err))
    } finally {
      setRescuingId(null)
    }
  }

  const visibleSessions = useMemo(() => {
    const list = details?.sessions ?? []
    if (filter === 'pending') return list.filter((s) => s.verdict === 'pending' || s.verdict === 'in_progress')
    if (filter === 'rescuable') return list.filter((s) => s.canRescue)
    if (filter === 'pass') return list.filter((s) => s.verdict === 'pass')
    if (filter === 'fail') return list.filter((s) => s.verdict === 'fail')
    return list
  }, [details, filter])

  const pendingCount = (details?.sessions ?? []).filter(
    (s) => s.verdict === 'pending' || s.verdict === 'in_progress'
  ).length
  const rescuableCount = (details?.sessions ?? []).filter((s) => s.canRescue).length
  const need90 = details ? calcNeededForRate(details.passed, details.judged, 90) : 0
  const need95 = details ? calcNeededForRate(details.passed, details.judged, 95) : 0

  return (
    <div className="page-scroll">
      <div className="page-head">
        <div>
          <h1>质量与补救</h1>
          <p>实时查看各账号 Pirten 判卷明细与未通过原因；凡在 24 小时冷静期内且可关联本地原会话的未通过记录，支持一键补救</p>
        </div>
        <Space size="small" wrap>
          <Select
            style={{ minWidth: 220 }}
            value={selectedAccountId ?? undefined}
            placeholder="选择已绑定账号"
            onChange={(v) => setSelectedAccountId(v)}
            options={linkedAccounts.map((a) => ({
              value: a.id,
              label: `${a.name} (${a.passRate}%)`
            }))}
          />
          <Tooltip title="同步账号时若发现 24h 冷静期内因轮数不足未通过且存在本地原会话，自动发起一轮评审补救">
            <Space size={6} style={{ padding: '0 8px' }}>
              <Switch
                size="small"
                checked={Boolean(settings.autoRescueCoolingFailures)}
                onChange={(checked) => {
                  void window.pirtenApi.updateSettings({ autoRescueCoolingFailures: checked }).then(() => {
                    onRefresh()
                    message.success(checked ? '已开启 24h 冷静期自动补救' : '已关闭自动补救（保留手动一键补救）')
                  })
                }}
              />
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>自动补救</span>
            </Space>
          </Tooltip>
          <Button
            icon={<RefreshCw size={14} />}
            loading={loading}
            onClick={() => void loadDetails(selectedAccountId)}
          >
            刷新明细
          </Button>
        </Space>
      </div>

      {linkedAccounts.length === 0 ? (
        <div className="panel-surface">
          <Empty description="暂无已绑定网页会话的 Pirten 账号，请先到「多账号池」登录并同步。" />
        </div>
      ) : error ? (
        <Alert type="error" showIcon title="拉取质量与判卷明细失败" description={error} />
      ) : !details ? (
        <div className="panel-surface" style={{ padding: 48, textAlign: 'center', color: 'var(--text-muted)' }}>
          正在读取判卷明细…
        </div>
      ) : (
        <>
          {details.suspendWarning && (
            <Alert type="warning" showIcon icon={<ShieldAlert size={16} />} title={details.suspendWarning} />
          )}

          {/* Summary Telemetry */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
            <div className="panel-surface" style={{ padding: 14 }}>
              <div className="worker-metric-label">通过率</div>
              <div className="mono" style={{ fontSize: 22, fontWeight: 600, color: details.passRatePct >= 90 ? '#4ade80' : details.passRatePct >= 75 ? '#fbbf24' : '#f87171' }}>
                {details.passRatePct.toFixed(1)}%
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                合格 {details.passed} / 已判 {details.judged}（未通过 {details.failed}）
              </div>
            </div>
            <div className="panel-surface" style={{ padding: 14 }}>
              <div className="worker-metric-label">并发上限 / 进行中</div>
              <div className="mono" style={{ fontSize: 22, fontWeight: 600 }}>
                {details.concurrency} <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>/ 32</span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                进行中 {details.inProgress} 条 · 可补救 {rescuableCount} 条
              </div>
            </div>
            <div className="panel-surface" style={{ padding: 14 }}>
              <div className="worker-metric-label">提分进度估算</div>
              <div style={{ fontSize: 13, fontWeight: 500, marginTop: 6 }}>
                {need90 === 0 ? (
                  <span style={{ color: '#4ade80' }}>已达 90% 升档线</span>
                ) : (
                  <span>距 90% 需再过 <strong className="mono">{need90}</strong> 条</span>
                )}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                {need95 === 0 ? '已达 95% 无限额度率' : `距 95% 需再过 ${need95} 条`}
              </div>
            </div>
            <div className="panel-surface" style={{ padding: 14 }}>
              <div className="worker-metric-label">未通过原因</div>
              {details.failureReasons.length === 0 ? (
                <div style={{ fontSize: 12.5, color: '#4ade80', marginTop: 6 }}>暂无未通过记录</div>
              ) : (
                <Space size={[4, 4]} wrap style={{ marginTop: 6 }}>
                  {details.failureReasons.map((r) => (
                    <Tooltip key={r.code || r.label} title={r.hint}>
                      <Tag color="warning" style={{ margin: 0, cursor: 'help' }}>
                        {r.label} ×{r.count}
                      </Tag>
                    </Tooltip>
                  ))}
                </Space>
              )}
            </div>
          </div>

          <div className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              <strong style={{ fontSize: 14 }}>判卷明细（本软件不提供撤回按钮，防止误扣通过率）</strong>
              <Segmented
                size="small"
                value={filter}
                onChange={(v) => setFilter(v as typeof filter)}
                options={[
                  { value: 'all', label: `全部 (${details.sessions.length})` },
                  { value: 'pending', label: `进行中 / 判定中 (${pendingCount})` },
                  { value: 'rescuable', label: `可补救 (${rescuableCount})` },
                  { value: 'pass', label: `合格 (${details.sessions.filter((s) => s.verdict === 'pass').length})` },
                  { value: 'fail', label: `未通过 (${details.sessions.filter((s) => s.verdict === 'fail').length})` }
                ]}
              />
            </div>

            {visibleSessions.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前筛选下暂无会话记录" />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {visibleSessions.map((item) => {
                  const verdictColor =
                    item.verdict === 'pass'
                      ? 'success'
                      : item.verdict === 'fail'
                        ? 'error'
                        : 'processing'
                  const verdictLabel =
                    item.verdict === 'pass'
                      ? '合格'
                      : item.verdict === 'fail'
                        ? '未通过'
                        : item.verdict === 'in_progress'
                          ? '进行中（实时）'
                          : '判定中（实时）'
                  return (
                    <div
                      key={item.id}
                      style={{
                        border: '1px solid var(--border)',
                        borderRadius: 10,
                        padding: '10px 14px',
                        background: 'var(--bg-elevated)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        flexWrap: 'wrap'
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, flex: 1 }}>
                        <Space size={6} wrap>
                          <Tag color={verdictColor} style={{ margin: 0 }}>{verdictLabel}</Tag>
                          {item.inCoolingWindow && (
                            <Tag color="blue" style={{ margin: 0 }}>
                              <Clock size={10} style={{ marginRight: 3, verticalAlign: 'middle' }} />
                              {formatRemaining(item.coolingUntilMs)}
                            </Tag>
                          )}
                          <span className="mono" style={{ fontSize: 12 }}>
                            用户 {item.userTurns} 轮 · 助手 {item.assistantTurns} 轮
                          </span>
                          {item.matchedTaskTitle && (
                            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                              · 关联：{item.matchedTaskTitle}
                            </span>
                          )}
                        </Space>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          录制：{item.recordedAt ? new Date(item.recordedAtMs ?? item.recordedAt).toLocaleString('zh-CN') : '—'}
                          {item.failureReasons.length > 0 && (
                            <span style={{ color: '#fbbf24', marginLeft: 10 }}>
                              原因：{item.failureReasons.join('、')}
                            </span>
                          )}
                        </div>
                      </div>

                      <div>
                        {item.canRescue ? (
                          <Button
                            size="small"
                            type="primary"
                            icon={<Wrench size={12} />}
                            loading={rescuingId === item.id}
                            onClick={() => void handleRescue(item)}
                          >
                            一键补救
                          </Button>
                        ) : item.verdict === 'pass' ? (
                          <span style={{ fontSize: 11.5, color: '#4ade80', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <CheckCircle2 size={12} /> 已合格
                          </span>
                        ) : !item.inCoolingWindow ? (
                          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>已过 24h 冷静期</span>
                        ) : (
                          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>无匹配本地会话</span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
