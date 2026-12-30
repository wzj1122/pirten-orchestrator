import React, { useEffect, useMemo, useState } from 'react'
import { Alert, AutoComplete, Button, Form, Input, Modal, Select, Space, Tag, Tooltip, message } from 'antd'
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Cpu,
  Edit3,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
  Zap
} from 'lucide-react'
import type {
  AppSettings,
  MagpieDetectionResult,
  SupervisorModelHealth,
  SupervisorProfile,
  SupervisorProvider
} from '@shared/types'

interface SupervisorViewProps {
  profiles: SupervisorProfile[]
  settings: AppSettings
  onRefresh: () => void
}

interface VendorGroup {
  key: string
  provider: SupervisorProvider
  baseUrl: string
  displayName: string
  apiKeyMasked: string
  isMagpie: boolean
  items: SupervisorProfile[]
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').toLowerCase()
}

function formatCooldownLeft(cooldownUntil: number | null | undefined, now: number): string | null {
  if (!cooldownUntil || cooldownUntil <= now) return null
  const sec = Math.max(1, Math.ceil((cooldownUntil - now) / 1000))
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return m > 0 ? `${m}分${s}秒` : `${s}秒`
}

export const SupervisorView: React.FC<SupervisorViewProps> = ({
  profiles,
  settings,
  onRefresh
}) => {
  const [magpieInfo, setMagpieInfo] = useState<MagpieDetectionResult | null>(null)
  const [healthMap, setHealthMap] = useState<Record<string, SupervisorModelHealth>>({})
  const [now, setNow] = useState(() => Date.now())

  // Add / Edit / Clone Model modal
  const [modalOpen, setModalOpen] = useState(false)
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null)
  const [cloneKeyFromProfileId, setCloneKeyFromProfileId] = useState<string | null>(null)
  const [formName, setFormName] = useState('')
  const [formProvider, setFormProvider] = useState<SupervisorProvider>('openai-compatible')
  const [formBaseUrl, setFormBaseUrl] = useState('https://api.openai.com/v1')
  const [formApiKey, setFormApiKey] = useState('')
  const [formModel, setFormModel] = useState('')
  const [modelOptions, setModelOptions] = useState<Array<{ value: string }>>([])
  const [fetchingModels, setFetchingModels] = useState(false)
  const [saving, setSaving] = useState(false)

  // Batch edit vendor modal
  const [vendorModal, setVendorModal] = useState<VendorGroup | null>(null)
  const [vendorProvider, setVendorProvider] = useState<SupervisorProvider>('openai-compatible')
  const [vendorBaseUrl, setVendorBaseUrl] = useState('')
  const [vendorApiKey, setVendorApiKey] = useState('')
  const [vendorSaving, setVendorSaving] = useState(false)

  const refreshHealth = () => {
    void window.pirtenApi
      .getSupervisorHealth()
      .then((res) => setHealthMap(res))
      .catch(() => {})
  }

  useEffect(() => {
    void window.pirtenApi
      .detectMagpie()
      .then((info) => {
        if (info.installed) setMagpieInfo(info)
      })
      .catch(() => {})
    refreshHealth()
    const timer = setInterval(() => {
      setNow(Date.now())
      refreshHealth()
    }, 5000)
    return () => clearInterval(timer)
  }, [])

  const profileById = useMemo(
    () => new Map(profiles.map((p) => [p.id, p])),
    [profiles]
  )

  // Effective ordered failover chains
  const mainChain = useMemo(() => {
    const configured = (settings.mainModelChain ?? []).filter((id) => profileById.has(id))
    if (configured.length > 0) return configured
    const def = profiles.find((p) => p.isDefault) ?? profiles[0]
    return def ? [def.id] : []
  }, [settings.mainModelChain, profileById, profiles])

  const auxChain = useMemo(() => {
    const configured = (settings.auxiliaryModelChain ?? []).filter((id) => profileById.has(id))
    if (configured.length > 0) return configured
    if (settings.auxiliarySupervisorId && profileById.has(settings.auxiliarySupervisorId)) {
      return [settings.auxiliarySupervisorId]
    }
    return []
  }, [settings.auxiliaryModelChain, settings.auxiliarySupervisorId, profileById])

  const vendorGroups = useMemo<VendorGroup[]>(() => {
    const map = new Map<string, VendorGroup>()
    for (const p of profiles) {
      const normUrl = normalizeBaseUrl(p.baseUrl)
      const key = `${p.provider}::${normUrl}`
      const existing = map.get(key)
      const isMagpie =
        /magpie/i.test(p.name) ||
        /127\.0\.0\.1:3425|localhost:3425/i.test(p.baseUrl) ||
        (Boolean(magpieInfo?.baseUrl) && normUrl === normalizeBaseUrl(magpieInfo!.baseUrl!))
      if (existing) {
        existing.items.push(p)
      } else {
        let hostTitle = p.name
        if (!isMagpie) {
          try {
            const u = new URL(p.baseUrl)
            hostTitle = u.host || p.name
          } catch {
            hostTitle = p.name
          }
        } else {
          hostTitle = 'Magpie 本地网关'
        }
        map.set(key, {
          key,
          provider: p.provider,
          baseUrl: p.baseUrl,
          displayName: hostTitle,
          apiKeyMasked: p.apiKeyMasked,
          isMagpie,
          items: [p]
        })
      }
    }
    return Array.from(map.values())
  }, [profiles, magpieInfo?.baseUrl])

  const updateMainChain = async (nextChain: string[]) => {
    const dedup = Array.from(new Set(nextChain.filter((id) => profileById.has(id))))
    await window.pirtenApi.updateSettings({ mainModelChain: dedup })
    if (dedup[0]) {
      await window.pirtenApi.updateSupervisor({ id: dedup[0], isDefault: true })
      await window.pirtenApi.dshSyncModels().catch(() => {})
    }
    onRefresh()
  }

  const updateAuxChain = async (nextChain: string[]) => {
    const dedup = Array.from(new Set(nextChain.filter((id) => profileById.has(id))))
    const firstProf = dedup[0] ? profileById.get(dedup[0]) : null
    await window.pirtenApi.updateSettings({
      auxiliaryModelChain: dedup,
      auxiliarySupervisorId: dedup[0] ?? null,
      auxiliaryModel: firstProf?.model ?? null
    })
    onRefresh()
  }

  const moveItem = (list: string[], index: number, delta: -1 | 1): string[] => {
    const target = index + delta
    if (target < 0 || target >= list.length) return list
    const copy = [...list]
    const [item] = copy.splice(index, 1)
    copy.splice(target, 0, item)
    return copy
  }

  const openNewVendorModal = () => {
    setEditingProfileId(null)
    setCloneKeyFromProfileId(null)
    setFormName('')
    setFormProvider('openai-compatible')
    setFormBaseUrl('https://api.openai.com/v1')
    setFormApiKey('')
    setFormModel('')
    setModelOptions([])
    setModalOpen(true)
  }

  const openMagpieAddModal = () => {
    if (!magpieInfo?.baseUrl) return
    setEditingProfileId(null)
    setCloneKeyFromProfileId(null)
    setFormName('Magpie 本地网关')
    setFormProvider('openai-compatible')
    setFormBaseUrl(magpieInfo.baseUrl)
    setFormApiKey('')
    const nonPirten = magpieInfo.models.filter((m) => !m.startsWith('pirten-'))
    const opts = (nonPirten.length > 0 ? nonPirten : magpieInfo.models).map((m) => ({ value: m }))
    setModelOptions(opts)
    setFormModel(opts[0]?.value ?? '')
    setModalOpen(true)
  }

  const openAddModelToVendor = (group: VendorGroup) => {
    setEditingProfileId(null)
    setCloneKeyFromProfileId(group.items[0]?.id ?? null)
    setFormName(group.displayName)
    setFormProvider(group.provider)
    setFormBaseUrl(group.baseUrl)
    setFormApiKey('')
    setFormModel('')
    setModelOptions(
      group.isMagpie && magpieInfo?.models.length
        ? magpieInfo.models.map((m) => ({ value: m }))
        : []
    )
    setModalOpen(true)
  }

  const openCloneModel = (p: SupervisorProfile) => {
    setEditingProfileId(null)
    setCloneKeyFromProfileId(p.id)
    setFormName(`${p.name} (副本)`)
    setFormProvider(p.provider)
    setFormBaseUrl(p.baseUrl)
    setFormApiKey('')
    setFormModel(p.model)
    setModelOptions([])
    setModalOpen(true)
  }

  const openEditModel = (p: SupervisorProfile) => {
    setEditingProfileId(p.id)
    setCloneKeyFromProfileId(null)
    setFormName(p.name)
    setFormProvider(p.provider)
    setFormBaseUrl(p.baseUrl)
    setFormApiKey('')
    setFormModel(p.model)
    setModelOptions([])
    setModalOpen(true)
  }

  const openEditVendor = (group: VendorGroup) => {
    setVendorModal(group)
    setVendorProvider(group.provider)
    setVendorBaseUrl(group.baseUrl)
    setVendorApiKey('')
  }

  const handleQuickAddMagpie = async () => {
    if (!magpieInfo?.baseUrl) return
    const nonPirten = magpieInfo.models.filter((m) => !m.startsWith('pirten-'))
    const chosenModel = nonPirten[0] || magpieInfo.models[0]
    if (!chosenModel) {
      openMagpieAddModal()
      return
    }
    setSaving(true)
    try {
      const created = await window.pirtenApi.createSupervisor({
        name: 'Magpie 本地网关',
        provider: 'openai-compatible',
        baseUrl: magpieInfo.baseUrl,
        apiKey: '',
        model: chosenModel,
        isDefault: true
      })
      await window.pirtenApi.updateSettings({ mainModelChain: [created.id] })
      onRefresh()
      message.success(`已一键接入 Magpie（模型：${chosenModel}）并设为默认主决策模型。`)
    } finally {
      setSaving(false)
    }
  }

  const handleFetchModels = async () => {
    if (!formBaseUrl.trim()) {
      message.warning('请先填写 Base URL 再拉取模型列表。')
      return
    }
    setFetchingModels(true)
    try {
      const res = await window.pirtenApi.fetchSupervisorModels({
        provider: formProvider,
        baseUrl: formBaseUrl.trim(),
        apiKey: formApiKey.trim() || undefined,
        profileId: editingProfileId ?? cloneKeyFromProfileId ?? undefined
      })
      if (res.ok && res.models.length > 0) {
        setModelOptions(res.models.map((m) => ({ value: m })))
        if (!formModel.trim()) setFormModel(res.models[0])
        message.success(`已拉取 ${res.models.length} 个可用模型。`)
      } else if (res.ok) {
        message.info('接口返回空模型列表，请手动输入模型名称。')
      } else {
        message.error(res.error ?? '拉取模型失败。')
      }
    } finally {
      setFetchingModels(false)
    }
  }

  const handleSaveModal = async () => {
    if (!formName.trim() || !formBaseUrl.trim() || !formModel.trim()) {
      message.warning('请完整填写名称、Base URL 和模型名称（API Key 可留空）。')
      return
    }
    setSaving(true)
    try {
      if (editingProfileId) {
        await window.pirtenApi.updateSupervisor({
          id: editingProfileId,
          name: formName.trim(),
          provider: formProvider,
          baseUrl: formBaseUrl.trim(),
          ...(formApiKey.trim() ? { apiKey: formApiKey.trim() } : {}),
          model: formModel.trim()
        })
        message.success('模型配置已更新。')
      } else {
        await window.pirtenApi.createSupervisor({
          name: formName.trim(),
          provider: formProvider,
          baseUrl: formBaseUrl.trim(),
          apiKey: formApiKey.trim(),
          cloneKeyFromProfileId: cloneKeyFromProfileId ?? undefined,
          model: formModel.trim()
        })
        message.success('模型已添加到供应商列表（密钥仅主进程可见，绝不透传给子 Agent）。')
      }
      setModalOpen(false)
      onRefresh()
    } finally {
      setSaving(false)
    }
  }

  const handleSaveVendorBatch = async () => {
    if (!vendorModal || !vendorBaseUrl.trim()) {
      message.warning('Base URL 不能为空。')
      return
    }
    setVendorSaving(true)
    try {
      const count = await window.pirtenApi.batchUpdateSupervisorVendor({
        matchProvider: vendorModal.provider,
        matchBaseUrl: vendorModal.baseUrl,
        provider: vendorProvider,
        baseUrl: vendorBaseUrl.trim(),
        ...(vendorApiKey.trim() ? { apiKey: vendorApiKey.trim() } : {})
      })
      setVendorModal(null)
      onRefresh()
      message.success(`已同步更新该供应商下的 ${count} 个模型配置。`)
    } finally {
      setVendorSaving(false)
    }
  }

  const handleTest = async (id: string) => {
    const res = await window.pirtenApi.testSupervisor(id)
    if (res.ok) message.success(`连接正常 · 模型 ${res.model} · ${res.latencyMs}ms`)
    else message.error(`连接失败：${res.error}`)
  }

  const handleResetCooldown = async (profileId: string) => {
    await window.pirtenApi.resetSupervisorCooldown(profileId)
    refreshHealth()
    message.success('已解除该模型的冷却状态。')
  }

  const renderChainCard = (
    title: string,
    desc: string,
    chain: string[],
    emptyHint: string,
    onUpdate: (next: string[]) => Promise<void>,
    accentColor: string
  ) => {
    const availableToAdd = profiles.filter((p) => !chain.includes(p.id))
    return (
      <div className="cli-card" style={{ gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <strong style={{ fontSize: 13 }}>{title}</strong>
          <Tag color="default" style={{ margin: 0, fontSize: 11 }}>
            已选 {chain.length} 个
          </Tag>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{desc}</div>

        {chain.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '6px 0' }}>{emptyHint}</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {chain.map((pid, idx) => {
              const p = profileById.get(pid)
              if (!p) return null
              const health = healthMap[pid]
              const cooldownText = formatCooldownLeft(health?.cooldownUntil, now)
              return (
                <div
                  key={pid}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '6px 8px',
                    borderRadius: 6,
                    background: 'var(--bg-subtle, rgba(255,255,255,0.03))',
                    border: `1px solid ${cooldownText ? 'rgba(245,158,11,0.45)' : 'var(--border-subtle)'}`
                  }}
                >
                  <Space size={6} style={{ minWidth: 0, flex: 1 }}>
                    <Tag
                      color={idx === 0 ? accentColor : 'default'}
                      style={{ margin: 0, fontSize: 10.5, paddingInline: 5 }}
                    >
                      {idx === 0 ? '主 #1' : `备 #${idx + 1}`}
                    </Tag>
                    <span className="mono" style={{ fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {p.model}
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      {p.name}
                    </span>
                    {cooldownText ? (
                      <Tooltip title={health?.lastError ?? '请求异常冷却中'}>
                        <Tag color="orange" style={{ margin: 0, fontSize: 10.5 }}>
                          冷却 {cooldownText}
                        </Tag>
                      </Tooltip>
                    ) : null}
                  </Space>
                  <Space size={2}>
                    {cooldownText && (
                      <Tooltip title="立即解除冷却">
                        <Button
                          size="small"
                          type="text"
                          icon={<RotateCcw size={12} />}
                          onClick={() => void handleResetCooldown(pid)}
                        />
                      </Tooltip>
                    )}
                    <Button
                      size="small"
                      type="text"
                      disabled={idx === 0}
                      icon={<ArrowUp size={12} />}
                      onClick={() => void onUpdate(moveItem(chain, idx, -1))}
                    />
                    <Button
                      size="small"
                      type="text"
                      disabled={idx === chain.length - 1}
                      icon={<ArrowDown size={12} />}
                      onClick={() => void onUpdate(moveItem(chain, idx, 1))}
                    />
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<X size={12} />}
                      onClick={() => void onUpdate(chain.filter((id) => id !== pid))}
                    />
                  </Space>
                </div>
              )
            })}
          </div>
        )}

        <Select
          size="small"
          style={{ width: '100%', marginTop: 2 }}
          value={undefined}
          placeholder={
            profiles.length === 0
              ? '请先在下方添加供应商与模型'
              : availableToAdd.length === 0
                ? '已加入全部可用模型'
                : '+ 添加备用模型到容错队列…'
          }
          disabled={availableToAdd.length === 0}
          onChange={(pid: string) => void onUpdate([...chain, pid])}
          options={availableToAdd.map((p) => ({
            value: p.id,
            label: `${p.name} · ${p.model}`
          }))}
        />
      </div>
    )
  }

  return (
    <div className="page-scroll">
      <div className="page-head">
        <div>
          <h1>调度 Agent</h1>
          <p>
            按「总供应商 → 模型」分组管理，支持复制修改，并为「主决策 / 辅助压缩」配置多模型容错冷却队列
          </p>
        </div>
        <Space size="small">
          {magpieInfo?.installed && magpieInfo.running && magpieInfo.baseUrl && (
            <Button icon={<Sparkles size={14} />} onClick={openMagpieAddModal}>
              从 Magpie 添加模型
            </Button>
          )}
          <Button type="primary" icon={<Plus size={14} />} onClick={openNewVendorModal}>
            新增供应商
          </Button>
        </Space>
      </div>

      {/* Persistent Magpie quick-connect banner */}
      {magpieInfo?.installed && (
        <Alert
          type={magpieInfo.running ? 'success' : 'info'}
          showIcon
          icon={<Sparkles size={16} />}
          title={
            <span>
              本机 <strong>Magpie</strong>{' '}
              {magpieInfo.version ? <Tag color="purple">{magpieInfo.version}</Tag> : null}
              {magpieInfo.running ? (
                <Tag color="green">网关运行中</Tag>
              ) : (
                <Tag color="orange">未启动网关</Tag>
              )}
            </span>
          }
          description={
            magpieInfo.running && magpieInfo.baseUrl
              ? `免密本地网关 ${magpieInfo.baseUrl}，可随时识别并追加多个非 Pirten 模型到调度或压缩队列。`
              : 'Magpie 已安装但网关尚未运行，启动后可一键识别其模型列表。'
          }
          action={
            magpieInfo.running && magpieInfo.baseUrl ? (
              <Space>
                <Button size="small" onClick={openMagpieAddModal}>
                  识别并添加模型
                </Button>
                {profiles.length === 0 && (
                  <Button
                    size="small"
                    type="primary"
                    loading={saving}
                    onClick={() => void handleQuickAddMagpie()}
                  >
                    一键接入并设为默认
                  </Button>
                )}
              </Space>
            ) : undefined
          }
        />
      )}

      {/* Multi-model failover pools */}
      <div className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Cpu size={15} color="#818cf8" />
          <strong style={{ fontSize: 14 }}>多模型容错队列（故障自动冷却并顺延切换）</strong>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14 }}>
          {renderChainCard(
            '主决策模型队列',
            '用于任务拆解、派发与验收；遇 429/5xx/超时/鉴权异常自动冷却并切换下一顺位模型静默重试',
            mainChain,
            '尚未选择主决策模型',
            updateMainChain,
            'blue'
          )}
          {renderChainCard(
            '辅助 / 文字压缩模型队列',
            '用于标题生成与 /compact 上下文压缩；留空时默认跟随主决策模型队列',
            auxChain,
            '当前跟随主决策模型队列（推荐）',
            updateAuxChain,
            'purple'
          )}
        </div>
      </div>

      {/* Vendor-grouped cards */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {vendorGroups.length === 0 ? (
          <div className="panel-surface" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 28 }}>
            尚未配置任何调度模型供应商。点击右上角「新增供应商」或「从 Magpie 添加模型」开始配置。
          </div>
        ) : (
          vendorGroups.map((group) => (
            <div key={group.key} className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <Space size={8} wrap>
                  <strong style={{ fontSize: 14 }}>{group.displayName}</strong>
                  <Tag color={group.isMagpie ? 'purple' : 'default'} style={{ margin: 0 }}>
                    {group.provider === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容'}
                  </Tag>
                  <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    {group.baseUrl}
                  </span>
                  <Tag style={{ margin: 0, fontSize: 11 }}>{group.apiKeyMasked}</Tag>
                  <Tag color="blue" style={{ margin: 0, fontSize: 11 }}>
                    {group.items.length} 个模型
                  </Tag>
                </Space>
                <Space size={6}>
                  <Button size="small" icon={<Plus size={12} />} onClick={() => openAddModelToVendor(group)}>
                    添加模型
                  </Button>
                  <Button size="small" icon={<Edit3 size={12} />} onClick={() => openEditVendor(group)}>
                    编辑供应商
                  </Button>
                </Space>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {group.items.map((p) => {
                  const mainIdx = mainChain.indexOf(p.id)
                  const auxIdx = auxChain.indexOf(p.id)
                  const health = healthMap[p.id]
                  const cooldownText = formatCooldownLeft(health?.cooldownUntil, now)
                  return (
                    <div
                      key={p.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 6,
                        border: '1px solid var(--border-subtle)',
                        background: 'rgba(255,255,255,0.02)',
                        flexWrap: 'wrap'
                      }}
                    >
                      <Space size={8} wrap style={{ minWidth: 0 }}>
                        <span className="mono" style={{ fontSize: 12.5, fontWeight: 500 }}>{p.model}</span>
                        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{p.name}</span>
                        {mainIdx >= 0 && (
                          <Tag color={mainIdx === 0 ? 'blue' : 'geekblue'} style={{ margin: 0, fontSize: 10.5 }}>
                            主 #{mainIdx + 1}
                          </Tag>
                        )}
                        {auxIdx >= 0 && (
                          <Tag color="purple" style={{ margin: 0, fontSize: 10.5 }}>
                            辅 #{auxIdx + 1}
                          </Tag>
                        )}
                        {cooldownText && (
                          <Tooltip title={health?.lastError ?? '请求异常冷却中'}>
                            <Tag color="orange" style={{ margin: 0, fontSize: 10.5 }}>
                              冷却中 {cooldownText}
                            </Tag>
                          </Tooltip>
                        )}
                      </Space>
                      <Space size={4}>
                        <Button size="small" icon={<Zap size={12} />} onClick={() => void handleTest(p.id)}>
                          测试
                        </Button>
                        <Button size="small" icon={<Copy size={12} />} onClick={() => openCloneModel(p)}>
                          复制并修改
                        </Button>
                        <Button size="small" icon={<Edit3 size={12} />} onClick={() => openEditModel(p)}>
                          编辑
                        </Button>
                        <Button
                          size="small"
                          danger
                          icon={<Trash2 size={12} />}
                          onClick={() => {
                            void window.pirtenApi.deleteSupervisor(p.id).then(onRefresh)
                          }}
                        />
                      </Space>
                    </div>
                  )
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Add / Edit / Clone Model Modal */}
      <Modal
        open={modalOpen}
        title={
          editingProfileId
            ? '编辑模型配置'
            : cloneKeyFromProfileId
              ? '添加 / 复制模型（自动继承原供应商密钥）'
              : '新增模型供应商'
        }
        onCancel={() => setModalOpen(false)}
        onOk={() => void handleSaveModal()}
        okText="保存"
        cancelText="取消"
        confirmLoading={saving}
        width={560}
      >
        <Form layout="vertical" style={{ marginTop: 8 }}>
          <Form.Item label="显示名称" style={{ marginBottom: 10 }}>
            <Input
              placeholder="例如：DeepSeek Chat / Magpie 本地网关"
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
            />
          </Form.Item>
          <Form.Item label="协议类型" style={{ marginBottom: 10 }}>
            <Select
              value={formProvider}
              onChange={(v) => setFormProvider(v)}
              options={[
                { value: 'openai-compatible', label: 'OpenAI 兼容（/v1/chat/completions）' },
                { value: 'anthropic', label: 'Anthropic（/v1/messages）' }
              ]}
            />
          </Form.Item>
          <Form.Item label="Base URL" style={{ marginBottom: 10 }}>
            <Input
              placeholder="https://api.openai.com/v1"
              value={formBaseUrl}
              onChange={(e) => setFormBaseUrl(e.target.value)}
            />
          </Form.Item>
          <Form.Item
            label={
              editingProfileId || cloneKeyFromProfileId
                ? 'API Key（留空则保留/继承原有密钥）'
                : 'API Key（本地/免密网关可留空）'
            }
            style={{ marginBottom: 10 }}
          >
            <Input.Password
              placeholder="sk-...（可留空）"
              value={formApiKey}
              onChange={(e) => setFormApiKey(e.target.value)}
            />
          </Form.Item>
          <Form.Item label="模型名称" style={{ marginBottom: 4 }}>
            <Space.Compact style={{ width: '100%' }}>
              <AutoComplete
                style={{ width: '100%' }}
                options={modelOptions}
                value={formModel}
                onChange={(v) => setFormModel(v)}
                placeholder="点击右侧「获取模型」或直接输入模型 ID"
                filterOption={(inputValue, option) =>
                  (option?.value ?? '').toLowerCase().includes(inputValue.toLowerCase())
                }
              />
              <Button
                icon={<RefreshCw size={13} />}
                loading={fetchingModels}
                onClick={() => void handleFetchModels()}
              >
                获取模型
              </Button>
            </Space.Compact>
          </Form.Item>
        </Form>
      </Modal>

      {/* Batch Edit Vendor Modal */}
      <Modal
        open={Boolean(vendorModal)}
        title={`编辑供应商：${vendorModal?.displayName ?? ''}`}
        onCancel={() => setVendorModal(null)}
        onOk={() => void handleSaveVendorBatch()}
        okText="批量更新旗下模型"
        cancelText="取消"
        confirmLoading={vendorSaving}
        width={500}
      >
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>
          保存后将同步更新该供应商下的 {vendorModal?.items.length ?? 0} 个模型配置。
        </div>
        <Form layout="vertical">
          <Form.Item label="协议类型" style={{ marginBottom: 10 }}>
            <Select
              value={vendorProvider}
              onChange={(v) => setVendorProvider(v)}
              options={[
                { value: 'openai-compatible', label: 'OpenAI 兼容（/v1/chat/completions）' },
                { value: 'anthropic', label: 'Anthropic（/v1/messages）' }
              ]}
            />
          </Form.Item>
          <Form.Item label="Base URL" style={{ marginBottom: 10 }}>
            <Input
              value={vendorBaseUrl}
              onChange={(e) => setVendorBaseUrl(e.target.value)}
            />
          </Form.Item>
          <Form.Item label="新 API Key（留空表示不修改现有密钥）" style={{ marginBottom: 4 }}>
            <Input.Password
              placeholder="输入新密钥以批量替换（可留空）"
              value={vendorApiKey}
              onChange={(e) => setVendorApiKey(e.target.value)}
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
