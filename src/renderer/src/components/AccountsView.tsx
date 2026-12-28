import React, { useEffect, useState } from 'react'
import { Alert, Button, Select, Space, Table, Tag, Tooltip, message } from 'antd'
import { KeyRound, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import type { AccountRecord, MagpieDetectionResult } from '@shared/types'
import { PirtenAuthDrawer } from './PirtenAuthDrawer'

interface AccountsViewProps {
  accounts: AccountRecord[]
  autoRefreshSec: number
  routeWorkersViaMagpie: boolean
}

const STRATEGY_META: Record<AccountRecord['strategyMode'], { label: string; color: string }> = {
  recovery: { label: '稳健提分', color: 'orange' },
  cautious: { label: '稳步爬坡', color: 'blue' },
  'high-throughput': { label: '高速并发', color: 'green' },
  suspended: { label: '已暂停', color: 'red' },
  manual: { label: '手动', color: 'default' }
}

export const AccountsView: React.FC<AccountsViewProps> = ({
  accounts,
  autoRefreshSec,
  routeWorkersViaMagpie
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerMode, setDrawerMode] = useState<'login' | 'register'>('login')
  const [bindAccountId, setBindAccountId] = useState<string | undefined>(undefined)
  const [reauthEmail, setReauthEmail] = useState<string | undefined>(undefined)
  const [syncing, setSyncing] = useState(false)
  const [syncingMagpie, setSyncingMagpie] = useState(false)
  const [magpieInfo, setMagpieInfo] = useState<MagpieDetectionResult | null>(null)

  useEffect(() => {
    void window.pirtenApi
      .detectMagpie()
      .then((info) => {
        if (info.installed) setMagpieInfo(info)
      })
      .catch(() => {})
  }, [])

  const handleSyncMagpie = async () => {
    setSyncingMagpie(true)
    try {
      const res = await window.pirtenApi.syncAccountsToMagpie()
      if (res.synced.length > 0) {
        const names = res.synced.map((s) => `${s.providerId}`).join('、')
        message.success(`已同步 ${res.synced.length} 个编号供应商到 Magpie：${names}（已开启编号路由）`)
      }
      if (res.errors.length > 0) {
        message.error(res.errors[0])
      }
    } finally {
      setSyncingMagpie(false)
    }
  }

  const openAuth = (mode: 'login' | 'register', accountId?: string, initialEmail?: string) => {
    setDrawerMode(mode)
    setBindAccountId(accountId)
    setReauthEmail(initialEmail)
    setDrawerOpen(true)
  }

  const handleSyncOne = async (id: string) => {
    setSyncing(true)
    try {
      const res = await window.pirtenApi.syncPirtenAccount(id)
      if (res.ok) message.success(res.strategyNote ?? '账号状态已同步。')
      else message.error(res.error ?? '同步失败。')
    } finally {
      setSyncing(false)
    }
  }

  const handleSyncAll = async () => {
    setSyncing(true)
    try {
      const results = await window.pirtenApi.syncAllPirtenAccounts()
      const okCount = results.filter((r) => r.ok).length
      if (results.length === 0) message.info('暂无已绑定登录会话的账号。')
      else message.success(`已同步 ${okCount}/${results.length} 个账号。`)
    } finally {
      setSyncing(false)
    }
  }

  return (
    <div className="page-scroll">
      <div className="page-head">
        <div>
          <h1>多账号池</h1>
          <p>软件内原生登录 / 注册 Pirten 账号，自动获取完整 API Key、通过率与并发策略</p>
        </div>
        <Space size="small" wrap>
          <Select
            style={{ width: 140 }}
            value={autoRefreshSec}
            onChange={(val) => {
              void window.pirtenApi.updateSettings({ accountSyncIntervalSec: val })
              message.success(val === 0 ? '已关闭自动刷新。' : `已设为每 ${val} 秒自动刷新账号状态。`)
            }}
            options={[
              { value: 0, label: '自动刷新: 关闭' },
              { value: 10, label: '自动刷新: 10s' },
              { value: 30, label: '自动刷新: 30s' },
              { value: 60, label: '自动刷新: 60s' }
            ]}
          />
          <Button icon={<RefreshCw size={14} />} loading={syncing} onClick={() => void handleSyncAll()}>
            同步全部
          </Button>
          <Button icon={<Plus size={14} />} onClick={() => openAuth('register')}>
            注册新账号
          </Button>
          <Button type="primary" icon={<KeyRound size={14} />} onClick={() => openAuth('login')}>
            登录并同步
          </Button>
        </Space>
      </div>

      {magpieInfo?.installed && !routeWorkersViaMagpie && (
        <Alert
          type="info"
          showIcon
          icon={<Sparkles size={16} />}
          message={`检测到本机 Magpie ${magpieInfo.version ?? ''}（是否同步编号供应商？）`}
          description="同意后，软件会开启自动同步并按账号顺序在 Magpie 中新增/更新自定义供应商（pirten-1、pirten-2、…），之后启动或更新账号时均会自动同步。"
          action={
            <Button
              size="small"
              type="primary"
              loading={syncingMagpie}
              onClick={() => void handleSyncMagpie()}
            >
              同意并同步到 Magpie
            </Button>
          }
        />
      )}

      <div className="panel-surface" style={{ padding: 0, overflow: 'hidden' }}>
        <Table<AccountRecord>
          rowKey="id"
          dataSource={accounts}
          pagination={false}
          locale={{ emptyText: '尚未接入 Pirten 账号，点击右上角「登录并同步」或「注册新账号」。' }}
          columns={[
            {
              title: '账号',
              dataIndex: 'name',
              width: 240,
              render: (_v, acc) => (
                <Space size={6} style={{ whiteSpace: 'nowrap' }}>
                  <span style={{ fontWeight: 500 }}>{acc.name}</span>
                  {acc.suspendWarning && (
                    <Tooltip title={acc.suspendWarning}>
                      <Tag color="warning" style={{ margin: 0, cursor: 'help', fontSize: 11, lineHeight: '18px' }}>
                        预警
                      </Tag>
                    </Tooltip>
                  )}
                </Space>
              )
            },
            {
              title: 'API Key',
              dataIndex: 'apiKeyMasked',
              width: 205,
              render: (v: string, acc) => (
                <Space size={6} style={{ whiteSpace: 'nowrap' }}>
                  <span
                    className="mono"
                    style={{
                      whiteSpace: 'nowrap',
                      color: acc.needsReauth ? '#f87171' : undefined
                    }}
                  >
                    {v || '未获取'}
                  </span>
                  {acc.magpieProviderId && <Tag color="purple" style={{ margin: 0 }}>{acc.magpieProviderId}</Tag>}
                </Space>
              )
            },
            {
              title: <span style={{ whiteSpace: 'nowrap' }}>活跃 / 上限</span>,
              width: 96,
              align: 'center',
              render: (_v, acc) => (
                <span className="mono" style={{ whiteSpace: 'nowrap' }}>
                  {acc.activeSessions} / {acc.maxConcurrency}
                </span>
              )
            },
            {
              title: '通过率 / 无限额度进度',
              render: (_v, acc) => (
                <div>
                  <div>
                    {acc.passRate}% ({acc.reviewedSessions})
                    {acc.unlimitedEligible && <Tag color="gold" style={{ marginLeft: 6 }}>无限额度</Tag>}
                  </div>
                  {acc.unlimitedProgressNote && !acc.unlimitedEligible && (
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {acc.unlimitedProgressNote}
                    </div>
                  )}
                  {(acc.coolingSessionsCount ?? 0) > 0 && (
                    <div style={{ fontSize: 11, color: '#fbbf24' }}>
                      冷静期 {acc.coolingSessionsCount} 条（请勿随意撤回）
                    </div>
                  )}
                  {acc.failureReasons.length > 0 && (
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {acc.failureReasons
                        .slice(0, 2)
                        .map((r) => `${r.label}×${r.count}`)
                        .join('、')}
                    </div>
                  )}
                </div>
              )
            },
            {
              title: '自动策略',
              width: 138,
              render: (_v, acc) => {
                const meta = STRATEGY_META[acc.strategyMode]
                return (
                  <Tooltip title={acc.strategyNote ?? ''}>
                    <Tag color={meta.color} style={{ margin: 0, whiteSpace: 'nowrap' }}>
                      {meta.label}
                      {acc.recommendedHandoffTurns ? ` · ${acc.recommendedHandoffTurns}轮` : ''}
                    </Tag>
                  </Tooltip>
                )
              }
            },
            {
              title: '状态',
              width: 108,
              render: (_v, acc) => {
                if (acc.needsReauth) return <Tag color="error" style={{ margin: 0 }}>需重新登录</Tag>
                const now = Date.now()
                if (acc.dailyLimitedUntil && acc.dailyLimitedUntil > now) return <Tag color="red" style={{ margin: 0 }}>日额度冷却</Tag>
                if (acc.cooldownUntil && acc.cooldownUntil > now) return <Tag color="orange" style={{ margin: 0 }}>429 退避</Tag>
                return acc.enabled ? <Tag color="green" style={{ margin: 0 }}>可用</Tag> : <Tag style={{ margin: 0 }}>已停用</Tag>
              }
            },
            {
              title: '操作',
              width: 215,
              render: (_v, acc) => {
                const emailHint = acc.name.includes('@') ? acc.name : undefined
                return (
                  <Space size={6} style={{ whiteSpace: 'nowrap' }}>
                    {acc.needsReauth || !acc.hasWebAuth ? (
                      <Button
                        size="small"
                        type="primary"
                        onClick={() => openAuth('login', acc.id, emailHint)}
                      >
                        重新登录
                      </Button>
                    ) : (
                      <>
                        <Button size="small" loading={syncing} onClick={() => void handleSyncOne(acc.id)}>
                          同步
                        </Button>
                        <Tooltip title="重新登录以刷新凭据与密钥">
                          <Button
                            size="small"
                            onClick={() => openAuth('login', acc.id, emailHint)}
                          >
                            重登
                          </Button>
                        </Tooltip>
                      </>
                    )}
                    <Button
                      size="small"
                      onClick={() =>
                        void window.pirtenApi.updateAccount({ id: acc.id, enabled: !acc.enabled })
                      }
                    >
                      {acc.enabled ? '停用' : '启用'}
                    </Button>
                    <Button
                      size="small"
                      danger
                      icon={<Trash2 size={12} />}
                      onClick={() => void window.pirtenApi.deleteAccount(acc.id)}
                    />
                  </Space>
                )
              }
            }
          ]}
        />
      </div>

      <PirtenAuthDrawer
        open={drawerOpen}
        initialMode={drawerMode}
        accountId={bindAccountId}
        initialEmail={reauthEmail}
        onClose={() => setDrawerOpen(false)}
        onSuccess={(note) => message.success(note)}
      />
    </div>
  )
}
