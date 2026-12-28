import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Select, Space, Tag, Tooltip, message } from 'antd'
import { ExternalLink, Home, RefreshCw, RotateCw, TerminalSquare } from 'lucide-react'
import type { AccountRecord, PirtenSandboxStatus } from '@shared/types'

const SANDBOX_HOME_URL = 'https://free.pirten.com/sandbox/'

interface CloudSandboxViewProps {
  accounts: AccountRecord[]
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const mb = bytes / (1024 * 1024)
  if (mb >= 1) return `${mb.toFixed(1)} MB`
  const kb = bytes / 1024
  if (kb >= 1) return `${kb.toFixed(1)} KB`
  return `${Math.round(bytes)} B`
}

export const CloudSandboxView: React.FC<CloudSandboxViewProps> = ({ accounts }) => {
  const linkedAccounts = useMemo(() => accounts.filter((a) => !a.needsReauth), [accounts])
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(
    () => linkedAccounts[0]?.id ?? accounts[0]?.id ?? null
  )
  const [sandboxStatus, setSandboxStatus] = useState<PirtenSandboxStatus | null>(null)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [loadingStatus, setLoadingStatus] = useState(false)
  const webviewRef = useRef<(HTMLElement & { loadURL?: (url: string) => void; reload?: () => void }) | null>(null)

  useEffect(() => {
    if (!selectedAccountId && (linkedAccounts[0]?.id ?? accounts[0]?.id)) {
      setSelectedAccountId(linkedAccounts[0]?.id ?? accounts[0]?.id ?? null)
    }
  }, [accounts, linkedAccounts, selectedAccountId])

  const fetchStatus = useCallback(async (accId: string | null) => {
    if (!accId) {
      setSandboxStatus(null)
      setStatusError(null)
      return
    }
    setLoadingStatus(true)
    try {
      const res = await window.pirtenApi.getPirtenSandboxStatus(accId)
      if (res.ok && res.status) {
        setSandboxStatus(res.status)
        setStatusError(null)
      } else {
        setSandboxStatus(null)
        setStatusError(res.error ?? '获取沙箱状态失败')
      }
    } catch (err) {
      setSandboxStatus(null)
      setStatusError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoadingStatus(false)
    }
  }, [])

  useEffect(() => {
    void fetchStatus(selectedAccountId)
  }, [selectedAccountId, fetchStatus])

  const handleGoHome = () => {
    const el = webviewRef.current
    if (el?.loadURL) {
      el.loadURL(SANDBOX_HOME_URL)
    }
  }

  const handleReload = () => {
    const el = webviewRef.current
    if (el?.reload) {
      el.reload()
    }
  }

  const handleOpenExternal = () => {
    void window.pirtenApi.openLink(SANDBOX_HOME_URL).then((res) => {
      if (!res.ok) message.warning(res.error ?? '无法在外部浏览器打开沙箱页面')
    })
  }

  const eligibility = sandboxStatus?.eligibility
  const sandbox = sandboxStatus?.sandbox
  const maxBytes = sandbox?.workspace_max_bytes || 512 * 1024 * 1024

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%', overflow: 'hidden' }}>
      <div
        className="workspace-toolbar"
        style={{ gap: 10, flexWrap: 'wrap', padding: '8px 14px' }}
      >
        <Space size={8} wrap>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
            <TerminalSquare size={15} color="#818cf8" />
            云端编程沙箱
          </span>
          {accounts.length > 0 && (
            <Select
              size="small"
              style={{ minWidth: 170 }}
              value={selectedAccountId ?? undefined}
              placeholder="选择账号查看状态"
              onChange={(val) => setSelectedAccountId(val)}
              options={accounts.map((a) => ({
                value: a.id,
                label: a.name
              }))}
            />
          )}
          {eligibility && (
            <Tag color={eligibility.allowed ? 'success' : 'warning'} style={{ margin: 0 }}>
              {eligibility.allowed
                ? `已解锁（${eligibility.judged} 轮 · ${eligibility.pass_rate_pct.toFixed(0)}%）`
                : `未解锁（需 ≥${eligibility.min_judged} 轮 & ≥${eligibility.pass_percent}%）`}
            </Tag>
          )}
          {sandbox && (
            <>
              <Tooltip title="全站并发在线沙箱槽位">
                <Tag color="blue" className="tabular" style={{ margin: 0 }}>
                  槽位 {sandbox.active_containers}/{sandbox.max_containers}
                </Tag>
              </Tooltip>
              <Tooltip title="工作区磁盘配额（30 分钟闲置自动休眠，24 小时未活跃自动清理）">
                <Tag className="tabular" style={{ margin: 0 }}>
                  空间 {formatBytes(sandbox.workspace_bytes)} / {formatBytes(maxBytes)}
                </Tag>
              </Tooltip>
              <Tag color={sandbox.state === 'running' ? 'green' : 'default'} style={{ margin: 0 }}>
                {sandbox.state === 'running' ? '容器运行中' : sandbox.has_workspace ? '已休眠（保留工作区）' : '未创建'}
              </Tag>
            </>
          )}
          {statusError && (
            <Tooltip title={statusError}>
              <Tag color="error" style={{ margin: 0 }}>
                状态未同步
              </Tag>
            </Tooltip>
          )}
          <Tooltip title="沙箱内预装官方 Gemini CLI（免配置密钥）；建议单会话 15~50 轮，满 50 轮提示新开；请勿上传机密仓库">
            <Tag color="purple" style={{ margin: 0 }}>
              建议 15~50 轮
            </Tag>
          </Tooltip>
        </Space>

        <Space size={6}>
          <Button
            size="small"
            icon={<RefreshCw size={12} />}
            loading={loadingStatus}
            onClick={() => void fetchStatus(selectedAccountId)}
          >
            刷新状态
          </Button>
          <Button size="small" icon={<Home size={12} />} onClick={handleGoHome}>
            返回沙箱首页
          </Button>
          <Button size="small" icon={<RotateCw size={12} />} onClick={handleReload}>
            重载
          </Button>
          <Button size="small" icon={<ExternalLink size={12} />} onClick={handleOpenExternal}>
            外部浏览器打开
          </Button>
        </Space>
      </div>

      <div style={{ flex: 1, minHeight: 0, width: '100%', background: '#09090b', position: 'relative' }}>
        <webview
          ref={webviewRef as React.RefObject<any>}
          src={SANDBOX_HOME_URL}
          partition="persist:pirten-sandbox"
          allowpopups={'true' as unknown as boolean}
          style={{ width: '100%', height: '100%', display: 'flex' }}
        />
      </div>
    </div>
  )
}
